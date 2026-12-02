/**
 * Parser de la "Sala situacional diaria de dengue" (CDC-MINSA / DGE)
 * https://app7.dge.gob.pe/maps2/sala_diaria_dengue.html
 *
 * La página NO usa una API: es un HTML estático generado con R (flexdashboard)
 * que trae todos los datos incrustados en bloques
 *   <script type="application/json" data-for="htmlwidget-...">{...}</script>
 * Este módulo convierte ese HTML en un JSON limpio.
 * Funciona en Node.js (>=18) y en el navegador (sin dependencias).
 */

const toNum = (s) => {
  if (s == null) return null;
  const t = String(s).replace(/[\s ]/g, '').replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) && t !== '' ? n : s;
};

const slug = (s) =>
  String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/\*+/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

const decodeEntities = (s) =>
  s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
   .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

/** Convierte {col:[...]} (formato reactable) en [{col:val}, ...] */
function columnsToRows(data) {
  const cols = Object.keys(data);
  const n = data[cols[0]].length;
  const rows = [];
  for (let i = 0; i < n; i++) {
    const r = {};
    for (const c of cols) r[c] = data[c][i];
    rows.push(r);
  }
  return rows;
}

/** Recibe un trozo de HTML de una página y devuelve sus "value boxes" */
function parseValueBoxes(html) {
  const out = {};
  const re = /class="valor-label">\s*<b>([^<]*)<\/b>\s*<\/span>\s*<br\s*\/?>\s*<span class="texto-label">([^<]*)</g;
  let m;
  while ((m = re.exec(html))) {
    const label = decodeEntities(m[2]).trim();
    const raw = decodeEntities(m[1]).trim();
    const key = slug(label);
    if (key in out) continue; // solo el primer bloque de la página
    out[key] = /fecha|hora/.test(key) ? raw : toNum(raw);
  }
  return out;
}

/** Interpreta un widget htmlwidgets y devuelve {tipo, ...datos} o null */
function parseWidget(json) {
  const x = json && json.x;
  if (!x) return null;

  // Tabla reactable
  if (x.tag && x.tag.attribs && x.tag.attribs.data) {
    return { tipo: 'tabla', filas: columnsToRows(x.tag.attribs.data) };
  }

  // Gráfico echarts4r
  if (x.opts && Array.isArray(x.opts.series)) {
    const cats = (x.opts.xAxis && x.opts.xAxis[0] && x.opts.xAxis[0].data) || [];
    const titulo = [].concat(x.opts.title || []).map((t) => t.text).filter(Boolean).join(' | ');
    const subtitulo = [].concat(x.opts.title || []).map((t) => t.subtext).filter(Boolean).join(' | ');
    const series = x.opts.series.map((s) => ({
      nombre: s.name,
      tipo: s.type,
      // echarts4r guarda pares [x, y] o valores simples
      valores: (s.data || []).map((d) => {
        const v = d && typeof d === 'object' && 'value' in d ? d.value : d;
        return Array.isArray(v) ? toNum(v[v.length - 1]) : toNum(v);
      }),
    }));
    return {
      tipo: 'grafico',
      titulo,
      nota: subtitulo,
      categorias: cats.map((c) => String(c).replace(/\n/g, ' ')),
      series,
    };
  }

  if (x.calls) return { tipo: 'mapa' };
  return null;
}

/**
 * Parser principal.
 * @param {string} html  HTML completo de sala_diaria_dengue.html
 * @returns {object}     datos estructurados
 */
function parseSalaDengue(html) {
  // 1) Páginas (nivel 1 de flexdashboard): Nacional, departamentos y DIRIS
  const pageRe = /<div id="([^"]+)" class="section level1"([^>]*)>\s*<h1>([^<]*)<\/h1>/g;
  const pages = [];
  let m;
  while ((m = pageRe.exec(html))) {
    const menu = (m[2].match(/data-navmenu="([^"]*)"/) || [])[1] || null;
    pages.push({ id: m[1], nombre: decodeEntities(m[3]).trim(), menu, start: m.index });
  }
  pages.forEach((p, i) => (p.end = i + 1 < pages.length ? pages[i + 1].start : html.length));

  // 2) Widgets con datos
  const wRe = /<script type="application\/json" data-for="(htmlwidget-[^"]+)">([\s\S]*?)<\/script>/g;
  const widgets = [];
  while ((m = wRe.exec(html))) widgets.push({ id: m[1], pos: m.index, json: m[2] });

  // Título de la sección (nivel 3) más cercana antes del widget
  const secRe = /<div id="([^"]+)" class="section level3[^"]*"[^>]*>\s*<h3>([^<]*)<\/h3>/g;
  const secs = [];
  while ((m = secRe.exec(html))) secs.push({ id: m[1], titulo: decodeEntities(m[2]).trim(), pos: m.index });
  const secFor = (pos) => {
    let s = null;
    for (const x of secs) { if (x.pos < pos) s = x; else break; }
    return s;
  };

  const resultado = {
    fuente: 'CDC-MINSA / DGE - Sala situacional diaria de dengue',
    url: 'https://app7.dge.gob.pe/maps2/sala_diaria_dengue.html',
    extraido_en: new Date().toISOString(),
    corte: null,
    nacional: {},
    departamentos: {},
    diris: {},
  };

  for (const p of pages) {
    const chunk = html.slice(p.start, p.end);
    const entry = { nombre: p.nombre, resumen: parseValueBoxes(chunk) };

    for (const w of widgets.filter((w) => w.pos >= p.start && w.pos < p.end)) {
      let parsed;
      try { parsed = parseWidget(JSON.parse(w.json)); } catch (e) { continue; }
      if (!parsed || parsed.tipo === 'mapa') continue;
      const sec = secFor(w.pos);
      let key = slug(sec ? sec.titulo : w.id);

      // Nombres estables según contenido (no según posición)
      if (parsed.tipo === 'tabla') {
        const cols = Object.keys(parsed.filas[0] || {});
        if (cols.includes('Sexo')) key = 'por_sexo';
        else if (cols.includes('Etapa de vida')) key = 'por_etapa_de_vida';
        else if (cols.includes('Con signos de alarma')) key = 'por_distrito_forma_clinica';
        else if (cols.includes('Distrito')) key = 'por_distrito';
        else if (cols.includes('Letalidad (%)')) key = 'por_departamento';
      } else if (/tendencia/.test(key)) key = 'tendencia_semanal';
      else if (/sexo/.test(key)) key = 'grafico_sexo_edad';

      if (entry[key]) { let i = 2; while (entry[key + '_' + i]) i++; key = key + '_' + i; }
      entry[key] = parsed.tipo === 'tabla' ? parsed.filas : parsed;
    }

    if (p.id === 'nacional') resultado.nacional = entry;
    else if (p.menu === 'Diris') resultado.diris[p.id] = entry;
    else resultado.departamentos[p.id] = entry;
  }

  // Tablas semanales (casos/defunciones por SE y departamento) del bloque nacional
  const n = resultado.nacional;
  for (const k of Object.keys(n)) {
    if (!Array.isArray(n[k]) || !n[k][0] || !('1' in n[k][0])) continue;
    if (/defunc/.test(k)) { n.defunciones_por_semana = n[k]; if (k !== 'defunciones_por_semana') delete n[k]; }
    else if (/casos/.test(k)) { n.casos_por_semana = n[k]; if (k !== 'casos_por_semana') delete n[k]; }
  }

  const r = n.resumen || {};
  resultado.corte = { fecha: r.fecha_de_corte || null, hora: r.hora_de_corte_peru || null };
  return resultado;
}

/** Versión liviana para el interactivo (~20 KB en vez de ~230 KB) */
function resumir(d) {
  const tend = (t) => t && { categorias: t.categorias, series: t.series.map((s) => ({ nombre: s.nombre, valores: s.valores })) };
  const pag = (p) => ({ nombre: p.nombre, resumen: p.resumen, tendencia_semanal: tend(p.tendencia_semanal) });
  return {
    fuente: d.fuente, url: d.url, corte: d.corte, extraido_en: d.extraido_en,
    nacional: { ...pag(d.nacional), por_departamento: d.nacional.por_departamento, por_sexo: d.nacional.por_sexo, por_etapa_de_vida: d.nacional.por_etapa_de_vida },
    // Distritos en formato compacto para el buscador: [departamento, provincia, distrito, casos, incidencia, fallecidos, en_investigacion]
    distritos: (d.nacional.por_distrito || []).map((f) => {
      const v = Object.values(f);
      const nom = String(v[2]);
      return [v[0], v[1], nom.replace(/\s*\*+\s*$/, ''), v[3], v[4], v[5], /\*\*/.test(nom) ? 1 : 0];
    }),
    departamentos: Object.fromEntries(Object.entries(d.departamentos).map(([k, v]) => [k, pag(v)])),
    diris: Object.fromEntries(Object.entries(d.diris).map(([k, v]) => [k, pag(v)])),
  };
}

if (typeof module !== 'undefined') module.exports = { parseSalaDengue, resumir };
if (typeof window !== 'undefined') window.parseSalaDengue = parseSalaDengue;
