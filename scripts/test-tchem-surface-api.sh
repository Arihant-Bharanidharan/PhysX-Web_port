#!/usr/bin/env bash
# CPU TChem surface API gate plus direct Cantera numerical differential.
set -euo pipefail
R=/mnt/d/TEMP/chem-native
REPO=/mnt/d/physx-web
V=$R/validate
D=$R/install/tchem/example/data/plug-flow-reactor/PT
mkdir -p "$V"
source /mnt/d/TEMP/chem-venv/bin/activate
INCS="-I$REPO/bindings/c -I$R/install/tchem/include/tchem -I$R/install/tines/include/tines -I$R/install/kokkos/include -I$R/install/openblas/include -I$R/install/yaml/include -I$R/build/kokkos"
LIBS="-Wl,--start-group $R/install/tchem/OFF/libtchem.a $R/install/tines/lib/libtines.a $R/install/kokkos/lib/libkokkoscontainers.a $R/install/kokkos/lib/libkokkoscore.a $R/install/openblas/lib/libopenblas.a $R/install/yaml/lib/libyaml-cpp.a -Wl,--end-group -fopenmp -ldl -lpthread -lm -lgfortran"
g++ -std=c++14 -O0 -fopenmp $INCS \
  "$REPO/bindings/c/pxw_chemistry.cpp" \
  "$REPO/tests/native/pxw_chem_surface_api.cpp" \
  -o "$V/pxw_chem_surface_api" $LIBS
ck2yaml --input="$D/chem.inp" --thermo="$D/therm.dat" --surface="$D/chemSurf.inp" --output="$V/pt-surface.yaml" --quiet
"$V/pxw_chem_surface_api" "$D/chem.inp" "$D/therm.dat" "$D/chemSurf.inp" \
  "$D/thermSurf.dat" "$D/inputGas.dat" "$D/inputSurfGas.dat" "$V/tchem-surface.json"
python "$REPO/scripts/compare-tchem-surface-cantera.py" \
  "$V/tchem-surface.json" "$V/pt-surface.yaml" "$D/inputGas.dat" "$D/inputSurfGas.dat"