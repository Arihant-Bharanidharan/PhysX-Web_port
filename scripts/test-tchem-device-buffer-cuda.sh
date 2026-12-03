#!/usr/bin/env bash
# Device-resident TChem ABI parity and transfer-count gate.
set -euo pipefail
R=/mnt/d/TEMP/chem-native-gpu
CPU=/mnt/d/TEMP/chem-native
REPO=/mnt/d/physx-web
V=$R/validate
WRAP=$R/bin/nvcc_wrapper
mkdir -p "$V"
export NVCC_WRAPPER_DEFAULT_COMPILER=/usr/bin/g++-11
export CC=/usr/bin/gcc-11

TChemLIB=$(find "$R/install/tchem" -name 'libtchem.a' -print -quit)
TinesLIB=$(find "$R/install/tines" -name 'libtines.a' -print -quit)
KokkosCore=$(find "$R/install/kokkos" -name 'libkokkoscore.a' -print -quit)
KokkosContainers=$(find "$R/install/kokkos" -name 'libkokkoscontainers.a' -print -quit)
for lib in "$TChemLIB" "$TinesLIB" "$KokkosCore" "$KokkosContainers"; do test -s "$lib"; done

INCS="-I$REPO/bindings/c -I$R/install/tchem/include/tchem -I$R/install/tines/include/tines -I$R/install/kokkos/include -I$CPU/install/openblas/include -I$CPU/install/yaml/include"
FLAGS="-DKOKKOS_DEPENDENCE -expt-extended-lambda -Wext-lambda-captures-this -expt-relaxed-constexpr -arch=sm_75 -std=c++14 -O0"
"$WRAP" $FLAGS $INCS -c "$REPO/bindings/c/pxw_chemistry.cpp" -o "$V/pxw_chemistry_device_buffer.o"
"$WRAP" $FLAGS $INCS -c "$REPO/tests/native/pxw_chem_device_buffer_cuda.cpp" -o "$V/pxw_chem_device_buffer_cuda.o"
"$WRAP" -arch=sm_75 -std=c++14 -O0 "$V/pxw_chemistry_device_buffer.o" "$V/pxw_chem_device_buffer_cuda.o" \
  -o "$V/pxw_chem_device_buffer_cuda" \
  -Wl,--start-group "$TChemLIB" "$TinesLIB" "$KokkosContainers" "$KokkosCore" \
  "$CPU/install/openblas/lib/libopenblas.a" "$CPU/install/yaml/lib/libyaml-cpp.a" \
  -Wl,--end-group -fopenmp -ldl -lpthread -lm -lcudart -lcuda

MECH=$CPU/install/tchem/example/data/ignition-zero-d/gri3.0
"$V/pxw_chem_device_buffer_cuda" "$MECH/chem.inp" "$MECH/therm.dat" \
  "$CPU/validate/states.bin" "$V/device_buffer_output.bin"
