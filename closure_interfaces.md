# Orchestrator — closure integration contract (reference only)

This file is a read-only coordination artifact. Specialists own their isolated worktrees and exclusive files. No specialist edits this file.

## Starting commit
`2f7a68c92d70d993343e9693918d5ca7e18fbe79`

## Lane ownership
- FLUID-NUMERICS: `platform/web/m30_fluid_engine.js`, `m30_sparse_fluid.js`, new `m30_numerics_ref.js`, `scripts/verify_fluid_numerics.mjs`
- DISTRIBUTED-WORLD: `platform/web/m29_streaming_world.js`, new `m29_fem_partition.js`, `scripts/verify_distributed_world.mjs`
- WGSL-EXTENSIONS: `platform/web/m28_kernel_engine.js`, `m28_kernel_abi.d.ts`, new `m28_wgsl_structural.js`, `m28_fluid_bridge.js`, `scripts/verify_fluid_extensions.mjs`
- CHEMISTRY: new `platform/web/m30_chemistry_bridge.js`, `scripts/verify_chemistry_backend.mjs`, `THIRD_PARTY_CHEMISTRY.md`, `tools/chemistry/*`
- VERIFICATION: new `scripts/verify_full_mixed_world.mjs`, `scripts/lib_gate_runner2.mjs`, `scripts/verify_gate_isolation.mjs`, `DETERMINISM_EVIDENCE.md`

Shared backend `webgpu_backend.js` is NOT owned by any specialist; required edits go into each lane's `PROPOSALS.md` for orchestrator application.

## Interface boundaries (frozen)
- Fluid numerics <-> distributed worlds: stable tile identity, shared face ownership, resident neighbor lookup, sparse memory accounting, origin transforms, particle migration.
- Fluid numerics <-> chemistry: conservative species flux, temperature/enthalpy transport, composition updates, density update, chemical source integration, prescribed divergence source.
- Fluid numerics <-> WGSL: read-only fluid resource ABI, controlled staged contributions before projection, reprojection policy.
- Distributed worlds <-> WGSL: resource generation, stable tile identity, activation/eviction notifications, persistent extension state.
- All <-> verification: canonical state descriptors, snapshot schemas, deterministic event ordering, numerical diagnostics, reproducible fixtures.

## Integration order
1. Fluid numerics (numerical correctness first).
2. Distributed world residency.
3. WGSL extensions.
4. Chemistry bridge (likely dependency-blocked with evidence).
5. Verification harnesses.
6. Resolve patch proposals into `webgpu_backend.js`.
7. Focused gates -> full mixed world -> clean committed-source verification.

## Non-negotiables
- No fake PASS, no JS physics fallback, no hidden CPU fallback, no weakened assertions, no hardcoded hashes.
- Same-device Tier A only; no cross-vendor determinism claim.
- Preserve M25/M26/M27 invariants and all existing gate counts.
- Explicit-path staging only.
