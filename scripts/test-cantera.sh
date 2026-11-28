#!/bin/bash
# Build and run the real-Cantera native integration gate (LANE B).
# Prints PHYSX_CANTERA_INTEGRATION_PASS only on a genuine executed pass.
set -o pipefail

ROOT=/mnt/d/physx-web
EVID=/mnt/d/TEMP/chem-native-cantera
BIN="$EVID/pxw_cantera_gate"

echo "=== BUILD NATIVE CANTERA ADAPTER + GATE ==="
g++ -std=c++17 -O2 -Wall -Wextra -pedantic \
    -I"$ROOT/bindings/c" \
    "$ROOT/tests/native/pxw_cantera_gate.cpp" \
    "$ROOT/bindings/c/pxw_cantera.cpp" \
    -o "$BIN" 2>&1 | tee "$EVID/gate_build.log"
build_rc=${PIPESTATUS[0]}
echo "BUILD_EXIT=$build_rc"
if [ "$build_rc" -ne 0 ]; then
    echo "PHYSX_CANTERA_INTEGRATION_FAIL"
    exit 1
fi

echo
echo "=== RUN NATIVE CANTERA INTEGRATION GATE (120s watchdog) ==="
timeout 120s "$BIN" 2>&1 | tee "$EVID/gate_run.log"
gate_rc=${PIPESTATUS[0]}
echo "GATE_EXIT=$gate_rc"
if [ "$gate_rc" -eq 124 ]; then
    echo "PHYSX_CANTERA_INTEGRATION_FAIL (watchdog timeout)"
fi
exit "$gate_rc"
