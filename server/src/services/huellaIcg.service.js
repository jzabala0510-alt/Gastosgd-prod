const { sql, getPool } = require('../config/db');
const { resolverTienda } = require('./marca');

// Huella del gasto de ICG.
// GastosGD reconoce cada gasto por tienda + serie + número + N. Si en ICG borran gastos y la
// numeración vuelve a usar esos números (visto en la tienda 354 en nov-2026), el gasto nuevo
// heredaba el flujo del viejo: historial, soportes y hasta PAGADO.
//
// Por eso cada flujo guarda una "huella" del gasto de ICG al que pertenece: fecha, proveedor y
// factura del proveedor (IcgFecha, IcgCodProveedor, IcgSuFactura). En cada revisión:
//   - flujo sin huella (nuevo, o de antes de este cambio): se le guarda la de ICG;
//   - flujo con huella: si el gasto que hoy tiene ese número difiere en al menos 2 de los 3
//     datos, es otro gasto. El flujo viejo se SEPARA (no se borra): se anota en
//     GD_FacturaFlujo_Desvinculado con su número original y su número pasa a -IdFlujo, que ICG
//     nunca usa. El gasto nuevo arranca limpio en Pendiente Analista. Un solo dato distinto
//     (corrigieron la fecha o el N° de factura del proveedor en ICG) no alcanza.
// Si en el .env SEGUIMIENTO_ICG_HUELLA=simular, solo se listan en el log, sin separar nada.

const TANDA = 500;      // claves por consulta (3 parámetros c/u; SQL Server acepta 2100)
const DIAS_FECHA = 3;   // diferencia de fecha que cuenta como "otra fecha"

const clave = (serie, numero, n) => `${String(serie).trim()}|${numero}|${String(n).trim()}`;
const normFactura = (s) => String(s == null ? '' : s).replace(/\s+/g, '').toUpperCase();
const modo = () => (String(process.env.SEGUIMIENTO_ICG_HUELLA || '').trim().toLowerCase() === 'simular' ? 'simular' : 'aplicar');

// Qué datos de la huella cambiaron (lista vacía = mismo gasto).
function diferencias(flujo, icg) {
  const d = [];
  if (flujo.IcgCodProveedor != null && icg.CODPROVEEDOR != null && Number(flujo.IcgCodProveedor) !== Number(icg.CODPROVEEDOR)) d.push('proveedor');
  if (flujo.IcgSuFactura != null && normFactura(flujo.IcgSuFactura) !== normFactura(icg.SUFACTURA)) d.push('factura del proveedor');
  if (flujo.IcgFecha && icg.Fecha && Math.abs(Date.parse(flujo.IcgFecha) - Date.parse(icg.Fecha)) > DIAS_FECHA * 86400000) d.push('fecha');
  return d;
}

async function datosTanda(pool, filas) {
  const rq = pool.request();
  const valores = filas.map((f, i) => {
    rq.input(`s${i}`, sql.NVarChar, String(f.NumSerie).trim()).input(`f${i}`, sql.Int, f.NumFactura).input(`n${i}`, sql.NVarChar, String(f.N).trim());
    return `(@s${i}, @f${i}, @n${i})`;
  }).join(',');
  const r = await rq.query(`
    WITH K(SERIE, NUMERO, N) AS (SELECT * FROM (VALUES ${valores}) v(a, b, c))
    SELECT f.NUMSERIE, f.NUMFACTURA, f.N, CONVERT(char(10), f.FECHA, 23) AS Fecha, f.CODPROVEEDOR,
      LTRIM(RTRIM(f.SUFACTURA)) AS SUFACTURA
    FROM K JOIN FACTURASCOMPRA f
      ON f.NUMSERIE COLLATE DATABASE_DEFAULT = K.SERIE COLLATE DATABASE_DEFAULT
     AND f.NUMFACTURA = K.NUMERO AND f.N COLLATE DATABASE_DEFAULT = K.N COLLATE DATABASE_DEFAULT`);
  return r.recordset;
}

async function guardarHuellas(app, nuevas) {
  for (let i = 0; i < nuevas.length; i += 400) {
    const parte = nuevas.slice(i, i + 400);
    const rq = app.request();
    const valores = parte.map((h, j) => {
      rq.input(`i${j}`, sql.Int, h.idFlujo).input(`f${j}`, sql.VarChar(10), h.fecha)
        .input(`p${j}`, sql.Int, h.codProveedor).input(`s${j}`, sql.NVarChar(100), h.suFactura ? String(h.suFactura).slice(0, 100) : null);
      return `(@i${j}, @f${j}, @p${j}, @s${j})`;
    }).join(',');
    await rq.query(`
      UPDATE ff SET IcgFecha = CONVERT(date, v.F, 23), IcgCodProveedor = v.P, IcgSuFactura = v.S
      FROM dbo.GD_FacturaFlujo ff JOIN (VALUES ${valores}) v(I, F, P, S) ON v.I = ff.IdFlujo
      WHERE ff.IcgFecha IS NULL AND ff.IcgCodProveedor IS NULL AND ff.IcgSuFactura IS NULL`);
  }
}

// Separa un flujo cuyo número ICG ya usa para otro gasto. Solo si el número no cambió mientras tanto.
async function desvincular(app, c) {
  const r = await app.request()
    .input('id', sql.Int, c.idFlujo).input('num', sql.Int, c.numFactura)
    .input('motivo', sql.NVarChar(300), c.motivo.slice(0, 300))
    .query(`
      SET NOCOUNT ON; SET XACT_ABORT ON;
      BEGIN TRAN;
      INSERT INTO dbo.GD_FacturaFlujo_Desvinculado (IdFlujo, CodTienda, NumSerie, NumFacturaOriginal, N, Estado, FlujoCreado, Motivo)
      SELECT IdFlujo, CodTienda, NumSerie, NumFactura, N, Estado, FechaCreacion, @motivo
      FROM dbo.GD_FacturaFlujo
      WHERE IdFlujo = @id AND NumFactura = @num
        AND NOT EXISTS (SELECT 1 FROM dbo.GD_FacturaFlujo_Desvinculado d WHERE d.IdFlujo = @id);
      UPDATE dbo.GD_FacturaFlujo SET NumFactura = -IdFlujo WHERE IdFlujo = @id AND NumFactura = @num;
      SELECT @@ROWCOUNT AS n;
      COMMIT TRAN;`);
  return r.recordset[0].n > 0;
}

const fechaTxt = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');

// Una revisión completa. Devuelve { huellasNuevas, cruzados: [...], separados, errores }.
async function revisar() {
  const app = await getPool();
  const ok = await app.request().query(`SELECT COL_LENGTH('dbo.GD_FacturaFlujo', 'IcgFecha') AS c,
    OBJECT_ID('dbo.GD_FacturaFlujo_Desvinculado', 'U') AS t`);
  if (ok.recordset[0].c == null || ok.recordset[0].t == null) {
    return { pendienteBd: true, huellasNuevas: 0, cruzados: [], separados: 0, errores: [] };
  }
  const fl = await app.request().query(`
    SELECT IdFlujo, CodTienda, NumSerie, NumFactura, N, Estado,
      CONVERT(char(10), IcgFecha, 23) AS IcgFecha, IcgCodProveedor, IcgSuFactura
    FROM dbo.GD_FacturaFlujo WHERE NumFactura > 0`);

  // Agrupar por BD de marca (varias tiendas comparten BD).
  const porBd = new Map();
  const errores = [];
  const infos = new Map();
  for (const x of fl.recordset) {
    if (!infos.has(x.CodTienda)) {
      let info;
      try { info = await resolverTienda(x.CodTienda); } catch (e) { info = { error: true, mensaje: e.message }; }
      infos.set(x.CodTienda, info);
      if (info.error) {
        const bd = info.dbName || `tienda ${x.CodTienda}`;
        if (!errores.some((e) => e.bd === bd)) errores.push({ bd, mensaje: info.mensaje });
      }
    }
    const info = infos.get(x.CodTienda);
    if (info.error) continue;
    const bk = `${info.host}|${info.dbName}`;
    if (!porBd.has(bk)) porBd.set(bk, { info, filas: [] });
    porBd.get(bk).filas.push(x);
  }

  const nuevas = [];
  const cruzados = [];
  for (const g of porBd.values()) {
    try {
      const porClave = new Map();
      for (const x of g.filas) {
        const k = clave(x.NumSerie, x.NumFactura, x.N);
        if (!porClave.has(k)) porClave.set(k, []);
        porClave.get(k).push(x);
      }
      const claves = [...porClave.values()].map((v) => v[0]);
      for (let i = 0; i < claves.length; i += TANDA) {
        for (const icg of await datosTanda(g.info.pool, claves.slice(i, i + TANDA))) {
          for (const x of porClave.get(clave(icg.NUMSERIE, icg.NUMFACTURA, icg.N)) || []) {
            const sinHuella = x.IcgFecha == null && x.IcgCodProveedor == null && x.IcgSuFactura == null;
            if (sinHuella) {
              nuevas.push({ idFlujo: x.IdFlujo, fecha: icg.Fecha, codProveedor: icg.CODPROVEEDOR, suFactura: icg.SUFACTURA });
              continue;
            }
            const d = diferencias(x, icg);
            if (d.length >= 2) {
              cruzados.push({
                idFlujo: x.IdFlujo, codTienda: x.CodTienda, numserie: String(x.NumSerie).trim(), numFactura: x.NumFactura,
                n: String(x.N).trim(), estado: x.Estado, cambios: d,
                motivo: `ICG volvió a usar el número para otro gasto (cambió: ${d.join(', ')}). `
                  + `Antes: ${fechaTxt(x.IcgFecha)} · prov. ${x.IcgCodProveedor ?? '—'} · fact. ${x.IcgSuFactura || '—'}. `
                  + `Ahora: ${fechaTxt(icg.Fecha)} · prov. ${icg.CODPROVEEDOR ?? '—'} · fact. ${icg.SUFACTURA || '—'}.`,
              });
            }
          }
        }
      }
    } catch (e) {
      errores.push({ bd: g.info.dbName, mensaje: e.message });
    }
  }

  if (nuevas.length) await guardarHuellas(app, nuevas);
  let separados = 0;
  if (modo() === 'aplicar') {
    for (const c of cruzados) {
      try {
        if (await desvincular(app, c)) {
          separados++;
          console.log(`[huella ICG] Flujo ${c.idFlujo} separado: tienda ${c.codTienda} ${c.numserie}-${c.numFactura}/${c.n} (${c.estado}). ${c.motivo}`);
        }
      } catch (e) { errores.push({ bd: `flujo ${c.idFlujo}`, mensaje: e.message }); }
    }
  } else {
    for (const c of cruzados) console.log(`[huella ICG] (simulación) separaría el flujo ${c.idFlujo}: tienda ${c.codTienda} ${c.numserie}-${c.numFactura}/${c.n}. ${c.motivo}`);
  }
  return { huellasNuevas: nuevas.length, cruzados, separados, errores, modo: modo() };
}

module.exports = { revisar, diferencias, modo };
