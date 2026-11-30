#!/usr/bin/env bash
# M32 targeted Linux x86-64 verification. Run with bash on WSL2 or Linux.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cmake_bin="${PXW_CMAKE:-cmake}"
build_dir="${PXW_BUILD_DIR:-$root/build/m32-linux-native}"
jobs="${PXW_JOBS:-2}"
case "$jobs" in 1|2|3|4) ;; *) echo 'PXW_JOBS must be 1..4' >&2; exit 2;; esac

printf 'M32_LINUX_HOST kernel=%s arch=%s\n' "$(uname -r)" "$(uname -m)"
if grep -qi microsoft /proc/version 2>/dev/null; then
  echo 'M32_LINUX_ENVIRONMENT=WSL2 (not bare-metal Linux)'
else
  echo 'M32_LINUX_ENVIRONMENT=native-or-virtualized Linux (inspect host separately)'
fi
"$cmake_bin" --version | head -n 1
node --version

"$cmake_bin" -S "$root" -B "$build_dir" -G Ninja \
  -DCMAKE_BUILD_TYPE=Release -DPX_GENERATE_GPU_PROJECTS=OFF
"$cmake_bin" --build "$build_dir" --target falling_box_native -j "$jobs"
"$build_dir/falling_box_native"
echo 'M32_LINUX_NATIVE_CPU_PASS'

pkg="$root/packages/physx-web"
node_major="$(node -p 'Number(process.versions.node.split(".")[0])')"
if (( node_major < 20 )); then
  echo "M32_LINUX_PACKAGE_BLOCKED: Node.js >=20 required by package; found $(node --version)" >&2
  exit 4
fi
node "$pkg/node_modules/typescript/bin/tsc" --noEmit --strict -p "$pkg/tsconfig.json"
(cd "$pkg" && node build.mjs && node scripts/verify-package.mjs && node scripts/m32-lossless-delivery-selftest.mjs)
echo 'M32_LINUX_PACKAGE_PASS'

if command -v emcmake >/dev/null 2>&1; then
  wasm_dir="${PXW_WASM_BUILD_DIR:-$root/build/m32-linux-wasm}"
  emcmake "$cmake_bin" -S "$root" -B "$wasm_dir" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release -DPX_GENERATE_GPU_PROJECTS=OFF
  "$cmake_bin" --build "$wasm_dir" --target physx_web_wasm -j "$jobs"
  echo 'M32_LINUX_WASM_BUILD_PASS'
else
  echo 'M32_LINUX_WASM_BUILD_SKIPPED: Linux Emscripten emcmake unavailable'
  if [[ "${PXW_REQUIRE_WASM:-0}" == 1 ]]; then exit 3; fi
fi
