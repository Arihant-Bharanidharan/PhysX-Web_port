/** Minimal ambient declarations for the Node builtins used by Node-only
 * helpers. The package intentionally does not depend on `@types/node`;
 *  these compile-time-only shims keep strict typechecking active for the Node
 *  helper. tsc never re-emits `.d.ts` inputs, so no Node types leak into the
 *  published declarations or the browser entries. */

declare module "node:fs/promises" {
  export function readFile(path: string | URL): Promise<Uint8Array>;
  export function stat(path: string | URL): Promise<{ size: number; isFile(): boolean }>;
}

declare module "node:fs" {
  export function existsSync(path: string | URL): boolean;
}

declare module "node:url" {
  export function fileURLToPath(url: string | URL): string;
}

declare module "node:module" {
  export function createRequire(url: string | URL): (id: string) => unknown;
}

declare module "node:child_process" {
  export function execFile(
    file: string,
    args: readonly string[],
    options: { timeout?: number; maxBuffer?: number; windowsHide?: boolean },
    callback: (error: Error | null, stdout: string, stderr: string) => void,
  ): unknown;
}
