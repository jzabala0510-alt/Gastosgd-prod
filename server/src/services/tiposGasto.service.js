const { sql, getPool, getGeneralPool } = require('../config/db');
const { resolverTienda, tiendasExtra } = require('./marca');
const { columnasLibres, expr } = require('./facturasCompra.service');
const { rolesDe } = require('../middleware/auth.middleware');

// Permisos por tipo de gasto: a un usuario se le pueden asignar tipos de gasto (campo libre
// TIPOGASTOS de ICG) y entonces solo ve los gastos de esos tipos en las bandejas, Archivo y
// Reportes. Sin ninguno asignado = ve todos (igual que las zonas). ADMIN ve todo.
// Se leen de la BD en cada petición (cacheado 1 minuto por usuario): un cambio en Admin
// aplica sin volver a iniciar sesión.

const SIN = 'SINESPECIFICAR'; // = normal('SIN ESPECIFICAR'), lo que ponen las consultas cuando viene vacío
// Clave para comparar dos escrituras del mismo tipo. ICG guarda en cada factura el texto tal
// cual se eligió en su momento; aunque luego corrijan la lista del campo libre, las facturas
// viejas conservan la escritura vieja. Por eso se ignoran: mayúsculas, acentos, puntos y
// signos, espacios y plurales ("Gastos Comunes." = "GASTOS COMUNES" = "Gasto común",
// "I.T" = "IT", "Inversion" = "Inversiones", "Viáticos" = "Viaticos").
function singular(p) {
  if (p.length <= 3) return p;
  if (/[LNRDZJ]ES$/.test(p)) return p.slice(0, -2);
  if (p.endsWith('S') && !p.endsWith('SS')) return p.slice(0, -1);
  return p;
}
const normal = (t) => {
  const s = String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  const clave = s.split(/[^A-Z0-9.]+/).map((p) => singular(p.replace(/\./g, ''))).join('');
  return clave || SIN;
};
// Las claves viejas guardadas en GD_UsuarioTipoGasto ("GASTOS COMUNES") se vuelven a pasar
// por normal() al leerlas, así que siguen funcionando sin migrar nada.

// ── Catálogo: los tipos de gasto que existen en ICG (todas las marcas, últimos 2 años) ──
// Se arma al arrancar el servidor y se refresca cada hora en segundo plano: quien lo pide
// recibe la lista que ya hay (aunque tenga más de 1 hora) y nunca espera la revisión de
// todas las BD, salvo la primera vez si todavía no terminó de cargarse.
const VIGENCIA = 60 * 60 * 1000;
let cacheCatalogo = null; // { lista, mapa: clave → nombre oficial, ts }
let cargando = null;
function cargarCatalogo() {
  if (!cargando) cargando = construirCatalogo().finally(() => { cargando = null; });
  return cargando;
}
async function catalogo() {
  if (!cacheCatalogo) return cargarCatalogo();
  if (Date.now() - cacheCatalogo.ts >= VIGENCIA) cargarCatalogo().catch((e) => console.error('[tiposGasto] catálogo:', e.message));
  return cacheCatalogo.lista;
}

// Nombre oficial de un tipo de gasto: el que sale en el catálogo para su clave. Así todas las
// pantallas (bandejas, Archivo, Reportes, detalle, Excel) muestran y filtran una sola
// escritura por tipo, aunque en ICG las facturas viejas tengan otra. Lo que no está en el
// catálogo (p. ej. facturas de hace más de 2 años) y "sin especificar" se dejan como vienen.
async function nombrador() {
  if (!cacheCatalogo) {
    // Recién arrancado: se espera la carga, pero como mucho 15 s; si no, se muestra tal cual.
    await Promise.race([cargarCatalogo().catch(() => {}), new Promise((r) => setTimeout(r, 15000))]);
  } else {
    catalogo().catch(() => {}); // refresca en segundo plano si ya venció
  }
  const mapa = cacheCatalogo ? cacheCatalogo.mapa : null;
  return (t) => {
    if (t == null || !mapa) return t;
    const k = normal(t);
    return k === SIN ? t : (mapa.get(k) || t);
  };
}

async function construirCatalogo() {
  // Una tienda por marca para llegar a cada BD (principal + fuentes GENERAL extra).
  const gen = await getGeneralPool();
  const r = await gen.request().query(`
    SELECT MIN(CODIGO) AS cod FROM EMPRESASCONTABLES
    WHERE ISNULL(LTRIM(RTRIM(DIRECCION)), '') <> '' GROUP BY LTRIM(RTRIM(DIRECCION))`);
  const cods = r.recordset.map((x) => x.cod);
  const vistosMarca = new Set();
  for (const t of await tiendasExtra()) if (!vistosMarca.has(t.Marca)) { vistosMarca.add(t.Marca); cods.push(t.CodTienda); }

  const conteo = new Map(); // clave → { nombres: Map(nombre → n), n }
  const bds = new Set();
  for (const cod of cods) {
    let info;
    try { info = await resolverTienda(cod); } catch { continue; }
    if (info.error) continue;
    const bk = `${info.host}|${info.dbName}`;
    if (bds.has(bk)) continue;
    bds.add(bk);
    try {
      const cols = await columnasLibres(info.pool, bk);
      if (!cols.has('TIPOGASTOS')) continue;
      const q = await info.pool.request().query(`
        SELECT LTRIM(RTRIM(${expr(cols, 'TIPOGASTOS')})) AS Tipo, COUNT(*) AS n, MAX(f.FECHA) AS ult
        FROM FACTURASCOMPRA f
          JOIN FACTURASCOMPRACAMPOSLIBRES cl ON cl.NUMSERIE = f.NUMSERIE AND cl.NUMFACTURA = f.NUMFACTURA AND cl.N = f.N
        WHERE f.TIPODOC IN (12, 20) AND f.FECHA >= DATEADD(year, -2, GETDATE())
        GROUP BY LTRIM(RTRIM(${expr(cols, 'TIPOGASTOS')}))`);
      for (const x of q.recordset) {
        if (!x.Tipo) continue;
        const k = normal(x.Tipo);
        if (!conteo.has(k)) conteo.set(k, { nombres: new Map(), n: 0 });
        const c = conteo.get(k);
        c.n += x.n;
        const ult = x.ult ? new Date(x.ult).getTime() : 0;
        const prev = c.nombres.get(x.Tipo);
        c.nombres.set(x.Tipo, { n: (prev ? prev.n : 0) + x.n, ult: Math.max(prev ? prev.ult : 0, ult) });
      }
    } catch { /* marca sin acceso: se omite */ }
  }
  // Nombre a mostrar: la escritura usada más recientemente (la de la lista ya corregida en
  // ICG), no la más usada (que suele ser la vieja, con más facturas acumuladas).
  const lista = [...conteo.entries()].map(([clave, c]) => ({
    clave, nombre: [...c.nombres.entries()].sort((a, b) => b[1].ult - a[1].ult || b[1].n - a[1].n)[0][0], facturas: c.n,
  }));
  lista.push({ clave: SIN, nombre: 'Sin especificar', facturas: null });
  lista.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  cacheCatalogo = { lista, mapa: new Map(lista.map((t) => [t.clave, t.nombre])), ts: Date.now() };
  return lista;
}

// ── Permisos del usuario ──
const cachePermisos = new Map(); // idUsuario → { set, ts }
async function permitidosDe(user) {
  if (!user || rolesDe(user).includes('ADMIN')) return null;
  const id = Number(user.idUsuario);
  const c = cachePermisos.get(id);
  if (c && Date.now() - c.ts < 60 * 1000) return c.set;
  const app = await getPool();
  const r = await app.request().input('id', sql.Int, id).query('SELECT TipoGasto FROM dbo.GD_UsuarioTipoGasto WHERE IdUsuario = @id');
  const set = r.recordset.length ? new Set(r.recordset.map((x) => normal(x.TipoGasto))) : null;
  cachePermisos.set(id, { set, ts: Date.now() });
  return set;
}
// Función para filtrar: (tipoGasto) → puede verlo. Sin restricción, siempre true.
async function filtroDe(user) {
  const set = await permitidosDe(user);
  return (tipo) => !set || set.has(normal(tipo));
}

async function tiposDeUsuarios() {
  const app = await getPool();
  const r = await app.request().query(`
    SELECT g.CodUsuarioIcg, t.TipoGasto FROM dbo.GD_UsuarioTipoGasto t JOIN dbo.GD_Usuario g ON g.IdUsuario = t.IdUsuario`);
  const m = new Map();
  for (const x of r.recordset) {
    if (!m.has(x.CodUsuarioIcg)) m.set(x.CodUsuarioIcg, []);
    m.get(x.CodUsuarioIcg).push(normal(x.TipoGasto));
  }
  return m;
}

async function asignar(codUsuarioIcg, tipos) {
  const app = await getPool();
  const u = await app.request().input('cod', sql.Int, codUsuarioIcg)
    .query('SELECT IdUsuario FROM dbo.GD_Usuario WHERE CodUsuarioIcg = @cod');
  if (!u.recordset.length) return { error: 'Asigna primero un rol al usuario.' };
  const id = u.recordset[0].IdUsuario;
  const lista = [...new Set(tipos.map(normal))];
  const tx = new sql.Transaction(app);
  await tx.begin();
  try {
    await new sql.Request(tx).input('id', sql.Int, id).query('DELETE FROM dbo.GD_UsuarioTipoGasto WHERE IdUsuario = @id');
    for (const t of lista) {
      await new sql.Request(tx).input('id', sql.Int, id).input('t', sql.NVarChar(100), t.slice(0, 100))
        .query('INSERT INTO dbo.GD_UsuarioTipoGasto (IdUsuario, TipoGasto) VALUES (@id, @t)');
    }
    await tx.commit();
  } catch (e) { await tx.rollback().catch(() => {}); throw e; }
  cachePermisos.delete(id);
  return { ok: true, tiposGasto: lista };
}

module.exports = { catalogo, cargarCatalogo, nombrador, permitidosDe, filtroDe, tiposDeUsuarios, asignar, normal };
