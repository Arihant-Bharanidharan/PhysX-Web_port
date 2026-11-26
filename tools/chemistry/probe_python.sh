#!/usr/bin/env bash
# Probe Python/package-manager availability for a native Cantera build.
set +e
echo "=== python3 version ==="
python3 --version
echo "=== python3 -m pip ==="
python3 -m pip --version 2>&1 | head -3
echo "=== python3 -m ensurepip ==="
python3 -m ensurepip --version 2>&1 | head -3
echo "=== python3 modules ==="
for m in numpy scons Cython yaml ruamel.yaml; do
  python3 -c "import $m; print('$m OK', getattr($m,'__version__','?'))" 2>&1 | head -1
done
echo "=== sudo non-interactive ==="
sudo -n true 2>&1 | head -3; echo "sudo_exit=$?"
echo "=== apt-cache scons/python3-scons ==="
apt-cache policy scons python3-scons python3-pip 2>&1 | head -20
echo "=== scons command ==="
command -v scons || echo "(no scons)"
