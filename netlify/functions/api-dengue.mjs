// API pública de solo lectura: sirve lo que guardó la función programada.
//   /api/dengue                       todo
//   /api/dengue/resumen               versión liviana (para el interactivo)
//   /api/dengue/nacional
//   /api/dengue/departamentos/piura
//   /api/dengue/diris/diris-lima-norte
//   /api/dengue/estado
//   /api/dengue/historico             lista de fechas
//   /api/dengue/historico/2026-12-01
import { getStore } from '@netlify/blobs';

const CORS = process.env.CORS_ORIGIN || '*'; // en Netlify: Site settings > Environment variables

const json = (code, obj, maxAge = 60) =>
  new Response(JSON.stringify(obj), {
    status: code,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': CORS,
      'Cache-Control': `public, max-age=${maxAge}`,
      'Netlify-CDN-Cache-Control': `public, max-age=${maxAge}`, // la CDN de Netlify responde sin despertar la función
    },
  });

export default async (req) => {
  if (req.method === 'OPTIONS') return json(204, {});
  const store = getStore('dengue');
  const p = new URL(req.url).pathname.replace(/\/+$/, '');
  let m;

  if (p === '/api/dengue/estado') {
    const { etag, hash, ...visible } = (await store.get('estado', { type: 'json' })) || {};
    return json(200, { ...visible, intervalo_minutos: 10 }, 30);
  }
  if (p === '/api/dengue/resumen') {
    const r = await store.get('dengue-resumen', { type: 'json' });
    return r ? json(200, r) : json(503, { error: 'Datos aún no disponibles' }, 0);
  }
  if (p === '/api/dengue/historico') {
    const { blobs } = await store.list({ prefix: 'historico/' });
    return json(200, { fechas: blobs.map((b) => b.key.replace('historico/', '')).sort() });
  }
  if ((m = p.match(/^\/api\/dengue\/historico\/(\d{4}-\d{2}-\d{2})$/))) {
    const h = await store.get('historico/' + m[1], { type: 'json' });
    return h ? json(200, h, 86400) : json(404, { error: 'Sin datos para esa fecha' });
  }

  const d = await store.get('dengue', { type: 'json' });
  if (!d) return json(503, { error: 'Datos aún no disponibles' }, 0);
  if (p === '/api/dengue') return json(200, d);
  if (p === '/api/dengue/nacional') return json(200, { corte: d.corte, ...d.nacional });
  if ((m = p.match(/^\/api\/dengue\/departamentos\/([^/]+)$/))) {
    const x = d.departamentos[decodeURIComponent(m[1])];
    return x ? json(200, { corte: d.corte, ...x }) : json(404, { error: 'No existe', disponibles: Object.keys(d.departamentos) });
  }
  if ((m = p.match(/^\/api\/dengue\/diris\/([^/]+)$/))) {
    const x = d.diris[m[1]];
    return x ? json(200, { corte: d.corte, ...x }) : json(404, { error: 'No existe', disponibles: Object.keys(d.diris) });
  }
  return json(404, { error: 'Ruta no encontrada' });
};

export const config = { path: ['/api/dengue', '/api/dengue/*'] };
