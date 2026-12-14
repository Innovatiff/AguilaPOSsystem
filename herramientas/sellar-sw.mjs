// Netlify: sella sw.js con la versión del despliegue (commit) para que la
// caché del service worker cambie en cada publicación y las viejas se borren.
// Se sella la constante, no la primera aparición de __VERSION__: el comentario
// de arriba de sw.js también la nombra (sellar ese dejaba la caché sin versión).
import { readFileSync, writeFileSync } from 'node:fs';

const ruta = 'sw.js';
const MARCA = "const VERSION = '__VERSION__';";
const contenido = readFileSync(ruta, 'utf8');
if (!contenido.includes(MARCA)) {
  console.log('sw.js ya estaba sellado.');
  process.exit(0);
}
const version =
  (process.env.COMMIT_REF || '').slice(0, 12) || new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
writeFileSync(ruta, contenido.replace(MARCA, `const VERSION = '${version}';`));
console.log(`sw.js sellado con la versión ${version}.`);
