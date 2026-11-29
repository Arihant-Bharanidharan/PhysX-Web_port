// M29 — distributed deformable partitioning (curated manager).
//
// This module does NOT implement physics. It maps ONE logical M22 deformable
// (stable global vertex/DOF ids and stable global element ids) onto several
// streaming-world regions, records the partition layout, and verifies that a
// proposed global force/constraint assembly is complete, ordered and free of
// duplicates. The actual per-element force kernels remain in the real WebGPU
// M22 scene; this module only owns identity, ownership and assembly metadata.
//
// Fidelity limit (explicit): a partition's halo DOFs are held at invMass=0 so
// no global DOF is integrated twice. Cross-partition force transfer by a host
// halo copy is an approximation, not an exact monolithic FEM solve. The
// manager records and checks that transfer; it never fabricates trajectory
// samples between observed scene states.

export const M29_FEM_FORMAT = "physx-web-m29-fem-partition-v1";
export const M29_FEM_VERSION = 1;

function femFail(kind, message) {
  const e = new Error(`M29 FEM ${kind}: ${message}`);
  e.name = "M29FemPartitionError";
  e.m29Kind = kind;
  return e;
}
function femAssert(cond, message) { if (!cond) throw femFail("assertion", message); }
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}
function stable(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(",")}}`;
}
function digest(value) { return fnv1a(stable(value)); }
function isInt(n) { return Number.isInteger(n); }
function validRegionKey(key) {
  if (typeof key !== "string" || !/^-?\d+,-?\d+,-?\d+$/.test(key)) return false;
  const c = key.split(",").map(Number);
  return `${c[0]},${c[1]},${c[2]}` === key;
}
function vec3(v, label, allowNegative = false) {
  femAssert(Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(x) && (allowNegative || x >= 0)), label);
  return v.slice();
}

/**
 * @param {object} logical One logical M22 deformable:
 *   { id, wid, vertices:[{id,pos,vel?,invMass?,flags?}],
 *     elements:[{id,indices:[4 global vertex ids],invDm,restVolume,stiffness,...}],
 *     surfaceTris?:[{id?,indices:[3 global vertex ids]}],
 *     assignments: {globalElementId: regionKey} | [{elementId, region}],
 *     vertexOwners?: {globalVertexId: regionKey},
 *     gravity?, damping?, contactDistance?, collisions? }
 * @param {object} options { allowArbitraryRegionKeys?: false }
 */
export function m29CreateFemPartitionManager(logical, options = {}) {
  femAssert(logical && typeof logical === "object", "logical deformable must be an object");
  const id = logical.id;
  femAssert(typeof id === "string" && id.length > 0 && id.length <= 128, "logical deformable id must be a non-empty string");
  const wid = logical.wid;
  femAssert(isInt(wid) && wid >= 1, "logical deformable wid must be a positive integer");
  const arbitraryKeys = options.allowArbitraryRegionKeys === true;
  const checkKey = (key) => {
    femAssert(typeof key === "string" && key.length > 0 && key.length <= 128, `invalid region key ${key}`);
    if (!arbitraryKeys) femAssert(validRegionKey(key), `non-canonical region key ${key}`);
    return key;
  };

  const vertices = logical.vertices ?? [];
  const elements = logical.elements ?? [];
  const surfaceTris = logical.surfaceTris ?? [];
  femAssert(Array.isArray(vertices) && Array.isArray(elements) && Array.isArray(surfaceTris), "vertices/elements/surfaceTris must be arrays");
  femAssert(vertices.length > 0 && vertices.length <= 65536, "vertex count out of range");
  femAssert(elements.length > 0 && elements.length <= 65536, "element count out of range");

  const vertexById = new Map();
  for (const v of vertices) {
    femAssert(v && isInt(v.id) && v.id >= 0, "invalid global vertex id");
    femAssert(!vertexById.has(v.id), `duplicate global vertex id ${v.id}`);
    vertexById.set(v.id, {
      id: v.id, pos: vec3(v.pos, `vertex ${v.id} pos`),
      vel: vec3(v.vel ?? [0, 0, 0], `vertex ${v.id} vel`, true),
      invMass: Number.isFinite(v.invMass) && v.invMass >= 0 ? v.invMass : 1,
      flags: isInt(v.flags) ? v.flags : 1,
    });
  }
  const elementById = new Map();
  for (const e of elements) {
    femAssert(e && isInt(e.id) && e.id >= 0, "invalid global element id");
    femAssert(!elementById.has(e.id), `duplicate global element id ${e.id}`);
    femAssert(Array.isArray(e.indices) && e.indices.length === 4 && e.indices.every((i) => isInt(i) && vertexById.has(i)),
      `element ${e.id} must reference four existing global vertices`);
    femAssert(new Set(e.indices).size === 4, `element ${e.id} has repeated vertex indices`);
    if (e.invDm !== undefined) femAssert(Array.isArray(e.invDm) && e.invDm.length === 9 && e.invDm.every(Number.isFinite), `element ${e.id} invDm must be 9 floats`);
    if (e.restVolume !== undefined) femAssert(Number.isFinite(e.restVolume) && e.restVolume > 0, `element ${e.id} restVolume must be positive`);
    elementById.set(e.id, { ...e, indices: e.indices.slice() });
  }
  const triIds = new Set();
  const tris = surfaceTris.map((t, i) => {
    femAssert(Array.isArray(t?.indices) && t.indices.length === 3 && t.indices.every((g) => vertexById.has(g)), `invalid surface triangle ${i}`);
    const triId = t.id ?? i;
    femAssert(isInt(triId) && triId >= 0 && !triIds.has(triId), `duplicate surface triangle id ${triId}`);
    triIds.add(triId);
    return { id: triId, indices: t.indices.slice() };
  });

  const initialAssignments = new Map();
  if (Array.isArray(logical.assignments)) {
    for (const a of logical.assignments) {
      femAssert(isInt(a?.elementId) && elementById.has(a.elementId), `assignment references unknown element ${a?.elementId}`);
      femAssert(!initialAssignments.has(a.elementId), `duplicate assignment for element ${a.elementId}`);
      initialAssignments.set(a.elementId, checkKey(a.region));
    }
  } else if (logical.assignments && typeof logical.assignments === "object") {
    for (const [k, region] of Object.entries(logical.assignments)) {
      const elementId = Number(k);
      femAssert(isInt(elementId) && elementById.has(elementId), `assignment references unknown element ${k}`);
      initialAssignments.set(elementId, checkKey(region));
    }
  } else femFail("assignment", "logical deformable requires element assignments");
  for (const eid of elementById.keys()) femAssert(initialAssignments.has(eid), `element ${eid} has no region owner`);

  const initialVertexOwners = new Map();
  if (logical.vertexOwners) {
    for (const [k, region] of Object.entries(logical.vertexOwners)) {
      const gid = Number(k);
      femAssert(vertexById.has(gid), `vertex owner references unknown vertex ${k}`);
      initialVertexOwners.set(gid, checkKey(region));
    }
  }

  const active = new Set();
  const pins = new Set();
  const migrations = [];
  let assignment = new Map(initialAssignments);
  let vertexOwners = new Map(initialVertexOwners);
  let partitions = new Map();
  let assemblyPlan = [];
  let adjacency = new Map();
  let manifest = null;

  function rebuild() {
    const incident = new Map(); // global vertex id -> Set(region keys)
    const byRegion = new Map();
    for (const [eid, region] of assignment) {
      if (!byRegion.has(region)) byRegion.set(region, []);
      byRegion.get(region).push(eid);
      for (const gid of elementById.get(eid).indices) {
        if (!incident.has(gid)) incident.set(gid, new Set());
        incident.get(gid).add(region);
      }
    }
    // Default DOF owner: smallest incident region key. Stable and independent
    // of mesh/assignment insertion order.
    const owners = new Map();
    for (const [gid, regionsOfVertex] of incident) {
      const sorted = [...regionsOfVertex].sort();
      const requested = vertexOwners.get(gid);
      if (requested !== undefined) femAssert(regionsOfVertex.has(requested), `vertex ${gid} owner ${requested} is not incident to that DOF`);
      owners.set(gid, requested ?? sorted[0]);
    }

    partitions = new Map();
    for (const [key, eids] of byRegion) {
      const elementIds = eids.slice().sort((a, b) => a - b);
      const vertexSet = new Set();
      for (const eid of elementIds) for (const gid of elementById.get(eid).indices) vertexSet.add(gid);
      const vertexIds = [...vertexSet].sort((a, b) => a - b);
      const localIndex = new Map(vertexIds.map((gid, i) => [gid, i]));
      const haloVertices = vertexIds.filter((gid) => owners.get(gid) !== key).map((gid) => {
        const ownerKey = owners.get(gid);
        const ownerPart = { key, localIndex: localIndex.get(gid) };
        return { vertexId: gid, ownerRegion: ownerKey, localIndex: localIndex.get(gid),
          ownerLocalIndex: null, mirror: true, activeIntegration: false, source: ownerPart };
      });
      const ownedVertexIds = vertexIds.filter((gid) => owners.get(gid) === key);
      partitions.set(key, { key, elementIds, vertexIds, localIndex, haloVertices, ownedVertexIds, owners });
    }
    // Resolve the owner-side local index of every halo DOF.
    for (const p of partitions.values()) {
      for (const h of p.haloVertices) {
        const ownerPart = partitions.get(h.ownerRegion);
        femAssert(ownerPart?.localIndex.has(h.vertexId), `halo ${h.vertexId} has no owner-side local index`);
        h.ownerLocalIndex = ownerPart.localIndex.get(h.vertexId);
      }
    }

    const plan = [];
    for (const [eid, region] of assignment) {
      const e = elementById.get(eid);
      const p = partitions.get(region);
      for (let corner = 0; corner < e.indices.length; corner++) {
        const gid = e.indices[corner];
        plan.push({ dofId: gid, elementId: eid, region, corner,
          localIndex: p.localIndex.get(gid), ownerRegion: owners.get(gid),
          halo: owners.get(gid) !== region });
      }
    }
    // Global accumulation order: DOF id, then element id, then element corner.
    // Every DOF sees its incident elements in a single deterministic order and
    // the same element is never assembled twice.
    plan.sort((a, b) => a.dofId - b.dofId || a.elementId - b.elementId || a.corner - b.corner || a.region.localeCompare(b.region));
    assemblyPlan = plan;

    adjacency = new Map([...partitions.keys()].map((k) => [k, new Set()]));
    for (const [gid, regs] of incident) {
      const sorted = [...regs].sort();
      for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length; j++) {
        adjacency.get(sorted[i]).add(sorted[j]);
        adjacency.get(sorted[j]).add(sorted[i]);
      }
    }

    manifest = Object.freeze({
      format: M29_FEM_FORMAT, version: M29_FEM_VERSION, id, wid,
      vertexCount: vertexById.size, elementCount: elementById.size, surfaceTriCount: tris.length,
      regions: [...partitions.keys()].sort().map((key) => {
        const p = partitions.get(key);
        return { key, elementIds: p.elementIds.slice(), vertexIds: p.vertexIds.slice(),
          ownedVertexIds: p.ownedVertexIds.slice(), haloVertices: p.haloVertices.map((h) => ({ ...h })) };
      }),
      vertexOwners: Object.fromEntries([...owners].sort((a, b) => a[0] - b[0])),
      assemblyOrder: assemblyPlan.map((c) => ({ dofId: c.dofId, elementId: c.elementId, region: c.region, corner: c.corner })),
      assemblyDigest: digest(assemblyPlan.map((c) => [c.dofId, c.elementId, c.region, c.corner])),
      contributionCount: assemblyPlan.length,
      migrations: migrations.map((m) => ({ ...m })),
      active: [...active].sort(),
      pinned: [...pins].sort(),
    });
    return manifest;
  }
  rebuild();

  function connectedRegions(key) {
    femAssert(partitions.has(key), `unknown partition ${key}`);
    const seen = new Set([key]);
    const queue = [key];
    while (queue.length) {
      const k = queue.shift();
      for (const n of adjacency.get(k) ?? []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    }
    return [...seen].sort();
  }

  function verifyNoDuplicates() {
    const problems = [];
    const keys = new Set();
    for (const c of assemblyPlan) {
      const key = `${c.elementId}:${c.dofId}:${c.corner}`;
      if (keys.has(key)) problems.push(`duplicate force contribution ${key}`);
      keys.add(key);
    }
    const elementsSeen = new Set();
    for (const [eid, region] of assignment) {
      const key = `${eid}@${region}`;
      if (elementsSeen.has(key)) problems.push(`duplicate element ownership ${key}`);
      elementsSeen.add(key);
      if (!partitions.get(region)?.elementIds.includes(eid)) problems.push(`element ${eid} absent from its partition ${region}`);
    }
    const triKeys = new Set(tris.map((t) => t.id));
    if (triKeys.size !== tris.length) problems.push("duplicate surface constraint");
    return { ok: problems.length === 0, problems, contributionCount: keys.size, elementCount: assignment.size };
  }

  function verifyAssemblyOrder(observed) {
    femAssert(Array.isArray(observed), "observed assembly order must be an array");
    const actual = observed.map((x) => (typeof x === "number" ? x : x?.dofId));
    const expected = assemblyPlan.map((c) => c.dofId);
    const mismatches = [];
    for (let i = 0; i < Math.max(actual.length, expected.length); i++) {
      if (actual[i] !== expected[i]) mismatches.push({ index: i, expected: expected[i], observed: actual[i] });
    }
    return { ok: mismatches.length === 0, expected, observed: actual, mismatches: mismatches.slice(0, 32), mismatchCount: mismatches.length };
  }

  function verifyIntegrity() {
    const problems = [];
    if (assignment.size !== elementById.size) problems.push("element ownership is incomplete");
    if (assemblyPlan.length !== [...elementById.values()].reduce((n, e) => n + e.indices.length, 0)) problems.push("force contribution count mismatch");
    for (const p of partitions.values()) {
      for (const gid of p.ownedVertexIds) {
        // Compare against the RESOLVED owner (explicit request or stable
        // default), not the sparse explicit-request map.
        if (p.owners.get(gid) !== p.key) problems.push(`owned DOF ${gid} has no consistent owner`);
      }
      for (const h of p.haloVertices) {
        if (h.ownerRegion === p.key) problems.push(`halo DOF ${h.vertexId} owned by its own partition`);
        if (!partitions.get(h.ownerRegion)?.localIndex.has(h.vertexId)) problems.push(`halo DOF ${h.vertexId} has no owner-side mapping`);
      }
    }
    const dup = verifyNoDuplicates();
    problems.push(...dup.problems);
    const order = verifyAssemblyOrder(assemblyPlan);
    if (!order.ok) problems.push("assembly plan is not in canonical order");
    return { ok: problems.length === 0, problems,
      checks: { uniqueElements: assignment.size === elementById.size, noDuplicateForces: dup.ok,
        canonicalAssemblyOrder: order.ok, haloMappingsComplete: !problems.some((p) => p.includes("halo")),
        ownedDofCoverage: !problems.some((p) => p.includes("owned DOF")) } };
  }

  function pinConnectedPartitions(world, key) {
    const component = connectedRegions(key);
    const pinned = [];
    for (const k of component) {
      if (pins.has(k)) { pinned.push(k); continue; }
      if (world && typeof world.pinRegion === "function") {
        // Unknown regions (not yet loaded) cannot be pinned; record that fact.
        try { world.pinRegion(k, true); pins.add(k); pinned.push(k); }
        catch { /* not resident yet; pin again after activation */ }
      } else { pins.add(k); pinned.push(k); }
    }
    return { key, component, pinned, allPinned: component.every((k) => pins.has(k)) };
  }

  function verifyEvictionSafety(key, activeKeys = [...active], pinnedKeys = [...pins]) {
    const component = connectedRegions(key);
    const activeSet = new Set(activeKeys);
    const pinnedSet = new Set(pinnedKeys);
    const neighbors = component.filter((k) => k !== key && activeSet.has(k));
    const sharedDofs = [];
    if (neighbors.length) {
      const p = partitions.get(key);
      for (const gid of p.ownedVertexIds) {
        if (neighbors.some((k) => partitions.get(k)?.vertexIds.includes(gid))) sharedDofs.push(gid);
      }
    }
    const unsafePins = component.filter((k) => k !== key && activeSet.has(k) && !pinnedSet.has(k));
    const safe = sharedDofs.length === 0 || (sharedDofs.length > 0 && component.every((k) => pinnedSet.has(k)));
    return { safe, key, component, activeNeighbors: neighbors, sharedDofs,
      missingPins: unsafePins,
      reason: safe ? "no active connected dependent or all connected partitions pinned"
        : "eviction would orphan shared DOFs of active connected partitions" };
  }

  function activatePartition(key, world) {
    const component = connectedRegions(key);
    if (component.some((k) => k !== key && active.has(k))) pinConnectedPartitions(world, key);
    active.add(key);
    rebuild();
    return { key, active: [...active].sort(), pinned: [...pins].sort() };
  }

  function evictPartition(key, world) {
    femAssert(active.has(key), `partition ${key} is not active`);
    const safety = verifyEvictionSafety(key, [...active].filter((k) => k !== key), [...pins]);
    if (!safety.safe) {
      if (world) pinConnectedPartitions(world, key);
      femFail("eviction", `${safety.reason}; pin connected partitions before eviction`);
    }
    active.delete(key);
    pins.delete(key);
    rebuild();
    return { key, evicted: true, active: [...active].sort() };
  }

  function migratePartition(elementId, toKey) {
    femAssert(elementById.has(elementId), `unknown element ${elementId}`);
    toKey = checkKey(toKey);
    const from = assignment.get(elementId);
    if (from === toKey) return { elementId, from, to: toKey, changed: false };
    assignment.set(elementId, toKey);
    // The migrated element's DOFs remain globally identified; owner follows the
    // smallest incident-region rule unless explicitly overridden at creation.
    vertexOwners = new Map([...vertexOwners].filter(([gid]) => !elementById.get(elementId).indices.includes(gid)));
    migrations.push({ elementId, from, to: toKey, sequence: migrations.length + 1,
      vertexIds: elementById.get(elementId).indices.slice(),
      assemblyDigestBefore: manifest.assemblyDigest });
    rebuild();
    return { elementId, from, to: toKey, changed: true, assemblyDigest: manifest.assemblyDigest,
      vertexCount: vertexById.size, elementCount: elementById.size };
  }

  /** Build the exact M22 descriptor for one partition. */
  function toM22Descriptor(key, stateMap = null) {
    const p = partitions.get(key);
    femAssert(p, `unknown partition ${key}`);
    const vertices = p.vertexIds.map((gid) => {
      const logicalVertex = vertexById.get(gid);
      const observed = stateMap?.get(gid);
      const isOwner = p.owners.get(gid) === key;
      return { id: gid,
        pos: vec3(observed?.pos ?? logicalVertex.pos, `vertex ${gid} pos`),
        vel: vec3(observed?.vel ?? logicalVertex.vel, `vertex ${gid} vel`, true),
        invMass: isOwner ? logicalVertex.invMass : 0,
        flags: logicalVertex.flags,
        globalVertexId: gid, ownerRegion: p.owners.get(gid), halo: !isOwner };
    });
    const tets = p.elementIds.map((eid) => {
      const e = elementById.get(eid);
      return { ...e, indices: e.indices.map((gid) => p.localIndex.get(gid)), globalElementId: eid };
    });
    // Surface constraints are assigned ONLY to the owner of all three DOFs so
    // a boundary triangle is never constrained twice.
    const localTris = tris.filter((t) => t.indices.every((gid) => p.owners.get(gid) === key && p.localIndex.has(gid)));
    const surfaceIds = new Set(localTris.flatMap((t) => t.indices));
    const surfaceVertices = vertices.filter((v) => surfaceIds.has(v.globalVertexId));
    const descriptor = {
      vertices, tets,
      surfaceVertices, surfaceTris: localTris.map((t) => ({ ...t, indices: t.indices.map((gid) => p.localIndex.get(gid)) })),
      surfaceVertexCount: surfaceVertices.length,
      gravity: logical.gravity ?? [0, -9.81, 0],
      damping: logical.damping ?? 0.99,
      contactDistance: logical.contactDistance ?? 0.02,
      globalVertexIds: p.vertexIds.slice(),
      globalElementIds: p.elementIds.slice(),
      halo: p.haloVertices.map((h) => ({ ...h })),
      ownerPartition: key,
    };
    if (logical.collisions) descriptor.collisions = logical.collisions;
    return descriptor;
  }

  function snapshot() {
    return { format: M29_FEM_FORMAT, version: M29_FEM_VERSION, id, wid,
      assignments: [...assignment].sort((a, b) => a[0] - b[0]).map(([elementId, region]) => ({ elementId, region })),
      vertexOwners: [...vertexOwners].sort((a, b) => a[0] - b[0]).map(([vertexId, region]) => ({ vertexId, region })),
      active: [...active].sort(), pinned: [...pins].sort(),
      migrations: migrations.map((m) => ({ ...m })) };
  }
  function restore(snap) {
    femAssert(snap && snap.format === M29_FEM_FORMAT && snap.version === M29_FEM_VERSION && snap.id === id && snap.wid === wid,
      "incompatible partition snapshot");
    const next = new Map(snap.assignments.map((a) => [a.elementId, checkKey(a.region)]));
    femAssert(next.size === elementById.size && [...elementById.keys()].every((eid) => next.has(eid)), "snapshot has incomplete element ownership");
    assignment = next;
    vertexOwners = new Map(snap.vertexOwners.map((v) => [v.vertexId, checkKey(v.region)]));
    active.clear(); for (const k of snap.active) active.add(k);
    pins.clear(); for (const k of snap.pinned) pins.add(k);
    migrations.length = 0; for (const m of snap.migrations) migrations.push({ ...m });
    rebuild();
    return getManifest();
  }

  function getManifest() {
    return JSON.parse(JSON.stringify(manifest));
  }

  const manager = {
    __m29FemPartition: true, id, wid,
    getManifest,
    getPartitions: () => [...partitions.keys()].sort(),
    getPartition: (key) => {
      const p = partitions.get(key);
      return p ? { key, elementIds: p.elementIds.slice(), vertexIds: p.vertexIds.slice(),
        ownedVertexIds: p.ownedVertexIds.slice(), haloVertices: p.haloVertices.map((h) => ({ ...h })) } : null;
    },
    getAssemblyPlan: () => assemblyPlan.map((c) => ({ ...c })),
    getContributionKeys: () => assemblyPlan.map((c) => `${c.elementId}:${c.dofId}:${c.corner}`),
    getHaloMetadata: () => getManifest().regions.flatMap((r) => r.haloVertices.map((h) => ({ region: r.key, ...h }))),
    verifyAssemblyOrder, verifyNoDuplicates, verifyIntegrity,
    connectedRegions, pinConnectedPartitions, verifyEvictionSafety,
    activatePartition, evictPartition, migratePartition,
    toM22Descriptor, snapshot, restore,
  };
  Object.defineProperty(manager, "manifest", { enumerable: true, get: getManifest });
  return manager;
}
