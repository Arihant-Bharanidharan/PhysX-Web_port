#!/bin/bash
# OPERATION CHEM / LANE A — real CUDA-device TChem gate.
#
# This gate compiles a genuine nvcc/Kokkos-CUDA driver for the upstream TChem
# NetProductionRatePerMass and RateOfProgress device kernels, executes it on an
# NVIDIA GPU via TChem::exec_space (Kokkos::Cuda), and compares the device
# results against the Cantera oracle and CPU TChem.  It emits
# PHYSX_TCHEM_NATIVE_GPU_PASS only after every one of those steps really
# succeeds.  There is no CPU fallback and no fabricated marker.
#
# Prerequisites (built separately, never silently substituted):
#   * CUDA Kokkos + Tines + TChem installed under /mnt/d/TEMP/chem-native-gpu
#   * Cantera oracle / CPU reference data under /mnt/d/TEMP/chem-native/validate
set -u
R=/mnt/d/TEMP/chem-native-gpu
CPU=/mnt/d/TEMP/chem-native
V=$R/validate
EVIDENCE=/mnt/d/TEMP/chem-closure/02_native_gpu_evidence.log
mkdir -p "$V" "$(dirname "$EVIDENCE")"
: > "$EVIDENCE"
say() { echo "$*" | tee -a "$EVIDENCE"; }
fail() { say "NATIVE_GPU_GATE_FAIL: $*"; exit 1; }

# Host compiler fix: nvcc 11.8 + libstdc++ 12 is unsupported.  Never override
# errors; select the supported host compiler explicitly.
export NVCC_WRAPPER_DEFAULT_COMPILER=/usr/bin/g++-11
export CC=/usr/bin/gcc-11
WRAP=$R/bin/nvcc_wrapper
[ -x "$WRAP" ] || fail "missing nvcc_wrapper at $WRAP"

# --- real hardware evidence (no device -> no marker) ---
nvidia-smi --query-gpu=name,driver_version,compute_cap --format=csv,noheader >> "$EVIDENCE" 2>&1 \
  || fail "nvidia-smi unavailable"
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

# --- compile the device driver with the exact CUDA flags used by the build ---
INCS="\
  -I$CPU/install/tchem/include/tchem \
  -I$R/install/tines/include/tines \
  -I$R/install/kokkos/include \
  -I$CPU/install/openblas/include \
  -I$CPU/install/yaml/include"
say "=== compile CUDA validator (nvcc_wrapper, sm_75, g++-11) ==="
"$WRAP" -DKOKKOS_DEPENDENCE -expt-extended-lambda -Wext-lambda-captures-this \
  -expt-relaxed-constexpr -arch=sm_75 -std=c++14 -O0 \
  $INCS -c "$R/validate_gpu.cpp" -o "$V/validate_gpu.o" >> "$EVIDENCE" 2>&1 \
  || fail "CUDA validator compile failed"
say "VALIDATOR_COMPILE_EXIT=0"

# --- link against GPU-built libraries (no CPU fallback library) ---
LIBS="-Wl,--start-group \
  $TChemLIB $TinesLIB $KokkosContainers $KokkosCore \
  $CPU/install/openblas/lib/libopenblas.a \
  $CPU/install/yaml/lib/libyaml-cpp.a \
  -Wl,--end-group -fopenmp -ldl -lpthread -lm -lcudart -lcuda"
say "=== link CUDA validator ==="
"$WRAP" -arch=sm_75 -std=c++14 -O0 "$V/validate_gpu.o" -o "$V/validate_gpu" \
  $LIBS >> "$EVIDENCE" 2>&1 || fail "CUDA validator link failed"
say "VALIDATOR_LINK_EXIT=0"

# --- execute the device kernels on the real GPU ---
MECH=$CPU/install/tchem/example/data/ignition-zero-d/gri3.0
[ -s "$MECH/chem.inp" ] && [ -s "$MECH/therm.dat" ] \
  || fail "missing GRI 3.0 mechanism data"
[ -s "$CPU/validate/states.bin" ] || fail "missing batched states"
rm -f "$V/gpu.bin"
say "=== run real CUDA device kernels ==="
( cd "$V" && ./validate_gpu \
    "$MECH/chem.inp" "$MECH/therm.dat" \
    "$CPU/validate/states.bin" "$V/gpu.bin" ) >> "$EVIDENCE" 2>&1 \
  || fail "CUDA validator run failed"
say "VALIDATOR_RUN_EXIT=0"
for token in 'KOKKOS_ENABLE_CUDA=1' 'EXEC_IS_KOKKOS_CUDA=1' \
             'CUDA_GETDEVICECOUNT=0 count=' 'CUDA_DEVICE=' \
             'CUDA_KERNEL_LAST_ERROR=0 err=no error' 'GPU_EVAL_OK'; do
  grep -q "$token" "$EVIDENCE" || fail "missing device evidence: $token"
done

# --- compare device output to Cantera oracle and CPU TChem ---
say "=== compare GPU device output with Cantera oracle and CPU TChem ==="
python3 "$R/gpu_compare.py" "$V/gpu.bin" \
  "$CPU/validate/oracle.bin" "$CPU/validate/native.bin" \
  "$CPU/validate/meta.json" >> "$EVIDENCE" 2>&1 \
  || fail "GPU/CPU/oracle numeric comparison failed"
grep -q '^OVERALL: PASS$' "$EVIDENCE" || fail "numeric comparison did not report OVERALL: PASS"

say "PHYSX_TCHEM_NATIVE_GPU_PASS"
exit 0
