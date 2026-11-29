// M30 — CPU reference for the dense/sparse fluid-numerics equivalence gate.
//
// This module contains NO physics engine: it only builds the identical
// manufactured staggered face field for both the dense MAC grid and the
// sparse tiled world, plus small statistics/comparison helpers. The GPU
// engines remain authoritative; this file is the controlled fixture that
// lets a real-WebGPU gate prove the two discretisations agree.

const TAU = Math.PI * 2;

/** +x face velocity at dense u-face index i (0..nx), amplitude a. */
export function faceU(i, nx, a = 0.1) { return a * Math.sin(TAU * i / nx); }
/** +y face velocity at dense v-face index j (0..ny), amplitude a. */
export function faceV(j, ny, a = 0.1) { return a * Math.sin(TAU * j / ny); }
/** +z face velocity: the manufactured field has no z component. */
export function faceW() { return 0; }

/**
 * Full dense-layout manufactured face arrays.
 * u[(nx+1)*ny*nz], v[nx*(ny+1)*nz], w[nx*ny*(nz+1)] using the same index
 * helpers as m30_fluid_engine.js GRID_DECL. Boundary faces (i=0/nx, j=0/ny)
 * evaluate to ~0, so the field is compatiple with the Neumann Poisson solve.
 */
export function manufacturedDenseFaces(nx, ny, nz, a = 0.1) {
  const u = new Float32Array((nx + 1) * ny * nz);
  const v = new Float32Array(nx * (ny + 1) * nz);
  const w = new Float32Array(nx * ny * (nz + 1));
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i <= nx; i++) u[i + (nx + 1) * (j + ny * k)] = faceU(i, nx, a);
      for (let i = 0; i < nx; i++) v[i + nx * (j + (ny + 1) * k)] = faceV(j, ny, a);
    }
  }
  return { u, v, w };
}

/**
 * Sparse cell-indexed manufactured faces. Iteration order matches
 * m30CreateSparseWorld.rebuildTopology: tiles in insertion order, then
 * lz, ly, lx (x fastest), so array index c is the active-cell index c.
 * For sparse cell c at global (gx,gy,gz), u[c] is its +x face, which equals
 * the dense u-face at index gx+1 (likewise v -> gy+1).
 */
export function manufacturedSparseFaces({ nx, ny, nz, tiles, tileSize = 8, amplitude = 0.1 } = {}) {
  if (!Array.isArray(tiles) || !tiles.length) throw new Error("m30_numerics_ref: tiles required");
  const perTile = tileSize * tileSize * tileSize;
  const total = tiles.length * perTile;
  const u = new Float32Array(total);
  const v = new Float32Array(total);
  const w = new Float32Array(total);
  let c = 0;
  for (const [tx, ty, tz] of tiles) {
    for (let lz = 0; lz < tileSize; lz++) {
      for (let ly = 0; ly < tileSize; ly++) {
        for (let lx = 0; lx < tileSize; lx++) {
          const gx = tx * tileSize + lx;
          const gy = ty * tileSize + ly;
          // +x / +y face of this cell == dense face index gx+1 / gy+1.
          u[c] = faceU(gx + 1, nx, amplitude);
          v[c] = faceV(gy + 1, ny, amplitude);
          w[c] = faceW();
          c++;
        }
      }
    }
  }
  return { u, v, w };
}

export function mean(a) {
  if (!a.length) return 0;
  let s = 0; for (let i = 0; i < a.length; i++) s += a[i];
  return s / a.length;
}
export function rms(a) {
  if (!a.length) return 0;
  let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  return Math.sqrt(s / a.length);
}
/**
 * RMS after removing the mean. The constant mode is a nullspace of the pure
 * Neumann Poisson operator, so each engine may pin the gauge differently
 * (dense: 1e-4 regularisation + mean-div removal, sparse: 1e-8). Only the
 * fluctuating pressure component drives the velocity projection, so this is
 * the gauge-invariant quantity that must agree across discretisations.
 */
export function centeredRms(a) {
  if (!a.length) return 0;
  const m = mean(a);
  let s = 0; for (let i = 0; i < a.length; i++) { const x = a[i] - m; s += x * x; }
  return Math.sqrt(s / a.length);
}
export function maxAbs(a) {
  let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]));
  return m;
}
export function summary(a) {
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < a.length; i++) { const x = a[i]; if (x < min) min = x; if (x > max) max = x; }
  if (!a.length) { min = 0; max = 0; }
  return { n: a.length, mean: mean(a), rms: rms(a), min, max };
}

/** Relative difference |a-b| / max(1,|a|,|b|) — bounded, safe near zero. */
export function relativeDiff(a, b) {
  return Math.abs(a - b) / Math.max(1, Math.abs(a), Math.abs(b));
}

/**
 * Compare two summary objects field-by-field. `tol` is a relative tolerance.
 * Returns { ok, label, fields } without throwing (the caller decides policy).
 */
export function compareSummary(actual, expected, tol, label = "field") {
  const keys = ["mean", "rms", "min", "max"];
  const fields = {};
  let ok = true;
  for (const k of keys) {
    const av = actual[k], ev = expected[k];
    const rel = relativeDiff(av, ev);
    fields[k] = { actual: av, expected: ev, rel };
    if (!(rel <= tol)) ok = false;
  }
  return { ok, label, fields };
}

/** Throwing variant of compareSummary, for use inside gate test() bodies. */
export function assertSummaryNear(actual, expected, tol, label = "field") {
  const r = compareSummary(actual, expected, tol, label);
  if (!r.ok) {
    const detail = Object.entries(r.fields).map(([k, v]) => `${k}:${v.actual.toExponential(4)}~${v.expected.toExponential(4)}(rel=${v.rel.toExponential(2)})`).join(" ");
    throw new Error(`${label} stats diverged beyond tol=${tol}: ${detail}`);
  }
  return r;
}
