#!/usr/bin/env python3
"""Compare two M19PCM key/value traces without assigning meaning to unknown fields."""

from __future__ import annotations

import argparse
import math
import re
import sys
from pathlib import Path


NUMBER = re.compile(r"^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$")
VECTOR = re.compile(r"^\(([^()]*)\)$")


def parse(path: Path) -> dict[tuple[str, ...], str]:
    records: dict[tuple[str, ...], str] = {}
    for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.startswith("M19PCM|"):
            continue
        fields: dict[str, str] = {}
        for item in line.split("|")[1:]:
            if "=" in item:
                key, value = item.split("=", 1)
                fields[key] = value
        if "fixture" not in fields:
            raise ValueError(f"{path}:{line_number}: trace row lacks fixture")
        # Some compact context rows (relative translation, capsule segment) are
        # intentionally stage-less; key them in their own stable context stage.
        fields.setdefault("stage", "context")
        identity = tuple(fields.get(key, "") for key in ("fixture", "stage", "source", "id", "key"))
        for key, value in fields.items():
            if key not in {"fixture", "stage", "source", "id", "key"}:
                records[identity + (key,)] = value
    return records


def numeric(value: str) -> float | tuple[float, ...] | None:
    vector = VECTOR.match(value)
    if vector:
        parts = vector.group(1).split(",")
        if parts and all(NUMBER.match(part.strip()) for part in parts):
            return tuple(float(part) for part in parts)
    if NUMBER.match(value):
        return float(value)
    return None


def compare(reference: dict[tuple[str, ...], str], candidate: dict[tuple[str, ...], str], scalar_tol: float, point_tol: float, normal_degrees: float) -> list[str]:
    errors: list[str] = []
    missing = sorted(reference.keys() - candidate.keys())
    extra = sorted(candidate.keys() - reference.keys())
    if missing:
        errors.append(f"missing candidate trace fields: {len(missing)} (first: {'/'.join(missing[0])})")
    if extra:
        errors.append(f"extra candidate trace fields: {len(extra)} (first: {'/'.join(extra[0])})")
    for identity in sorted(reference.keys() & candidate.keys()):
        left, right = numeric(reference[identity]), numeric(candidate[identity])
        field = "/".join(identity)
        if left is None or right is None:
            if reference[identity] != candidate[identity]:
                errors.append(f"categorical mismatch {field}: {reference[identity]} != {candidate[identity]}")
            continue
        if isinstance(left, tuple) and isinstance(right, tuple):
            if len(left) != len(right):
                errors.append(f"vector dimension mismatch {field}: {len(left)} != {len(right)}")
                continue
            if "normal" in identity[-1]:
                dot = sum(a * b for a, b in zip(left, right))
                lens = math.sqrt(sum(a * a for a in left) * sum(b * b for b in right))
                angle = math.degrees(math.acos(max(-1.0, min(1.0, dot / lens)))) if lens else math.inf
                if angle > normal_degrees:
                    errors.append(f"normal angle mismatch {field}: {angle:.9g} deg")
            else:
                distance = math.sqrt(sum((a - b) ** 2 for a, b in zip(left, right)))
                tolerance = point_tol if any(term in identity[-1] for term in ("point", "position", "witness")) else scalar_tol
                if distance > tolerance:
                    errors.append(f"vector mismatch {field}: distance={distance:.9g} tol={tolerance:.9g}")
        elif isinstance(left, float) and isinstance(right, float):
            if abs(left - right) > scalar_tol:
                errors.append(f"scalar mismatch {field}: abs_error={abs(left - right):.9g} tol={scalar_tol:.9g}")
        else:
            errors.append(f"value type mismatch {field}")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("--scalar-tolerance", type=float, default=1e-5)
    parser.add_argument("--point-tolerance", type=float, default=1e-5)
    parser.add_argument("--normal-degrees", type=float, default=0.1)
    args = parser.parse_args()
    try:
        reference, candidate = parse(args.reference), parse(args.candidate)
        errors = compare(reference, candidate, args.scalar_tolerance, args.point_tolerance, args.normal_degrees)
    except (OSError, ValueError) as error:
        print(f"M19_PCM_TRACE_COMPARE_ERROR: {error}", file=sys.stderr)
        return 2
    if errors:
        print(f"M19_PCM_TRACE_COMPARE_FAIL fields={len(reference)} errors={len(errors)}")
        for error in errors[:50]:
            print(error)
        return 1
    print(f"M19_PCM_TRACE_COMPARE_PASS fields={len(reference)} scalar_tol={args.scalar_tolerance} point_tol={args.point_tolerance} normal_degrees={args.normal_degrees}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
