// Builds rust/ for wasm32-unknown-unknown (no wasm-pack / wasm-bindgen needed)
// and copies the module to wasm/pq_rho.wasm.
import { execFileSync } from 'node:child_process';
import { copyFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
execFileSync('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown'], {
  cwd: root + 'rust',
  stdio: 'inherit',
  env: { ...process.env, RUSTFLAGS: '-C target-feature=+bulk-memory,+mutable-globals,+sign-ext,+nontrapping-fptoint' },
});
const src = root + 'rust/target/wasm32-unknown-unknown/release/pq_rho.wasm';
const dst = root + 'wasm/pq_rho.wasm';
copyFileSync(src, dst);
console.log('wrote', dst, statSync(dst).size, 'bytes');
