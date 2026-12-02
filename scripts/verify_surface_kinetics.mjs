// Real packaged-consumer gate for the Cantera-only surface route.
// Usage: node scripts/verify_surface_kinetics.mjs <package-dist> <python> <mechanism-yaml>
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [distArg, python, mechanism] = process.argv.slice(2);
assert.ok(distArg && python && mechanism, "package dist, Cantera Python, and mechanism YAML are required");
const dist = path.resolve(distArg);
const { PhysX } = await import(pathToFileURL(path.join(dist, "index.js")).href);
const { PXW_CHEM_BACKEND } = await import(pathToFileURL(path.join(dist, "chemistry.js")).href);
const route = PhysX.chemistry.surface;

const supported = route.capabilitiesFor(PXW_CHEM_BACKEND.CANTERA_ORACLE);
assert.equal(supported.supported, true);
assert.equal(supported.implementation, "Cantera Interface / ReactorSurface");
for (const backend of [PXW_CHEM_BACKEND.NATIVE_CPU, PXW_CHEM_BACKEND.NATIVE_GPU,
  PXW_CHEM_BACKEND.BROWSER_GPU, PXW_CHEM_BACKEND.WASM_HOST]) {
  assert.equal(route.capabilitiesFor(backend).supported, false, `backend ${backend} must not claim surface chemistry`);
}
await assert.rejects(route.create({ backend: PXW_CHEM_BACKEND.NATIVE_CPU,
  mechanism, surfacePhase: "Pt_surf" }), /SURFACE_KINETICS|qualified only/i);

const handle = await route.create({
  backend: PXW_CHEM_BACKEND.CANTERA_ORACLE,
  mechanism,
  surfacePhase: "Pt_surf",
  gasPhase: "gas",
  temperature: 900,
  pressure: 101325,
  composition: "H2:2, O2:1, N2:3.76",
  coverages: "PT(S):0.5, H(S):0.5",
  volume: 1,
  area: 1,
  interpreter: python,
  module: path.resolve("tools/chemistry/chem_advanced.py"),
});
try {
  const info = await handle.info();
  assert.match(String(info.canteraVersion), /^3\.2\./);
  assert.equal(info.backend, "Cantera Interface / ReactorSurface");
  assert.equal(info.gasSpecies.length, 32);
  assert.equal(info.surfaceSpecies.length, 11);
  assert.equal(info.reactions.length, 24);
  assert.equal(info.gasPhase, "gas");
  assert.equal(info.surfacePhase, "Pt_surf");
  assert.ok(Math.abs(info.surface.siteDensity - 2.7063e-8) / 2.7063e-8 < 1e-8);
  assert.ok(info.reactions.some((reaction) => /H2 \+ 2 PT\(S\) => 2 H\(S\)/.test(reaction)),
    "H2 adsorption reaction missing");
  assert.ok(info.reactions.some((reaction) => /2 H\(S\) => H2 \+ 2 PT\(S\)/.test(reaction)),
    "H2 desorption reaction missing");

  const rates = await handle.rates();
  assert.equal(rates.netRatesOfProgress.length, 24);
  assert.ok(rates.netRatesOfProgress[1] > 0, "H2 desorption reaction rate was not evaluated");
  assert.ok(Math.abs(rates.netRatesOfProgress[0] - 0.07249711701134619) < 2e-7,
    `upstream Cantera reference ROP differs: ${rates.netRatesOfProgress[0]}`);
  assert.ok(rates.siteBalanceRelativeResidual < 1e-12, `site residual ${rates.siteBalanceRelativeResidual}`);
  for (const [element, residual] of Object.entries(rates.elementalRateResiduals)) {
    assert.ok(residual.relativeResidual < 1e-11, `${element} rate residual ${residual.relativeResidual}`);
  }
  assert.ok(Math.abs(rates.coverageSum - 1) < 1e-12);

  const before = info;
  const after = await handle.advance(1e-7);
  assert.ok(after.time >= 1e-7);
  const maxYChange = Math.max(...after.gas.massFractions.map((value, i) => Math.abs(value - before.gas.massFractions[i])));
  const maxCoverageChange = Math.max(...after.surface.coverages.map((value, i) => Math.abs(value - before.surface.coverages[i])));
  assert.ok(maxYChange > 1e-10, `gas composition did not respond (${maxYChange})`);
  assert.ok(maxCoverageChange > 1e-6, `surface coverage did not evolve (${maxCoverageChange})`);
  assert.ok(Math.abs(after.gas.temperature - before.gas.temperature) > 1e-8, "energy-coupled gas temperature did not evolve");

  const inventoryScale = Math.max(1e-30, ...Object.values(before.elementInventoryMoles).map(Math.abs));
  for (const [element, initial] of Object.entries(before.elementInventoryMoles)) {
    const final = after.elementInventoryMoles[element];
    assert.ok(Math.abs(final - initial) <= Math.max(Math.abs(initial), inventoryScale * 1e-14) * 1e-8,
      `${element} inventory changed: ${initial} -> ${final}`);
  }
  console.log(JSON.stringify({
    marker: "PHYSX_SURFACE_KINETICS_PASS",
    canteraVersion: info.canteraVersion,
    gasSpecies: info.gasSpecies.length,
    surfaceSpecies: info.surfaceSpecies.length,
    reactions: info.reactions.length,
    siteDensityKmolePerM2: info.surface.siteDensity,
    referenceNetRateOfProgress: rates.netRatesOfProgress[0],
    siteBalanceRelativeResidual: rates.siteBalanceRelativeResidual,
    maxElementalRateResidual: Math.max(...Object.values(rates.elementalRateResiduals).map((x) => x.relativeResidual)),
    maxGasMassFractionChange: maxYChange,
    maxCoverageChange,
    temperatureChangeK: after.gas.temperature - before.gas.temperature,
    maximumElementInventoryDriftMoles: Math.max(...Object.entries(before.elementInventoryMoles)
      .map(([element, value]) => Math.abs(after.elementInventoryMoles[element] - value))),
    unsupportedBackendsRefused: true,
  }));
} finally {
  await handle.close();
}
await assert.rejects(handle.info(), /closed/i);
