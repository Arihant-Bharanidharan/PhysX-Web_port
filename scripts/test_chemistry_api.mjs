// Functional gate for the OPERATION CHEM unified API and ABI contract.
// Usage: node --experimental-default-type=module scripts/test_chemistry_api.mjs
//
// This gate emits PXW_CHEM_API_PARITY_PASS. It is NOT one of the seven
// PHYSX_* closure markers; those come only from real solver gates in their
// own lanes. What this gate verifies, by executing code:
//   1. the C header, JS contract and TS declarations agree bit-for-bit;
//   2. the unified API refuses unverified capabilities and reports exact masks;
//   3. the WASM-host compatibility solver reproduces the pinned Cantera oracle
//      constant-volume ignition trajectory (T, Y, u, Z, heat) with no GPU.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as contract from "../platform/web/pxw_chemistry_contract.js";
import {
  pxwChemRegisterBackend,
  pxwChemListBackends,
  pxwChemGetCapabilities,
  pxwChemHasCapability,
  pxwChemCreate,
  pxwChemStatus,
  buildMechanism,
  cpuAdvance,
} from "../platform/web/pxw_chemistry.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const EXPECTED_DIGEST = "0123bcaa6f1a8e2fe4769797a807e1164411a73c6396cfa295375b736179d8f7";
const R_GAS = 8314.46261815324;

let checks = 0;
function check(cond, label) {
  checks++;
  if (!cond) throw new Error(`CHECK FAILED: ${label}`);
  console.log(`  ok ${checks}: ${label}`);
}
function rel(a, b) { return Math.abs(a - b) / Math.max(1e-12, Math.abs(a), Math.abs(b)); }
function near(a, b, tol, label) {
  check(Number.isFinite(a) && Number.isFinite(b) && rel(a, b) <= tol,
    `${label} rel=${rel(a, b).toExponential(3)} <= ${tol}`);
}
function nearAbs(a, b, atol, rtol, label) {
  const e = Math.abs(a - b), lim = Math.max(atol, rtol * Math.abs(b));
  check(Number.isFinite(a) && Number.isFinite(b) && e <= lim,
    `${label} abs=${e.toExponential(3)} <= ${lim.toExponential(3)}`);
}

// ---------------------------------------------------------------------------
// 1. C header <-> JS contract <-> TS declarations parity.
// ---------------------------------------------------------------------------
console.log("== chemistry API / ABI parity gate ==");
const header = read("bindings/c/pxw_chemistry.h");
const decl = read("platform/web/pxw_chemistry_abi.d.ts");
function cDefine(name) {
  const m = header.match(new RegExp(`^#define\\s+${name}\\s+(-?(?:0x[0-9a-fA-F]+|[0-9]+))u?\\b`, "m"));
  if (!m) throw new Error(`C header missing #define ${name}`);
  return Number(m[1]);
}

const capNames = {
  GAS_MECHANISM: "PXW_CHEM_CAP_GAS_MECHANISM",
  THERMO: "PXW_CHEM_CAP_THERMO",
  NET_PRODUCTION: "PXW_CHEM_CAP_NET_PRODUCTION",
  RATE_OF_PROGRESS: "PXW_CHEM_CAP_RATE_OF_PROGRESS",
  JACOBIAN: "PXW_CHEM_CAP_JACOBIAN",
  SURFACE_KINETICS: "PXW_CHEM_CAP_SURFACE_KINETICS",
  CONST_VOLUME_REACTOR: "PXW_CHEM_CAP_CONST_VOLUME_REACTOR",
  CONST_PRESSURE_REACTOR: "PXW_CHEM_CAP_CONST_PRESSURE_REACTOR",
  CSTR: "PXW_CHEM_CAP_CSTR",
  PFR: "PXW_CHEM_CAP_PFR",
  SENSITIVITY: "PXW_CHEM_CAP_SENSITIVITY",
  BATCH: "PXW_CHEM_CAP_BATCH",
  ENERGY_EXCHANGE: "PXW_CHEM_CAP_ENERGY_EXCHANGE",
};
for (const [jsName, cName] of Object.entries(capNames)) {
  check(contract.PXW_CHEM_CAPS[jsName] === cDefine(cName),
    `cap ${jsName} matches ${cName} (0x${contract.PXW_CHEM_CAPS[jsName].toString(16)})`);
}
const backendNames = {
  NATIVE_CPU: "PXW_CHEM_BACKEND_NATIVE_CPU",
  NATIVE_GPU: "PXW_CHEM_BACKEND_NATIVE_GPU",
  BROWSER_GPU: "PXW_CHEM_BACKEND_BROWSER_GPU",
  WASM_HOST: "PXW_CHEM_BACKEND_WASM_HOST",
  CANTERA_ORACLE: "PXW_CHEM_BACKEND_CANTERA_ORACLE",
};
for (const [jsName, cName] of Object.entries(backendNames)) {
  check(contract.PXW_CHEM_BACKEND[jsName] === cDefine(cName), `backend ${jsName} matches ${cName}`);
}
const statusNames = {
  OK: "PXW_CHEM_OK", ARG: "PXW_CHEM_ERR_ARG", HANDLE: "PXW_CHEM_ERR_HANDLE",
  CAPABILITY: "PXW_CHEM_ERR_CAPABILITY", MECHANISM: "PXW_CHEM_ERR_MECHANISM",
  BACKEND: "PXW_CHEM_ERR_BACKEND", INTERNAL: "PXW_CHEM_ERR_INTERNAL",
};
for (const [jsName, cName] of Object.entries(statusNames)) {
  check(contract.PXW_CHEM_STATUS[jsName] === cDefine(cName), `status ${jsName} matches ${cName}`);
}
check(contract.PXW_CHEM_STATE.RHO === 0 && contract.PXW_CHEM_STATE.PRESSURE === 1 &&
      contract.PXW_CHEM_STATE.TEMPERATURE === 2 && contract.PXW_CHEM_STATE.Y0 === 3 &&
      contract.PXW_CHEM_STATE.strideFor(53) === 56, "state layout [rho,P,T,Y] stride=56 for GRI-Mech");
check(decl.includes("JACOBIAN: 0x00000010") && decl.includes("SENSITIVITY: 0x00000400") &&
      decl.includes("CSTR: 0x00000100") && decl.includes("PFR: 0x00000200"),
  "TS declarations mirror the C/JS capability bits");
check(decl.includes("NATIVE_GPU: 1") && decl.includes("WASM_HOST: 3") &&
      decl.includes("CANTERA_ORACLE: 4") &&
      /CANTERA_ORACLE:\s*4/.test(decl),
  "TS declarations mirror the C/JS backend ids including CANTERA_ORACLE=4");
check(/Record<0\s*\|\s*1\s*\|\s*2\s*\|\s*3\s*\|\s*4,\s*number>/.test(decl),
  "TS verified-caps mask record covers backend 4");
check(decl.includes("CANTERA_ORACLE_BACKEND: 4") &&
      decl.includes("LANE_D_VERIFIED_CAPS: number") &&
      decl.includes("export declare function pxwChemAdvancedCreate(") &&
      /export interface PxwChemAdvancedClient\s*\{[^}]*\bjacobian\(/s.test(decl) &&
      /CANTERA_ORACLE: "cantera-oracle"/.test(decl),
  "TS declarations expose the advanced facade and cantera-oracle profile");
check(/interface PxwCpuAdvanceResult\s*\{[^}]*\breadonly T: number[^}]*\breadonly Y: Float64Array[^}]*\breadonly heat: number/s.test(decl) &&
      /export declare function cpuAdvance\([\s\S]*?\): PxwCpuAdvanceResult;/.test(decl) &&
      decl.includes("Mutates Y in place and returns the advanced state plus heat-release rate"),
  "TS cpuAdvance signature matches the executed {T,Y,heat} return shape");

// ---------------------------------------------------------------------------
// 2. Unified API behaviour: exact masks, no unverified capability is reachable.
// ---------------------------------------------------------------------------
const { NATIVE_CPU, NATIVE_GPU, BROWSER_GPU, WASM_HOST, CANTERA_ORACLE } = contract.PXW_CHEM_BACKEND;
const GAS_CAPS = 0x180f;
const GPU_CAPS = 0x280d;
const ORACLE_CAPS = 0x1fdf;
check(contract.PXW_CHEM_VERIFIED_CAPS[NATIVE_CPU] === GAS_CAPS &&
      contract.PXW_CHEM_VERIFIED_CAPS[NATIVE_GPU] === GPU_CAPS &&
      contract.PXW_CHEM_VERIFIED_CAPS[BROWSER_GPU] === GAS_CAPS &&
      contract.PXW_CHEM_VERIFIED_CAPS[WASM_HOST] === GAS_CAPS,
  "verified masks: NATIVE_CPU/BROWSER_GPU/WASM_HOST=0x180f, NATIVE_GPU=0x280d");
check(contract.PXW_CHEM_VERIFIED_CAPS[CANTERA_ORACLE] === ORACLE_CAPS &&
      (ORACLE_CAPS & contract.PXW_CHEM_CAPS.SURFACE_KINETICS) === 0 &&
      (ORACLE_CAPS | contract.PXW_CHEM_CAPS.SURFACE_KINETICS) === 0x1fff,
  "CANTERA_ORACLE verified mask is exactly 0x1fdf (no SURFACE_KINETICS 0x20)");
check((contract.PXW_CHEM_VERIFIED_CAPS[BROWSER_GPU] & contract.PXW_CHEM_CAPS.JACOBIAN) === 0 &&
      (contract.PXW_CHEM_VERIFIED_CAPS[WASM_HOST] & contract.PXW_CHEM_CAPS.JACOBIAN) === 0 &&
      (contract.PXW_CHEM_VERIFIED_CAPS[NATIVE_GPU] & contract.PXW_CHEM_CAPS.JACOBIAN) === 0 &&
      (contract.PXW_CHEM_VERIFIED_CAPS[CANTERA_ORACLE] & contract.PXW_CHEM_CAPS.JACOBIAN) !== 0,
  "JACOBIAN withheld on gas backends (incl. NATIVE_GPU), verified on CANTERA_ORACLE");
check(GPU_CAPS === (contract.PXW_CHEM_CAPS.GAS_MECHANISM |
                   contract.PXW_CHEM_CAPS.NET_PRODUCTION |
                   contract.PXW_CHEM_CAPS.RATE_OF_PROGRESS |
                   contract.PXW_CHEM_CAPS.BATCH |
                   contract.PXW_CHEM_CAPS.DEVICE_BUFFER_ABI) &&
      (contract.PXW_CHEM_VERIFIED_CAPS[NATIVE_GPU] &
       (contract.PXW_CHEM_CAPS.THERMO | contract.PXW_CHEM_CAPS.ENERGY_EXCHANGE |
        contract.PXW_CHEM_CAPS.JACOBIAN | contract.PXW_CHEM_CAPS.SURFACE_KINETICS)) === 0,
  "NATIVE_GPU advertises verified kinetic batch and device-buffer capabilities");
check(pxwChemHasCapability(NATIVE_GPU, contract.PXW_CHEM_CAPS.GAS_MECHANISM) === true &&
      pxwChemHasCapability(NATIVE_GPU, contract.PXW_CHEM_CAPS.NET_PRODUCTION) === true &&
      pxwChemHasCapability(NATIVE_GPU, contract.PXW_CHEM_CAPS.RATE_OF_PROGRESS) === true &&
      pxwChemHasCapability(NATIVE_GPU, contract.PXW_CHEM_CAPS.BATCH) === true &&
      pxwChemHasCapability(NATIVE_GPU, contract.PXW_CHEM_CAPS.DEVICE_BUFFER_ABI) === true &&
      pxwChemHasCapability(NATIVE_GPU, contract.PXW_CHEM_CAPS.THERMO) === false &&
      pxwChemHasCapability(WASM_HOST, contract.PXW_CHEM_CAPS.GAS_MECHANISM) === true,
  "capability query agrees with the verified masks");
const list = pxwChemListBackends();
check(list.length >= 3 &&
      list.every((b) => b.caps === contract.PXW_CHEM_VERIFIED_CAPS[b.backend]) &&
      list.some((b) => b.backend === BROWSER_GPU) && list.some((b) => b.backend === WASM_HOST) &&
      list.some((b) => b.backend === CANTERA_ORACLE && b.caps === ORACLE_CAPS),
  "registered backends expose only their exact verified masks (gas=0x180f, oracle=0x1fdf)");
const caps = pxwChemGetCapabilities(WASM_HOST, { nSpecies: 53, nReactions: 325 });
check(caps.backend === WASM_HOST && caps.caps === GAS_CAPS &&
      caps.nSpecies === 53 && caps.nReactions === 325 && caps.stateStride === 56,
  "static capability query returns C-ABI-equivalent struct");
check(/NATIVE_GPU=0x280d/.test(pxwChemStatus()) &&
      /JACOBIAN 0x10 withheld on TChem\/generated; verified on CANTERA_ORACLE/.test(pxwChemStatus()),
  "diagnostic status reports NATIVE_GPU=0x280d and withheld/verified JACOBIAN");

for (const [backend, cap, name] of [
  [WASM_HOST, contract.PXW_CHEM_CAPS.JACOBIAN, "JACOBIAN"],
  [WASM_HOST, contract.PXW_CHEM_CAPS.SENSITIVITY, "SENSITIVITY"],
  [WASM_HOST, contract.PXW_CHEM_CAPS.CSTR, "CSTR"],
  [BROWSER_GPU, contract.PXW_CHEM_CAPS.SURFACE_KINETICS, "SURFACE_KINETICS"],
]) {
  let error;
  try { pxwChemCreate(backend, {}, { requiredCaps: cap }); } catch (e) { error = e; }
  check(error && /unverified capability refused/.test(error.message),
    `unverified ${name} request refused before factory`);
}
let verifiedAccepted = false;
try { pxwChemCreate(WASM_HOST, {}, { requiredCaps: GAS_CAPS }); }
catch (e) { verifiedAccepted = /GPUDevice|fluid/.test(e.message); }
check(verifiedAccepted, "verified 0x180f request passes capability gate (then needs a real device)");

// A fresh factory registration must not change the advertised caps.
pxwChemRegisterBackend(99, () => ({ marker: 1 }), { name: "test-only" });
check(contract.pxwChemCapsFor(99) === 0 && pxwChemHasCapability(99, GAS_CAPS) === false,
  "registering a backend cannot self-advertise capabilities");

// ---------------------------------------------------------------------------
// 3. Executed WASM-host chemistry vs the pinned Cantera oracle.
// ---------------------------------------------------------------------------
const mech = JSON.parse(read("tools/chemistry/data/gri30.mechanism.json"));
const oracle = JSON.parse(read("tools/chemistry/data/cantera_oracle.json"));
const traj = oracle.trajectories.find((t) => t.label === "ignition-stoich");
const coupled = oracle.coupledFluid.find((t) => t.label === "ignition-stoich");
check(mech.digest === EXPECTED_DIGEST && oracle.mechanismDigest === EXPECTED_DIGEST &&
      mech.species.length === 53 && mech.reactions.length === 325 && mech.unsupported.length === 0,
  "pinned GRI-Mech 3.0 identity verified");
const M = buildMechanism(mech);

// Independent NASA-7 mixture evaluator (never calls the engine) used to
// convert engine Y/T into the mass-specific internal energy u in the oracle.
function nasa(s, T) {
  const a = T < s.tmid ? s.nasaLow : s.nasaHigh;
  return {
    cpR: a[0] + a[1]*T + a[2]*T*T + a[3]*T**3 + a[4]*T**4,
    hRT: a[0] + a[1]*T/2 + a[2]*T*T/3 + a[3]*T**3/4 + a[4]*T**4/5 + a[5]/T,
    sR: a[0]*Math.log(T) + a[1]*T + a[2]*T*T/2 + a[3]*T**3/3 + a[4]*T**4/4 + a[6],
  };
}
function internalEnergy(mech, T, Y) {
  let u = 0;
  for (let i = 0; i < mech.species.length; i++) {
    const s = mech.species[i], q = nasa(s, T);
    u += Y[i] * (q.hRT - 1) * R_GAS * T / s.mw;
  }
  return u;
}
function elementMass(mech, Y) {
  const Z = new Array(mech.elements.length).fill(0);
  for (let i = 0; i < mech.species.length; i++) {
    const s = mech.species[i], c = s.composition ?? [];
    for (let e = 0; e < Z.length; e++) Z[e] += Y[i] * (c[e] ?? 0) * mech.atomicMasses[e] / s.mw;
  }
  return Z;
}

let Y = Array.from(traj.initialState.Y), T = traj.initialState.T;
const rho = traj.initialState.rho, pRef = mech.referenceState.P;
let maxT = 0, maxY = 0, maxU = 0, maxZ = 0, maxQ = 0, steps = 0;
for (let i = 1; i < traj.times.length; i++) {
  const dt = traj.times[i] - traj.times[i-1];
  const nSub = Math.max(1, Math.min(40000, Math.ceil(dt / 2.5e-8)));
  const r = cpuAdvance(M, Y, T, rho, dt, nSub, pRef);
  Y = Array.from(r.Y); T = r.T; steps++;
  const row = traj.rows[i];
  near(T, row.T, 2e-3, `cpu T@t=${row.t}`);
  for (let k = 0; k < Y.length; k++) nearAbs(Y[k], row.Y[k], 3e-3, 3e-3, `cpu Y[${mech.species[k].name}]@t=${row.t}`);
  near(internalEnergy(mech, T, Y), row.uMass, 2e-3, `cpu u@t=${row.t}`);
  const Z = elementMass(mech, Y);
  for (let e = 0; e < Z.length; e++) nearAbs(Z[e], row.Z[e], 2e-3, 0, `cpu Z[${mech.elements[e]}]@t=${row.t}`);
  const expectedQ = Math.max(0, coupled.rows[i].heatRate);
  const qTol = expectedQ > 0 ? 5e-2 * expectedQ : 1e-6;
  check(Math.abs(r.heat - expectedQ) <= qTol, `cpu heat@t=${row.t} abs=${Math.abs(r.heat-expectedQ).toExponential(3)} <= ${qTol.toExponential(3)}`);
  maxT = Math.max(maxT, rel(T, row.T));
  maxY = Math.max(maxY, ...Y.map((v, k) => Math.abs(v - row.Y[k])));
  maxU = Math.max(maxU, rel(internalEnergy(mech, T, Y), row.uMass));
  maxZ = Math.max(maxZ, ...Z.map((v, e) => Math.abs(v - row.Z[e])));
  maxQ = Math.max(maxQ, expectedQ > 0 ? rel(r.heat, expectedQ) : 0);
}
console.log(`  trajectory steps=${steps} maxRelT=${maxT.toExponential(2)} maxAbsY=${maxY.toExponential(2)} ` +
  `maxRelU=${maxU.toExponential(2)} maxAbsZ=${maxZ.toExponential(2)} maxRelQ=${maxQ.toExponential(2)} Tend=${T.toFixed(1)}K`);

console.log(`PXW_CHEM_API_PARITY_PASS checks=${checks}`);
