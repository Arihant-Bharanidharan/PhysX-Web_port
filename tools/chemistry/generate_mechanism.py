#!/usr/bin/env python3
"""Generate a portable Cantera GRI-Mech 3.0 representation and independent oracle.

This tool does NOT invent chemistry. It reads the validated mechanism shipped
with Cantera (gri30.yaml), emits a flat GPU-friendly representation of the
upstream thermodynamic and kinetic data, and records reference numerical
trajectories computed by Cantera's own CVODES reactor integrator. The browser
gate compares the production WGSL chemistry against these references only.

Usage (WSL):
  /mnt/d/TEMP/chem-venv/bin/python tools/chemistry/generate_mechanism.py

Outputs:
  tools/chemistry/data/gri30.mechanism.json
  tools/chemistry/data/cantera_oracle.json
  tools/chemistry/data/pyrometheus_rates.cpp  (Route B codegen evidence)
"""
import hashlib
import json
import os
import sys

import cantera as ct
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
os.makedirs(DATA, exist_ok=True)

MECH = "gri30.yaml"
gas = ct.Solution(MECH)

ELEMENTS = sorted({e for s in range(gas.n_species) for e in gas.species(s).composition})
# Cantera 3.x exposes atomic weight through ct.Element(symbol).weight.
ATOMIC_MASS = {e: float(ct.Element(e).weight) for e in ELEMENTS}


def thermo_coeffs(species):
    """Return (low[7], high[7], Tmid) from Cantera's NasaPoly2 representation.

    Cantera 3.x stores ``coeffs`` as [Tmid, a1..a7 (one branch), a1..a7 (other
    branch)]. Which branch is the low-temperature one is determined by checking
    cp against Cantera's own evaluator below and above Tmid; no author-side
    assumption about storage order is trusted.
    """
    th = species.thermo
    if not hasattr(th, "coeffs"):
        raise RuntimeError(f"unsupported thermo model for {species.name}: {type(th).__name__}")
    c = np.asarray(th.coeffs, dtype=float).reshape(-1)
    if c.size != 15:
        raise RuntimeError(f"unexpected NASA coefficient count for {species.name}: {c.size}")
    tmid = float(c[0])
    block_a = [float(v) for v in c[1:8]]
    block_b = [float(v) for v in c[8:15]]

    def cp_r(poly, T):
        a1, a2, a3, a4, a5 = poly[:5]
        return a1 + a2*T + a3*T*T + a4*T**3 + a5*T**4

    # Below Tmid the low branch must reproduce Cantera's cp/R; above it the
    # high branch must. Try both assignments and keep the one that matches.
    Tlo, Thi = max(200.0, tmid * 0.5), tmid * 1.5
    ref_lo = float(th.cp(Tlo)) / ct.gas_constant
    ref_hi = float(th.cp(Thi)) / ct.gas_constant
    err_direct = abs(cp_r(block_a, Tlo) - ref_lo) + abs(cp_r(block_b, Thi) - ref_hi)
    err_swapped = abs(cp_r(block_b, Tlo) - ref_lo) + abs(cp_r(block_a, Thi) - ref_hi)
    if err_swapped < err_direct:
        low, high = block_b, block_a
    else:
        low, high = block_a, block_b
    if min(err_direct, err_swapped) > 1e-3:
        raise RuntimeError(f"NASA coeff cross-check failed for {species.name}: "
                           f"direct={err_direct} swapped={err_swapped}")
    return low, high, tmid


species_data = []
for i in range(gas.n_species):
    sp = gas.species(i)
    low, high, tmid = thermo_coeffs(sp)
    comp = [int(round(sp.composition.get(e, 0))) for e in ELEMENTS]
    species_data.append({
        "name": sp.name,
        "mw": float(sp.molecular_weight),
        "composition": comp,
        "nasaLow": low,
        "nasaHigh": high,
        "tmid": tmid,
    })

# Normalise Cantera 3.x reaction type names to the three types the WGSL
# generator supports. Every excluded type is recorded, never silently dropped.
TYPE_MAP = {
    "Arrhenius": "elementary",
    "three-body-Arrhenius": "three-body",
    "falloff-Lindemann": "falloff",
    "falloff-Troe": "falloff",
}


def arr(rate):
    return [float(rate.pre_exponential_factor), float(rate.temperature_exponent),
            float(rate.activation_energy) / ct.gas_constant]


reaction_data, unsupported = [], []
for i in range(gas.n_reactions):
    rxn = gas.reaction(i)
    rtype = TYPE_MAP.get(rxn.reaction_type)
    if rtype is None:
        unsupported.append({"index": i, "equation": rxn.equation, "type": rxn.reaction_type})
        continue
    rate = rxn.rate
    efficiencies = []
    # In Cantera 3.x third-body efficiencies live on the reaction's ThirdBody
    # object (rxn.third_body), NOT on the rate. Species absent from the
    # explicit map use third_body.default_efficiency (1.0 for GRI-Mech).
    # Record every species explicitly so the generated WGSL never guesses.
    if rtype != "elementary":
        tb = getattr(rxn, "third_body", None)
        eff_map, default_eff = {}, 1.0
        if tb is not None:
            eff_map = {name: float(v) for name, v in tb.efficiencies.items()}
            default_eff = float(tb.default_efficiency)
        for j in range(gas.n_species):
            efficiencies.append([j, eff_map.get(gas.species_name(j), default_eff)])
    falloff = None
    if rtype == "falloff":
        # falloff_coeffs is a NumPy array; avoid truth-testing it (an empty
        # array raises ValueError). Convert explicitly instead.
        fc = getattr(rate, "falloff_coeffs", None)
        fc_list = [float(x) for x in fc] if fc is not None else []
        falloff = {
            "low": arr(rate.low_rate),
            "high": arr(rate.high_rate),
            "type": str(getattr(rate, "sub_type", "Lindemann")),
            "coeffs": fc_list,
        }
    reaction_data.append({
        "index": i,
        "equation": rxn.equation,
        "type": rtype,
        "reversible": bool(rxn.reversible),
        "reactants": [[gas.species_index(k), int(round(v))] for k, v in rxn.reactants.items()],
        "products": [[gas.species_index(k), int(round(v))] for k, v in rxn.products.items()],
        "kf": arr(rate) if rtype != "falloff" else None,
        "efficiencies": efficiencies,
        "falloff": falloff,
        "duplicate": bool(getattr(rxn, "duplicate", False)),
    })

# Reference state for the constant-volume GPU integration: the stoichiometric
# ignition mixture used by the oracle trajectories. Density comes from Cantera
# itself (never from the shader under test).
INITIAL_X = "CH4:1, O2:2, N2:7.52"
gas.TPX = 1500.0, ct.one_atm, INITIAL_X
reference_rho = float(gas.density)
reference_Y = [float(v) for v in gas.Y]

mechanism = {
    "format": "physx-web-chemistry-v1",
    "name": "GRI-Mech 3.0",
    "source": MECH,
    "canteraVersion": ct.__version__,
    "elements": ELEMENTS,
    "atomicMasses": [ATOMIC_MASS[e] for e in ELEMENTS],
    "species": species_data,
    "reactions": reaction_data,
    "unsupported": unsupported,
    "referenceState": {
        "T": 1500.0, "P": ct.one_atm, "rho": reference_rho,
        "X": INITIAL_X, "Y": reference_Y,
    },
}
blob = json.dumps(mechanism, sort_keys=True, separators=(",", ":")).encode()
mechanism["digest"] = hashlib.sha256(blob).hexdigest()
with open(os.path.join(DATA, "gri30.mechanism.json"), "w", encoding="utf-8") as fh:
    json.dump(mechanism, fh, separators=(",", ":"))

# ---- Independent Cantera oracle -----------------------------------------
oracle = {"canteraVersion": ct.__version__, "mechanismDigest": mechanism["digest"]}

# 1. Thermodynamic properties at multiple temperatures for a fixed mixture.
thermo_rows = []
for T in (300.0, 800.0, 1500.0, 2200.0):
    gas.TPX = T, ct.one_atm, INITIAL_X
    thermo_rows.append({
        "T": T,
        "cpMass": float(gas.cp_mass),
        "hMass": float(gas.enthalpy_mass),
        "sMass": float(gas.entropy_mass),
        "uMass": float(gas.int_energy_mass),
        "density": float(gas.density),
        "meanMolecularWeight": float(gas.mean_molecular_weight),
        "Y": [float(v) for v in gas.Y],
    })
oracle["thermo"] = thermo_rows

# 2. Reaction-rate oracle at two states (cold mixture and hot partially reacted).
rate_rows = []
for T, X in ((800.0, INITIAL_X), (1500.0, INITIAL_X)):
    gas.TPX = T, ct.one_atm, X
    rate_rows.append({
        "T": T,
        "density": float(gas.density),
        "Y": [float(v) for v in gas.Y],
        "netProductionRates": [float(v) for v in gas.net_production_rates],
        "netRatesOfProgress": [float(v) for v in gas.net_rates_of_progress],
    })
oracle["rates"] = rate_rows


def composition_invariants(sol):
    """Elemental mass fractions and internal energy for a Cantera Solution."""
    Y = np.asarray(sol.Y)
    nSp = sol.n_species
    mw = np.array([sol.species(k).molecular_weight for k in range(nSp)])
    # kmol/kg of each element from species composition.
    elem = np.zeros((len(ELEMENTS), nSp))
    for k in range(nSp):
        comp = sol.species(k).composition
        for ei, e in enumerate(ELEMENTS):
            elem[ei, k] = comp.get(e, 0)
    # kg-element / kg-mixture.
    elem_mass = np.array([ATOMIC_MASS[e] for e in ELEMENTS])
    Z = np.array([np.sum(Y * elem[ei] * elem_mass[ei] / mw) for ei in range(len(ELEMENTS))])
    return {"Z": [float(v) for v in Z], "uMass": float(sol.int_energy_mass),
            "hMass": float(sol.enthalpy_mass)}


# 3. Homogeneous constant-volume ignition trajectories from Cantera's own
#    CVODES integrator (independent of the production shader).
TIMES = [0.0, 2e-5, 5e-5, 1e-4, 2e-4, 5e-4, 1e-3]
trajectories = []
for label, T0, phi in (("ignition-stoich", 1500.0, 1.0), ("lean", 1400.0, 0.7)):
    g = ct.Solution(MECH)
    g.TPX = T0, ct.one_atm, f"CH4:{phi}, O2:2, N2:7.52"
    reactor = ct.IdealGasReactor(g, energy="on")
    net = ct.ReactorNet([reactor])
    rows = []
    for t in TIMES:
        if t > 0:
            net.advance(t)
        row = {
            "t": t,
            "T": float(reactor.T),
            "P": float(reactor.thermo.P),
            "density": float(reactor.thermo.density),
            "Y": [float(v) for v in reactor.thermo.Y],
        }
        row.update(composition_invariants(reactor.thermo))
        rows.append(row)
    trajectories.append({
        "label": label, "initialT": T0, "phi": phi,
        "times": TIMES, "rows": rows,
        "initialState": {"T": T0, "P": ct.one_atm,
                         "rho": float(rows[0]["density"]), "Y": rows[0]["Y"]},
    })
oracle["trajectories"] = trajectories

# 4. Non-reacting (frozen composition) transport/thermal reference. The M30
#    fluid gates already cover passive scalar advection/diffusion; this record
#    proves the chemistry backend leaves a frozen mixture unchanged except for
#    the fluid transport that was independently validated.
g = ct.Solution(MECH)
g.TPX = 800.0, ct.one_atm, INITIAL_X
Y0 = np.array(g.Y, copy=True)
oracle["nonreacting"] = {
    "T": 800.0, "Y": [float(v) for v in Y0],
    "note": "frozen composition: no source terms; transport covered by M30 fluid gates",
}

# 5. Coupled reactive-fluid reference: enthalpy-derived heat release rate and
#    the implied dilatation (dT/dt) from Cantera at the trajectory states.
coupled = []
for traj in trajectories:
    rows = []
    for row in traj["rows"]:
        g = ct.Solution(MECH)
        g.TPY = row["T"], row["P"], np.array(row["Y"])
        wdot = g.net_production_rates
        h_molar = g.partial_molar_enthalpies  # J/kmol
        heat_rate = float(-np.dot(wdot, h_molar))  # W/m3
        cv = float(g.cv_mass)
        rho = float(row["density"])
        rows.append({"t": row["t"], "heatRate": heat_rate,
                     "dTdt": heat_rate / max(rho * cv, 1e-6)})
    coupled.append({"label": traj["label"], "rows": rows})
oracle["coupledFluid"] = coupled

with open(os.path.join(DATA, "cantera_oracle.json"), "w", encoding="utf-8") as fh:
    json.dump(oracle, fh, separators=(",", ":"))

# ---- Route B evidence: Pyrometheus code generation from the same mechanism -
# Pyrometheus is an independent upstream code generator that emits rate
# evaluators from Cantera's own mechanism data. This is corroboration only;
# the production browser path remains the hand-translated WGSL below.
try:
    import pyrometheus as pm
    pm_gas = ct.Solution(MECH)
    code = pm.generate("gri30", pm_gas)
    with open(os.path.join(DATA, "pyrometheus_rates.cpp"), "w", encoding="utf-8") as fh:
        fh.write(code)
    print("pyrometheus codegen: PASS", len(code), "bytes")
except Exception as exc:  # pragma: no cover - diagnostic only
    print(f"pyrometheus codegen: FAIL {exc}", file=sys.stderr)

print(f"Cantera {ct.__version__}: {gas.n_species} species, {gas.n_reactions} reactions, "
      f"{len(unsupported)} unsupported")
print(f"reference rho {reference_rho}")
print(f"mechanism digest {mechanism['digest']}")
print(f"wrote {os.path.join(DATA, 'gri30.mechanism.json')}")
print(f"wrote {os.path.join(DATA, 'cantera_oracle.json')}")
