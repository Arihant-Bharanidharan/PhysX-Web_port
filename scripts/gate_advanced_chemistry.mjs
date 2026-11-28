// OPERATION CHEM Lane D — independent functional gates.
//
// Runs the genuine Cantera oracle end-to-end (JS facade -> JSON-line bridge ->
// chem_advanced.py) and re-applies LOCKED numerical thresholds here rather than
// trusting the module's own `pass` flags.  Each PHYSX_CHEMISTRY_*_PASS marker is
// printed only after that gate's checks genuinely pass; the process exits 0
// only when every gate passes.
//
// Usage:
//   node scripts/gate_advanced_chemistry.mjs [evidenceJsonPath]
//
// Environment: CHEM_ADVANCED_MECH overrides the mechanism (forwarded by bridge).

import fs from "node:fs";
import {
  pxwChemAdvancedCreate,
  pxwChemAdvancedCaps,
  LANE_D_VERIFIED_CAPS,
} from "../platform/web/pxw_chemistry_advanced.js";
import { createChemAdvancedBridge } from "./chem_advanced_bridge.mjs";

const EVIDENCE = process.argv[2] ?? "/mnt/d/TEMP/chem-advanced/gate_evidence.json";

// Locked thresholds (see REPORT.md — fixed before implementation).
const LOCK = Object.freeze({
  jacTRel: 1e-3, jacCRel: 1e-3,
  sensRel: 1e-2, sensIdx: 117, sensTEnd: 2e-3,
  volRel: 1e-10, massRel: 1e-10, elemRel: 1e-8,
  presRel: 1e-10, enthRel: 1e-6,
  cstrMassRel: 5e-3, cstrYAbs: 5e-3,
  pfrConv: 5e-3, pfrCstrDiff: 1e-4,
  cpDiff: 1e-9, contDiff: 1e-3,
});

const results = { lock: LOCK, gates: {}, markers: [] };
function record(name, obj) {
  results.gates[name] = obj;
  console.log(`--- ${name}: ${obj.pass ? "PASS" : "FAIL"}`);
  for (const [k, v] of Object.entries(obj)) {
    if (k === "pass") continue;
    console.log(`    ${k} = ${typeof v === "object" ? JSON.stringify(v) : v}`);
  }
}
function marker(name) {
  console.log(name);
  results.markers.push(name);
}

const client = await pxwChemAdvancedCreate();
let allPass = true;
try {
  const info = await client.info();
  const idx = info.speciesIndices;
  if (!idx || idx.CH4 === undefined || idx.O2 === undefined || idx.N2 === undefined) {
    throw new Error("info() did not expose validated CH4/O2/N2 species indices");
  }
  const Y = Array(info.nSpecies).fill(0);
  Y[idx.CH4] = 1.0; Y[idx.O2] = 2.0; Y[idx.N2] = 7.52;
  const s = Y.reduce((a, b) => a + b, 0);
  for (let i = 0; i < Y.length; i++) Y[i] /= s;
  const T = 1200.0, P = 101325.0;
  results.info = info;

  // ---------------------------------------------------------- JACOBIAN gate
  try {
    const jf = await client.jacobianFdCheck(T, P, Y);
    const jd = await client.jacobian(T, P, Y);
    const finite = jd.J.flat().every(Number.isFinite);
    const ok =
      jf.pass === true &&
      jf.tColumn.worstRel <= LOCK.jacTRel && jf.tColumn.compared > 0 &&
      jf.cColumns.worstRel <= LOCK.jacCRel && jf.cColumns.compared > 0 &&
      jd.shape[0] === info.nSpecies && jd.shape[1] === info.nSpecies + 1 &&
      finite && jd.maxJac > 0;
    const g = {
      pass: ok,
      tWorstRel: jf.tColumn.worstRel, tCompared: jf.tColumn.compared,
      cWorstRel: jf.cColumns.worstRel, cCompared: jf.cColumns.compared,
      probeSpecies: jf.cColumns.probeSpecies,
      ddXClaimed: jf.unvalidatedDdX.claimed,
      shape: jd.shape, finite, maxJac: jd.maxJac,
      basis: jd.basis,
    };
    record("jacobian", g);
    if (ok) marker("PHYSX_CHEMISTRY_JACOBIAN_PASS");
    else allPass = false;
  } catch (e) {
    record("jacobian", { pass: false, error: String(e) });
    allPass = false;
  }

  // -------------------------------------------------------- SENSITIVITY gate
  try {
    const sf = await client.sensitivityFdCheck(T, P, Y, LOCK.sensIdx, LOCK.sensTEnd);
    const sd = await client.sensitivity(T, P, Y, LOCK.sensIdx, LOCK.sensTEnd);
    const ok =
      sf.pass === true && sf.worstRel <= LOCK.sensRel && sf.compared > 0 &&
      sd.maxAbsS > 0 && sd.status === 0;
    const g = {
      pass: ok, worstRel: sf.worstRel, compared: sf.compared,
      eps: sf.eps, tEnd: sf.tEnd, reactionIndex: sf.reactionIndex,
      equation: sd.equation, maxAbsS: sd.maxAbsS, tol: sf.tol,
    };
    record("sensitivity", g);
    if (ok) marker("PHYSX_CHEMISTRY_SENSITIVITY_PASS");
    else allPass = false;
  } catch (e) {
    record("sensitivity", { pass: false, error: String(e) });
    allPass = false;
  }

  // ---------------------------------------------------------- REACTORS gate
  try {
    const sub = {};
    // Constant volume.
    const cv = await client.reactorCreate("const_volume", T, P, Y);
    const cv0 = await client.reactorAdvance(cv.handle, 0.0);
    const cv1 = await client.reactorAdvance(cv.handle, 1e-3);
    const cv2 = await client.reactorAdvance(cv.handle, 2e-3);
    const cvcp = await client.reactorCheckpoint(cv.handle);
    const cvrp = await client.reactorReplay(cvcp);
    const cvrpS = await client.reactorStepContinue(cvrp.handle, 3e-3);
    const cvCont = await client.reactorAdvance(cv.handle, 3e-3);
    const maxElem = (a, b) => Math.max(...Object.keys(a).map((e) => Math.abs(a[e] - b[e])));
    sub.constVolume = {
      volumeRelErr: Math.abs(cv1.volume - cv0.volume) / Math.max(cv0.volume, 1e-30),
      massRelErr: Math.abs(cv1.mass - cv0.mass) / Math.max(cv0.mass, 1e-30),
      elementRelErr: maxElem(cv2.elementMassFractions, cv0.elementMassFractions),
      checkpointDiff: cvrp.maxDiff,
      continuationDiff: Math.max(...cvrpS.Y.map((y, i) => Math.abs(y - cvCont.Y[i]))),
      tempRise: cv2.T - cv0.T,
    };
    sub.constVolume.pass =
      sub.constVolume.volumeRelErr <= LOCK.volRel &&
      sub.constVolume.massRelErr <= LOCK.massRel &&
      sub.constVolume.elementRelErr <= LOCK.elemRel &&
      sub.constVolume.checkpointDiff <= LOCK.cpDiff &&
      sub.constVolume.continuationDiff <= LOCK.contDiff &&
      sub.constVolume.tempRise > 0;

    // Constant pressure.
    const cp = await client.reactorCreate("const_pressure", T, P, Y);
    const cp0 = await client.reactorAdvance(cp.handle, 0.0);
    const cp1 = await client.reactorAdvance(cp.handle, 1e-3);
    const cp2 = await client.reactorAdvance(cp.handle, 2e-3);
    const cppc = await client.reactorCheckpoint(cp.handle);
    const cprp = await client.reactorReplay(cppc);
    sub.constPressure = {
      pressureRelErr: Math.abs(cp1.P - cp0.P) / Math.max(cp0.P, 1e-30),
      enthalpyRelErr: Math.abs(cp2.enthalpyMass - cp0.enthalpyMass) /
        Math.max(Math.abs(cp0.enthalpyMass), 1e-30),
      elementRelErr: maxElem(cp2.elementMassFractions, cp0.elementMassFractions),
      checkpointDiff: cprp.maxDiff,
      tempRise: cp2.T - cp0.T,
    };
    sub.constPressure.pass =
      sub.constPressure.pressureRelErr <= LOCK.presRel &&
      sub.constPressure.enthalpyRelErr <= LOCK.enthRel &&
      sub.constPressure.elementRelErr <= LOCK.elemRel &&
      sub.constPressure.checkpointDiff <= LOCK.cpDiff &&
      sub.constPressure.tempRise > 0;

    // CSTR: approach steady state.
    const cs = await client.reactorCreate("cstr", T, P, Y);
    const cs1 = await client.reactorAdvance(cs.handle, 0.5);
    const cs2 = await client.reactorAdvance(cs.handle, 1.0);
    sub.cstr = {
      massDriftRel: Math.abs(cs2.mass - cs1.mass) / Math.max(cs1.mass, 1e-30),
      yDriftAbs: Math.max(...cs2.Y.map((y, i) => Math.abs(y - cs1.Y[i]))),
      outletT: cs2.T,
    };
    sub.cstr.pass = sub.cstr.massDriftRel <= LOCK.cstrMassRel &&
      sub.cstr.yDriftAbs <= LOCK.cstrYAbs;

    // PFR: tanks-in-series convergence study.
    const pfrOut = [];
    for (const n of [1, 2, 4, 8]) {
      const h = await client.reactorCreate("pfr", T, P, Y, { tanks: n, residenceTime: 0.5 });
      await client.reactorAdvance(h.handle, 4.0);
      pfrOut.push(await client.reactorAdvance(h.handle, 4.1));
    }
    const conv = Math.max(...pfrOut[3].Y.map((y, i) => Math.abs(y - pfrOut[2].Y[i])));
    const cstrVsPfr = Math.max(...pfrOut[0].Y.map((y, i) => Math.abs(y - pfrOut[3].Y[i])));
    sub.pfr = {
      convergenceAbs: conv, cstrVsPfrAbs: cstrVsPfr,
      outlets: pfrOut.map((o, i) => ({ tanks: [1, 2, 4, 8][i], T: o.T })),
    };
    sub.pfr.pass = conv <= LOCK.pfrConv && cstrVsPfr > LOCK.pfrCstrDiff;

    // Batch.
    const bt = await client.reactorCreate("batch", T, P, Y);
    const b0 = await client.reactorAdvance(bt.handle, 0.0);
    const b1 = await client.reactorAdvance(bt.handle, 2e-3);
    sub.batch = {
      elementRelErr: maxElem(b1.elementMassFractions, b0.elementMassFractions),
      tempRise: b1.T - b0.T,
    };
    sub.batch.pass = sub.batch.elementRelErr <= LOCK.elemRel && sub.batch.tempRise > 0;

    const reactorPass = Object.values(sub).every((x) => x.pass);
    record("reactors", { pass: reactorPass, sub });
    if (reactorPass) marker("PHYSX_CHEMISTRY_REACTORS_PASS");
    else allPass = false;

    // ------------------------------------------ checkpoint/replay (explicit)
    const cpOk = sub.constVolume.checkpointDiff <= LOCK.cpDiff &&
      sub.constPressure.checkpointDiff <= LOCK.cpDiff &&
      sub.constVolume.continuationDiff <= LOCK.contDiff;
    record("checkpoint", {
      pass: cpOk,
      constVolumeMaxDiff: sub.constVolume.checkpointDiff,
      constPressureMaxDiff: sub.constPressure.checkpointDiff,
      continuationMaxDiff: sub.constVolume.continuationDiff,
    });
    if (cpOk) marker("PHYSX_CHEMISTRY_CHECKPOINT_PASS");
    else allPass = false;
  } catch (e) {
    record("reactors", { pass: false, error: String(e) });
    allPass = false;
  }

  // ------------------------------------------------------- adversarial gate
  try {
    const bridge = createChemAdvancedBridge();
    const raw = (req) => bridge.request(req);
    const unknown = await raw({ op: "definitely_not_an_op" });
    const badHandle = await raw({ op: "reactor_advance", handle: 999999, tEnd: 1e-3 });
    const badRxn = await raw({ op: "sensitivity", T, P, Y,
      reactionIndex: info.nReactions + 5, tEnd: LOCK.sensTEnd });
    bridge.close();
    const caps = pxwChemAdvancedCaps();
    const surfaceBit = 0x20;
    const adv = {
      pass:
        unknown.json?.status === -1 &&          // ARG
        badHandle.json?.status === -2 &&        // HANDLE
        badRxn.json?.status === -1 &&           // ARG
        (LANE_D_VERIFIED_CAPS & surfaceBit) === 0 &&
        caps.unclaimed.includes("SURFACE_KINETICS"),
      unknownOpStatus: unknown.json?.status,
      badHandleStatus: badHandle.json?.status,
      badReactionIndexStatus: badRxn.json?.status,
      surfaceClaimed: (LANE_D_VERIFIED_CAPS & surfaceBit) !== 0,
      unclaimed: caps.unclaimed,
    };
    record("adversarial", adv);
    if (adv.pass) marker("PHYSX_CHEMISTRY_ADVERSARIAL_PASS");
    else allPass = false;
  } catch (e) {
    record("adversarial", { pass: false, error: String(e) });
    allPass = false;
  }
} finally {
  client.close();
}

results.allPass = allPass;
try { fs.writeFileSync(EVIDENCE, JSON.stringify(results, null, 2) + "\n"); } catch { /* best effort */ }
console.log(allPass ? "ALL ADVANCED GATES PASSED" : "ADVANCED GATE FAILURES");
process.exit(allPass ? 0 : 1);
