#!/usr/bin/env bash
# Inspect pinned upstream chemistry sources. Evidence for THIRD_PARTY_CHEMISTRY.md.
set +e
V=/mnt/d/TEMP/opencode/closure-chemistry/tools/chemistry/vendor
for name in cantera TChem Tines; do
  d="$V/$name"
  echo "==================== $name ===================="
  echo "--- HEAD / describe ---"
  git -C "$d" rev-parse HEAD 2>/dev/null
  git -C "$d" describe --tags --always 2>/dev/null
  echo "--- top-level entries ---"
  ls -1 "$d" | head -60
  echo "--- LICENSE files ---"
  find "$d" -maxdepth 2 -iname '*license*' -o -iname '*licence*' -o -iname 'copying*' 2>/dev/null | head -20
  echo "--- BUILD system markers ---"
  find "$d" -maxdepth 2 \( -name 'CMakeLists.txt' -o -name 'SConscript' -o -name 'SConstruct' -o -name 'Makefile' -o -name '*.cmake' \) 2>/dev/null | head -25
  echo "--- submodules ---"
  cat "$d/.gitmodules" 2>/dev/null || echo "(no .gitmodules)"
  echo "--- dependency manifests ---"
  find "$d" -maxdepth 3 \( -iname 'environment*.yml' -o -iname 'environment*.yaml' -o -iname 'requirements*.txt' -o -iname 'vcpkg.json' -o -iname 'conanfile*' -o -name 'pyproject.toml' -o -name 'setup.py' \) 2>/dev/null | head -25
  echo
done
