//
// OPERATION CHEM — detailed gas-phase chemistry for the existing M30 fluid
// engine. Thermodynamic and kinetic coefficients are NOT authored here: they
// are generated from the validated upstream Cantera GRI-Mech 3.0 mechanism by
// tools/chemistry/generate_mechanism.py. The WGSL below is a translation of the
// established NASA-7 thermo / Arrhenius / Troe falloff / equilibrium formulas
// used by Cantera and Tines, driven by a diagonally-implicit (stiffness-aware)
// time integrator with conserved internal energy.
//
// Profiles:
//   GRAPHICS      — unchanged existing simplified combustion (no chemistry).
//   DETAILED_CPU  — same generated algorithm executed on the host; explicitly
//                   identified as the compatibility path for WASM-hosted pages.
//   DETAILED_GPU  — production WebGPU chemistry: GPU-resident species state,
//                   sparse active cells, batched substep dispatches.
//
// The backend never creates or replaces a fluid world: it binds to the
// authoritative scalar/dilatation/flags buffers of an existing M30 world via
// that world's explicit getChemistryBuffers() integration point.
//
// Capability bits and the state layout are imported from the single canonical
// contract (the browser mirror of bindings/c/pxw_chemistry.h) so the concrete
// backend and the unified API cannot drift.
import { PXW_CHEM_BACKEND, PXW_CHEM_VERIFIED_CAPS } from "./pxw_chemistry_contract.js";

export const M30_CHEMISTRY_PROFILES = Object.freeze(["GRAPHICS", "DETAILED_CPU", "DETAILED_GPU"]);
export const M30_CHEMISTRY_FORMAT = "physx-web-chemistry-v1";
const MAX_SPECIES = 64;
const STRIDE = MAX_SPECIES + 8; // Y[0..63], T, rho, e0, heat, Z, pad, pad
const SLOT_T = MAX_SPECIES;
const SLOT_RHO = MAX_SPECIES + 1;
const SLOT_HEAT = MAX_SPECIES + 3;
const R_GAS = 8314.462618; // J/(kmol K), Cantera GasConstant * 1000

function chemFail(kind, message) {
  const e = new Error(`M30 chemistry ${kind}: ${message}`);
  e.name = "M30ChemistryError";
  e.m30Kind = kind;
  return e;
}
function chemAssert(cond, message) { if (!cond) throw chemFail("assertion", message); }
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// ---------------------------------------------------------------------------
// Production WGSL. Coefficients arrive in storage buffers; no reaction, species
// or thermo polynomial is hardcoded or silently dropped.
// ---------------------------------------------------------------------------
const CHEM_WGSL = `
struct ChemParams {
  dt: f32, rho: f32, pRef: f32, rGas: f32,
  nSpecies: u32, nReactions: u32, nActive: u32, nSub: u32,
  nElements: u32, flags: u32, batchSub: u32, pad1: u32,
  pad2: vec4<f32>,
};
@group(0) @binding(0) var<uniform> p: ChemParams;
@group(0) @binding(1) var<storage, read_write> state: array<f32>;
@group(0) @binding(2) var<storage, read_write> e0buf: array<f32>;
@group(0) @binding(3) var<storage, read> thermo: array<f32>;
@group(0) @binding(4) var<storage, read> stoich: array<u32>;
@group(0) @binding(5) var<storage, read> rxnMeta: array<u32>;
@group(0) @binding(6) var<storage, read> kfArr: array<vec4<f32>>;
@group(0) @binding(7) var<storage, read> k0Arr: array<vec4<f32>>;
@group(0) @binding(8) var<storage, read> troeArr: array<vec4<f32>>;
@group(0) @binding(9) var<storage, read> effArr: array<f32>;
@group(0) @binding(10) var<storage, read_write> heatBuf: array<f32>;

var<private> yv: array<f32, ${MAX_SPECIES}>;
var<private> om: array<f32, ${MAX_SPECIES}>;
var<private> dg: array<f32, ${MAX_SPECIES}>;
var<private> gr: array<f32, ${MAX_SPECIES}>;

const LN10: f32 = 2.302585092994046;

fn coeff(i: u32, T: f32, k: u32) -> f32 {
  let b = i * 16u;
  let off = select(0u, 7u, T >= thermo[b + 14u]);
  return thermo[b + off + k];
}
fn cpR(i: u32, T: f32) -> f32 {
  let a1 = coeff(i,T,0u); let a2 = coeff(i,T,1u); let a3 = coeff(i,T,2u);
  let a4 = coeff(i,T,3u); let a5 = coeff(i,T,4u);
  return a1 + a2*T + a3*T*T + a4*T*T*T + a5*T*T*T*T;
}
fn hRT(i: u32, T: f32) -> f32 {
  let a1 = coeff(i,T,0u); let a2 = coeff(i,T,1u); let a3 = coeff(i,T,2u);
  let a4 = coeff(i,T,3u); let a5 = coeff(i,T,4u); let a6 = coeff(i,T,5u);
  return a1 + a2*T*0.5 + a3*T*T/3.0 + a4*T*T*T/4.0 + a5*T*T*T*T/5.0 + a6/T;
}
fn sR(i: u32, T: f32) -> f32 {
  let a1 = coeff(i,T,0u); let a2 = coeff(i,T,1u); let a3 = coeff(i,T,2u);
  let a4 = coeff(i,T,3u); let a5 = coeff(i,T,4u); let a7 = coeff(i,T,6u);
  return a1*log(T) + a2*T + a3*T*T*0.5 + a4*T*T*T/3.0 + a5*T*T*T*T/4.0 + a7;
}
fn internalEnergy(T: f32) -> f32 {
  // Mass-specific internal energy [J/kg] of the mixture. yv are mass fractions;
  // species gas constant is R_univ/MW, so each term carries a 1/MW factor.
  var e = 0.0;
  for (var i: u32 = 0u; i < p.nSpecies; i = i + 1u) {
    let mw = max(1e-6, thermo[i*16u+15u]);
    e = e + yv[i] * p.rGas * T * (hRT(i,T) - 1.0) / mw;
  }
  return e;
}
fn cvMass(T: f32) -> f32 {
  var cv = 0.0;
  for (var i: u32 = 0u; i < p.nSpecies; i = i + 1u) {
    let mw = max(1e-6, thermo[i*16u+15u]);
    cv = cv + yv[i] * p.rGas * (cpR(i,T) - 1.0) / mw;
  }
  return cv;
}
fn solveTemperature(eTarget: f32, Tguess: f32) -> f32 {
  var T = clamp(Tguess, 200.0, 6000.0);
  for (var it: u32 = 0u; it < 5u; it = it + 1u) {
    let f = internalEnergy(T) - eTarget;
    T = clamp(T - f / max(cvMass(T), 1.0), 200.0, 6000.0);
  }
  return T;
}
// Arrhenius coefficients are uploaded in log space: a.x = ln(A), a.y = b,
// a.z = Ea/R. GRI-Mech contains A > 1e48 which would overflow an f32 buffer;
// ln(A) ~ 111 is exactly representable and avoids Infinity/NaN in falloff.
fn arrhenius(a: vec4<f32>, T: f32) -> f32 {
  return max(0.0, exp(a.x + a.y * log(T) - a.z / T));
}
// Troe: Fcent = (1-A)exp(-T/T3) + A exp(-T/T1) + exp(-T2/T), with coeffs [A,T3,T1,T2].
fn falloff(k0: f32, kInf: f32, concM: f32, T: f32, troe: vec4<f32>) -> f32 {
  if (kInf <= 0.0) { return max(0.0, k0) * concM; }
  let pr = clamp(k0 * concM / kInf, 1e-300, 1e30);
  var fc = 0.0;
  if (troe.y > 0.0) { fc = fc + (1.0 - troe.x) * exp(-T / troe.y); }
  if (troe.z > 0.0) { fc = fc + troe.x * exp(-T / troe.z); }
  if (troe.w > 0.0) { fc = fc + exp(-troe.w / T); }
  fc = max(fc, 1e-30);
  let lpr = log(max(pr, 1e-300)) / LN10;
  let lfc = log(fc) / LN10;
  let c = -0.4 - 0.67 * lfc;
  let n = 0.75 - 1.27 * lfc;
  let d = lpr + c;
  // Cantera TroeRate::F uses 0.14 (not the 0.4 found in some CHEMKIN
  // references): f1 = (logPr + cc) / (nn - 0.14*(logPr + cc)).
  let denom = max(n - 0.14 * d, 1e-3);
  let f1 = d / denom;
  let F = pow(fc, 1.0 / (1.0 + f1*f1));
  return kInf * (pr / (1.0 + pr)) * F;
}

@compute @workgroup_size(64)
fn prepare(@builtin(global_invocation_id) gid: vec3<u32>) {
  let s = gid.x;
  if (s >= p.nActive) { return; }
  let base = s * ${STRIDE}u;
  var sum = 0.0;
  for (var i: u32 = 0u; i < p.nSpecies; i = i + 1u) {
    yv[i] = max(0.0, state[base + i]);
    sum = sum + yv[i];
  }
  // Normalise an externally seeded composition before computing conserved energy.
  if (sum > 0.0) { for (var i: u32 = 0u; i < p.nSpecies; i = i + 1u) { yv[i] = yv[i] / sum; state[base+i] = yv[i]; } }
  state[base + ${SLOT_RHO}u] = p.rho;
  e0buf[s] = internalEnergy(max(200.0, state[base + ${SLOT_T}u]));
  heatBuf[s] = 0.0;
}

@compute @workgroup_size(64)
fn integrate(@builtin(global_invocation_id) gid: vec3<u32>) {
  let s = gid.x;
  if (s >= p.nActive) { return; }
  let base = s * ${STRIDE}u;
  for (var i: u32 = 0u; i < p.nSpecies; i = i + 1u) { yv[i] = state[base + i]; }
  let rho = p.rho;
  let eTarget = e0buf[s];
  var T = max(200.0, state[base + ${SLOT_T}u]);
  // Substep size is fixed by the TOTAL nSub so that a batched run advances
  // exactly the same amount of simulated time as a single dispatch. batchSub
  // limits how many of those substeps one GPU command executes, so no single
  // command can trip the OS watchdog (TDR) on an integrated adapter.
  let h = p.dt / f32(max(1u, p.nSub));
  let nBatch = max(1u, select(p.nSub, p.batchSub, p.batchSub > 0u));
  for (var sub: u32 = 0u; sub < nBatch; sub = sub + 1u) {
    for (var i: u32 = 0u; i < p.nSpecies; i = i + 1u) {
      om[i] = 0.0; dg[i] = 0.0;
      gr[i] = hRT(i,T) - sR(i,T);
    }
    let lnKcFactor = log(p.pRef / (p.rGas * T));
    for (var r: u32 = 0u; r < p.nReactions; r = r + 1u) {
      let m = r * 8u;
      let typ = rxnMeta[m];
      let ro = rxnMeta[m+1u]; let rn = rxnMeta[m+2u];
      let po = rxnMeta[m+3u]; let pn = rxnMeta[m+4u];
      let reversible = rxnMeta[m+5u] == 1u;
      var kf = arrhenius(kfArr[r], T);
      var cm = 0.0;
      if (typ != 0u) {
        for (var i: u32 = 0u; i < p.nSpecies; i = i + 1u) {
          let e = effArr[r * p.nSpecies + i];
          if (e > 0.0) { cm = cm + e * rho * yv[i] / max(1e-6, thermo[i*16u+15u]); }
        }
      }
      if (typ == 2u) {
        let k0 = arrhenius(k0Arr[r], T);
        kf = falloff(k0, kf, cm, T, troeArr[r]);
      }
      let third = select(1.0, cm, typ == 1u);
      var dNu = 0.0;
      var deltaG = 0.0;
      var qf = 1.0; var qr = 1.0;
      for (var j: u32 = 0u; j < rn; j = j + 1u) {
        let si = stoich[ro+j*2u]; let nu = stoich[ro+j*2u+1u];
        let c = max(1e-30, rho * yv[si] / max(1e-6, thermo[si*16u+15u]));
        qf = qf * pow(c, f32(nu));
        dNu = dNu - f32(nu); deltaG = deltaG - f32(nu)*gr[si];
      }
      for (var j: u32 = 0u; j < pn; j = j + 1u) {
        let si = stoich[po+j*2u]; let nu = stoich[po+j*2u+1u];
        let c = max(1e-30, rho * yv[si] / max(1e-6, thermo[si*16u+15u]));
        qr = qr * pow(c, f32(nu));
        dNu = dNu + f32(nu); deltaG = deltaG + f32(nu)*gr[si];
      }
      var kr = 0.0;
      if (reversible) {
        let logKc = dNu * lnKcFactor - deltaG;
        kr = kf / max(1e-300, exp(clamp(logKc, -700.0, 700.0)));
      }
      let fwd = kf * qf * third;
      let rev = kr * qr * third;
      let rop = fwd - rev;
      // Net molar production and the diagonal of the implicit Jacobian.
      // A reactant is consumed by the forward rate and a product by the
      // reverse rate, so d(om_i)/d(c_i) is NEGATIVE for both:
      //   dg_i -= nu^2 * (consumption rate) / c_i
      // Using the net rate here can flip sign near equilibrium; using the
      // separate forward/reverse contributions keeps dg_i <= 0 (damping),
      // which is required for unconditional stability of the stiff solve.
      for (var j: u32 = 0u; j < rn; j = j + 1u) {
        let si = stoich[ro+j*2u]; let nu = f32(stoich[ro+j*2u+1u]);
        let mw = max(1e-6, thermo[si*16u+15u]);
        let c = max(1e-30, rho * yv[si] / mw);
        om[si] = om[si] - nu * rop;
        dg[si] = dg[si] - nu * nu * fwd / c;
      }
      for (var j: u32 = 0u; j < pn; j = j + 1u) {
        let si = stoich[po+j*2u]; let nu = f32(stoich[po+j*2u+1u]);
        let mw = max(1e-6, thermo[si*16u+15u]);
        let c = max(1e-30, rho * yv[si] / mw);
        om[si] = om[si] + nu * rop;
        dg[si] = dg[si] - nu * nu * rev / c;
      }
    }
    var total = 0.0;
    for (var i: u32 = 0u; i < p.nSpecies; i = i + 1u) {
      let mw = max(1e-6, thermo[i*16u+15u]);
      let dy = h * om[i] * mw / rho / max(1e-4, 1.0 - h * dg[i]);
      yv[i] = clamp(yv[i] + dy, 0.0, 1.0);
      total = total + yv[i];
    }
    if (total > 0.0) { for (var i: u32 = 0u; i < p.nSpecies; i = i + 1u) { yv[i] = yv[i] / total; } }
    T = solveTemperature(eTarget, T);
  }
  // Heat-release rate (W/m3) from the actual molar rates and NASA-7 enthalpies.
  var hr = 0.0;
  for (var i: u32 = 0u; i < p.nSpecies; i = i + 1u) {
    hr = hr - om[i] * p.rGas * T * hRT(i,T);
  }
  heatBuf[s] = max(0.0, hr);
  // Mirror into the state slot so readState() can report the same value that
  // the fluid-coupling kernel consumes. Both come from the identical om/T.
  state[base + ${SLOT_HEAT}u] = heatBuf[s];
  for (var i: u32 = 0u; i < p.nSpecies; i = i + 1u) { state[base + i] = yv[i]; }
  state[base + ${SLOT_T}u] = T;
  state[base + ${SLOT_RHO}u] = rho;
}
`;

// Distinct module for fluid coupling: folds integrated composition and the
// enthalpy-derived heat rate into the existing M30 scalar/dilatation buffers.
const COUPLE_WGSL = `
struct ChemParams {
  dt: f32, rho: f32, pRef: f32, rGas: f32,
  nSpecies: u32, nReactions: u32, nActive: u32, nSub: u32,
  nElements: u32, flags: u32, batchSub: u32, pad1: u32,
  pad2: vec4<f32>,
};
@group(0) @binding(0) var<uniform> cp: ChemParams;
@group(0) @binding(1) var<storage, read> cs: array<f32>;
@group(0) @binding(2) var<storage, read> cellSlot: array<u32>;
@group(0) @binding(3) var<storage, read_write> scalar: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> dil: array<f32>;
@group(0) @binding(5) var<storage, read> cthermo: array<f32>;
@group(0) @binding(6) var<storage, read> cheater: array<f32>;

fn cpR(i: u32, T: f32) -> f32 {
  let b = i * 16u;
  let off = select(0u, 7u, T >= cthermo[b + 14u]);
  let a1 = cthermo[b+off]; let a2 = cthermo[b+off+1u]; let a3 = cthermo[b+off+2u];
  let a4 = cthermo[b+off+3u]; let a5 = cthermo[b+off+4u];
  return a1 + a2*T + a3*T*T + a4*T*T*T + a5*T*T*T*T;
}

@compute @workgroup_size(64)
fn couple(@builtin(global_invocation_id) gid: vec3<u32>) {
  let s = gid.x;
  if (s >= cp.nActive) { return; }
  let cell = cellSlot[s];
  let base = s * ${STRIDE}u;
  let T = cs[base + ${SLOT_T}u];
  var fuel = 0.0;
  var cpMass = 0.0;
  for (var i: u32 = 0u; i < cp.nSpecies; i = i + 1u) {
    let Y = cs[base + i];
    let mw = max(1e-6, cthermo[i*16u+15u]);
    if (i == 0u) { fuel = Y; }
    cpMass = cpMass + Y * cpR(i,T) * cp.rGas / mw;
  }
  var v = scalar[cell];
  // Lab-scaled temperature, fuel mass fraction and progress come from the
  // actual integrated composition; dilatation uses the actual enthalpy rate.
  v.y = clamp((T - 300.0) / 1000.0, 0.0, 4.0);
  v.z = clamp(fuel, 0.0, 1.0);
  let dTdt = cheater[s] / max(cp.rho * cpMass, 1e-6);
  v.w = v.w + clamp(dTdt, 0.0, 1.0) * cp.dt;
  scalar[cell] = v;
  dil[cell] = clamp(dTdt, 0.0, 1.0);
}
`;

// ---------------------------------------------------------------------------
// Host-side representation (same upstream data, used by DETAILED_CPU and by
// mechanism validation / oracle comparison).
// ---------------------------------------------------------------------------
function buildMechanism(mechanism) {
  chemAssert(mechanism?.format === M30_CHEMISTRY_FORMAT, "unsupported mechanism format");
  chemAssert(Array.isArray(mechanism.species) && Array.isArray(mechanism.reactions), "invalid mechanism");
  const nSp = mechanism.species.length, nRx = mechanism.reactions.length;
  chemAssert(nSp > 0 && nSp <= MAX_SPECIES, `species count ${nSp} outside 1..${MAX_SPECIES}`);
  chemAssert(Array.isArray(mechanism.unsupported) && mechanism.unsupported.length === 0,
    `mechanism has ${mechanism.unsupported.length} unsupported reactions`);
  const elements = mechanism.elements.length;
  const thermo = new Float32Array(nSp * 16);
  const composition = new Uint32Array(nSp * elements);
  mechanism.species.forEach((s, i) => {
    chemAssert(s.nasaLow?.length === 7 && s.nasaHigh?.length === 7, `species ${s.name}: invalid NASA7 data`);
    for (let k = 0; k < 7; k++) { thermo[i*16+k] = s.nasaLow[k]; thermo[i*16+7+k] = s.nasaHigh[k]; }
    thermo[i*16+14] = s.tmid; thermo[i*16+15] = s.mw;
    for (let e = 0; e < elements; e++) composition[i*elements+e] = s.composition?.[e] ?? 0;
  });
  const stoich = [], meta = new Uint32Array(nRx * 8);
  const kfArr = new Float32Array(nRx * 4), k0Arr = new Float32Array(nRx * 4);
  const troeArr = new Float32Array(nRx * 4), eff = new Float32Array(nRx * nSp);
  mechanism.reactions.forEach((r, ri) => {
    const m = ri * 8;
    const type = r.type === "elementary" ? 0 : r.type === "three-body" ? 1 : r.type === "falloff" ? 2 : -1;
    chemAssert(type >= 0, `reaction ${ri}: unsupported type ${r.type}`);
    meta[m] = type;
    meta[m+1] = stoich.length;
    meta[m+2] = r.reactants.length;
    for (const [si, nu] of r.reactants) { chemAssert(si >= 0 && si < nSp, `reaction ${ri}: invalid reactant`); stoich.push(si, nu); }
    meta[m+3] = stoich.length;
    meta[m+4] = r.products.length;
    for (const [si, nu] of r.products) { chemAssert(si >= 0 && si < nSp, `reaction ${ri}: invalid product`); stoich.push(si, nu); }
    meta[m+5] = r.reversible ? 1 : 0;
    if (type === 2) {
      chemAssert(r.falloff?.low?.length === 3 && r.falloff?.high?.length === 3,
        `reaction ${ri}: missing falloff rates`);
      // ln(A) storage keeps GRI-Mech's A > 1e48 finite in f32 (see WGSL arrhenius).
      for (let k = 0; k < 3; k++) {
        chemAssert(r.falloff.high[0] > 0 && r.falloff.low[0] > 0, `reaction ${ri}: non-positive Arrhenius A`);
        kfArr[ri*4+k] = k === 0 ? Math.log(r.falloff.high[0]) : r.falloff.high[k];
        k0Arr[ri*4+k] = k === 0 ? Math.log(r.falloff.low[0]) : r.falloff.low[k];
      }
      if (r.falloff.type === "Troe" && r.falloff.coeffs?.length >= 3) {
        troeArr[ri*4] = r.falloff.coeffs[0];
        troeArr[ri*4+1] = r.falloff.coeffs[1];
        troeArr[ri*4+2] = r.falloff.coeffs[2];
        troeArr[ri*4+3] = r.falloff.coeffs[3] ?? 0;
      } else { troeArr[ri*4] = 1; troeArr[ri*4+1] = 1e-30; troeArr[ri*4+2] = 1e30; }
    } else {
      chemAssert(r.kf?.length === 3 && r.kf[0] > 0, `reaction ${ri}: missing/invalid Arrhenius rate`);
      for (let k = 0; k < 3; k++) kfArr[ri*4+k] = k === 0 ? Math.log(r.kf[0]) : r.kf[k];
    }
    if (type !== 0) {
      for (const [si, e] of r.efficiencies ?? []) if (si >= 0 && si < nSp) eff[ri*nSp+si] = e;
      let hasEff = false;
      for (let i = 0; i < nSp; i++) if (eff[ri*nSp+i] > 0) hasEff = true;
      if (!hasEff) for (let i = 0; i < nSp; i++) eff[ri*nSp+i] = 1;
    }
  });
  return { mechanism, nSp, nRx, elements, thermo, composition,
    stoich: new Uint32Array(stoich), meta, kfArr, k0Arr, troeArr, eff,
    digest: mechanism.digest ?? fnv1a(JSON.stringify(mechanism.reactions)) };
}

// Host implementation of the identical generated algorithm (compatibility path).
function cpuAdvance(M, Y, T, rho, dt, nSub, pRef) {
  const { nSp, nRx, thermo, stoich, meta, kfArr, k0Arr, troeArr, eff } = M;
  const coeff = (i, t, k) => { const b = i*16, off = (t >= thermo[b+14]) ? 7 : 0; return thermo[b+off+k]; };
  const cR = (i, t) => coeff(i,t,0)+coeff(i,t,1)*t+coeff(i,t,2)*t*t+coeff(i,t,3)*t**3+coeff(i,t,4)*t**4;
  const hR = (i, t) => coeff(i,t,0)+coeff(i,t,1)*t/2+coeff(i,t,2)*t*t/3+coeff(i,t,3)*t**3/4+coeff(i,t,4)*t**4/5+coeff(i,t,5)/t;
  const sR = (i, t) => coeff(i,t,0)*Math.log(t)+coeff(i,t,1)*t+coeff(i,t,2)*t*t/2+coeff(i,t,3)*t**3/3+coeff(i,t,4)*t**4/4+coeff(i,t,6);
  // a = [ln(A), b, Ea/R] — log-space storage avoids f32 overflow for A > 1e38.
  const arr = (a, t) => Math.max(0, Math.exp(a[0] + a[1]*Math.log(t) - a[2]/t));
  const internal = (t) => { let e=0; for (let i=0;i<nSp;i++) e+=Y[i]*R_GAS*t*(hR(i,t)-1)/Math.max(1e-6,thermo[i*16+15]); return e; };
  const eTarget = internal(T);
  const h = dt / Math.max(1, nSub);
  let heatRate = 0;
  for (let s=0;s<nSub;s++) {
    const om = new Float64Array(nSp), dg = new Float64Array(nSp), gr = new Float64Array(nSp);
    for (let i=0;i<nSp;i++) gr[i]=hR(i,T)-sR(i,T);
    const lnFac = Math.log(pRef/(R_GAS*T));
    for (let r=0;r<nRx;r++) {
      const m=r*8, typ=meta[m], ro=meta[m+1], rn=meta[m+2], po=meta[m+3], pn=meta[m+4];
      let cm=0;
      if (typ !== 0) for(let i=0;i<nSp;i++){const e=eff[r*nSp+i]; if(e>0) cm+=e*rho*Y[i]/Math.max(1e-6,thermo[i*16+15]);}
      let kf = typ===2 ? arr([k0Arr[r*4],k0Arr[r*4+1],k0Arr[r*4+2]],T) : arr([kfArr[r*4],kfArr[r*4+1],kfArr[r*4+2]],T);
      if (typ===2) {
        const kInf=arr([kfArr[r*4],kfArr[r*4+1],kfArr[r*4+2]],T);
        const pr=Math.max(1e-300,Math.min(1e30,cm*kf/Math.max(1e-300,kInf)));
        // Troe [A,T3,T1,T2]: (1-A)exp(-T/T3)+A exp(-T/T1)+exp(-T2/T)
        let fc=0;
        if (troeArr[r*4+1]>0) fc+=(1-troeArr[r*4])*Math.exp(-T/troeArr[r*4+1]);
        if (troeArr[r*4+2]>0) fc+=troeArr[r*4]*Math.exp(-T/troeArr[r*4+2]);
        if (troeArr[r*4+3]>0) fc+=Math.exp(-troeArr[r*4+3]/T);
        fc=Math.max(fc,1e-30);
        const lpr=Math.log10(Math.max(pr,1e-300)), lfc=Math.log10(fc);
        const c=-0.4-0.67*lfc, n=0.75-1.27*lfc, d=lpr+c;
        // Cantera TroeRate::F uses 0.14 (see src/kinetics/Falloff.cpp).
        const F=Math.pow(fc,1/(1+(d/Math.max(1e-3,n-0.14*d))**2));
        kf=kInf*(pr/(1+pr))*F;
      }
      const third = typ===1 ? cm : 1;
      let qf=1,qr=1,dNu=0,dG=0;
      for(let j=0;j<rn;j++){const si=stoich[ro+2*j],nu=stoich[ro+2*j+1],mw=Math.max(1e-6,thermo[si*16+15]),c=Math.max(1e-30,rho*Y[si]/mw);qf*=Math.pow(c,nu);dNu-=nu;dG-=nu*gr[si];}
      for(let j=0;j<pn;j++){const si=stoich[po+2*j],nu=stoich[po+2*j+1],mw=Math.max(1e-6,thermo[si*16+15]),c=Math.max(1e-30,rho*Y[si]/mw);qr*=Math.pow(c,nu);dNu+=nu;dG+=nu*gr[si];}
      let kr=0; if(meta[m+5]===1){kr=kf/Math.max(1e-300,Math.exp(Math.max(-700,Math.min(700,dNu*lnFac-dG))));}
      const fwd=kf*qf*third, rev=kr*qr*third, rop=fwd-rev;
      // Reactants consumed by forward rate, products by reverse rate: both
      // Jacobian diagonals are negative (damping) for unconditional stability.
      for(let j=0;j<rn;j++){const si=stoich[ro+2*j],nu=stoich[ro+2*j+1],mw=Math.max(1e-6,thermo[si*16+15]),c=Math.max(1e-30,rho*Y[si]/mw);om[si]-=nu*rop;dg[si]-=nu*nu*fwd/c;}
      for(let j=0;j<pn;j++){const si=stoich[po+2*j],nu=stoich[po+2*j+1],mw=Math.max(1e-6,thermo[si*16+15]),c=Math.max(1e-30,rho*Y[si]/mw);om[si]+=nu*rop;dg[si]-=nu*nu*rev/c;}
    }
    let sum=0;
    for(let i=0;i<nSp;i++){const mw=thermo[i*16+15];const dy=h*om[i]*mw/rho/Math.max(1e-4,1-h*dg[i]);Y[i]=Math.max(0,Math.min(1,Y[i]+dy));sum+=Y[i];}
    if(sum>0) for(let i=0;i<nSp;i++)Y[i]/=sum;
    for(let it=0;it<5;it++){let cv=0;for(let i=0;i<nSp;i++)cv+=Y[i]*R_GAS*(cR(i,T)-1)/Math.max(1e-6,thermo[i*16+15]);T=Math.max(200,Math.min(6000,T-(internal(T)-eTarget)/Math.max(cv,1)));}
    heatRate=0; for(let i=0;i<nSp;i++) heatRate-=om[i]*R_GAS*T*hR(i,T);
  }
  return { T, Y, heat: Math.max(0, heatRate) };
}

// ---------------------------------------------------------------------------
// Backend factory. `fluid` is an existing m30CreateFluidWorld instance.
// ---------------------------------------------------------------------------
export function m30CreateChemistryBackend(device, fluid, options = {}) {
  chemAssert(device && typeof device.createBuffer === "function", "real GPUDevice required");
  chemAssert(fluid && typeof fluid.getField === "function" && typeof fluid.step === "function",
    "existing M30 fluid domain required");
  const profile = options.profile ?? "DETAILED_GPU";
  if (!M30_CHEMISTRY_PROFILES.includes(profile)) throw chemFail("configuration", `unknown profile ${profile}`);
  const usage = globalThis.GPUBufferUsage;
  const maxActive = Math.max(1, Math.min(4096, options.maxActiveCells ?? 256));
  // `substeps` is the hard upper bound per advance. When `maxStep` is set, the
  // integrator instead targets a fixed h = dt / nSub with nSub chosen from dt,
  // so short advances are cheap while stiff steps keep full resolution. With no
  // `maxStep` the legacy fixed-substep behaviour is unchanged.
  const nSub = Math.max(1, Math.min(40000, options.substeps ?? 20));
  const maxStep = Number.isFinite(options.maxStep) && options.maxStep > 0 ? options.maxStep : 0;
  const substepsFor = (dt) => maxStep > 0
    ? Math.max(1, Math.min(nSub, Math.ceil(dt / maxStep))) : nSub;
  let M = null, initialized = false, destroyed = false;
  let activeCells = [], cellToSlot = new Uint32Array(0);
  let stateBuf = null, e0Buf = null, heatBuf = null, cellSlotBuf = null, paramBuf = null;
  let coeffBuffers = null, pipelines = {}, groups = {};
  let fluidBuffers = null;
  const externalGroups = new WeakMap();
  const externalCoupleGroups = new WeakMap();
  let diagnostics = { backend: profile, activeCells: 0, substeps: nSub, transfersBytes: 0,
    gpuBytes: 0, steps: 0, lastHeat: 0, lastT: 0,
    hostToDeviceBytes: 0, deviceToHostBytes: 0, deviceBufferAbiCalls: 0 };
  let bufferList = [];

  function mkBuf(bytes, label, uniform = false) {
    const b = device.createBuffer({ label: `m30-chem-${label}`, size: Math.max(16, bytes),
      usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC | (uniform ? usage.UNIFORM : 0) });
    bufferList.push(b); return b;
  }
  function upload(buf, data) {
    device.queue.writeBuffer(buf, 0, data);
    diagnostics.hostToDeviceBytes += data.byteLength;
  }
  function referenceDensity() {
    const rs = M.mechanism.referenceState ?? {};
    if (Number.isFinite(rs.rho) && rs.rho > 0) return rs.rho;
    const T = Number.isFinite(rs.T) && rs.T > 0 ? rs.T : 298.15;
    const P = Number.isFinite(rs.P) && rs.P > 0 ? rs.P : 101325;
    // Dry-air fallback, documented: P*M_air/(R*T). Mechanisms generated by the
    // Cantera tool always carry the actual mixture density explicitly.
    return P * 28.97 / (R_GAS * T);
  }

  // A WebGPU shader compile error yields an *invalid* pipeline rather than a
  // throw, which would otherwise let chemistry silently no-op. Fail loudly.
  async function checkShader(module, label) {
    if (typeof module.getCompilationInfo !== "function") return;
    const info = await module.getCompilationInfo();
    const errors = (info.messages ?? []).filter((m) => m.type === "error");
    if (errors.length) {
      throw chemFail("wgsl", `${label}: ` + errors.map((m) =>
        `${m.lineNum}:${m.linePos} ${m.message}`).join(" | "));
    }
  }

  async function initialize(mechanism) {
    if (destroyed) throw chemFail("lifecycle", "backend destroyed");
    M = buildMechanism(mechanism);
    paramBuf = mkBuf(64, "params", true);
    e0Buf = mkBuf(maxActive * 4, "e0");
    heatBuf = mkBuf(maxActive * 4, "heat");
    cellSlotBuf = mkBuf(maxActive * 4, "cellSlot");
    const thermoBuf = mkBuf(M.thermo.byteLength, "thermo");
    const stoichBuf = mkBuf(Math.max(16, M.stoich.byteLength), "stoich");
    const metaBuf = mkBuf(M.meta.byteLength, "meta");
    const kfBuf = mkBuf(M.kfArr.byteLength, "kf");
    const k0Buf = mkBuf(M.k0Arr.byteLength, "k0");
    const troeBuf = mkBuf(M.troeArr.byteLength, "troe");
    const effBuf = mkBuf(Math.max(16, M.eff.byteLength), "eff");
    stateBuf = mkBuf(maxActive * STRIDE * 4, "state");
    upload(thermoBuf, M.thermo); upload(stoichBuf, M.stoich); upload(metaBuf, M.meta);
    upload(kfBuf, M.kfArr); upload(k0Buf, M.k0Arr); upload(troeBuf, M.troeArr); upload(effBuf, M.eff);
    coeffBuffers = { thermoBuf, stoichBuf, metaBuf, kfBuf, k0Buf, troeBuf, effBuf };
    // A single bind group serves prepare+integrate (same module, same layout).
    // Dispatches inside one compute pass are ordered with implicit barriers, so
    // in-place state updates across substeps are correct and need no ping-pong.
    const module = device.createShaderModule({ label: "m30-chem-core", code: CHEM_WGSL });
    await checkShader(module, "m30-chem-core");
    // prepare and integrate share one explicit layout. Relying on each
    // pipeline's "auto" layout produced two incompatible bind-group layouts,
    // so the bind group built from integrate was rejected by prepare and the
    // whole compute pass silently no-op'd. One layout makes both dispatches
    // legal and keeps the in-place substep state updates ordered.
    const coreBGL = device.createBindGroupLayout({
      label: "m30-chem-core-bgl",
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 8, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 9, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 10, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      ],
    });
    const corePL = device.createPipelineLayout({ label: "m30-chem-core-pl", bindGroupLayouts: [coreBGL] });
    for (const name of ["prepare", "integrate"]) {
      const pl = device.createComputePipeline({ label: `m30-chem-${name}`, layout: corePL,
        compute: { module, entryPoint: name } });
      pipelines[name] = pl;
    }
    const bindings = [paramBuf, stateBuf, e0Buf, thermoBuf, stoichBuf, metaBuf, kfBuf, k0Buf, troeBuf, effBuf, heatBuf];
    groups.core = device.createBindGroup({ layout: coreBGL,
      entries: bindings.map((b, i) => ({ binding: i, resource: { buffer: b } })) });
    initialized = true;
    diagnostics.gpuBytes = bufferList.reduce((s, b) => s + b.size, 0);
    return getCapabilities();
  }

  function writeParams(dt, rho, batchSub = 0, subN = nSub) {
    const raw = new ArrayBuffer(64), f = new Float32Array(raw), u = new Uint32Array(raw);
    f[0] = dt; f[1] = rho; f[2] = M.mechanism.referenceState?.P ?? 101325; f[3] = R_GAS;
    u[4] = M.nSp; u[5] = M.nRx; u[6] = activeCells.length; u[7] = subN;
    u[8] = M.elements; u[9] = profile === "GRAPHICS" ? 0 : 1;
    u[10] = batchSub;
    upload(paramBuf, raw);
  }

  function setActiveCells(indices) {
    chemAssert(initialized, "not initialized");
    chemAssert(Array.isArray(indices) && indices.length <= maxActive, "too many active cells");
    activeCells = indices.slice();
    cellToSlot = new Uint32Array(activeCells.length);
    for (let i = 0; i < activeCells.length; i++) cellToSlot[i] = activeCells[i];
    return { activeCells: activeCells.length };
  }

  function setCellState(slot, Y, T) {
    chemAssert(initialized && slot >= 0 && slot < activeCells.length, "invalid slot");
    chemAssert(Y.length === M.nSp, "species count mismatch");
    chemAssert(Number.isFinite(T) && T > 0, "invalid temperature");
    const arr = new Float32Array(STRIDE);
    for (let i = 0; i < M.nSp; i++) arr[i] = Y[i];
    arr[SLOT_T] = T;
    device.queue.writeBuffer(stateBuf, slot * STRIDE * 4, arr);
    diagnostics.hostToDeviceBytes += arr.byteLength;
    return { slot, temperature: T };
  }

  // Bind to the authoritative fluid buffers through the world's explicit
  // chemistry integration point. The generation guard rejects stale bindings.
  function bindFluidBuffers(buffers) {
    chemAssert(buffers?.scalar && buffers?.dil && typeof buffers.assertCurrent === "function",
      "fluid.getChemistryBuffers() descriptor required");
    fluidBuffers = buffers;
    return { bound: true, cellCount: buffers.cellCount };
  }

  function externalCoreGroup(buffers) {
    let byEnergy = externalGroups.get(buffers.state);
    if (!byEnergy) { byEnergy = new WeakMap(); externalGroups.set(buffers.state, byEnergy); }
    let byHeat = byEnergy.get(buffers.e0);
    if (!byHeat) { byHeat = new WeakMap(); byEnergy.set(buffers.e0, byHeat); }
    let group = byHeat.get(buffers.heat);
    if (!group) {
      group = device.createBindGroup({ layout: pipelines.integrate.getBindGroupLayout(0),
        entries: [paramBuf, buffers.state, buffers.e0, coeffBuffers.thermoBuf,
          coeffBuffers.stoichBuf, coeffBuffers.metaBuf, coeffBuffers.kfBuf,
          coeffBuffers.k0Buf, coeffBuffers.troeBuf, coeffBuffers.effBuf, buffers.heat]
          .map((buffer, binding) => ({ binding, resource: { buffer } })) });
      byHeat.set(buffers.heat, group);
    }
    return group;
  }

  async function validateDeviceBuffersV1(request) {
    if (!initialized || destroyed || profile !== "DETAILED_GPU") throw chemFail("device-buffer", "requires an initialized DETAILED_GPU backend");
    if (!request || request.version !== 1 || !request.buffers || typeof request.buffers !== "object") {
      throw chemFail("device-buffer", "version 1 request and buffers descriptor are required");
    }
    const buffers = request.buffers;
    const required = { state: activeCells.length * STRIDE * 4, e0: activeCells.length * 4, heat: activeCells.length * 4 };
    for (const [name, minBytes] of Object.entries(required)) {
      const buffer = buffers[name];
      if (!buffer || !Number.isInteger(buffer.size) || buffer.size < minBytes ||
          !Number.isInteger(buffer.usage) || (buffer.usage & usage.STORAGE) === 0) {
        throw chemFail("device-buffer", `${name} must be a STORAGE GPUBuffer of at least ${minBytes} bytes`);
      }
    }
    if (activeCells.length === 0) throw chemFail("device-buffer", "at least one active chemistry cell is required");
    if (!(request.dt > 0) || !Number.isFinite(request.dt)) throw chemFail("device-buffer", "dt must be positive and finite");
    // Bind-group validation is the WebGPU authority for same-device ownership.
    // Capture validation errors because createBindGroup reports them through
    // the device error scope instead of necessarily throwing synchronously.
    let errorScopeOpen = false;
    try {
      device.pushErrorScope("validation");
      errorScopeOpen = true;
      externalCoreGroup(buffers);
      const validationError = await device.popErrorScope();
      errorScopeOpen = false;
      if (validationError) throw validationError;
    } catch (error) {
      if (errorScopeOpen) {
        try { await device.popErrorScope(); } catch { /* preserve the binding error */ }
      }
      throw chemFail("device-buffer", `GPUBuffer device/layout validation failed: ${error?.message ?? String(error)}`);
    }
    return buffers;
  }

  async function advance(dt, deviceBuffers = null) {
    if (!initialized || destroyed) throw chemFail("lifecycle", "backend not active");
    if (!(dt > 0) || !Number.isFinite(dt)) throw chemFail("step", "dt must be positive and finite");
    if (profile === "GRAPHICS") return { profile, bypass: true, dt, steps: ++diagnostics.steps };
    const rho = referenceDensity();
    const effSub = substepsFor(dt);
    writeParams(dt, rho, 0, effSub);
    if (profile === "DETAILED_CPU") {
      const raw = await readState();
      let heat = 0, maxT = 0;
      for (let s = 0; s < raw.slots; s++) {
        const Y = Array.from(raw.Y.slice(s*M.nSp, (s+1)*M.nSp));
        let T = raw.T[s];
        const r = cpuAdvance(M, Y, T, rho, dt, effSub, M.mechanism.referenceState?.P ?? 101325);
        for (let i = 0; i < M.nSp; i++) raw.Y[s*M.nSp+i] = Y[i];
        raw.T[s] = r.T; heat = Math.max(heat, r.heat); maxT = Math.max(maxT, r.T);
      }
      const arr = new Float32Array(maxActive * STRIDE);
      for (let s = 0; s < raw.slots; s++) {
        for (let i = 0; i < M.nSp; i++) arr[s*STRIDE+i] = raw.Y[s*M.nSp+i];
        arr[s*STRIDE+SLOT_T] = raw.T[s]; arr[s*STRIDE+SLOT_RHO] = rho;
      }
      device.queue.writeBuffer(stateBuf, 0, arr);
      diagnostics = { ...diagnostics, activeCells: raw.slots, steps: diagnostics.steps+1,
        lastHeat: heat, lastT: maxT };
      if (fluidBuffers) await coupleToFluid();
      return { ...diagnostics };
    }
    if (activeCells.length === 0) return { ...diagnostics, steps: diagnostics.steps+1 };
    const activeState = deviceBuffers?.state ?? stateBuf;
    const activeHeat = deviceBuffers?.heat ?? heatBuf;
    const coreGroup = deviceBuffers ? externalCoreGroup(deviceBuffers) : groups.core;
    // The integrator performs effSub stiffness-safe substeps per cell. Running
    // thousands in one command hangs an integrated GPU (DXGI_ERROR_DEVICE_HUNG
    // / TDR). Stream them in bounded batches, with a queue sync between each
    // submit, while keeping h = dt/effSub so the total simulated time and the
    // numerical trajectory are identical to a single long dispatch.
    const BATCH = 100;
    const groupsN = Math.ceil(activeCells.length / 64);
    writeParams(dt, rho, Math.min(BATCH, effSub), effSub);
    {
      const enc = device.createCommandEncoder({ label: "m30-chem-prepare" });
      const pass = enc.beginComputePass({ label: "m30-chem-prepare" });
      pass.setPipeline(pipelines.prepare); pass.setBindGroup(0, coreGroup);
      pass.dispatchWorkgroups(groupsN);
      pass.end();
      device.queue.submit([enc.finish()]);
    }
    await device.queue.onSubmittedWorkDone();
    for (let done = 0; done < effSub; done += BATCH) {
      const thisBatch = Math.min(BATCH, effSub - done);
      writeParams(dt, rho, thisBatch, effSub);
      const enc = device.createCommandEncoder({ label: `m30-chem-integrate-${done}` });
      const pass = enc.beginComputePass({ label: "m30-chem-integrate" });
      pass.setPipeline(pipelines.integrate); pass.setBindGroup(0, coreGroup);
      pass.dispatchWorkgroups(groupsN);
      pass.end();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
    }
    diagnostics = { ...diagnostics, activeCells: activeCells.length, steps: diagnostics.steps+1 };
    if (fluidBuffers) await coupleToFluid({ state: activeState, heat: activeHeat });
    return { ...diagnostics };
  }

  async function advanceDeviceBufferV1(request) {
    const buffers = await validateDeviceBuffersV1(request);
    diagnostics.deviceBufferAbiCalls += 1;
    const beforeH2D = diagnostics.hostToDeviceBytes;
    const beforeD2H = diagnostics.deviceToHostBytes;
    const result = await advance(request.dt, buffers);
    await device.queue.onSubmittedWorkDone();
    return { version: 1, backend: "webgpu", stateUpdatedInPlace: true,
      hostStateBytesStaged: 0, hostToDeviceBytes: diagnostics.hostToDeviceBytes - beforeH2D,
      deviceToHostBytes: diagnostics.deviceToHostBytes - beforeD2H,
      callerBufferInitializationBytesExcluded: true,
      queueCompleted: true, diagnostics: result };
  }

  function getDeviceBufferAbiV1() {
    if (!initialized || destroyed || profile !== "DETAILED_GPU") throw chemFail("device-buffer", "requires an initialized DETAILED_GPU backend");
    return { version: 1, backend: "webgpu", ownership: "engine-owned-borrowed",
      device, buffers: { state: stateBuf, e0: e0Buf, heat: heatBuf },
      state: { strideFloats: STRIDE, speciesCount: M.nSp, speciesOffset: 0,
        temperatureOffset: SLOT_T, densityOffset: SLOT_RHO, heatOffset: SLOT_HEAT,
        elementEnergyBuffer: "e0", outputHeatBuffer: "heat", scalarType: "f32" },
      activeCells: activeCells.length, capacity: maxActive, synchronizedBy: "advanceDeviceBufferV1 promise" };
  }

  async function coupleToFluid(deviceBuffers = {}) {
    fluidBuffers.assertCurrent();
    upload(cellSlotBuf, cellToSlot);
    if (!pipelines.couple) {
      const module = device.createShaderModule({ label: "m30-chem-couple", code: COUPLE_WGSL });
      await checkShader(module, "m30-chem-couple");
      const pl = device.createComputePipeline({ label: "m30-chem-couple", layout: "auto",
        compute: { module, entryPoint: "couple" } });
      pipelines.couple = pl;
    }
    const stateBuffer = deviceBuffers.state ?? stateBuf;
    const heatBuffer = deviceBuffers.heat ?? heatBuf;
    let coupleGroup = groups.couple;
    if (stateBuffer !== stateBuf || heatBuffer !== heatBuf) {
      let byHeat = externalCoupleGroups.get(stateBuffer);
      if (!byHeat) { byHeat = new WeakMap(); externalCoupleGroups.set(stateBuffer, byHeat); }
      coupleGroup = byHeat.get(heatBuffer);
      if (!coupleGroup) {
        const bindings = [paramBuf, stateBuffer, cellSlotBuf, fluidBuffers.scalar, fluidBuffers.dil,
          coeffBuffers.thermoBuf, heatBuffer];
        coupleGroup = device.createBindGroup({ layout: pipelines.couple.getBindGroupLayout(0),
          entries: bindings.map((b, i) => ({ binding: i, resource: { buffer: b } })) });
        byHeat.set(heatBuffer, coupleGroup);
      }
    } else if (!coupleGroup) {
      const bindings = [paramBuf, stateBuf, cellSlotBuf, fluidBuffers.scalar, fluidBuffers.dil,
        coeffBuffers.thermoBuf, heatBuf];
      coupleGroup = device.createBindGroup({ layout: pipelines.couple.getBindGroupLayout(0),
        entries: bindings.map((b, i) => ({ binding: i, resource: { buffer: b } })) });
      groups.couple = coupleGroup;
    }
    const enc = device.createCommandEncoder({ label: "m30-chem-couple" });
    const pass = enc.beginComputePass();
    pass.setPipeline(pipelines.couple); pass.setBindGroup(0, coupleGroup);
    pass.dispatchWorkgroups(Math.ceil(activeCells.length / 64));
    pass.end();
    device.queue.submit([enc.finish()]);
  }

  async function readState() {
    // OPERATION CHEM / lane C patch: a destroyed backend has already released
    // every GPU buffer (see destroy() below), so reading state would otherwise
    // issue a copy from destroyed buffers instead of failing fast. Keep the
    // same explicit lifecycle contract as advance().
    if (destroyed) throw chemFail("lifecycle", "backend destroyed");
    if (!initialized || !M) throw chemFail("lifecycle", "backend not active");
    const staging = device.createBuffer({ label: "m30-chem-read", size: stateBuf.size,
      usage: usage.COPY_DST | usage.MAP_READ });
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(stateBuf, 0, staging, 0, stateBuf.size);
    device.queue.submit([enc.finish()]);
    await staging.mapAsync(globalThis.GPUMapMode.READ);
    const copy = new Float32Array(staging.getMappedRange(0, stateBuf.size).slice(0));
    staging.unmap(); staging.destroy();
    diagnostics.transfersBytes += stateBuf.size;
    diagnostics.deviceToHostBytes += stateBuf.size;
    const slots = Math.min(activeCells.length || maxActive, Math.floor(stateBuf.size / (STRIDE*4)));
    const Y = new Float64Array(slots * M.nSp), T = new Float64Array(slots), heat = new Float64Array(slots);
    for (let s = 0; s < slots; s++) {
      for (let i = 0; i < M.nSp; i++) Y[s*M.nSp+i] = copy[s*STRIDE+i];
      T[s] = copy[s*STRIDE+SLOT_T]; heat[s] = copy[s*STRIDE+SLOT_HEAT];
    }
    return { slots, Y, T, heat, cells: activeCells.slice(0, slots) };
  }

  function getCapabilities() {
    // Map the concrete profile to its unified backend id. GRAPHICS is the
    // unchanged simplified-combustion path and exposes no chemistry caps.
    const backendId = profile === "DETAILED_GPU" ? PXW_CHEM_BACKEND.BROWSER_GPU
      : profile === "DETAILED_CPU" ? PXW_CHEM_BACKEND.WASM_HOST : -1;
    const caps = backendId >= 0 ? (PXW_CHEM_VERIFIED_CAPS[backendId] ?? 0) : 0;
    return { profile, backend: profile === "DETAILED_GPU" ? "WebGPU" : "host-compatibility",
      backendId, caps,
      mechanism: M?.mechanism?.name ?? null, mechanismDigest: M?.digest ?? null,
      canteraVersion: M?.mechanism?.canteraVersion ?? null,
      species: M?.nSp ?? 0, reactions: M?.nRx ?? 0,
      reactionTypes: ["elementary", "three-body", "falloff(Troe/Lindemann)"],
      unsupportedFeatures: M?.mechanism?.unsupported ?? [],
      activeCells: activeCells.length, maxActiveCells: maxActive, substeps: nSub,
      gpuResident: profile === "DETAILED_GPU", sparse: true,
      gpuBytes: diagnostics.gpuBytes, transfersBytes: diagnostics.transfersBytes };
  }

  async function checkpoint() {
    if (!initialized) throw chemFail("checkpoint", "not initialized");
    const s = await readState();
    return { __m30ChemistryCheckpoint: true, format: M30_CHEMISTRY_FORMAT,
      mechanismDigest: M.digest, profile, activeCells: activeCells.slice(),
      Y: Array.from(s.Y), T: Array.from(s.T), steps: diagnostics.steps };
  }
  async function restore(handle) {
    if (!handle || handle.__m30ChemistryCheckpoint !== true || handle.format !== M30_CHEMISTRY_FORMAT) {
      throw chemFail("checkpoint", "incompatible chemistry checkpoint");
    }
    if (!M || handle.mechanismDigest !== M.digest || handle.profile !== profile) {
      throw chemFail("checkpoint", "mechanism/profile mismatch — refusing silent fallback");
    }
    setActiveCells(handle.activeCells);
    const arr = new Float32Array(maxActive * STRIDE);
    for (let s = 0; s < handle.T.length; s++) {
      for (let i = 0; i < M.nSp; i++) arr[s*STRIDE+i] = handle.Y[s*M.nSp+i];
      arr[s*STRIDE+SLOT_T] = handle.T[s];
    }
    device.queue.writeBuffer(stateBuf, 0, arr);
    diagnostics.steps = handle.steps ?? 0;
    return { restored: true, cells: handle.T.length };
  }
  function destroy() {
    if (destroyed) return { destroyed: true };
    destroyed = true;
    for (const b of bufferList) { try { b.destroy(); } catch { /* already gone */ } }
    bufferList = []; pipelines = {}; groups = {}; fluidBuffers = null;
    return { destroyed: true };
  }
  return {
    initialize, setActiveCells, setCellState, bindFluidBuffers, advance, readState,
    getDeviceBufferAbiV1, advanceDeviceBufferV1,
    getCapabilities, getDiagnostics: () => ({ ...diagnostics, ...getCapabilities() }),
    checkpoint, restore, destroy,
  };
}

// Exposed for offline oracle comparison / mechanism validation tooling. These
// are the exact same functions the DETAILED_CPU compatibility path uses.
export { buildMechanism, cpuAdvance };
