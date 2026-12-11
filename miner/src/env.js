// Environment helpers. Node-only modules are imported through a variable specifier so that
// bundlers (Vite, Rollup, esbuild) do not try to resolve them for the browser build.

export const isNode = typeof process !== 'undefined' && !!process.versions?.node && typeof window === 'undefined';
export const isBrowserLike = typeof window !== 'undefined' || typeof WorkerGlobalScope !== 'undefined';

/** import() a Node built-in without letting a bundler see it. */
export function nodeImport(specifier) {
  return import(/* @vite-ignore */ /* webpackIgnore: true */ specifier);
}

export const hasWebAssembly = () => typeof WebAssembly !== 'undefined' && typeof WebAssembly.instantiate === 'function';
export const hasWebGpu = () => typeof navigator !== 'undefined' && !!navigator.gpu;
export function hardwareThreads() {
  if (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) return navigator.hardwareConcurrency;
  return 4;
}
