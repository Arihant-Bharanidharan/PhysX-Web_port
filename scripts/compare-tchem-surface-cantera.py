#!/usr/bin/env python3
"""Numerical differential for pinned TChem PT surface fixture versus Cantera."""
import json
import sys
import numpy as np
import cantera as ct

result = json.load(open(sys.argv[1], encoding="utf-8"))
gas = ct.Solution(sys.argv[2], "gas")
surf = ct.Interface(sys.argv[2], "surface1", [gas])
state = np.loadtxt(sys.argv[3])
initial_coverage = np.loadtxt(sys.argv[4])
rho, pressure, temperature = state[:3]
gas.TPY = temperature, pressure, state[3:]
surf.TP = temperature, pressure
surf.coverages = initial_coverage
cantera_gas_rates = np.asarray(surf.get_net_production_rates(gas))
cantera_surface_rates = np.asarray(surf.get_net_production_rates(surf))
ngas = gas.n_species
nsurf = surf.n_species


def compare(label, actual, expected, *, rtol, atol):
    actual = np.asarray(actual, dtype=float)
    expected = np.asarray(expected, dtype=float)
    if actual.shape != expected.shape:
        raise SystemExit(f"{label}: shape mismatch {actual.shape} != {expected.shape}")
    delta = np.abs(actual - expected)
    allowed = atol + rtol * np.abs(expected)
    if np.any(delta > allowed):
        i = int(np.argmax(delta / np.maximum(allowed, 1e-300)))
        raise SystemExit(
            f"{label}: parity failed at {i}: TChem={actual[i]:.12e}, "
            f"Cantera={expected[i]:.12e}, abs_error={delta[i]:.4e}, "
            f"allowance={allowed[i]:.4e}"
        )
    rel = delta / np.maximum(np.abs(expected), atol)
    print(f"{label}: max_abs={delta.max(initial=0):.6e} max_rel={rel.max(initial=0):.6e}")


compare("gas_surface_production", result["gasOmega"], cantera_gas_rates, rtol=2e-4, atol=1e-8)
compare("surface_production", result["surfaceOmega"], cantera_surface_rates, rtol=2e-4, atol=1e-8)
compare("forward_progress", result["forward"], surf.forward_rates_of_progress, rtol=2e-4, atol=1e-8)
compare("reverse_progress", result["reverse"], surf.reverse_rates_of_progress, rtol=2e-4, atol=1e-8)

# Elemental balance includes both gas products and surface products per area.
combined = np.concatenate([result["gasOmega"], result["surfaceOmega"]])
max_element_residual = 0.0
for element in sorted(set(gas.element_names) | set(surf.element_names)):
    balance = 0.0
    scale = 0.0
    for k in range(ngas):
        atoms = gas.n_atoms(k, element) if element in gas.element_names else 0
        balance += atoms * combined[k]
        scale += abs(atoms * combined[k])
    for k in range(nsurf):
        atoms = surf.n_atoms(k, element) if element in surf.element_names else 0
        balance += atoms * combined[ngas + k]
        scale += abs(atoms * combined[ngas + k])
    residual = abs(balance) / max(scale, 1e-30)
    max_element_residual = max(max_element_residual, residual)
    if residual > 1e-8:
        raise SystemExit(f"element conservation failed for {element}: normalized residual={residual:.6e}")

surf.advance_coverages(result["endTime"], rtol=1e-6, atol=1e-12)
cantera_coverage = np.asarray(surf.coverages)
tchem_coverage = np.asarray(result["coverage"])
compare("coverage_evolution", tchem_coverage, cantera_coverage, rtol=1e-2, atol=1e-5)
if np.min(tchem_coverage) < 0 or abs(tchem_coverage.sum() - 1.0) > 1e-12:
    raise SystemExit(f"site conservation failed: minimum={tchem_coverage.min()}, sum={tchem_coverage.sum()}")
print(f"element_balance_max_normalized_residual={max_element_residual:.6e}")
print(f"coverage_sum={tchem_coverage.sum():.15f} coverage_time={result['time']:.12e}")
print("PHYSX_TCHEM_SURFACE_CANTERA_PASS")