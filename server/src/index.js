require('dotenv').config();

// Antes de cargar cualquier otro módulo: si una actualización quedó a medio aplicar
// (el proceso murió entre un renombre y otro), se termina aquí.
{
  const { aplicarPendiente } = require('./utils/actualizacionPendiente');
  try {
    const r = aplicarPendiente();
    if (r) console.log('[updater] actualización pendiente completada al arrancar:', JSON.stringify(r));
  } catch (e) {
    console.error('[updater] no se pudo completar la actualización pendiente:', e.message);
  }
}

const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');

const healthRoutes = require('./routes/health.routes');
const catalogosRoutes = require('./routes/catalogos.routes');
const authRoutes = require('./routes/auth.routes');
const jerarquiaRoutes = require('./routes/jerarquia.routes');
const facturasRoutes = require('./routes/facturas.routes');
const adminRoutes = require('./routes/admin.routes');
const fondosRoutes = require('./routes/fondos.routes');
const reportesRoutes = require('./routes/reportes.routes');
const notificacionesRoutes = require('./routes/notificaciones.routes');
const tiendaAliasRoutes = require('./routes/tiendaAlias.routes');
const importarSaldosRoutes = require('./routes/importarSaldos.routes');
const updaterRoutes = require('./routes/updater.routes');
const auditoriaUsuariosRoutes = require('./routes/auditoriaUsuarios.routes');
const banescoService = require('./services/banesco.service');
const seguimientoIcg = require('./services/seguimientoIcg.service');

const app = express();

app.use(cors());
app.use(express.json());
app.use(morgan('dev'));

// Servido de adjuntos (a traves del proxy /api del frontend)
const UPLOAD_DIR = path.resolve(__dirname, '..', process.env.UPLOAD_DIR || 'uploads');
app.use('/api/uploads', express.static(UPLOAD_DIR));

app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/catalogos', catalogosRoutes);
app.use('/api/jerarquia', jerarquiaRoutes);
app.use('/api/facturas', facturasRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/fondos', fondosRoutes);
app.use('/api/reportes', reportesRoutes);
app.use('/api/notificaciones', notificacionesRoutes);
app.use('/api/admin/alias-tiendas', tiendaAliasRoutes);
app.use('/api/fondos/importar-excel', importarSaldosRoutes);
app.use('/api/updater', updaterRoutes);
app.use('/api/auditoria-usuarios', auditoriaUsuariosRoutes);

// ── Frontend compilado (producción): el backend sirve client/dist ──────
// En desarrollo no existe dist; ahí se usa el dev-server de Vite con su proxy /api.
const CLIENT_DIST = process.env.CLIENT_DIST || path.resolve(__dirname, '..', '..', 'client', 'dist');
if (fs.existsSync(CLIENT_DIST)) {
  app.use(express.static(CLIENT_DIST));
  // SPA fallback: rutas del cliente (no /api) devuelven index.html
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api')) {
      return res.sendFile(path.join(CLIENT_DIST, 'index.html'));
    }
    next();
  });
  console.log('[server] Frontend servido desde', CLIENT_DIST);
}

// 404 (rutas /api sin coincidencia)
app.use((req, res) => res.status(404).json({ error: 'Recurso no encontrado' }));

// Manejador de errores
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[error]', err.message);
  res.status(err.status || 500).json({ error: err.message || 'Error interno del servidor' });
});

// Diagnóstico temporal: si el proceso muere sin loguear nada (visto en producción
// al usar el actualizador), esto captura la causa — señal de terminación externa
// (antivirus, Task Manager, etc.) o un error no atrapado en algún punto del código.
['SIGTERM', 'SIGINT', 'SIGHUP'].forEach((sig) => {
  process.on(sig, () => { console.error(`[diagnostico] Proceso recibió señal ${sig} — se está cerrando.`); process.exit(0); });
});
process.on('uncaughtException', (err) => { console.error('[diagnostico] uncaughtException:', err); });
process.on('unhandledRejection', (err) => { console.error('[diagnostico] unhandledRejection:', err); });
process.on('exit', (code) => { console.error(`[diagnostico] Proceso saliendo con código ${code}.`); });

const PORT = Number(process.env.PORT || 3101);
app.listen(PORT, () => {
  console.log(`[server] API escuchando en http://localhost:${PORT}`);
  banescoService.iniciarProgramacion();
  seguimientoIcg.iniciar();
  // Catálogo de tipos de gasto precargado: así las bandejas ya muestran el nombre oficial.
  require('./services/tiposGasto.service').cargarCatalogo()
    .catch((e) => console.error('[tiposGasto] No se pudo precargar el catálogo:', e.message));
});
