#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cmake_bin="/mnt/d/dev/cmake-3.31.6-linux-x86_64/bin/cmake"
rebuild_wasm=0

if [[ "${1:-}" == "--rebuild-wasm" ]]; then
  rebuild_wasm=1
elif [[ $# -ne 0 ]]; then
  echo "usage: $0 [--rebuild-wasm]" >&2
  exit 2
fi

if [[ ! -x "$cmake_bin" ]]; then
  echo "FAIL: validated portable CMake is unavailable: $cmake_bin" >&2
  exit 1
fi

cd "$root"
"$cmake_bin" -S . -B build/native-wsl -G Ninja -DCMAKE_BUILD_TYPE=Release -DPX_GENERATE_GPU_PROJECTS=OFF
"$cmake_bin" --build build/native-wsl --target falling_box_native -j 2
./build/native-wsl/falling_box_native

if [[ "$rebuild_wasm" -eq 1 ]]; then
  cmd.exe /d /s /c 'call D:\dev\emsdk\emsdk_env.bat && emcmake cmake -S D:\physx-web -B D:\physx-web\build\wasm -G Ninja -DCMAKE_BUILD_TYPE=Release -DPX_GENERATE_GPU_PROJECTS=OFF && cmake --build D:\physx-web\build\wasm --target physx_web_wasm -j 2'
fi

js="build/wasm/physx-web.js"
wasm="build/wasm/physx-web.wasm"
[[ -f "$js" && -f "$wasm" ]] || { echo "FAIL: WASM artifacts missing; rerun with --rebuild-wasm" >&2; exit 1; }
[[ -s "$js" && -s "$wasm" ]] || { echo "FAIL: WASM artifacts are empty" >&2; exit 1; }

echo "M0 native PASS; verified WASM artifacts present."
echo "Current WASM sizes: js=$(stat -c %s "$js") bytes, wasm=$(stat -c %s "$wasm") bytes."
echo "Historical M0 baseline: js=14509 bytes, wasm=2822538 bytes. Record size changes; do not treat them as a correctness failure."
echo "Manual browser check: cd $root && python3 -m http.server 8088"
echo "Then open http://127.0.0.1:8088/examples/falling-box/ and confirm initialization plus y=0.500 resting trace."
