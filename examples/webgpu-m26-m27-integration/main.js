import { runCombinedScenarioMatrix } from "./scenarios.js";

// M26 + M27 combined integration gate. Headless mode runs the real 10-check GPU
// matrix and publishes the terminal marker as the FIRST output line.
// Interactive mode explains the gate; the authoritative result is headless.

const output = document.getElementById("output");
const PASS = "M26_M27_INTEGRATION_PASS";
const FAIL = "M26_M27_INTEGRATION_FAIL";
const HEADLESS = new URLSearchParams(location.search).has("m26_m27_headless");

let scenarioCount = 0;
let passedCount = 0;
const failures = [];
const reportLines = [];

function log(message) {
  if (output) output.textContent += `${message}\n`;
}
function note(message) {
  reportLines.push(message);
}
async function test(name, operation) {
  scenarioCount += 1;
  try {
    await operation();
    passedCount += 1;
    log(`ok ${scenarioCount} — ${name}`);
  } catch (error) {
    const detail = `${name}: ${error?.stack ?? error}`;
    failures.push(detail);
    log(`NOT ok ${scenarioCount} — ${detail}`);
  }
}

async function runHeadless() {
  try {
    log("M26+M27: requesting a real WebGPU device…");
    await runCombinedScenarioMatrix({ test, note });
    const marker = failures.length === 0 ? PASS : FAIL;
    const report = [
      marker,
      `Checks: ${scenarioCount} / Passed: ${passedCount} / Failed: ${failures.length}`,
      "Combined gate: M26 production physics recorder/replay + M27 true same-device zero-copy WebGPU render interop",
      "One exact GPUDevice owns recording, replay, physics buffers and renderer; no silent device switching",
      "M26 Mode A exact Tier A hash identity + Mode B nearest-snapshot deterministic reconstruction",
      "Forward render path: host readbacks = 0, sim->render copies = 0, staging copies = 0 on the verified direct path",
      ...reportLines,
      ...failures.map((f) => `FAILURE: ${f}`),
    ].join("\n");
    output.textContent = report;
  } catch (error) {
    output.textContent = `${FAIL}\nFatal: ${error?.stack ?? error}`;
  }
}

if (HEADLESS) runHeadless();
else if (output) {
  output.textContent = [
    "M26 + M27 combined integration gate",
    "",
    "Run with the headless driver to execute the real 10-check GPU matrix:",
    "  node scripts/m26_m27_integration.mjs",
    "",
    "Checks:",
    "  1  same GPUDevice identity + capability advertisement, no silent switching",
    "  2  real M26 recording from M27-renderable scene, versioned container + integrity",
    "  3  container integrity/corruption rejection + config reload",
    "  4  Mode A exact Tier A canonical hash identity",
    "  5  Mode B nearest-snapshot deterministic/stable reconstruction",
    "  6  replay navigation API (seek/step/play/pause/branchFrom)",
    "  7  M27 zero-copy render of M26 replay frames on the same device",
    "  8  generation/scene-loss invalidation + explicit rebuild",
    "  9  bounded memory + separately counted GPU->GPU copy fallback",
    "  10 cleanup/ownership drain + fail-closed",
  ].join("\n");
}
