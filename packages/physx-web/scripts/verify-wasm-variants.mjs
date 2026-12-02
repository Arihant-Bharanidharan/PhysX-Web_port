import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createPhysics } from "physx-web";

const variants = [
  { key: "auto", wasmVariant: "auto", wasmWorkerCount: 0 },
  { key: "scalar", wasmVariant: "scalar", wasmWorkerCount: 0 },
  { key: "auto-threaded", wasmVariant: "auto", wasmWorkerCount: 2 },
  { key: "simd128", wasmVariant: "simd128", wasmWorkerCount: 0 },
  { key: "threaded", wasmVariant: "threaded", wasmWorkerCount: 2 },
  { key: "simd128-threaded", wasmVariant: "simd128-threaded", wasmWorkerCount: 2 },
];
const rounds = Number(process.env.PHYSX_WASM_BENCH_ROUNDS ?? 5);
const iterations = [];

await assert.rejects(
  () => createPhysics({ backend: "wasm", wasmWorkerCount: 17 }),
  /wasmWorkerCount must be an integer from 0 through 16/,
);
await assert.rejects(
  () => createPhysics({ backend: "wasm", wasmVariant: "scalar", wasmWorkerCount: 1 }),
  /wasmWorkerCount requires a threaded WASM variant/,
);
await assert.rejects(
  () => createPhysics({ backend: "wasm", wasmVariant: "threaded", wasmWorkerCount: 5 }),
  /requested 5 workers, but the selected module was built for 4/,
);

async function run(variant) {
  const world = await createPhysics({ backend: "wasm", ...variant });
  try {
    await world.addGroundPlane();
    for (let i = 0; i < 48; i += 1) {
      await world.addBox({
        position: [(i % 8) * 0.7, 2 + Math.floor(i / 8) * 0.65, 0],
        halfExtents: [0.2, 0.2, 0.2], mass: 1,
      });
    }
    const frameTimes = [];
    for (let step = 0; step < 240; step += 1) {
      const start = performance.now();
      await world.step(1 / 120);
      if (step >= 40) frameTimes.push(performance.now() - start);
    }
    const states = (await world.getBodies()).map((body) => [
      body.id, ...body.position, ...body.rotation, ...body.linearVelocity, ...body.angularVelocity,
    ]);
    frameTimes.sort((a, b) => a - b);
    return {
      hash: createHash("sha256").update(JSON.stringify(states)).digest("hex"),
      states,
      medianStepMs: frameTimes[Math.floor(frameTimes.length / 2)],
      p95StepMs: frameTimes[Math.floor(frameTimes.length * 0.95)],
    };
  } finally {
    await world.dispose();
  }
}

for (let round = 0; round < rounds; round += 1) {
  const order = variants.map((_, index) => variants[(index + round) % variants.length]);
  const result = { round: round + 1, order: order.map(({ key }) => key), variants: {} };
  for (const variant of order) result.variants[variant.key] = await run(variant);
  const baseline = result.variants.scalar;
  for (const variant of variants.filter(({ key }) => key !== "scalar")) {
    const state = result.variants[variant.key];
    if (state.hash !== baseline.hash) throw new Error(`${variant.key} trajectory hash differs from scalar in round ${round + 1}`);
    if (state.states.length !== baseline.states.length) throw new Error(`${variant.key} body count differs from scalar`);
    for (let body = 0; body < baseline.states.length; body += 1) {
      for (let value = 1; value < baseline.states[body].length; value += 1) {
        if (state.states[body][value] !== baseline.states[body][value]) {
          throw new Error(`${variant.key} state differs from scalar at body ${body}, field ${value}`);
        }
      }
    }
  }
  iterations.push({ round: round + 1, order: result.order, variants: Object.fromEntries(
    variants.map(({ key }) => [key, {
      hash: result.variants[key].hash,
      medianStepMs: result.variants[key].medianStepMs,
      p95StepMs: result.variants[key].p95StepMs,
    }]),
  ) });
}

const median = (values) => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];
const summary = {
  bodies: 48, steps: 240, warmupSteps: 40, rounds,
  iterations,
  aggregate: Object.fromEntries(variants.map(({ key }) => [key, {
    medianStepMs: median(iterations.map((entry) => entry.variants[key].medianStepMs)),
    medianP95StepMs: median(iterations.map((entry) => entry.variants[key].p95StepMs)),
    finalStateSha256: iterations[0].variants[key].hash,
  }])),
  exactNumericalParity: true,
};
if (process.env.PHYSX_EVIDENCE_DIR) {
  mkdirSync(process.env.PHYSX_EVIDENCE_DIR, { recursive: true });
  writeFileSync(`${process.env.PHYSX_EVIDENCE_DIR}/wasm-variants.json`, JSON.stringify(summary, null, 2));
}
console.log(JSON.stringify(summary));
console.log("PHYSX_WASM_SIMD128_PASS");
console.log("PHYSX_WASM_THREADED_PASS");
