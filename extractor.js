/**
 * Descarga la sala de dengue solo si cambió (ETag / Last-Modified),
 * la convierte a JSON y guarda los archivos en ./data
 *
 * Uso de una sola vez (cron, GitHub Actions):   node extractor.js
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseSalaDengue, resumir } = require('./parser');

const URL_FUENTE = 'https://app7.dge.gob.pe/maps2/sala_diaria_dengue.html';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const ESTADO = path.join(DATA_DIR, 'estado.json');

const leerJSON = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } };
const escribirJSON = (f, obj) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, f); // escritura atómica: nadie lee un archivo a medias
};

async function actualizar({ forzar = false } = {}) {
  const estado = leerJSON(ESTADO, {});
  const headers = { 'User-Agent': 'Andina-dengue-extractor/1.0 (+https://andina.pe)' };
  if (!forzar && estado.etag) headers['If-None-Match'] = estado.etag;
  if (!forzar && estado.last_modified) headers['If-Modified-Since'] = estado.last_modified;

  const ahora = new Date().toISOString();
  const res = await fetch(URL_FUENTE, { headers });

  if (res.status === 304) {
    escribirJSON(ESTADO, { ...estado, ultima_consulta: ahora, resultado: 'sin cambios (304)' });
    return { cambio: false, motivo: '304' };
  }
  if (!res.ok) throw new Error(`La fuente respondió HTTP ${res.status}`);

  const html = await res.text();
  const datos = parseSalaDengue(html);
  if (!datos.nacional.resumen || !datos.nacional.resumen.casos_totales) {
    throw new Error('No se encontraron los totales: la página pudo cambiar de formato');
  }

  // Huella de los datos (sin la hora de extracción) para detectar cambios reales
  const { extraido_en, ...sinHora } = datos;
  const hash = crypto.createHash('sha256').update(JSON.stringify(sinHora)).digest('hex');
  const nuevoEstado = {
    etag: res.headers.get('etag'),
    last_modified: res.headers.get('last-modified'),
    ultima_consulta: ahora,
    hash,
  };

  // Si no hay estado guardado (p. ej. en GitHub Actions), comparar con el último dengue.json
  let hashPrevio = estado.hash;
  if (!hashPrevio) {
    const previo = leerJSON(path.join(DATA_DIR, 'dengue.json'), null);
    if (previo) {
      const { extraido_en: _a, fuente_actualizada: _b, ...p } = previo;
      hashPrevio = crypto.createHash('sha256').update(JSON.stringify(p)).digest('hex');
    }
  }

  if (hash === hashPrevio) {
    escribirJSON(ESTADO, { ...estado, ...nuevoEstado, resultado: 'HTML cambió pero los datos no' });
    return { cambio: false, motivo: 'mismo hash' };
  }

  datos.fuente_actualizada = nuevoEstado.last_modified;
  escribirJSON(path.join(DATA_DIR, 'dengue.json'), datos);
  escribirJSON(path.join(DATA_DIR, 'dengue-resumen.json'), resumir(datos));
  // Histórico: una copia por fecha de corte (01-12-2026 -> 2026-12-01)
  const f = (datos.corte.fecha || '').split('-').reverse().join('-') || ahora.slice(0, 10);
  escribirJSON(path.join(DATA_DIR, 'historico', `${f}.json`), datos);
  escribirJSON(ESTADO, { ...nuevoEstado, ultima_actualizacion: ahora, corte: datos.corte, resultado: 'datos nuevos' });
  return { cambio: true, corte: datos.corte, total: datos.nacional.resumen.casos_totales };
}

module.exports = { actualizar, resumir, DATA_DIR };

if (require.main === module) {
  actualizar({ forzar: process.argv.includes('--forzar') })
    .then((r) => console.log(new Date().toISOString(), JSON.stringify(r)))
    .catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
}
