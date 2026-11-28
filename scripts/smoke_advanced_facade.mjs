// Smoke test: JS facade -> child-process bridge -> Cantera oracle.
import {
  pxwChemAdvancedCreate,
  pxwChemAdvancedCaps,
  pxwChemAdvancedStatus,
  CANTERA_ORACLE_BACKEND,
  LANE_D_VERIFIED_CAPS,
} from "../platform/web/pxw_chemistry_advanced.js";

let pass = true;
function check(name, cond, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail ? " :: " + detail : ""}`);
  if (!cond) pass = false;
}

const caps = pxwChemAdvancedCaps();
check("backend id 4", CANTERA_ORACLE_BACKEND === 4);
check("verified mask 0x1fdf", LANE_D_VERIFIED_CAPS === 0x1fdf,
  "0x" + LANE_D_VERIFIED_CAPS.toString(16));
check("8 advanced caps", caps.advancedCaps.length === 8);
check("surface not claimed", caps.unclaimed.includes("SURFACE_KINETICS"));
console.log(pxwChemAdvancedStatus());

const client = await pxwChemAdvancedCreate();
try {
  const info = await client.info();
  check("info backend", info.backend === 4);
  check("info caps", info.verifiedCaps === 0x1fdf);
  check("info mechanism 53/325", info.nSpecies === 53 && info.nReactions === 325,
    `${info.nSpecies}/${info.nReactions}`);
  check("cantera 3.2.0", info.cantera === "3.2.0", info.cantera);

  // Validated CH4/O2/N2 = 1:2:7.52 by mole fraction (same as selftest).
  const idx = info.speciesIndices ?? {};
  const Y = Array(info.nSpecies).fill(0);
  if (idx.CH4 !== undefined && idx.O2 !== undefined && idx.N2 !== undefined) {
    Y[idx.CH4] = 1.0; Y[idx.O2] = 2.0; Y[idx.N2] = 7.52;
  } else {
    // Fallback: use GRI-Mech 3.0 known indices (CH4=0, O2=?, N2=last).
    Y[0] = 1.0; Y[info.nSpecies - 1] = 7.52;
  }
  const s = Y.reduce((a, b) => a + b, 0);
  for (let i = 0; i < Y.length; i++) Y[i] /= s;
  const jac = await client.jacobian(1200, 101325, Y);
  check("jacobian shape", jac.shape[0] === 53 && jac.shape[1] === 54,
    JSON.stringify(jac.shape));
  check("jacobian finite", jac.J.flat().every(Number.isFinite));

  const st = await client.selftest();
  check("selftest overallPass", st.overallPass === true);
  check("selftest status 0", st.status === 0);
  console.log("selftest checks:", Object.entries(st.checks)
    .map(([k, v]) => `${k}=${v.pass}`).join(" "));

  const jf = st.checks.jacobian;
  check("jacobian FD pass", jf.pass === true,
    `tRel=${jf.tColumn.worstRel} cRel=${jf.cColumns.worstRel}`);
  const sf = st.checks.sensitivity;
  check("sensitivity FD pass", sf.pass === true, `worstRel=${sf.worstRel}`);
} finally {
  client.close();
}

console.log(pass ? "ALL FACADE SMOKE CHECKS PASSED" : "FACADE SMOKE FAILURES");
process.exit(pass ? 0 : 1);
