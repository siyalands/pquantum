// Inlines the engine and the three direction data files into one
// self-contained page: node art/preview/build.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const tpl = readFileSync(join(here, 'src/template.html'), 'utf8');
const engine = readFileSync(join(here, 'src/engine.js'), 'utf8');
const data = ['geodes', 'divers', 'mothkin']
  .filter((k) => existsSync(join(here, '../directions', k + '.js')))
  .map((k) => `<script>\n${readFileSync(join(here, '../directions', k + '.js'), 'utf8')}\n</script>`)
  .join('\n');
const out = tpl.replace('/*ENGINE*/', () => engine).replace('/*DATA*/', () => data);
writeFileSync(join(here, 'index.html'), out);
console.log('wrote art/preview/index.html', out.length, 'bytes');
