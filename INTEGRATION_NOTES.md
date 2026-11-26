# Distributed-world lane — integration notes

Swarm orchestration failed (ENOTFOUND opencode.ai); work was completed sequentially by the orchestrator in this isolated worktree.

Files changed:
- `platform/web/m29_streaming_world.js` — inactive-region policies (LOW_FREQUENCY_SIMULATION, BACKGROUND_SIMULATION), `registerDistributedDeformable`, `getDistributedDeformable`, `verifyDistributedAssembly`, `tickBackground`, `getInactiveRegionPolicy`, `getBackgroundStats`, stats/API wiring, auto-tick in step().
- `platform/web/m29_fem_partition.js` (new, from specialist partial work) — stable global vertex/element IDs, unique element ownership, deterministic assembly plan, halo DOF metadata, connected-partition pinning, eviction safety, migration, M22 descriptor conversion, snapshot/restore, integrity checks. Fixed `verifyIntegrity` to compare against resolved owners rather than the sparse explicit-request map.
- `scripts/verify_distributed_world.mjs` (new) — real WebGPU CDP gate, 7 scenarios.

Commands executed (in this worktree):
- `node scripts/verify_distributed_world.mjs` -> M29_DISTRIBUTED_WORLD_PASS, 7/7, adapter=webgpu
- `node scripts/m29_headless.mjs` -> M29_STREAMING_WORLDS_PASS, 50/50, exit 0

Remaining blockers: exact monolithic-equivalence numerical comparison for partitioned FEM displacement/forces is not implemented (manager verifies identity/ownership/assembly integrity, not element-force equality); background policies step the shared scene with documented fidelity limits and are not an exact independent per-region solve.
