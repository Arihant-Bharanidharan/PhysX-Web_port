#!/usr/bin/env bash
# M32.2: serial MX450 production public-API profiling; no GPU concurrency.
set -euo pipefail
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
gpu_root="${PXW_CUDA_ROOT:-/mnt/d/TEMP/chem-native-gpu}"
cpu_root="${PXW_CHEM_CPU_ROOT:-/mnt/d/TEMP/chem-native}"
out="${PXW_PROFILE_DIR:-/tmp/physx-m32-2-cuda}"
baseline="${PXW_BASELINE_COMMIT:-4f6cdd7}"
mkdir -p "$out"
wrapper="$gpu_root/bin/nvcc_wrapper"
export NVCC_WRAPPER_DEFAULT_COMPILER="${NVCC_WRAPPER_DEFAULT_COMPILER:-/usr/bin/g++-11}"
export CC="${CC:-/usr/bin/gcc-11}"
export PXW_CHEM_PROFILE=1
tc="$(find "$gpu_root/install/tchem" -name libtchem.a -print -quit)"
tn="$(find "$gpu_root/install/tines" -name libtines.a -print -quit)"
[[ -s "$tc" && -s "$tn" && -x "$wrapper" ]] || { echo 'Missing CUDA TChem/Tines toolchain' >&2; exit 1; }
inc=(-I"$repo/bindings/c" -I"$gpu_root/install/tchem/include/tchem" -I"$gpu_root/install/tines/include/tines" -I"$gpu_root/install/kokkos/include" -I"$cpu_root/install/openblas/include" -I"$cpu_root/install/yaml/include")
flags=(-DKOKKOS_DEPENDENCE -expt-extended-lambda -Wext-lambda-captures-this -expt-relaxed-constexpr -arch=sm_75 -std=c++14 -O0)
libs=(-Wl,--start-group "$tc" "$tn" "$gpu_root/install/kokkos/lib/libkokkoscontainers.a" "$gpu_root/install/kokkos/lib/libkokkoscore.a" "$cpu_root/install/openblas/lib/libopenblas.a" "$cpu_root/install/yaml/lib/libyaml-cpp.a" -Wl,--end-group -fopenmp -ldl -lpthread -lm -lcudart -lcuda)
git -C "$repo" show "$baseline:bindings/c/pxw_chemistry.cpp" > "$out/baseline.cpp"
printf 'SOURCE baseline=%s current=%s\n' "$baseline" "$(git -C "$repo" rev-parse HEAD)"
sha256sum "$out/baseline.cpp" "$repo/bindings/c/pxw_chemistry.cpp" "$repo/tests/native/pxw_chemistry_public_api_cuda.cpp"
nvidia-smi --query-gpu=name,driver_version,memory.total,compute_cap --format=csv,noheader
nice -n 10 "$wrapper" "${flags[@]}" "${inc[@]}" -c "$repo/tests/native/pxw_chemistry_public_api_cuda.cpp" -o "$out/driver.o"
for variant in baseline optimized; do
  src="$out/baseline.cpp"; [[ "$variant" == optimized ]] && src="$repo/bindings/c/pxw_chemistry.cpp"
  nice -n 10 "$wrapper" "${flags[@]}" "${inc[@]}" -c "$src" -o "$out/$variant.o"
  nice -n 10 "$wrapper" -arch=sm_75 -std=c++14 -O0 "$out/driver.o" "$out/$variant.o" -o "$out/$variant" "${libs[@]}"
done
mech="$cpu_root/install/tchem/example/data/ignition-zero-d/gri3.0"
for trial in 1 2 3; do
  for variant in baseline optimized; do
    nice -n 10 "$out/$variant" "$mech/chem.inp" "$mech/therm.dat" "$cpu_root/validate/states.bin" "$out/$variant-$trial.bin" > "$out/$variant-$trial.log"
    grep -q 'PROFILE_BATCH_RESIZE_PASS' "$out/$variant-$trial.log"
    grep -q 'VERIFIED_CAPS_GPU=0x280d' "$out/$variant-$trial.log"
    grep -q 'GPU_EVAL_OK' "$out/$variant-$trial.log"
    python3 "$gpu_root/gpu_compare.py" "$out/$variant-$trial.bin" "$cpu_root/validate/oracle.bin" "$cpu_root/validate/native.bin" "$cpu_root/validate/meta.json" > "$out/$variant-$trial-compare.log"
    grep -q '^OVERALL: PASS$' "$out/$variant-$trial-compare.log"
  done
done
python3 "$repo/scripts/m32_2_cuda_summary.py" "$out"
