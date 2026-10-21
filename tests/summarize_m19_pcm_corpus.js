"use strict";

// Converts test-only PCM trace facts into exactly one deterministic row per
// ordered corpus case.  It does not infer statuses: absent required facts are
// failures, and it preserves PhysX's source status names verbatim.
const fs = require("fs");
const input = process.argv[2];
if (!input) throw new Error("usage: node summarize_m19_pcm_corpus.js <m19_pcm_trace.log>");
const rows = new Map();
for (const line of fs.readFileSync(input, "utf8").split(/\r?\n/)) {
  if (!line.startsWith("M19PCM|fixture=corpus-")) continue;
  const values = Object.fromEntries(line.split("|").slice(1).map((field) => {
    const cut = field.indexOf("="); return cut < 0 ? [field, ""] : [field.slice(0, cut), field.slice(cut + 1)];
  }));
  const row = rows.get(values.fixture) || { id: values.fixture }; rows.set(values.fixture, row);
  if (values.stage === "gjk") { row.gjk = values.status; row.epaInvoked = values.epa_will_run === "true"; }
  if (values.stage === "epa") row.epa = values.status;
  if (values.stage === "reference_feature") { row.featureMode = values.mode; row.feature = values.feature_index; row.satMinOverlap = values.sat_min_overlap; }
  if (values.stage === "epa_result") row.depth = values.penetration_depth;
  // Vector facts intentionally retain the existing trace key spelling and
  // have no stage field; collect them without reinterpreting their values.
  if (values.epa_witness_a) row.witnessA = values.epa_witness_a;
  if (values.witness_b) row.witnessB = values.witness_b;
  if (values.epa_normal) row.normal = values.epa_normal;
  if (values.stage === "corpus_summary") { row.fixtureId = values.fixture_id; row.order = values.pair_order; row.contacts = values.final_contact_count; }
}
const ordered = [...rows.values()].sort((a, b) => Number(a.fixtureId) - Number(b.fixtureId) || a.order.localeCompare(b.order));
if (ordered.length !== 60) throw new Error(`expected 60 corpus rows, got ${ordered.length}`);
for (const row of ordered) {
  if (!row.gjk || !row.order || row.contacts === undefined) throw new Error(`incomplete native facts for ${row.id}`);
  if (row.epaInvoked && (!row.epa || !row.depth || !row.witnessA || !row.witnessB || !row.normal)) throw new Error(`incomplete EPA facts for ${row.id}`);
  if (row.id.includes("sat-gjk-degenerate") && (row.gjk !== "GJK_DEGENERATE" || row.featureMode !== "overlap_sat" || row.feature !== "1" || row.contacts !== "2")) {
    throw new Error(`GJK-degenerate fixture did not prove SAT face-1/two-contact path: ${JSON.stringify(row)}`);
  }
  if (row.id.includes("sat-epa-degenerate") && (row.gjk !== "EPA_CONTACT" || row.epa !== "EPA_DEGENERATE" || row.featureMode !== "overlap_sat" || row.feature !== "4" || row.contacts !== "2")) {
    throw new Error(`EPA-degenerate fixture did not prove SAT face-4/two-contact path: ${JSON.stringify(row)}`);
  }
  console.log(`M19PCM_SUMMARY|id=${row.fixtureId}|order=${row.order}|gjk=${row.gjk}|epa_invoked=${row.epaInvoked}|epa=${row.epa || "NOT_RUN"}|mode=${row.featureMode || "NOT_REACHED"}|face=${row.feature || "NA"}|sat_min_overlap=${row.satMinOverlap || "NA"}|witness_a=${row.witnessA || "NA"}|witness_b=${row.witnessB || "NA"}|normal=${row.normal || "NA"}|penetration=${row.depth || "NA"}|contacts=${row.contacts}`);
}
console.log("M19_NATIVE_SAT_TRACE_ORACLE_PASS");
