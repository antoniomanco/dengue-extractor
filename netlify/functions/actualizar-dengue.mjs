// Función programada de Netlify: corre cada 10 minutos, consulta la sala de dengue
// y guarda los datos en Netlify Blobs (almacenamiento incluido en Netlify).
import { getStore } from '@netlify/blobs';
import crypto from 'node:crypto';
import parserMod from '../../parser.js';

const { parseSalaDengue, resumir } = parserMod;
const URL_FUENTE = 'https://app7.dge.gob.pe/maps2/sala_diaria_dengue.html';

export default async () => {
  const store = getStore({ name: 'dengue', consistency: 'strong' });
  const estado = (await store.get('estado', { type: 'json' })) || {};
  const ahora = new Date().toISOString();

  const headers = { 'User-Agent': 'Andina-dengue-extractor/1.0 (+https://andina.pe)' };
  if (estado.etag) headers['If-None-Match'] = estado.etag;
  if (estado.last_modified) headers['If-Modified-Since'] = estado.last_modified;

  try {
    // Límite de Netlify: 30 s por ejecución. Cortamos a los 25 s para registrar el error.
    const res = await fetch(URL_FUENTE, { headers, signal: AbortSignal.timeout(25000) });

    if (res.status === 304) {
      await store.setJSON('estado', { ...estado, ultima_consulta: ahora, resultado: 'sin cambios (304)' });
      return;
    }
    if (!res.ok) throw new Error(`La fuente respondió HTTP ${res.status}`);

    const datos = parseSalaDengue(await res.text());
    if (!datos.nacional.resumen || !datos.nacional.resumen.casos_totales) {
      throw new Error('No se encontraron los totales: la página pudo cambiar de formato');
    }
    const { extraido_en, ...sinHora } = datos;
    const hash = crypto.createHash('sha256').update(JSON.stringify(sinHora)).digest('hex');
    const nuevo = { etag: res.headers.get('etag'), last_modified: res.headers.get('last-modified'), ultima_consulta: ahora, hash };

    if (hash === estado.hash) {
      await store.setJSON('estado', { ...estado, ...nuevo, resultado: 'HTML cambió pero los datos no' });
      return;
    }

    datos.fuente_actualizada = nuevo.last_modified;
    const fecha = (datos.corte.fecha || '').split('-').reverse().join('-') || ahora.slice(0, 10);
    await store.setJSON('dengue', datos);
    await store.setJSON('dengue-resumen', resumir(datos));
    await store.setJSON(`historico/${fecha}`, datos);
    await store.setJSON('estado', { ...nuevo, ultima_actualizacion: ahora, corte: datos.corte, resultado: 'datos nuevos' });
    console.log('Datos nuevos', datos.corte, datos.nacional.resumen.casos_totales);
  } catch (e) {
    console.error('ERROR:', e.message);
    await store.setJSON('estado', { ...estado, ultima_consulta: ahora, resultado: 'error: ' + e.message });
  }
};

export const config = { schedule: '*/10 * * * *' };
