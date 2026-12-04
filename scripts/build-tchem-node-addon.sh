#!/usr/bin/env bash
# Build the committed TChem C ABI and Node-API adapter against an existing,
# pinned TChem/Kokkos installation. This script never downloads or replaces
# toolchains. Usage: build-tchem-node-addon.sh cpu|cuda [output-dir].
set -euo pipefail

variant="${1:-}"
out="${2:-/mnt/d/physx-web/build/native-node/native}"
[[ "$variant" == cpu || "$variant" == cuda ]] || {
  echo "usage: $0 cpu|cuda [output-dir]" >&2
  exit 2
}

repo=/mnt/d/physx-web
cpu=/mnt/d/TEMP/chem-native
node_include=/tmp/m31c-toolchains/node-v22.4.0-linux-x64/include/node
mkdir -p "$out"
test -s "$node_include/node_api.h"

if [[ "$variant" == cpu ]]; then
  root="$cpu"
  kokkos_root="$root/install/kokkos-pic"
  [[ -d "$kokkos_root/include" ]] || kokkos_root="$root/install/kokkos"
  yaml_root="$root/install/yaml-pic"
  tines_root="$root/install/tines-pic"
  tchem_root="$root/install/tchem-pic"
  # The pre-existing validation archives are not PIC and cannot be embedded
  # safely in a Node shared object. Build isolated PIC variants from the same
  # pinned source trees and existing dependencies, never overwriting evidence.
  if [[ ! -s "$yaml_root/lib/libyaml-cpp.a" ]]; then
    cmake -S "$root/src/yaml-cpp" -B "$root/build/yaml-pic" \
      -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$yaml_root" \
      -DCMAKE_POSITION_INDEPENDENT_CODE=ON -DYAML_CPP_BUILD_TESTS=OFF \
      -DYAML_CPP_BUILD_TOOLS=OFF -DYAML_CPP_BUILD_CONTRIB=OFF -DYAML_CPP_INSTALL=ON
    cmake --build "$root/build/yaml-pic" --parallel 2
    cmake --install "$root/build/yaml-pic"
  fi
  if [[ ! -s "$tines_root/lib/libtines.a" ]]; then
    cmake -S "$root/src/tines/src" -B "$root/build/tines-pic" \
      -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$tines_root" \
      -DCMAKE_POSITION_INDEPENDENT_CODE=ON -DKokkos_DIR="$kokkos_root/lib/cmake/Kokkos" \
      -DKOKKOS_INSTALL_PATH="$kokkos_root" \
      -DOPENBLAS_INSTALL_PATH="$root/install/openblas" -DYAML_INSTALL_PATH="$yaml_root" \
      -DTINES_ENABLE_TPL_KOKKOS=ON -DTINES_ENABLE_TPL_OPENBLAS=ON \
      -DTINES_ENABLE_TPL_LAPACKE=ON -DTINES_ENABLE_TPL_YAML=ON \
      -DTINES_ENABLE_INSTALL=ON -DTINES_ENABLE_TEST=OFF -DTINES_ENABLE_EXAMPLE=OFF
    cmake --build "$root/build/tines-pic" --parallel 2
    cmake --install "$root/build/tines-pic"
  fi
  if [[ ! -s "$tchem_root/OFF/libtchem.a" && ! -s "$tchem_root/lib/libtchem.a" ]]; then
    cmake -S "$root/src/tchem/src" -B "$root/build/tchem-pic" \
      -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$tchem_root" \
      -DCMAKE_POSITION_INDEPENDENT_CODE=ON -DKokkos_DIR="$kokkos_root/lib/cmake/Kokkos" \
      -DKOKKOS_INSTALL_PATH="$kokkos_root" -DTines_DIR="$tines_root/lib/cmake/Tines" \
      -DTINES_INSTALL_PATH="$tines_root" \
      -DTCHEM_ENABLE_TPL_KOKKOS=ON -DTCHEM_ENABLE_TPL_TINES=ON \
      -DTCHEM_ENABLE_TEST=OFF -DTCHEM_ENABLE_EXAMPLE=OFF -DTCHEM_ENABLE_PYTHON=OFF
    cmake --build "$root/build/tchem-pic" --parallel 2
    cmake --install "$root/build/tchem-pic"
  fi
  compiler="${CXX:-g++}"
  tchem_lib="$(find "$tchem_root" -name libtchem.a -print -quit)"
  tines_lib="$(find "$tines_root" -name libtines.a -print -quit)"
  kokkos_containers="$kokkos_root/lib/libkokkoscontainers.a"
  kokkos_core="$kokkos_root/lib/libkokkoscore.a"
  tchem_inc="$tchem_root/include/tchem"
  tines_inc="$tines_root/include/tines"
  kokkos_inc="$kokkos_root/include"
  generated_inc="$kokkos_root/include"
  output="$out/physx_chemistry_cpu.node"
  flags=(-std=c++17 -O0 -fPIC -fopenmp)
else
  root=/mnt/d/TEMP/chem-native-gpu
  source_root="$cpu/src"
  kokkos_root="$root/install/kokkos-pic"
  yaml_root="$cpu/install/yaml-pic"
  tines_root="$root/install/tines-pic"
  compiler="$root/bin/nvcc_wrapper"
  export NVCC_WRAPPER_DEFAULT_COMPILER=/usr/bin/g++-11
  export CC=/usr/bin/gcc-11
  export CXX=/mnt/d/TEMP/chem-native-gpu/bin/nvcc_wrapper
  if [[ ! -s "$kokkos_root/lib/libkokkoscore.a" ]]; then
    cmake -S "$source_root/kokkos" -B "$root/build/kokkos-pic" \
      -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$kokkos_root" \
      -DCMAKE_POSITION_INDEPENDENT_CODE=ON -DCMAKE_CXX_COMPILER="$compiler" \
      -DCMAKE_CXX_COMPILER_AR=/usr/bin/gcc-ar-11 -DCMAKE_CXX_COMPILER_RANLIB=/usr/bin/gcc-ranlib-11 \
      -DCMAKE_CXX_STANDARD=14 -DKokkos_ENABLE_CUDA=ON -DKokkos_ENABLE_SERIAL=ON \
      -DKokkos_ENABLE_OPENMP=OFF -DKokkos_ENABLE_CUDA_LAMBDA=ON \
      -DKokkos_ENABLE_CUDA_CONSTEXPR=ON -DKokkos_ARCH_TURING75=ON \
      -DKokkos_ENABLE_TESTS=OFF -DKokkos_ENABLE_EXAMPLES=OFF
    cmake --build "$root/build/kokkos-pic" --parallel 2
    cmake --install "$root/build/kokkos-pic"
  fi
  if [[ ! -s "$tines_root/lib/libtines.a" ]]; then
    cmake -S "$source_root/tines/src" -B "$root/build/tines-pic" \
      -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$tines_root" \
      -DCMAKE_POSITION_INDEPENDENT_CODE=ON -DKokkos_DIR="$kokkos_root/lib/cmake/Kokkos" \
      -DKOKKOS_INSTALL_PATH="$kokkos_root" \
      -DOPENBLAS_INSTALL_PATH="$cpu/install/openblas" -DYAML_INSTALL_PATH="$yaml_root" \
      -DTINES_ENABLE_TPL_KOKKOS=ON -DTINES_ENABLE_TPL_OPENBLAS=ON \
      -DTINES_ENABLE_TPL_LAPACKE=ON -DTINES_ENABLE_TPL_YAML=ON \
      -DTINES_ENABLE_INSTALL=ON -DTINES_ENABLE_TEST=OFF -DTINES_ENABLE_EXAMPLE=OFF
    cmake --build "$root/build/tines-pic" --parallel 2
    cmake --install "$root/build/tines-pic"
  fi
  # Keep the pinned TChem archive intact. The public CUDA Node addon only needs
  # model loading, gas net production and gas rate-of-progress entry points.
  # A private export map plus section GC discards the unrelated C ABI routes;
  # PIC replacements are therefore limited to the five upstream objects in
  # that dependency closure.
  tchem_root="$root/install/tchem"
  tchem_lib="$(find "$tchem_root" -name libtchem.a -print -quit)"
  tchem_build="$root/build/tchem-pic"
  if [[ ! -f "$tchem_build/core/CMakeFiles/tchem.dir/build.make" ]]; then
    cmake -S "$source_root/tchem/src" -B "$tchem_build" \
      -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$root/install/tchem-pic" \
      -DCMAKE_POSITION_INDEPENDENT_CODE=ON -DCMAKE_CXX_COMPILER="$compiler" \
      -DCMAKE_CXX_COMPILER_AR=/usr/bin/gcc-ar-11 -DCMAKE_CXX_COMPILER_RANLIB=/usr/bin/gcc-ranlib-11 \
      -DCMAKE_CXX_STANDARD=14 -DKokkos_DIR="$kokkos_root/lib/cmake/Kokkos" \
      -DKOKKOS_INSTALL_PATH="$kokkos_root" -DTines_DIR="$tines_root/lib/cmake/Tines" \
      -DTINES_INSTALL_PATH="$tines_root" -DTCHEM_ENABLE_TPL_KOKKOS=ON \
      -DTCHEM_ENABLE_TPL_TINES=ON -DTCHEM_ENABLE_TEST=OFF \
      -DTCHEM_ENABLE_EXAMPLE=OFF -DTCHEM_ENABLE_PYTHON=OFF
  fi
  pic_objects=(
    TChem_KineticModelData.cpp.o
    TChem_NetProductionRatePerMass.cpp.o
    TChem_RateOfProgress.cpp.o
    TC_kmodint.cpp.o
    TC_kmodint_surface.cpp.o
  )
  for object in "${pic_objects[@]}"; do
    make -C "$tchem_build" -f core/CMakeFiles/tchem.dir/build.make \
      "core/CMakeFiles/tchem.dir/$object"
  done
  pic_archive="$out/libtchem-node-cuda-pic.a"
  cp "$tchem_lib" "$pic_archive"
  pic_paths=()
  for object in "${pic_objects[@]}"; do
    pic_paths+=("$tchem_build/core/CMakeFiles/tchem.dir/$object")
  done
  ar r "$pic_archive" "${pic_paths[@]}"
  ranlib "$pic_archive"
  tchem_lib="$pic_archive"
  node_exports="$out/chemistry-node.exports"
  printf '%s\n' '{ global: napi_register_module_v1; node_api_module_get_api_version_v1; local: *; };' > "$node_exports"
  tines_lib="$(find "$tines_root" -name libtines.a -print -quit)"
  kokkos_containers="$(find "$kokkos_root" -name libkokkoscontainers.a -print -quit)"
  kokkos_core="$(find "$kokkos_root" -name libkokkoscore.a -print -quit)"
  tchem_inc="$tchem_root/include/tchem"
  tines_inc="$tines_root/include/tines"
  kokkos_inc="$kokkos_root/include"
  generated_inc="$kokkos_root/include"
  output="$out/physx_chemistry_cuda.node"
  flags=(-DKOKKOS_DEPENDENCE -expt-extended-lambda -Wext-lambda-captures-this
    -expt-relaxed-constexpr -arch=sm_75 -std=c++14 -O0 -fPIC
    -ffunction-sections -fdata-sections -fvisibility=hidden)
  nvidia-smi --query-gpu=name,driver_version,compute_cap --format=csv,noheader
fi

openblas_inc="$cpu/install/openblas/include"
yaml_inc="$yaml_root/include"
openblas_lib="$cpu/install/openblas/lib/libopenblas.a"
yaml_lib="$yaml_root/lib/libyaml-cpp.a"
for path in "$tchem_lib" "$tines_lib" "$kokkos_containers" "$kokkos_core" \
  "$openblas_lib" "$yaml_lib" "$tchem_inc" "$tines_inc" "$kokkos_inc" \
  "$generated_inc"; do
  test -e "$path" || { echo "missing pinned TChem input: $path" >&2; exit 1; }
done

includes=(-I"$repo/bindings/c" -I"$tchem_inc" -I"$tines_inc" -I"$kokkos_inc"
  -I"$generated_inc" -I"$openblas_inc" -I"$yaml_inc")
base="${output%.node}"
if [[ "$variant" == cpu ]]; then
  "$compiler" "${flags[@]}" -fPIC "${includes[@]}" \
    -c "$repo/bindings/c/pxw_chemistry.cpp" -o "$base-cabi.o"
  "$compiler" -std=c++17 -O0 -fPIC -I"$node_include" -I"$repo/bindings/c" \
    -DNODE_GYP_MODULE_NAME=physx_chemistry \
    -c "$repo/bindings/node/pxw_chemistry_node_api.cpp" -o "$base-node.o"
  "$compiler" -shared -fopenmp "$base-cabi.o" "$base-node.o" -o "$output" \
    -Wl,--start-group "$tchem_lib" "$tines_lib" "$kokkos_containers" "$kokkos_core" \
    "$openblas_lib" "$yaml_lib" -Wl,--end-group -lgfortran -ldl -lpthread -lm
  rm -f "$base-cabi.o" "$base-node.o"
else
  "$compiler" "${flags[@]}" "${includes[@]}" -c "$repo/bindings/c/pxw_chemistry.cpp" -o "$base-cabi.o"
  g++-11 -std=c++17 -O0 -fPIC -DPXW_CHEM_NODE_CUDA -I"$node_include" -I"$repo/bindings/c" \
    -DNODE_GYP_MODULE_NAME=physx_chemistry -c "$repo/bindings/node/pxw_chemistry_node_api.cpp" -o "$base-node.o"
  "$compiler" -shared -arch=sm_75 "$base-cabi.o" "$base-node.o" -o "$output" \
    -Wl,--version-script="$node_exports" -Wl,--start-group "$tchem_lib" "$tines_lib" \
    "$kokkos_containers" "$kokkos_core" "$openblas_lib" "$yaml_lib" -Wl,--end-group \
    -Wl,--gc-sections -fopenmp -ldl -lpthread -lm -lcudart -lcuda
  rm -f "$base-cabi.o" "$base-node.o"
fi

if command -v file >/dev/null 2>&1; then file "$output"; else echo "BUILT_NODE_ADDON=$output"; fi
sha256sum "$output"
