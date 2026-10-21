# AGENTS.md — NVIDIA PhysX Repository

## PhysX-Web rules

- M0 is a regression baseline: run `./scripts/test-m0.sh` before extending M1.
- Use real upstream PhysX only; never add a JavaScript physics fallback.
- Keep upstream divergence minimal and document every direct `physx/` patch.
- WSL2 is the canonical native reference environment; do not use the broken Windows MinGW 6.3 toolchain.
- Validate both native and WASM paths; browser verification remains required after WASM changes.
- Favor bulk APIs, TypedArray/SoA views, and batched operations over chatty JS/WASM calls.
- Do not begin WebGPU, pthread architecture, or CUDA replacement work before its scheduled milestone.
- Never claim a test was executed unless it was actually run and its result recorded.
- Read `HANDOFF.md` before changing PhysX-Web code.

## ovphysx (primary AI-agent use case)

Self-contained Python/C library for USD-based physics simulation — the fastest
path to running PhysX from Python for reinforcement learning and robotics.

```bash
pip install ovphysx
```

- **Documentation:** https://nvidia-omniverse.github.io/PhysX/ovphysx/index.html
- **Source subfolder:** [`ovphysx/`](ovphysx/)
- **Samples:** `ovphysx/tests/python_samples/` (hello_world.py, clone.py, etc.)

The installed wheel ships `SKILLS.md` with step-by-step playbooks for common
tasks (scene loading, environment cloning, tensor bindings, resetting).

## Other projects in this repo

| Directory | What it is |
|---|---|
| [`physx/`](physx/) | PhysX SDK — C++ real-time physics engine |
| [`blast/`](blast/) | Blast SDK — destruction and fracture simulation |
| [`flow/`](flow/) | Flow SDK — fluid and fire simulation |
| [`omni/`](omni/) | Omniverse PhysX extensions for Kit-based apps |

Each subfolder has its own README with build and usage instructions.
