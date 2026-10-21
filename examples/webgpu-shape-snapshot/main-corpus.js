// Test-only module identity boundary: avoids a stale browser module-map entry
// when rerunning the local M19 corpus harness after source edits.
import "./main.js?m19_corpus_runner=23";
