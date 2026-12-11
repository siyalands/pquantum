// Worker entry for the js and wasm engines. Works as a browser module Worker
// and as a Node worker_threads worker.
//
// Messages in:  {id, type:'init', engine, spec, walks:[{a,b}], wasmModule?, seed?}
//               {id, type:'run', steps}
//               {id, type:'export'}
// Messages out: {id, ok:true, ...result} or {id, ok:false, error}

import { JsEngine } from './engines/js-engine.js';
import { WasmEngine } from './engines/wasm-engine.js';

let engine = null;

async function handle(msg) {
  switch (msg.type) {
    case 'init': {
      const E = msg.engine === 'js' ? JsEngine : WasmEngine;
      engine = await E.create(msg.spec, { module: msg.wasmModule, seed: msg.seed });
      engine.addWalks(msg.walks);
      return { walks: msg.walks.length };
    }
    case 'run': {
      const t0 = performance.now();
      const dps = engine.runRaw(msg.steps); // Uint32Array, 3L words per DP
      const ms = performance.now() - t0;
      return { dps, ms, stats: engine.getStats(), transfer: [dps.buffer] };
    }
    case 'export':
      return { walks: engine.exportWalks(), stats: engine.getStats() };
    default:
      throw new Error('unknown message ' + msg.type);
  }
}

function serve(post) {
  return async (msg) => {
    try {
      const { transfer, ...res } = await handle(msg);
      post({ id: msg.id, ok: true, ...res }, transfer);
    } catch (e) {
      post({ id: msg.id, ok: false, error: String(e && e.stack ? e.stack : e) });
    }
  };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  const h = serve((m, t) => self.postMessage(m, t ?? []));
  self.onmessage = (ev) => h(ev.data);
} else {
  const { parentPort } = await import('node:worker_threads');
  if (parentPort) {
    const h = serve((m, t) => parentPort.postMessage(m, t ?? []));
    parentPort.on('message', h);
  }
}
