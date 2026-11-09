import { QuickJSWASMModule } from 'quickjs-emscripten-core';
import { QuickJSFFI } from '@jitl/quickjs-singlefile-browser-release-sync/ffi';
import loadQuickJS from './vendor/quickjs_module.js';
import {
  RUNTIME_PRELUDE,
  type RuntimeOutcome,
  type RuntimeRequest,
} from '@gaute/games-sdk/runtime';

// Runs untrusted game logic in a fresh QuickJS (WebAssembly) runtime per call.
// Convex has no dynamic import(), so the module is assembled from static imports
// instead of newQuickJSWASMModuleFromVariant(). See docs/games-platform.md.
let engine: Promise<QuickJSWASMModule> | undefined;
const quickjs = () =>
  (engine ??= loadQuickJS().then(
    (wasm) =>
      new QuickJSWASMModule(Object.assign(wasm, { type: 'sync' as const }), new QuickJSFFI(wasm)),
  ));

export const SANDBOX_LIMITS = {
  memoryBytes: 16 * 1024 * 1024,
  stackBytes: 512 * 1024,
  // Counted, not timed: Date.now() is frozen inside a Convex mutation.
  interrupts: 200,
  stateBytes: 256 * 1024,
  viewBytes: 64 * 1024,
  resultBytes: 4 * 1024,
  reasonLength: 200,
};

/** The game itself failed: a crash, a limit or malformed output. Never shown verbatim. */
export class GameFailure extends Error {}

const bytes = (value: string) => new TextEncoder().encode(value).length;

/** Runs one setup, action or leave. Throws GameFailure when the game misbehaves. */
export async function runGame(logic: string, request: RuntimeRequest): Promise<RuntimeOutcome> {
  const runtime = (await quickjs()).newRuntime();
  runtime.setMemoryLimit(SANDBOX_LIMITS.memoryBytes);
  runtime.setMaxStackSize(SANDBOX_LIMITS.stackBytes);
  let interrupts = 0;
  runtime.setInterruptHandler(() => ++interrupts > SANDBOX_LIMITS.interrupts);
  const vm = runtime.newContext();
  try {
    const failure = (stage: string, handle: Parameters<typeof vm.dump>[0]) => {
      const detail = vm.dump(handle) as { name?: string; message?: string } | undefined;
      handle.dispose();
      return new GameFailure(
        `${stage}: ${detail?.name ?? 'Error'}: ${detail?.message ?? ''}`.slice(0, 300),
      );
    };
    const loaded = vm.evalCode(RUNTIME_PRELUDE + '\n;' + logic, 'game.js');
    if (loaded.error) throw failure('load', loaded.error);
    loaded.value.dispose();
    const dispatch = vm.getProp(vm.global, '__dispatch');
    const argument = vm.newString(JSON.stringify(request));
    const called = vm.callFunction(dispatch, vm.undefined, argument);
    dispatch.dispose();
    argument.dispose();
    if (called.error) throw failure(request.op, called.error);
    const output = JSON.parse(vm.getString(called.value)) as RuntimeOutcome;
    called.value.dispose();
    if (!output.ok)
      return { ok: false, reason: String(output.reason).slice(0, SANDBOX_LIMITS.reasonLength) };
    if ('unsupported' in output) return output;
    if (bytes(output.state) > SANDBOX_LIMITS.stateBytes)
      throw new GameFailure('Game state exceeds its size limit');
    for (const view of Object.values(output.views))
      if (bytes(view) > SANDBOX_LIMITS.viewBytes)
        throw new GameFailure('A player view exceeds its size limit');
    if (output.ended !== undefined && bytes(output.ended) > SANDBOX_LIMITS.resultBytes)
      throw new GameFailure('The game result exceeds its size limit');
    return output;
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}
