/** Automatic Node.js initialization of the REAL upstream PhysX WASM runtime.
 *
 * Node cannot `fetch(file://...)` the co-located `.wasm` binary, so the
 * Emscripten glue's default loader fails there. This module reads the packaged
 * binary with `node:fs/promises` and hands the bytes to that same real glue as
 * `wasmBinary`. Every body, step, query and serialization remains an upstream
 * `pxw*` C ABI call — there is no JavaScript physics fallback here.
 *
 * Node builtins are confined to this file. `wasm-runtime.ts` imports it
 * DYNAMICALLY and only on Node, so browser entries never evaluate it.
 */

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadModule, VENDOR } from "./loader.js";
import type { WasmGlueModule } from "./loader.js";
import type { WasmModuleLike } from "./types.js";
import type { WasmVariant } from "./types.js";

/** The binary shipped verbatim next to the built glue in `dist/vendor/wasm/`.
 *  Resolved relative to this built file (`dist/node-wasm.js`), never via an
 *  absolute path or a server route. */
export const NODE_WASM_BINARY_URL = new URL("./vendor/wasm/physx-web.wasm", import.meta.url);

/** Optional host override: `PHYSX_WASM_PATH=/abs/or/rel/path/to/physx-web.wasm`.
 *  Kept structural so no global `process` declaration pollutes browser types. */
function envBinaryPath(): string | undefined {
  const scope = globalThis as { process?: { env?: Record<string, string | undefined> } };
  const value = scope.process?.env?.PHYSX_WASM_PATH;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Read the real vendored WASM binary. The packaged binary is the default;
 *  `PHYSX_WASM_PATH` overrides it for hosts that ship the file elsewhere. */
function binaryUrl(variant: WasmVariant): URL {
  if (variant === "scalar" || variant === "auto") return NODE_WASM_BINARY_URL;
  const directory = variant === "simd128" ? "simd128" : variant;
  return new URL(`./vendor/wasm/variants/${directory}/physx-web.wasm`, import.meta.url);
}

export async function readNodeWasmBinary(variant: WasmVariant = "scalar"): Promise<Uint8Array> {
  const override = envBinaryPath();
  const packagedUrl = binaryUrl(variant);
  const target: string | URL = override ?? packagedUrl;
  try {
    return await readFile(target);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const where = override ?? fileURLToPath(packagedUrl);
    throw new Error(
      `could not read the PhysX WASM binary at ${where}: ${detail}. ` +
      `Keep dist/vendor/wasm/physx-web.wasm intact, set PHYSX_WASM_PATH, ` +
      `or pass wasmBinary / wasmFactory to createPhysics().`,
    );
  }
}

/** Build the factory consumed by `instantiateWasm()`. Explicit bytes (the
 *  advanced `wasmBinary` option) take precedence over fs/environment lookup. */
export function createNodeWasmFactory(
  wasmBinary?: Uint8Array,
  variant: WasmVariant = "scalar",
): () => Promise<WasmModuleLike> {
  return async () => {
    const binary = wasmBinary ?? await readNodeWasmBinary(variant);
    const glue = await loadModule<WasmGlueModule>(VENDOR.wasmVariants[variant === "auto" ? "scalar" : variant]);
    return await glue.default({ wasmBinary: binary });
  };
}
