# Extractor de datos de dengue (CDC-MINSA) para Andina

Fuente: https://app7.dge.gob.pe/maps2/sala_diaria_dengue.html

## Qué encontramos en la fuente

**La sala de dengue no tiene una API.** Es un HTML estático de ~18 MB generado con R
(flexdashboard) que el Minsa reemplaza cada día hábil (lunes a viernes, excepto feriados;
fecha de corte 08:00). Todos los datos vienen **incrustados** en el HTML dentro de bloques:

```html
<script type="application/json" data-for="htmlwidget-…">{ "x": { … } }</script>
```

Además:
- El servidor (Shiny Server/openresty) envía `ETag` y `Last-Modified`, así que se puede
  preguntar "¿cambió?" sin descargar los 18 MB (respuesta `304 Not Modified`).
- **No envía cabeceras CORS**: un navegador en andina.pe no puede leerlo directamente.
  Por eso hace falta este pequeño servicio intermedio, que también reduce lo que descarga
  cada lector de 18 MB a ~20 KB.

## Datos que se extraen

| Bloque | Contenido |
|---|---|
| `nacional.resumen` | casos totales, confirmados, probables, fallecidos por dengue, en investigación, recuperados estimados, fecha y hora de corte |
| `nacional.tendencia_semanal` | casos por semana epidemiológica 2023, 2024, 2025, 2026 confirmados y 2026 probables |
| `nacional.casos_por_semana` | casos por semana (SE 1 a la actual) por departamento |
| `nacional.defunciones_por_semana` | fallecidos por semana por departamento |
| `nacional.por_departamento` | confirmados, probables, total, %, incidencia x 100 mil, fallecidos, letalidad |
| `nacional.por_distrito` | ~575 distritos: casos, incidencia, fallecidos |
| `nacional.por_distrito_forma_clinica` | con/sin signos de alarma, grave |
| `nacional.por_etapa_de_vida` / `por_sexo` | casos y fallecidos |
| `departamentos.<id>` | resumen + tendencia semanal de cada uno de los 24 departamentos |
| `diris.<id>` | ídem para las 4 DIRIS de Lima Metropolitana |

## Archivos

| Archivo | Para qué sirve |
|---|---|
| `parser.js` | Convierte el HTML del Minsa en JSON (sin dependencias) |
| `extractor.js` | Consulta con ETag, procesa solo si hay datos nuevos y guarda `data/` |
| `server.js` | Consulta cada 10 min y publica la API con CORS |
| `.github/workflows/actualizar-dengue.yml` | Alternativa sin servidor (GitHub Actions + Pages) |
| `interactivo/index.html` | Interactivo accesible que lee la API y se actualiza solo |

## Opción A: servidor propio (recomendada)

Requiere Node.js 18 o superior. No hay que instalar paquetes.

```bash
node server.js                       # puerto 3000
PORT=8080 CORS_ORIGIN=https://andina.pe node server.js
```

Para que siga corriendo: `pm2 start server.js --name dengue` o un servicio de systemd.

Endpoints:

```
GET /api/dengue                          todo
GET /api/dengue/resumen                  versión liviana (para el interactivo)
GET /api/dengue/nacional
GET /api/dengue/departamentos/piura      (ids: la-libertad, lambayeque, lima-metropolitana, lima-región…)
GET /api/dengue/diris/diris-lima-norte
GET /api/dengue/estado                   última consulta / última actualización / fecha de corte
GET /api/dengue/historico                lista de fechas guardadas
GET /api/dengue/historico/2026-12-01     copia de un día (útil para comparar día a día)
```

Cada 10 minutos el servicio pregunta a la fuente si cambió. Si responde 304 no descarga
nada; si cambió, procesa, compara una huella (hash) de los datos y solo publica si
realmente hay cifras nuevas. Si la fuente se cae, la API sigue sirviendo los últimos datos.

## Opción C: Netlify (sin servidor propio)

Netlify ya ejecuta Node.js; no hay que instalar nada. La carpeta incluye:

- `netlify/functions/actualizar-dengue.mjs`: función programada que corre cada 10 minutos
  y guarda los datos en Netlify Blobs (el almacenamiento interno de Netlify).
- `netlify/functions/api-dengue.mjs`: la API, con las mismas rutas `/api/dengue/...`.
- `netlify.toml`: publica `interactivo/` como página principal del sitio.

Pasos:
1. Suba la carpeta a un repositorio de GitHub (o GitLab/Bitbucket).
2. En app.netlify.com: **Add new project → Import an existing project** y elija el repositorio.
   Netlify lee `netlify.toml`; no hay que cambiar nada. (Arrastrar la carpeta a Netlify Drop
   NO sirve: así no se instalan las funciones.)
3. Opcional: en **Project configuration → Environment variables**, cree `CORS_ORIGIN` con
   `https://andina.pe` para que solo su sitio pueda leer la API desde el navegador.
4. Tras publicar, la función programada se ejecuta en el siguiente múltiplo de 10 minutos.
   Puede comprobarlo en `https://SU-SITIO.netlify.app/api/dengue/estado` o en la pestaña
   **Logs → Functions** del panel.
5. El interactivo queda en `https://SU-SITIO.netlify.app/` y usa la API automáticamente.
   Para incrustarlo en una nota de andina.pe, use un `<iframe>` con esa dirección.

Límite a tener en cuenta: cada ejecución programada puede durar como máximo 30 segundos.
Casi todas las consultas terminan en menos de un segundo (la fuente responde "sin cambios");
solo la primera tras la actualización diaria descarga los ~18 MB. Si los logs muestran
`error: ... timeout`, use la opción B (GitHub Actions), que no tiene ese límite, y deje
Netlify solo para alojar el interactivo y los JSON.

## Opción B: sin servidor (GitHub Actions)

1. Suba esta carpeta a un repositorio de GitHub y active GitHub Pages.
2. El flujo corre cada 10 minutos y guarda `data/dengue-resumen.json` solo cuando cambia.
3. El interactivo lee `https://<usuario>.github.io/<repo>/data/dengue-resumen.json`.

GitHub puede retrasar unos minutos las tareas programadas; para un dato que cambia una
vez al día es suficiente.

## El interactivo

Indique la URL de la API en la etiqueta `<html>`:

```html
<html lang="es" data-api="https://su-servidor/api/dengue/resumen">
```

(o pruébelo con `index.html?api=https://…`). Sin API usa los datos de muestra al 01-12-2026.

Accesibilidad incluida:
- Anuncia por lector de pantalla (`aria-live`) solo cuando llegan cifras nuevas.
- Gráfico con descripción textual, recorrido con flechas del teclado y tabla equivalente.
- Las series se distinguen por color **y** por tipo de línea; paleta validada para daltonismo.
- Tablas con `caption`, encabezados `scope` y orden con `aria-sort`.
- Modo oscuro, `prefers-reduced-motion`, alto contraste de Windows, adaptable a celular.
- No consulta mientras la pestaña está oculta; refresca al volver.

## Si el Minsa cambia la página

El parser identifica las tablas por sus **nombres de columna**, no por su posición, así que
tolera que reordenen secciones. Si no encuentra los totales, `extractor.js` lanza un error
y no sobrescribe los datos buenos. Revise `GET /api/dengue/estado` o los logs.

Fuente que debe citarse: Centro Nacional de Epidemiología, Prevención y Control de
Enfermedades (CDC-MINSA).
