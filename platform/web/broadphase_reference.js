export function validateBounds(bounds) {
  if (!Array.isArray(bounds)) throw new TypeError("bounds must be an array");
  const ids = new Set();
  const normalized = bounds.map((entry, index) => {
    if (!entry || !Number.isInteger(entry.id) || entry.id < 0 || entry.id > 0xffffffff) {
      throw new TypeError(`bounds[${index}].id must be uint32`);
    }
    if (ids.has(entry.id)) throw new TypeError(`duplicate broadphase object id ${entry.id}`);
    ids.add(entry.id);
    const values = [entry.minX, entry.minY, entry.minZ, entry.maxX, entry.maxY, entry.maxZ].map(Math.fround);
    if (!values.every(Number.isFinite)) throw new TypeError(`bounds[${index}] contains NaN or Infinity`);
    if (values[0] > values[3] || values[1] > values[4] || values[2] > values[5]) {
      throw new TypeError(`bounds[${index}] has an inverted axis`);
    }
    return { id: entry.id >>> 0, flags: entry.flags >>> 0 || 0, minX: values[0], minY: values[1], minZ: values[2], maxX: values[3], maxY: values[4], maxZ: values[5] };
  });
  return normalized;
}

export function cpuBroadphase(bounds) {
  const objects = validateBounds(bounds);
  const pairs = [];
  for (let i = 0; i < objects.length; ++i) {
    const a = objects[i];
    for (let j = i + 1; j < objects.length; ++j) {
      const b = objects[j];
      // Inclusive endpoints: AABBs touching at a face, edge, or point overlap.
      if (a.minX <= b.maxX && a.maxX >= b.minX &&
          a.minY <= b.maxY && a.maxY >= b.minY &&
          a.minZ <= b.maxZ && a.maxZ >= b.minZ) {
        pairs.push(a.id < b.id ? [a.id, b.id] : [b.id, a.id]);
      }
    }
  }
  pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return pairs;
}

export function comparePairSets(expected, actual, overflow = false) {
  const key = ([a, b]) => `${a >>> 0}:${b >>> 0}`;
  const expectedKeys = expected.map(key);
  const actualKeys = actual.map(key);
  const duplicates = actualKeys.length - new Set(actualKeys).size;
  const expectedSet = new Set(expectedKeys);
  const actualSet = new Set(actualKeys);
  const missing = [...expectedSet].filter((pair) => !actualSet.has(pair));
  const extra = [...actualSet].filter((pair) => !expectedSet.has(pair));
  const selfPairs = actual.filter(([a, b]) => a === b).length;
  return { pass: !overflow && duplicates === 0 && selfPairs === 0 && missing.length === 0 && extra.length === 0,
    expectedCount: expectedKeys.length, actualCount: actualKeys.length, missing, extra, duplicates, selfPairs, overflow };
}

export function deterministicBounds(seed, count, { dense = false } = {}) {
  let state = seed >>> 0;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 0x100000000; };
  const result = [];
  const spread = Math.max(1, Math.cbrt(count) * 1.25);
  for (let i = 0; i < count; ++i) {
    const x = dense ? (random() - 0.5) * 3 : (random() - 0.5) * spread * 2;
    const y = dense ? (random() - 0.5) * 3 : (random() - 0.5) * spread * 2;
    const z = dense ? (random() - 0.5) * 3 : (random() - 0.5) * spread * 2;
    const hx = 0.05 + random() * 1.5;
    const hy = 0.05 + random() * 1.5;
    const hz = 0.05 + random() * 1.5;
    result.push({ id: (seed + i + 1) >>> 0, flags: i & 1, minX: x - hx, minY: y - hy, minZ: z - hz, maxX: x + hx, maxY: y + hy, maxZ: z + hz });
  }
  return validateBounds(result);
}
