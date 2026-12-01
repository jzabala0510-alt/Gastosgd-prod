<template>
  <section class="page">
    <div v-if="popTipoGasto" class="zona-overlay" @click="popTipoGasto = false"></div>
    <div class="page__head">
      <div>
        <h1 class="page__title">Reportería</h1>
        <p class="page__hint">Elige el tipo de reporte, la zona/tienda y el rango (por fecha de solicitud). Se muestran en pantalla y puedes exportarlos a Excel.</p>
      </div>
    </div>

    <div v-if="!tiposPermitidos.length" class="empty card">
      No tienes reportes asignados. Pídele a un administrador que te los habilite en Admin → Usuarios.
    </div>
    <template v-else>
    <div class="card filtros">
      <div class="field" :class="{ 'field--active': tipo !== tiposPermitidos[0] }">
        <label>Tipo de reporte</label>
        <select v-model="tipo">
          <option v-for="k in tiposPermitidos" :key="k" :value="k">{{ TIPOS[k].label }}</option>
        </select>
      </div>
      <div class="field" :class="{ 'field--active': zona }">
        <label>Zona</label>
        <select v-model="zona" @change="onZona">
          <option value="">Selecciona zona…</option>
          <option value="TODAS">Todas las zonas</option>
          <option v-for="z in zonas" :key="z.Zona" :value="z.Zona">{{ z.Zona }} ({{ z.Tiendas }})</option>
        </select>
      </div>
      <div class="field" :class="{ 'field--active': codTienda }">
        <label>Tienda (opcional)</label>
        <select v-model="codTienda" :disabled="!zona || zona === 'TODAS'">
          <option value="">Todas las de la zona</option>
          <option v-for="t in tiendas" :key="t.CodTienda" :value="t.CodTienda">{{ t.Tienda }}<template v-if="t.Marca"> — {{ t.Marca }}</template></option>
        </select>
      </div>
      <template v-if="esSaldos">
        <div class="field" :class="{ 'field--active': fechaSaldos }"><label>Fecha</label><input type="date" v-model="fechaSaldos" /></div>
      </template>
      <template v-else-if="esSolicitud">
        <div class="field" :class="{ 'field--active': solDesde }"><label>Desde</label><input type="date" v-model="solDesde" :max="solHasta || undefined" /></div>
        <div class="field" :class="{ 'field--active': solHasta }"><label>Hasta</label><input type="date" v-model="solHasta" :min="solDesde || undefined" /></div>
        <div class="field" :class="{ 'field--active': estado }">
          <label>Estado (opcional)</label>
          <select v-model="estado">
            <option value="">Todos</option>
            <option v-for="e in ESTADOS_PENDIENTES_FRONT" :key="e" :value="e">{{ estLabel(e) }}</option>
          </select>
        </div>
      </template>
      <template v-else>
        <div class="field" :class="{ 'field--active': desde }"><label>Desde</label><input type="date" v-model="desde" /></div>
        <div class="field" :class="{ 'field--active': hasta }"><label>Hasta</label><input type="date" v-model="hasta" /></div>
      </template>
      <button class="btn btn--primary" :disabled="!zona || loading" @click="generar">{{ loading ? 'Generando…' : 'Generar' }}</button>
    </div>

    <div v-if="loading" class="cargando">
      <span class="spinner"></span>
      <div class="cargando__text">
        <b>Generando reporte…</b>
        <span>Por favor espere, esto puede tardar unos segundos.</span>
      </div>
    </div>
    <p v-else-if="error" class="soporte-aviso">⚠ No se pudo generar el reporte: {{ error }}</p>
    <template v-else-if="rep">
      <p v-if="desactualizado" class="soporte-aviso">Cambiaste los filtros de arriba: presiona <b>Generar</b> para actualizar el reporte.</p>
      <div v-if="rep.advertencias && rep.advertencias.length" class="soporte-aviso">
        ⚠ Algunas marcas no se pudieron consultar y sus gastos no aparecen en este reporte:
        <ul class="advertencias">
          <li v-for="(a, i) in rep.advertencias" :key="i"><b>{{ a.bd }}</b>: {{ a.mensaje }}</li>
        </ul>
      </div>
      <template v-if="repKind === 'saldos'">
        <div class="fondos__resumen">
          <span>Tiendas: <b>{{ rep.totales.count }}</b></span>
          <span>Total saldo: <b>{{ money(rep.totales.totalSaldo) }} Bs</b></span>
          <button class="btn btn--sm" :disabled="!rep.rows.length" @click="exportar" style="margin-left:auto">⬇ Exportar a Excel</button>
        </div>
        <div class="table-wrap" v-if="rep.rows.length"><table class="grid">
          <thead><tr>
            <th>Zona</th><th>Tienda</th><th>Marca</th>
            <th v-for="b in rep.bancos" :key="b.IdBanco" class="r">{{ b.Nombre }}</th>
            <th class="r">Ajuste</th><th class="r">Total (Bs)</th>
          </tr></thead>
          <tbody>
            <tr v-for="(f, i) in rep.rows" :key="i">
              <td>{{ f.zona || '—' }}</td><td>{{ f.tienda || '—' }}</td><td>{{ f.marca || '—' }}</td>
              <td v-for="b in rep.bancos" :key="b.IdBanco" class="r">{{ money(f.bancos[b.IdBanco]) }}</td>
              <td class="r">{{ money(f.ajuste) }}</td>
              <td class="r"><b>{{ money(f.saldo) }}</b></td>
            </tr>
          </tbody>
        </table></div>
        <div v-else class="empty card">Sin saldos para los filtros.</div>
      </template>
      <template v-else>
        <div class="card filtros" v-if="tiposGastoDisponibles.length > 1 || pagadoresDisponibles.length > 1">
          <div class="field" v-if="pagadoresDisponibles.length > 1" :class="{ 'field--active': filtroPagador }">
            <label>Se paga por</label>
            <select v-model="filtroPagador">
              <option value="">Todos</option>
              <option v-for="p in pagadoresDisponibles" :key="p" :value="p">{{ p }}</option>
            </select>
          </div>
          <div class="field" v-if="repTipo === 'pagador'" :class="{ 'field--active': filtroComprobante }">
            <label>Comprobante</label>
            <select v-model="filtroComprobante">
              <option value="">Todos</option>
              <option value="no">Sin comprobante</option>
              <option value="si">Con comprobante</option>
            </select>
          </div>
          <div class="field" v-if="tiposGastoDisponibles.length > 1">
            <label>Tipo de gasto</label>
            <div class="zona-cell">
              <button type="button" class="zona-cell__btn" :class="{ on: filtrosTipoGasto.length }"
                @click="popTipoGasto = !popTipoGasto">
                <span>{{ filtrosTipoGasto.length ? filtrosTipoGasto.join(', ') : 'Todos' }}</span>
                <span class="zona-cell__caret">▾</span>
              </button>
              <div v-if="popTipoGasto" class="zona-pop">
                <label class="zona-opt">
                  <input type="checkbox" :checked="!filtrosTipoGasto.length" @change="onTodosTiposGasto" />
                  <b>Todos</b>
                </label>
                <div class="zona-pop__sep"></div>
                <label v-for="t in tiposGastoDisponibles" :key="t" class="zona-opt">
                  <input type="checkbox" :checked="filtrosTipoGasto.includes(t)" @change="toggleTipoGasto(t, $event.target.checked)" />
                  {{ t }}
                </label>
              </div>
            </div>
          </div>
        </div>
        <div class="fondos__resumen">
          <span>Facturas: <b>{{ resumenVisible.count }}</b></span>
          <span>Total: <b>{{ money(resumenVisible.totalVes) }} Bs</b></span>
          <span v-for="(n, e) in resumenVisible.porEstado" :key="e" class="badge" :class="estClass(e)">{{ estLabel(e) }}: {{ n }}</span>
          <button class="btn btn--sm" :disabled="!filasVisibles.length" @click="exportar" style="margin-left:auto">⬇ Exportar a Excel</button>
        </div>
        <div class="table-wrap" v-if="filasVisibles.length"><table class="grid">
          <thead><tr><th>Zona</th><th>Tienda</th><th>Marca</th><th>Factura</th><th>Fecha</th><th>Proveedor</th><th v-if="conRif">RIF</th><th>Tipo de gasto</th><th class="r">Total (Bs)</th><th class="r">Pendiente (Bs)</th><th>Estado</th><th>Se paga por</th><th v-if="repTipo === 'pagador'">Comprobante</th></tr></thead>
          <tbody>
            <tr v-for="(f, i) in filasVisibles" :key="i">
              <td>{{ f.zona || '—' }}</td><td>{{ f.tienda || '—' }}</td><td>{{ f.marca || '—' }}</td>
              <td><code>{{ f.numserie }}-{{ f.numfactura }}</code></td>
              <td>{{ fecha(f.fecha) }}</td><td>{{ f.proveedor || '—' }}</td><td v-if="conRif" style="white-space:nowrap">{{ f.rifProveedor || '—' }}</td><td>{{ f.tipoGasto || '—' }}</td>
              <td class="r">{{ money(f.totalVes) }}</td><td class="r">{{ money(f.pendienteVes) }}</td>
              <td><span class="badge" :class="estClass(f.estado)">{{ estLabel(f.estado) }}</span></td>
              <td>{{ f.pagadoPor ? f.pagadoPor.nombre : '—' }}</td>
              <td v-if="repTipo === 'pagador'"><span class="badge" :class="f.conComprobante ? 'badge--green' : 'badge--amber'">{{ f.conComprobante ? 'Cargado' : 'Falta' }}</span></td>
            </tr>
          </tbody>
        </table></div>
        <div v-else class="empty card">Sin resultados para los filtros aplicados.</div>
      </template>
    </template>
    <p v-else class="page__hint">Selecciona el tipo de reporte y la zona, y presiona Generar.</p>
    </template>
  </section>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { descargarExcel } from '../utils/excel';
import { getZonas, getTiendas } from '../api/facturas';
import { getReporte, getSaldos } from '../api/reportes';
import { ESTADO_LABEL, ESTADO_CLASS } from '../utils/estados';
import { money, fecha, hoyVE } from '../utils/format';
import { useAuthStore } from '../stores/auth';
import { REPORTES_INFO } from '../utils/roles';

// Mismo orden/valores que ESTADOS_PENDIENTES en reportes.service.js — opciones
// del filtro opcional de Estado en "Gastos (Fecha de solicitud)".
const ESTADOS_PENDIENTES_FRONT = ['PENDIENTE_ANALISTA', 'PENDIENTE_TESORERIA', 'PENDIENTE_AUDITORIA', 'PENDIENTE_PAGO', 'PAGO_EN_REVISION', 'DEVUELTO'];

// Solo lo que cambia en pantalla por tipo; el nombre de cada reporte sale de
// REPORTES_INFO y los filtros que lo definen los arma el servidor (catalogoReportes.js).
const UI_TIPO = { pendientes_solicitud: { solicitud: true }, saldos: { saldos: true } };
const TIPOS = Object.fromEntries(REPORTES_INFO.map((r) => [r.tipo, { label: r.label, ...UI_TIPO[r.tipo] }]));

const auth = useAuthStore();
const tiposPermitidos = computed(() => {
  const permitidos = auth.reportesPermitidos;
  return REPORTES_INFO.map((r) => r.tipo).filter((k) => !permitidos || permitidos.includes(k));
});

const zonas = ref([]);
const tiendas = ref([]);
const tipo = ref(tiposPermitidos.value[0] || 'gastos');
const zona = ref('');
const codTienda = ref('');
const estado = ref('');
const filtrosTipoGasto = ref([]); // [] = todos; selección múltiple vía checkbox-popover (ver popTipoGasto)
const filtroPagador = ref('');     // "Se paga por" (nombre de la empresa), al instante sobre lo traído
const filtroComprobante = ref(''); // reporte "Por dónde se paga": '' | 'si' | 'no'
const popTipoGasto = ref(false);
const desde = ref('');
const hasta = ref('');
const fechaSaldos = ref(hoyVE());
const solDesde = ref(hoyVE()); // "Gastos (Fecha de solicitud)": por defecto, lo solicitado hoy
const solHasta = ref(hoyVE());
const rep = ref(null);
const repKind = ref('gastos');
const repTipo = ref(''); // tipo del reporte en pantalla (el selector puede haber cambiado después)
const generadoCon = ref(''); // filtros de arriba con los que se generó lo que está en pantalla
const loading = ref(false);
const error = ref('');

const esSaldos = computed(() => !!TIPOS[tipo.value].saldos);
const esSolicitud = computed(() => !!TIPOS[tipo.value].solicitud);
// RIF del proveedor (PROVEEDORES.CIF en ICG): en el reporte por fecha de solicitud.
const conRif = computed(() => repTipo.value === 'pendientes_solicitud');
// Los filtros de arriba se aplican al presionar Generar; si se cambian después, se avisa
// en vez de dejar en pantalla un reporte que ya no corresponde a lo que se ve elegido.
const filtrosArriba = computed(() => JSON.stringify([tipo.value, zona.value, codTienda.value, desde.value, hasta.value, solDesde.value, solHasta.value, fechaSaldos.value]));
const desactualizado = computed(() => !!rep.value && generadoCon.value !== filtrosArriba.value);
const estLabel = (e) => ESTADO_LABEL[e] || e;
const estClass = (e) => ESTADO_CLASS[e] || 'badge--gray';

// Estado (en "Fecha de solicitud") y Tipo de gasto se filtran al instante sobre lo ya
// traído, sin volver a golpear el servidor: antes Estado se mandaba al servidor y, si se
// cambiaba después de generar, la tabla seguía mostrando todos los estados.
// Tipo de gasto no tiene catálogo fijo -- sale del propio ERP y varía por marca --, así
// que sus opciones se toman del reporte actual. Selección múltiple (checkbox-popover,
// "Todos" = limpiar), mismo patrón que Marca/Tienda en Tesorería (SelectorZMT.vue).
const tiposGastoDisponibles = computed(() => {
  if (repKind.value !== 'gastos' || !rep.value) return [];
  return [...new Set(rep.value.rows.map((r) => r.tipoGasto || 'SIN ESPECIFICAR'))].sort();
});
const pagadoresDisponibles = computed(() => {
  if (repKind.value !== 'gastos' || !rep.value) return [];
  return [...new Set(rep.value.rows.map((r) => (r.pagadoPor ? r.pagadoPor.nombre : null)).filter(Boolean))].sort();
});
const filasVisibles = computed(() => {
  if (repKind.value !== 'gastos' || !rep.value) return rep.value ? rep.value.rows : [];
  let rows = rep.value.rows;
  if (filtroPagador.value) rows = rows.filter((f) => f.pagadoPor && f.pagadoPor.nombre === filtroPagador.value);
  if (repTipo.value === 'pagador' && filtroComprobante.value) rows = rows.filter((f) => f.conComprobante === (filtroComprobante.value === 'si'));
  if (repTipo.value === 'pendientes_solicitud' && estado.value) rows = rows.filter((f) => f.estado === estado.value);
  if (filtrosTipoGasto.value.length) rows = rows.filter((f) => filtrosTipoGasto.value.includes(f.tipoGasto || 'SIN ESPECIFICAR'));
  return rows;
});
function toggleTipoGasto(t, checked) {
  const set = new Set(filtrosTipoGasto.value);
  if (checked) set.add(t); else set.delete(t);
  filtrosTipoGasto.value = [...set];
}
function onTodosTiposGasto() { filtrosTipoGasto.value = []; }
const resumenVisible = computed(() => {
  const rows = filasVisibles.value;
  const porEstado = {};
  let totalVes = 0;
  for (const r of rows) { totalVes += Number(r.totalVes) || 0; porEstado[r.estado] = (porEstado[r.estado] || 0) + 1; }
  return { count: rows.length, totalVes, porEstado };
});

async function onZona() {
  codTienda.value = '';
  tiendas.value = (zona.value && zona.value !== 'TODAS') ? await getTiendas(zona.value) : [];
}

async function generar() {
  if (!zona.value) return;
  if (esSolicitud.value && solDesde.value && solHasta.value && solDesde.value > solHasta.value) {
    rep.value = null;
    error.value = 'La fecha Desde no puede ser posterior a Hasta.';
    return;
  }
  filtrosTipoGasto.value = [];
  filtroPagador.value = '';
  filtroComprobante.value = '';
  popTipoGasto.value = false;
  // Sin esto, un fallo dejaba en pantalla el reporte anterior (de otra zona) como si fuera el nuevo.
  rep.value = null;
  error.value = '';
  loading.value = true;
  generadoCon.value = filtrosArriba.value;
  repTipo.value = tipo.value;
  try {
    if (esSaldos.value) {
      const params = {};
      if (zona.value !== 'TODAS') params.zona = zona.value;
      if (codTienda.value) params.codTienda = codTienda.value;
      params.fecha = fechaSaldos.value;
      rep.value = await getSaldos(params);
      repKind.value = 'saldos';
    } else {
      // El servidor arma los filtros de cada reporte a partir del tipo y valida el permiso.
      const params = { tipo: tipo.value };
      if (zona.value !== 'TODAS') params.zona = zona.value;
      if (codTienda.value) params.codTienda = codTienda.value;
      if (esSolicitud.value) {
        // Sin Estado: se trae todo lo pendiente del rango y el Estado se filtra en pantalla.
        if (solDesde.value) params.desde = solDesde.value;
        if (solHasta.value) params.hasta = solHasta.value;
      } else {
        if (desde.value) params.desde = desde.value;
        if (hasta.value) params.hasta = hasta.value;
      }
      rep.value = await getReporte(params);
      repKind.value = 'gastos';
    }
  } catch (e) {
    error.value = e.response?.data?.error || e.message || 'Error desconocido.';
  } finally { loading.value = false; }
}

async function exportar() {
  if (!rep.value || !rep.value.rows.length) return;
  const titulo = TIPOS[repTipo.value || tipo.value].label;
  const nombreTienda = codTienda.value ? (tiendas.value.find((t) => String(t.CodTienda) === String(codTienda.value)) || {}).Tienda : '';
  const lugar = zona.value === 'TODAS' ? 'Todas las zonas' : `Zona: ${zona.value}${nombreTienda ? ` · Tienda: ${nombreTienda}` : ''}`;
  let hoja;
  if (repKind.value === 'saldos') {
    const filas = rep.value.rows.map((f) => {
      const fila = { zona: f.zona, tienda: f.tienda, marca: f.marca, ajuste: Number(f.ajuste) || 0, total: Number(f.saldo) || 0 };
      for (const b of rep.value.bancos) fila[`b${b.IdBanco}`] = Number(f.bancos[b.IdBanco]) || 0;
      return fila;
    });
    const tot = { zona: 'TOTAL', _tipo: 'total', ajuste: 0, total: 0 };
    for (const f of filas) {
      tot.ajuste += f.ajuste; tot.total += f.total;
      for (const b of rep.value.bancos) tot[`b${b.IdBanco}`] = (tot[`b${b.IdBanco}`] || 0) + f[`b${b.IdBanco}`];
    }
    hoja = {
      nombre: 'Saldos', titulo, subtitulo: [`${lugar} · Fecha: ${fecha(fechaSaldos.value)}`, GENERADO_TXT()], filtro: true,
      columnas: [
        { titulo: 'Zona', clave: 'zona', ancho: 16 }, { titulo: 'Tienda', clave: 'tienda', ancho: 34, ajustar: true }, { titulo: 'Marca', clave: 'marca', ancho: 16 },
        ...rep.value.bancos.map((b) => ({ titulo: b.Nombre, clave: `b${b.IdBanco}`, ancho: 15, tipo: 'monto' })),
        { titulo: 'Ajuste', clave: 'ajuste', ancho: 15, tipo: 'monto' }, { titulo: 'Total (Bs)', clave: 'total', ancho: 17, tipo: 'monto' },
      ],
      filas: [...filas, tot], estiloFila: (f) => f._tipo || null,
    };
  } else {
    const conComprobante = repTipo.value === 'pagador';
    const filas = filasVisibles.value.map((f) => ({
      zona: f.zona, tienda: f.tienda, marca: f.marca, factura: `${f.numserie}-${f.numfactura}`, fecha: fecha(f.fecha),
      proveedor: f.proveedor, rif: f.rifProveedor || '', tipoGasto: f.tipoGasto, total: Number(f.totalVes) || 0, pendiente: Number(f.pendienteVes) || 0,
      estado: estLabel(f.estado), pagador: f.pagadoPor ? f.pagadoPor.nombre : '', comprobante: f.conComprobante ? 'Cargado' : 'Falta',
    }));
    const rango = esSolicitud.value || repTipo.value === 'pendientes_solicitud'
      ? `F. solicitud: ${solDesde.value ? fecha(solDesde.value) : '…'} al ${solHasta.value ? fecha(solHasta.value) : '…'}`
      : (desde.value || hasta.value ? `Desde ${desde.value ? fecha(desde.value) : '…'} hasta ${hasta.value ? fecha(hasta.value) : '…'}` : 'Sin rango de fechas');
    const extra = [filtroPagador.value && `Se paga por: ${filtroPagador.value}`, filtrosTipoGasto.value.length && `Tipo de gasto: ${filtrosTipoGasto.value.join(', ')}`,
      repTipo.value === 'pendientes_solicitud' && estado.value && `Estado: ${estLabel(estado.value)}`,
      conComprobante && filtroComprobante.value && `Comprobante: ${filtroComprobante.value === 'si' ? 'cargado' : 'falta'}`].filter(Boolean).join(' · ');
    hoja = {
      nombre: 'Reporte', titulo, subtitulo: [`${lugar} · ${rango}`, ...(extra ? [`Filtros: ${extra}`] : []), GENERADO_TXT()], filtro: true,
      columnas: [
        { titulo: 'Zona', clave: 'zona', ancho: 14 }, { titulo: 'Tienda', clave: 'tienda', ancho: 30, ajustar: true }, { titulo: 'Marca', clave: 'marca', ancho: 14 },
        { titulo: 'Factura', clave: 'factura', ancho: 14 }, { titulo: 'Fecha', clave: 'fecha', ancho: 12 },
        { titulo: 'Proveedor', clave: 'proveedor', ancho: 32, ajustar: true },
        ...(conRif.value ? [{ titulo: 'RIF', clave: 'rif', ancho: 14 }] : []),
        { titulo: 'Tipo de gasto', clave: 'tipoGasto', ancho: 20, ajustar: true },
        { titulo: 'Total (Bs)', clave: 'total', ancho: 16, tipo: 'monto' }, { titulo: 'Pendiente (Bs)', clave: 'pendiente', ancho: 16, tipo: 'monto' },
        { titulo: 'Estado', clave: 'estado', ancho: 20 }, { titulo: 'Se paga por', clave: 'pagador', ancho: 28, ajustar: true },
        ...(conComprobante ? [{ titulo: 'Comprobante', clave: 'comprobante', ancho: 14 }] : []),
      ],
      filas: [...filas, { zona: `TOTAL (${filas.length} facturas)`, _tipo: 'total', total: filas.reduce((a, f) => a + f.total, 0), pendiente: filas.reduce((a, f) => a + f.pendiente, 0) }],
      estiloFila: (f) => f._tipo || null,
    };
  }
  await descargarExcel(`reporte_${repTipo.value || tipo.value}_${hoyVE()}.xlsx`, [hoja]);
}
const GENERADO_TXT = () => `Generado el ${new Date().toLocaleString('es-VE', { timeZone: 'America/Caracas', dateStyle: 'short', timeStyle: 'short' })}`;

onMounted(async () => { zonas.value = await getZonas(); });
</script>

<style scoped>
/* Selector múltiple de Tipo de gasto — mismo patrón que el de Marca/Tienda en
   Tesorería (SelectorZMT.vue), duplicado aquí a propósito: son estilos scoped,
   sin colisión entre componentes. */
.zona-cell { position: relative; display: inline-block; width: 100%; }
.zona-cell__btn {
  display: inline-flex; align-items: center; gap: 8px; width: 100%;
  padding: 10px 12px; border: 1px solid var(--border); border-radius: 7px;
  background: #fff; font: inherit; font-size: 14px; cursor: pointer; color: #6b7280;
}
.zona-cell__btn.on { border-color: var(--accent); color: #4f6f17; font-weight: 600; }
.zona-cell__btn span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.zona-cell__caret { flex-shrink: 0; font-size: 10px; }
.zona-pop {
  position: absolute; z-index: 40; top: calc(100% + 4px); left: 0; min-width: 220px; max-height: 280px;
  overflow-y: auto; background: #fff; border: 1px solid var(--border); border-radius: 10px;
  box-shadow: 0 10px 30px rgba(0,0,0,.14); padding: 6px;
}
.zona-opt { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 6px; font-size: 13px; cursor: pointer; white-space: nowrap; }
.zona-opt:hover { background: #f9fafb; }
.zona-opt input { margin: 0; cursor: pointer; }
.zona-pop__sep { height: 1px; background: #eef0f2; margin: 4px 2px; }
.zona-overlay { position: fixed; inset: 0; z-index: 30; }
.advertencias { margin: 6px 0 0; padding-left: 20px; }
.advertencias li { overflow-wrap: anywhere; }
</style>
