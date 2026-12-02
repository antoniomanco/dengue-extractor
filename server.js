/**
 * Servidor: consulta la fuente cada 10 minutos y expone una API JSON con CORS.
 *
 *   node server.js            (puerto 3000 por defecto; PORT=8080 node server.js)
 *
 * Endpoints:
 *   GET /api/dengue                      todo (nacional, departamentos, DIRIS, tablas)
 *   GET /api/dengue/resumen              versión liviana para el interactivo
 *   GET /api/dengue/nacional             solo el bloque nacional
 *   GET /api/dengue/departamentos/:id    p. ej. /api/dengue/departamentos/piura
 *   GET /api/dengue/diris/:id            p. ej. /api/dengue/diris/diris-lima-norte
 *   GET /api/dengue/estado               última consulta, último cambio, fecha de corte
 *   GET /api/dengue/historico/:fecha     p. ej. /api/dengue/historico/2026-12-01
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { actualizar, DATA_DIR } = require('./extractor');

const PORT = Number(process.env.PORT) || 3000;
const INTERVALO_MIN = Number(process.env.INTERVALO_MIN) || 10;
const ORIGEN_PERMITIDO = process.env.CORS_ORIGIN || '*'; // p. ej. https://andina.pe

let cache = { completo: null, resumen: null };
const recargar = () => {
  try {
    cache.completo = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'dengue.json'), 'utf8'));
    cache.resumen = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'dengue-resumen.json'), 'utf8'));
  } catch { /* aún no hay datos */ }
};

async function ciclo() {
  try {
    const r = await actualizar();
    console.log(new Date().toISOString(), JSON.stringify(r));
    if (r.cambio || !cache.completo) recargar();
  } catch (e) {
    console.error(new Date().toISOString(), 'ERROR:', e.message); // se reintenta en el próximo ciclo
  }
}

function responder(res, code, obj, maxAge = 60) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': ORIGEN_PERMITIDO,
    'Cache-Control': `public, max-age=${maxAge}`,
  });
  res.end(JSON.stringify(obj));
}

const servidor = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/\/+$/, '');
  const d = cache.completo;

  if (req.method === 'OPTIONS') return responder(res, 204, {});
  if (p === '/api/dengue/estado') {
    let e = {}; try { e = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'estado.json'), 'utf8')); } catch {}
    const { etag, hash, ...visible } = e;
    return responder(res, 200, { ...visible, intervalo_minutos: INTERVALO_MIN }, 30);
  }
  if (!d) return responder(res, 503, { error: 'Datos aún no disponibles, intente en un minuto' }, 0);

  if (p === '/api/dengue') return responder(res, 200, d);
  if (p === '/api/dengue/resumen') return responder(res, 200, cache.resumen);
  if (p === '/api/dengue/nacional') return responder(res, 200, { corte: d.corte, ...d.nacional });

  let m;
  if ((m = p.match(/^\/api\/dengue\/departamentos\/([^/]+)$/))) {
    const x = d.departamentos[decodeURIComponent(m[1])];
    return x ? responder(res, 200, { corte: d.corte, ...x }) : responder(res, 404, { error: 'No existe', disponibles: Object.keys(d.departamentos) });
  }
  if ((m = p.match(/^\/api\/dengue\/diris\/([^/]+)$/))) {
    const x = d.diris[m[1]];
    return x ? responder(res, 200, { corte: d.corte, ...x }) : responder(res, 404, { error: 'No existe', disponibles: Object.keys(d.diris) });
  }
  if ((m = p.match(/^\/api\/dengue\/historico\/(\d{4}-\d{2}-\d{2})$/))) {
    const f = path.join(DATA_DIR, 'historico', m[1] + '.json');
    return fs.existsSync(f) ? responder(res, 200, JSON.parse(fs.readFileSync(f, 'utf8')), 86400) : responder(res, 404, { error: 'Sin datos para esa fecha' });
  }
  if (p === '/api/dengue/historico') {
    let fechas = []; try { fechas = fs.readdirSync(path.join(DATA_DIR, 'historico')).map((f) => f.replace('.json', '')).sort(); } catch {}
    return responder(res, 200, { fechas });
  }
  responder(res, 404, { error: 'Ruta no encontrada' });
});

recargar();
ciclo();
setInterval(ciclo, INTERVALO_MIN * 60 * 1000);
servidor.listen(PORT, () => console.log(`API de dengue en http://localhost:${PORT}/api/dengue (consulta cada ${INTERVALO_MIN} min)`));
