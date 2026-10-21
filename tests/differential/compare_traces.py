#!/usr/bin/env python3
"""Compare equivalent native and WASM JSON frame traces without bitwise requirements."""
import json
import sys
from pathlib import Path

if len(sys.argv) != 3:
    raise SystemExit("usage: compare_traces.py native.json wasm.json")

native, wasm = (json.loads(Path(p).read_text(encoding="utf-8")) for p in sys.argv[1:])
required = {"frame", "position", "orientation", "linearVelocity", "angularVelocity", "dt", "backend", "physxRevision"}
for label, trace in (("native", native), ("wasm", wasm)):
    for row in trace:
        missing = required - row.keys()
        if missing or any(not isinstance(value, (int, float)) or value != value or value in (float("inf"), float("-inf")) for field in ("position", "orientation", "linearVelocity", "angularVelocity") for value in row[field]):
            raise SystemExit(f"FAIL: invalid {label} trace schema")
if [row["frame"] for row in native] != [row["frame"] for row in wasm] or any(abs(a["dt"] - b["dt"]) > 1e-9 for a, b in zip(native, wasm)):
    raise SystemExit("FAIL: frame or dt mismatch")
if len(native) != len(wasm):
    raise SystemExit(f"FAIL: frame count differs ({len(native)} vs {len(wasm)})")

def max_delta(field):
    return max(abs(a - b) for n, w in zip(native, wasm) for a, b in zip(n[field], w[field]))

def quat_delta(a, b):
    direct = max(abs(x - y) for x, y in zip(a, b)); negated = max(abs(x + y) for x, y in zip(a, b)); return min(direct, negated)
errors = {field: (max(quat_delta(n[field], w[field]) for n, w in zip(native, wasm)) if field == "orientation" else max_delta(field)) for field in ("position", "orientation", "linearVelocity", "angularVelocity")}
for field, value in errors.items(): print(f"max {field} error: {value:.7g}")
ok = all(value <= 1e-3 for value in errors.values())
print("PASS" if ok else "FAIL")
raise SystemExit(0 if ok else 1)
