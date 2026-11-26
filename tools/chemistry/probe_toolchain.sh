#!/usr/bin/env bash
# Diagnostic toolchain inventory used by the chemistry-backend investigation.
# Run via: wsl.exe -- bash /mnt/d/TEMP/opencode/closure-chemistry/tools/chemistry/probe_toolchain.sh
set +e
echo "=== UNAME ==="
uname -a
echo "=== DISTRIBUTION ==="
cat /etc/os-release 2>/dev/null | head -5
echo "=== TOOLCHAINS ==="
for t in cmake ninja python3 pip3 python gcc g++ cc clang clang++ nvcc emcc emcmake node git curl make; do
  p=$(command -v "$t" 2>/dev/null)
  if [ -n "$p" ]; then
    v=$("$t" --version 2>&1 | head -1)
    echo "$t | FOUND | $p | $v"
  else
    echo "$t | MISSING"
  fi
done
echo "=== CMAKE CANDIDATES ==="
ls -l /mnt/d/dev/cmake-*/bin/cmake 2>/dev/null
echo "=== EMSDK CANDIDATES ==="
ls -l /mnt/d/dev/emsdk/upstream/emscripten/emcc 2>/dev/null
ls -l /mnt/d/dev/emsdk/emcc.bat 2>/dev/null
echo "=== PIP PACKAGES (chemistry relevant) ==="
python3 -m pip list 2>/dev/null | grep -iE 'cantera|numpy|scipy|chemkin|thermo' || echo "(none or pip unavailable)"
echo "=== END ==="
