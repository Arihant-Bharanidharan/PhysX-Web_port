#!/bin/bash
# OPERATION CHEM / narrow production-API CUDA gate.
#
# This gate does NOT re-run the upstream LANE A kernel driver.  It compiles the
# PRODUCTION C binding (bindings/c/pxw_chemistry.cpp) against the CUDA-built
# Kokkos/Tines/TChem stack, links it with a tiny driver that calls only the
# public pxwChem* C API, executes on a real NVIDIA GPU, and compares the
# resulting kinetic output against the Cantera oracle and CPU TChem.
#
# It emits exactly one marker, PXW_CHEM_PUBLIC_API_CUDA_PASS, and never any of
# the seven PHYSX_* lane markers.  There is no CPU fallback and no fabricated
# marker: no device, no CUDA build, a mismatched capability mask, a CUDA error,
# or a failed numeric comparison makes the gate fail before the marker.
#
# Prerequisites (same CUDA install used by scripts/test-tchem-native-gpu.sh):
#   * CUDA Kokkos + Tines + TChem installed under /mnt/d/TEMP/chem-native-gpu
#   * Cantera oracle / CPU reference data under /mnt/d/TEMP/chem-native/validate
set -u
R=/mnt/d/TEMP/chem-native-gpu
CPU=/mnt/d/TEMP/chem-native
V=$R/validate
REPO=/mnt/d/physx-web
EVIDENCE=/mnt/d/TEMP/chem-closure/08_public_api_cuda_evidence.log
mkdir -p "$V" "$(dirname "$EVIDENCE")"
: > "$EVIDENCE"
say() { echo "$*" | tee -a "$EVIDENCE"; }
fail() { say "PUBLIC_API_CUDA_GATE_FAIL: $*"; exit 1; }

# nvcc 11.8 + libstdc++ 12 is unsupported; select the supported host compiler.
export NVCC_WRAPPER_DEFAULT_COMPILER=/usr/bin/g++-11
export CC=/usr/bin/gcc-11
WRAP=$R/bin/nvcc_wrapper
[ -x "$WRAP" ] || fail "missing nvcc_wrapper at $WRAP"

# --- real hardware evidence (no device -> no marker) ---
nvidia-smi --query-gpu=name,driver_version,compute_cap --format=csv,noheader \
  >> "$EVIDENCE" 2>&1 || fail "nvidia-smi unavailable"
CUDA_DEVICE_LINE=$(grep -m1 . "$EVIDENCE" || true)
[ -n "$CUDA_DEVICE_LINE" ] || fail "no NVIDIA device reported"
say "CUDA_DEVICE_LINE=$CUDA_DEVICE_LINE"

# --- verify all GPU-built libraries are installed ---
TChemLIB=$(find "$R/install/tchem" -name 'libtchem.a' -print -quit 2>/dev/null)
TinesLIB=$(find "$R/install/tines" -name 'libtines.a' -print -quit 2>/dev/null)
KokkosCore=$(find "$R/install/kokkos" -name 'libkokkoscore.a' -print -quit 2>/dev/null)
KokkosContainers=$(find "$R/install/kokkos" -name 'libkokkoscontainers.a' -print -quit 2>/dev/null)
for pair in \
  "tchem:$TChemLIB" "tines:$TinesLIB" \
  "kokkos-core:$KokkosCore" "kokkos-containers:$KokkosContainers"; do
  [ -s "${pair#*:}" ] || fail "missing GPU-built ${pair%%:*} library"
done
say "GPU_LIB_TCHEM=$TChemLIB"
say "GPU_LIB_TINES=$TinesLIB"

# --- compile the production binding and the public-API driver ---
INCS="\
  -I$REPO/bindings/c \
  -I$R/install/tchem/include/tchem \
  -I$R/install/tines/include/tines \
  -I$R/install/kokkos/include \
  -I$CPU/install/openblas/include \
  -I$CPU/install/yaml/include"
FLAGS="-DKOKKOS_DEPENDENCE -expt-extended-lambda -Wext-lambda-captures-this \
  -expt-relaxed-constexpr -arch=sm_75 -std=c++14 -O0"
say "=== compile PRODUCTION binding (nvcc_wrapper, sm_75, g++-11) ==="
"$WRAP" $FLAGS $INCS -c "$REPO/bindings/c/pxw_chemistry.cpp" \
  -o "$V/pxw_chemistry_public_api_binding.o" >> "$EVIDENCE" 2>&1 \
  || fail "production binding compile failed"
say "PRODUCTION_BINDING_COMPILE_EXIT=0"
say "=== compile public-API CUDA driver ==="
"$WRAP" $FLAGS $INCS -c "$REPO/tests/native/pxw_chemistry_public_api_cuda.cpp" \
  -o "$V/pxw_chemistry_public_api_cuda.o" >> "$EVIDENCE" 2>&1 \
  || fail "public-API CUDA driver compile failed"
say "PUBLIC_API_DRIVER_COMPILE_EXIT=0"

# --- link against GPU-built libraries (no CPU fallback library) ---
LIBS="-Wl,--start-group \
  $TChemLIB $TinesLIB $KokkosContainers $KokkosCore \
  $CPU/install/openblas/lib/libopenblas.a \
  $CPU/install/yaml/lib/libyaml-cpp.a \
  -Wl,--end-group -fopenmp -ldl -lpthread -lm -lcudart -lcuda"
say "=== link public-API CUDA driver with production binding ==="
"$WRAP" -arch=sm_75 -std=c++14 -O0 \
  "$V/pxw_chemistry_public_api_binding.o" "$V/pxw_chemistry_public_api_cuda.o" \
  -o "$V/pxw_chemistry_public_api_cuda" $LIBS >> "$EVIDENCE" 2>&1 \
  || fail "public-API CUDA driver link failed"
say "PUBLIC_API_DRIVER_LINK_EXIT=0"

# --- execute through the public C API on the real GPU ---
MECH=$CPU/install/tchem/example/data/ignition-zero-d/gri3.0
[ -s "$MECH/chem.inp" ] && [ -s "$MECH/therm.dat" ] \
  || fail "missing GRI 3.0 mechanism data"
[ -s "$CPU/validate/states.bin" ] || fail "missing batched states"
rm -f "$V/gpu_public_api.bin"
say "=== run public C API on the real CUDA device ==="
( cd "$V" && ./pxw_chemistry_public_api_cuda \
    "$MECH/chem.inp" "$MECH/therm.dat" \
    "$CPU/validate/states.bin" "$V/gpu_public_api.bin" ) >> "$EVIDENCE" 2>&1 \
  || fail "public-API CUDA driver run failed"
say "PUBLIC_API_DRIVER_RUN_EXIT=0"
for token in 'KOKKOS_ENABLE_CUDA=1' 'EXEC_IS_KOKKOS_CUDA=1' \
             'BACKEND_IS_NATIVE_GPU=1' 'CAPS_MATCH_GPU_MASK=1' \
             'VERIFIED_CAPS_GPU=0x280d' \
             'CUDA_KERNEL_LAST_ERROR=0 err=no error' \
             'SHAPES ns=53 nr=325 stride=56 n=12' 'GPU_EVAL_OK'; do
  grep -q "$token" "$EVIDENCE" || fail "missing public-API device evidence: $token"
done
grep -q 'PUBLIC_API_CUDA_FAIL:' "$EVIDENCE" && fail "driver reported a public-API failure"

# --- compare public-API device output to Cantera oracle and CPU TChem ---
say "=== compare public-API CUDA output with Cantera oracle and CPU TChem ==="
python3 "$R/gpu_compare.py" "$V/gpu_public_api.bin" \
  "$CPU/validate/oracle.bin" "$CPU/validate/native.bin" \
  "$CPU/validate/meta.json" >> "$EVIDENCE" 2>&1 \
  || fail "public-API GPU/CPU/oracle numeric comparison failed"
grep -q '^OVERALL: PASS$' "$EVIDENCE" || fail "numeric comparison did not report OVERALL: PASS"

say "PXW_CHEM_PUBLIC_API_CUDA_PASS"
exit 0
