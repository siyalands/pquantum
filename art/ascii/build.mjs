// Inlines the engine, the direction data files and the page script into one
// self-contained page: node art/ascii/build.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, p), 'utf8');
const data = ['ribbon', 'lamplight', 'stipple']
  .filter((k) => existsSync(join(here, 'directions', k + '.js')))
  .map((k) => `<script>\n${read('directions/' + k + '.js')}\n</script>`)
  .join('\n');
const out = read('src/template.html')
  .replace('/*ENGINE*/', () => read('src/engine.js'))
  .replace('/*DATA*/', () => data)
  .replace('/*APP*/', () => read('src/app.js'));
writeFileSync(join(here, 'index.html'), out);
console.log('wrote art/ascii/index.html', out.length, 'bytes');
