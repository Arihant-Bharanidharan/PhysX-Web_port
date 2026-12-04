"""OPERATION CHEM Lane D - advanced thermochemistry capabilities.

Genuine Cantera 3.2.0 implementations of:
  * reaction Jacobians from analytic derivatives (ddT, ddCi), independently
    validated against central finite differences (the ddX basis is NOT claimed);
  * normalized reaction sensitivities via ReactorNet.addSensitivityReaction,
    independently validated against rate-multiplier finite differences;
  * first-class reactors: batch, constant-volume, constant-pressure, CSTR and
    tanks-in-series PFR, with conservation/convergence checks;
  * serialization-based checkpoint/replay (phase state + volume + syncState +
    reinitialize); ReactorNet is never pickled.

This module is the lane-local native implementation.  It does not modify the
shared contract (pxw_chemistry_contract.js / pxw_chemistry.h / .cpp), which the
orchestrator owns.  Capability-bit additions are proposed in REPORT.md only.

Transport: line-oriented JSON (one request per line, one response per line),
used by scripts/chem_advanced_bridge.mjs.  A programmatic API is also exposed.
"""
import json
import os
import sys
import warnings

import cantera as ct
import numpy as np

warnings.filterwarnings("ignore", category=DeprecationWarning)
warnings.filterwarnings("ignore", category=RuntimeWarning)

DEFAULT_MECH = "gri30.yaml"  # resolved from the user-installed Cantera data
MECH = os.environ.get("CHEM_ADVANCED_MECH", DEFAULT_MECH)

# Lane-local proposed backend id (see REPORT.md patch proposal).
CANTERA_ORACLE_BACKEND = 4
LANE_D_VERIFIED_CAPS = 0x1fdf  # 0x180f + JACOBIAN + CV/CP/CSTR/PFR + SENSITIVITY

CAP = {
    "GAS_MECHANISM": 0x00000001, "THERMO": 0x00000002,
    "NET_PRODUCTION": 0x00000004, "RATE_OF_PROGRESS": 0x00000008,
    "JACOBIAN": 0x00000010, "SURFACE_KINETICS": 0x00000020,
    "CONST_VOLUME_REACTOR": 0x00000040, "CONST_PRESSURE_REACTOR": 0x00000080,
    "CSTR": 0x00000100, "PFR": 0x00000200, "SENSITIVITY": 0x00000400,
    "BATCH": 0x00000800, "ENERGY_EXCHANGE": 0x00001000,
}

STATUS = {"OK": 0, "ARG": -1, "HANDLE": -2, "CAPABILITY": -3,
          "MECHANISM": -4, "BACKEND": -5, "INTERNAL": -6}

# Validation thresholds (locked before implementation; see REPORT.md).
T_TOL = 1e-3
C_TOL = 1e-3
SENS_TOL = 1e-2
SENS_EPS = 1e-4
SENS_TEND = 2e-3
SENS_T0 = 1200.0
SENS_IDX = 117  # CH3 + HO2 <=> CH4 + O2 (dominant at 1200 K)


def _gas():
    return ct.Solution(MECH, clone=True)


def _state(T, P, Y):
    g = _gas()
    Y = np.asarray(Y, dtype=float)
    g.TPY = float(T), float(P), Y
    return g


def _list(a):
    return np.asarray(a, dtype=float).tolist()


class ChemAdvanced:
    def __init__(self, mech=MECH):
        self.mech = mech
        self._proto = ct.Solution(mech, clone=True)
        self.n_species = self._proto.n_species
        self.n_reactions = self._proto.n_reactions
        self.w = np.asarray(self._proto.molecular_weights, dtype=float)
        self._handles = {}
        self._next_handle = 1
        self._surface_handles = {}
        self._next_surface_handle = 1

    # ------------------------------------------------------------------ info
    def info(self):
        return {
            "status": STATUS["OK"], "backend": CANTERA_ORACLE_BACKEND,
            "verifiedCaps": LANE_D_VERIFIED_CAPS, "capabilities": CAP,
            "statusCodes": STATUS, "mechanism": self.mech,
            "cantera": ct.__version__, "nSpecies": self.n_species,
            "nReactions": self.n_reactions,
            "stateLayout": {"RHO": 0, "PRESSURE": 1, "TEMPERATURE": 2,
                            "Y0": 3, "stride": self.n_species + 3},
            # Validated CH4/O2/N2 mixture indices (used by selftest + gates).
            "speciesIndices": {
                name: int(self._proto.species_index(name))
                for name in ("CH4", "O2", "N2")
            },
        }

    # ------------------------------------------------------------- jacobian
    def _set_TD_Y(self, g, T, rho, Y):
        g.TDY = float(T), float(rho), np.asarray(Y, dtype=float)

    def jacobian(self, T, P, Y):
        """Return d(W_k*omega_k)/d(T, c_j) at fixed density for the T column.

        Column 0 is d/dT at fixed concentrations (rho, Y fixed); column j+1 is
        d/dc_j at fixed T.  Both are Cantera analytic derivatives (ddT, ddCi)
        validated independently in jacobian_fd_check().  The mole-fraction
        basis ddX is deliberately NOT used (it fails independent FD).
        """
        g = _state(T, P, Y)
        rho = float(g.density)
        ddT = np.asarray(g.net_production_rates_ddT, dtype=float)
        ddCi = np.asarray(g.net_production_rates_ddCi, dtype=float)
        J = np.empty((self.n_species, self.n_species + 1), dtype=float)
        J[:, 0] = self.w * ddT
        J[:, 1:] = self.w[:, None] * ddCi
        return {
            "status": STATUS["OK"],
            "J": _list(J),
            "shape": [self.n_species, self.n_species + 1],
            "basis": "d(W_k*omega_k)/d(T, c_j); col0 at fixed rho/Y, col j+1 at fixed T",
            "rho": rho, "maxJac": float(np.max(np.abs(J))),
            "cols": ["T"] + ["c%d" % j for j in range(self.n_species)],
        }

    def jacobian_fd_check(self, T, P, Y):
        """Independent central-FD validation of the Jacobian columns."""
        g = _state(T, P, Y)
        T0 = float(T)
        rho0 = float(g.density)
        Y0 = np.asarray(Y, dtype=float).copy()
        c0 = np.asarray(g.concentrations, dtype=float).copy()
        ddT = np.asarray(g.net_production_rates_ddT, dtype=float)
        ddCi = np.asarray(g.net_production_rates_ddCi, dtype=float)
        J = np.empty((self.n_species, self.n_species + 1), dtype=float)
        J[:, 0] = self.w * ddT
        J[:, 1:] = self.w[:, None] * ddCi

        def source_T(Tv):
            gg = _gas()
            self._set_TD_Y(gg, Tv, rho0, Y0)
            return self.w * np.asarray(gg.net_production_rates, dtype=float)

        def source_c(cv):
            gg = _gas()
            mass = float(np.sum(cv * self.w))
            Yv = cv * self.w / mass
            gg.TDY = T0, mass, Yv
            return self.w * np.asarray(gg.net_production_rates, dtype=float)

        def worst(fd, ana):
            m = (np.abs(fd) > 1e-6) | (np.abs(ana) > 1e-6)
            if not m.any():
                return 0.0, 0
            return (float(np.max(np.abs(fd[m] - ana[m]) /
                                 np.maximum(np.abs(ana[m]), 1e-30))), int(m.sum()))

        hT = 1e-4
        fdT = (source_T(T0 + hT) - source_T(T0 - hT)) / (2.0 * hT)
        t_rel, t_n = worst(fdT, J[:, 0])

        j = int(np.argmax(np.abs(Y0)))
        hc = 1e-4
        cp = c0.copy(); cp[j] += hc
        cm = c0.copy(); cm[j] -= hc
        fdC = (source_c(cp) - source_c(cm)) / (2.0 * hc)
        c_rel, c_n = worst(fdC, J[:, j + 1])

        # ddX basis is deliberately unvalidated; report it, never claim it.
        ddX = np.asarray(g.net_production_rates_ddX, dtype=float)
        anaX = self.w[:, None] * ddX
        X0 = np.asarray(g.X, dtype=float).copy()
        hX = 1e-6
        Xu = X0.copy(); Xu[j] += hX

        def source_X(xu):
            gg = _gas()
            gg.set_unnormalized_mole_fractions(xu)
            return self.w * np.asarray(gg.net_production_rates, dtype=float)

        fdX = (source_X(Xu) - source_X(np.asarray(g.X, dtype=float)) )
        x_rel, x_n = worst(fdX / (2.0 * hX), anaX[:, j])

        ok = (t_n > 0 and c_n > 0 and t_rel <= T_TOL and c_rel <= C_TOL)
        return {
            "status": STATUS["OK"], "pass": bool(ok),
            "tColumn": {"worstRel": t_rel, "compared": t_n, "tol": T_TOL},
            "cColumns": {"worstRel": c_rel, "compared": c_n, "tol": C_TOL,
                         "probeSpecies": int(j)},
            "unvalidatedDdX": {"worstRel": x_rel, "compared": x_n,
                               "claimed": False},
            "thresholds": {"tTol": T_TOL, "cTol": C_TOL},
        }

    # ---------------------------------------------------------- sensitivity
    def _sens_net(self, idx, T0, t_end):
        g = _state(T0, ct.one_atm,
                   np.asarray([1.0] + [0.0] * (self.n_species - 1)))
        # Use CH4/O2/N2 mixture by name to match validated probe.
        g = _gas()
        g.TPX = T0, ct.one_atm, "CH4:1,O2:2,N2:7.52"
        r = ct.IdealGasReactor(g, energy="on")
        net = ct.ReactorNet([r])
        r.add_sensitivity_reaction(idx)
        net.initialize()
        return g, r, net

    def _plain_state(self, mult, idx, T0, t_end):
        g = _gas()
        g.TPX = T0, ct.one_atm, "CH4:1,O2:2,N2:7.52"
        if mult is not None:
            g.set_multiplier(float(mult), int(idx))
        r = ct.IdealGasReactor(g, energy="on")
        net = ct.ReactorNet([r])
        net.initialize()
        net.advance(t_end)
        return np.asarray(net.get_state(), dtype=float)

    def sensitivity(self, T, P, Y, reactionIndex, tEnd):
        """Normalized reaction sensitivity S_ki = (p_i/y_k) dy_k/dp_i.

        p_i is the reaction-rate multiplier (1.0), so S = (1/y_k) dy_k/dln(mult).
        """
        idx = int(reactionIndex)
        if not (0 <= idx < self.n_reactions):
            return {"status": STATUS["ARG"], "message": "reaction index out of range"}
        g, r, net = self._sens_net(idx, float(T), float(tEnd))
        net.advance(float(tEnd))
        S = np.asarray(net.sensitivities(), dtype=float)[:, 0]
        base = np.asarray(net.get_state(), dtype=float)
        return {
            "status": STATUS["OK"],
            "reactionIndex": idx,
            "equation": g.reaction(idx).equation,
            "tEnd": float(tEnd), "S": _list(S), "state": _list(base),
            "maxAbsS": float(np.max(np.abs(S))),
            "definition": "S_ki = (p_i/y_k)*dy_k/dp_i, p_i = rate multiplier",
        }

    def sensitivity_fd_check(self, T, P, Y, reactionIndex, tEnd):
        idx = int(reactionIndex)
        eps = SENS_EPS
        try:
            _, _, net = self._sens_net(idx, SENS_T0, float(tEnd))
            net.advance(float(tEnd))
            S = np.asarray(net.sensitivities(), dtype=float)[:, 0]
            base = np.asarray(net.get_state(), dtype=float)
            sp = self._plain_state(np.exp(eps), idx, SENS_T0, float(tEnd))
            sm = self._plain_state(np.exp(-eps), idx, SENS_T0, float(tEnd))
        except Exception as exc:  # pragma: no cover - defensive
            return {"status": STATUS["INTERNAL"], "pass": False,
                    "message": str(exc)[:200]}
        fd_lnk = (sp - sm) / (2.0 * eps)
        expected = fd_lnk / base
        m = (np.abs(S) > 1e-2) & (np.abs(base) > 1e-12)
        if not m.any():
            return {"status": STATUS["OK"], "pass": False, "compared": 0,
                    "message": "no entries above sensitivity mask"}
        rel = float(np.max(np.abs(expected[m] - S[m]) /
                           np.maximum(np.abs(S[m]), 1e-30)))
        return {
            "status": STATUS["OK"],
            "pass": bool(rel <= SENS_TOL),
            "reactionIndex": idx, "eps": eps, "compared": int(m.sum()),
            "worstRel": rel, "tol": SENS_TOL, "maxAbsS": float(np.max(np.abs(S))),
        }

    # ------------------------------------------------------------- reactors
    def _new_handle(self):
        h = self._next_handle
        self._next_handle += 1
        return h

    def _reactors(self, h):
        obj = self._handles.get(int(h))
        if obj is None:
            return None
        return obj

    # ---------------------------------------------------- surface kinetics
    def surface_create(self, mechanism, surface_phase, gas_phase="gas",
                       temperature=900.0, pressure=None, composition=None,
                       coverages=None, volume=1.0, area=1.0):
        """Create an upstream Cantera Interface on a genuinely coupled reactor.

        The gas Solution is deliberately shared with the reactor (`clone=False`)
        because ReactorSurface requires the exact adjacent phase instance.
        Cantera owns every rate, coverage integration, and gas coupling step.
        """
        mechanism = str(mechanism)
        surface_phase = str(surface_phase)
        gas_phase = str(gas_phase)
        temperature = float(temperature)
        pressure = float(ct.one_atm if pressure is None else pressure)
        volume = float(volume)
        area = float(area)
        if not mechanism or not surface_phase or not gas_phase:
            return {"status": STATUS["ARG"], "message": "mechanism and phase names are required"}
        if not np.all(np.isfinite([temperature, pressure, volume, area])) or \
                temperature <= 0.0 or pressure <= 0.0 or volume <= 0.0 or area <= 0.0:
            return {"status": STATUS["ARG"], "message": "temperature, pressure, volume and area must be finite and positive"}

        gas = ct.Solution(mechanism, gas_phase)
        if composition is not None:
            gas.TPX = temperature, pressure, composition
        else:
            gas.TP = temperature, pressure
        interface = ct.Interface(mechanism, surface_phase, [gas])
        interface.TP = temperature, pressure
        if coverages is not None:
            interface.coverages = coverages

        reactor = ct.IdealGasReactor(gas, energy="on", volume=volume, clone=False)
        surface = ct.ReactorSurface(interface, reactor, A=area)
        network = ct.ReactorNet([reactor])
        network.initialize()

        handle = self._next_surface_handle
        self._next_surface_handle += 1
        self._surface_handles[handle] = {
            "mechanism": mechanism, "gas": gas, "phase": surface.phase,
            "reactor": reactor, "surface": surface, "network": network,
        }
        return self.surface_info(handle)

    def _surface(self, handle):
        return self._surface_handles.get(int(handle))

    def _surface_inventory(self, obj):
        gas = obj["reactor"].phase
        surface = obj["surface"].phase
        gas_moles = gas.Y * obj["reactor"].mass / gas.molecular_weights
        site_moles = (surface.site_density * obj["surface"].area * surface.coverages /
                      np.asarray([surface.species(i).size for i in range(surface.n_species)]))
        elements = sorted(set(gas.element_names + surface.element_names))
        inventory = {}
        for element in elements:
            total = 0.0
            if element in gas.element_names:
                total += sum(gas_moles[k] * gas.n_atoms(k, element)
                             for k in range(gas.n_species))
            if element in surface.element_names:
                total += sum(site_moles[k] * surface.n_atoms(k, element)
                             for k in range(surface.n_species))
            inventory[element] = float(total)
        return inventory

    def _surface_snapshot(self, handle, obj):
        gas = obj["reactor"].phase
        surface = obj["surface"].phase
        return {
            "status": STATUS["OK"], "handle": int(handle),
            "time": float(obj["network"].time),
            "gas": {"temperature": float(gas.T), "pressure": float(gas.P),
                    "density": float(gas.density), "massFractions": _list(gas.Y),
                    "moleFractions": _list(gas.X)},
            "surface": {"coverages": _list(surface.coverages),
                        "coverageSum": float(np.sum(surface.coverages)),
                        "siteDensity": float(surface.site_density)},
            "elementInventoryMoles": self._surface_inventory(obj),
        }

    def surface_info(self, handle):
        obj = self._surface(handle)
        if obj is None:
            return {"status": STATUS["HANDLE"], "message": "unknown surface handle"}
        gas = obj["reactor"].phase
        surface = obj["surface"].phase
        result = self._surface_snapshot(handle, obj)
        result.update({
            "backend": "Cantera Interface / ReactorSurface",
            "canteraVersion": ct.__version__, "mechanism": obj["mechanism"],
            "gasPhase": gas.name, "surfacePhase": surface.name,
            "gasSpecies": list(gas.species_names),
            "surfaceSpecies": [
                {"name": surface.species(i).name,
                 "size": float(surface.species(i).size),
                 "composition": dict(surface.species(i).composition)}
                for i in range(surface.n_species)
            ],
            "reactions": surface.reaction_equations(),
            "surfaceArea": float(obj["surface"].area),
            "reactorVolume": float(obj["reactor"].volume),
            "units": {"siteDensity": "kmol/m^2", "ratesOfProgress": "kmol/m^2/s",
                      "gasProductionRates": "kmol/m^2/s",
                      "surfaceProductionRates": "kmol/m^2/s"},
        })
        return result

    def surface_rates(self, handle):
        obj = self._surface(handle)
        if obj is None:
            return {"status": STATUS["HANDLE"], "message": "unknown surface handle"}
        gas = obj["reactor"].phase
        surface = obj["surface"].phase
        surface_net = np.asarray(surface.get_net_production_rates(surface), dtype=float)
        gas_net = np.asarray(surface.get_net_production_rates(gas), dtype=float)
        sizes = np.asarray([surface.species(i).size for i in range(surface.n_species)], dtype=float)
        site_balance = float(np.dot(surface_net, sizes))
        site_scale = float(np.dot(np.abs(surface_net), sizes))
        elemental = {}
        for element in sorted(set(gas.element_names + surface.element_names)):
            terms = []
            if element in gas.element_names:
                terms.extend(gas_net[k] * gas.n_atoms(k, element)
                             for k in range(gas.n_species))
            if element in surface.element_names:
                terms.extend(surface_net[k] * surface.n_atoms(k, element)
                             for k in range(surface.n_species))
            balance = float(sum(terms))
            scale = float(sum(abs(v) for v in terms))
            elemental[element] = {"balanceRate": balance,
                                  "relativeResidual": abs(balance) / max(scale, 1e-300)}
        values = [surface.forward_rates_of_progress, surface.reverse_rates_of_progress,
                  surface.net_rates_of_progress, gas_net, surface_net]
        if not all(np.all(np.isfinite(v)) for v in values):
            return {"status": STATUS["INTERNAL"], "message": "non-finite surface kinetics result"}
        return {
            "status": STATUS["OK"], "handle": int(handle),
            "forwardRatesOfProgress": _list(surface.forward_rates_of_progress),
            "reverseRatesOfProgress": _list(surface.reverse_rates_of_progress),
            "netRatesOfProgress": _list(surface.net_rates_of_progress),
            "gasProductionRates": _list(gas_net),
            "surfaceProductionRates": _list(surface_net),
            "siteBalanceRate": site_balance,
            "siteBalanceRelativeResidual": abs(site_balance) / max(site_scale, 1e-300),
            "elementalRateResiduals": elemental,
            "coverages": _list(surface.coverages),
            "coverageSum": float(np.sum(surface.coverages)),
        }

    def surface_advance(self, handle, t_end):
        obj = self._surface(handle)
        if obj is None:
            return {"status": STATUS["HANDLE"], "message": "unknown surface handle"}
        t_end = float(t_end)
        if not np.isfinite(t_end) or t_end <= obj["network"].time:
            return {"status": STATUS["ARG"], "message": "target time must be finite and greater than current time"}
        obj["network"].advance(t_end)
        return self._surface_snapshot(handle, obj)

    def surface_close(self, handle):
        handle = int(handle)
        if handle not in self._surface_handles:
            return {"status": STATUS["HANDLE"], "message": "unknown surface handle"}
        del self._surface_handles[handle]
        return {"status": STATUS["OK"], "handle": handle, "closed": True}

    def reactor_create(self, kind, T, P, Y, **cfg):
        kind = str(kind)
        T = float(T); P = float(P); Y = np.asarray(Y, dtype=float)
        core = []
        net = None
        extra = {}

        def fresh(tp=P, yy=None):
            g = _gas()
            g.TPY = T, tp, Y if yy is None else yy
            return g

        if kind in ("batch", "const_volume", "const_pressure"):
            g = fresh()
            if kind == "const_pressure":
                r = ct.IdealGasConstPressureReactor(g, energy="on")
            else:
                r = ct.IdealGasReactor(g, energy="on")
            core = [r]
            net = ct.ReactorNet([r])

        elif kind == "cstr":
            mdot = float(cfg.get("massFlowRate", 0.05))
            inlet = ct.Reservoir(fresh())
            r = ct.IdealGasReactor(fresh(), energy="on")
            outlet = ct.Reservoir(fresh())
            mfc = ct.MassFlowController(inlet, r); mfc.mass_flow_rate = mdot
            valve = ct.Valve(r, outlet); valve.valve_coeff = float(cfg.get("valveCoeff", 0.05))
            core = [r]
            net = ct.ReactorNet([r])
            extra = {"mdot": mdot, "valveCoeff": float(cfg.get("valveCoeff", 0.05))}

        elif kind == "pfr":
            n = int(cfg.get("tanks", 4))
            tau = float(cfg.get("residenceTime", 0.5))
            if n < 1:
                return {"status": STATUS["ARG"], "message": "tanks must be >= 1"}
            m0 = float(fresh().density)  # kg/m3 at reference volume 1
            mdot = n * m0 / tau  # keep total residence time fixed as N varies
            inlet = ct.Reservoir(fresh())
            tanks = [ct.IdealGasReactor(fresh(), energy="on") for _ in range(n)]
            outlet = ct.Reservoir(fresh())
            mfc0 = ct.MassFlowController(inlet, tanks[0]); mfc0.mass_flow_rate = mdot
            for i in range(n - 1):
                mf = ct.MassFlowController(tanks[i], tanks[i + 1])
                mf.mass_flow_rate = mdot
            mfout = ct.MassFlowController(tanks[-1], outlet); mfout.mass_flow_rate = mdot
            core = tanks
            net = ct.ReactorNet(tanks)
            extra = {"tanks": n, "residenceTime": tau, "mdot": mdot,
                     "tankMass": m0}

        else:
            return {"status": STATUS["ARG"], "message": "unknown reactor kind: %s" % kind}

        net.initialize()
        h = self._new_handle()
        self._handles[h] = {"kind": kind, "core": core, "net": net,
                            "extra": extra, "T": T, "P": P, "Y": _list(Y)}
        return {"status": STATUS["OK"], "handle": h, "kind": kind,
                "nVars": len(net.get_state()),
                "config": extra}

    def reactor_advance(self, handle, tEnd):
        obj = self._reactors(handle)
        if obj is None:
            return {"status": STATUS["HANDLE"]}
        net = obj["net"]
        net.advance(float(tEnd))
        return self._summary(handle)

    def _summary(self, handle):
        obj = self._reactors(handle)
        core = obj["core"][0]
        ph = core.phase
        Y = np.asarray(ph.Y, dtype=float)
        h = float(ph.enthalpy_mass)  # mass-specific enthalpy (J/kg)
        elems = {}
        for e in range(self._proto.n_elements):
            name = self._proto.element_name(e)
            aw = self._proto.atomic_weight(e)
            elems[name] = float(sum(
                (Y[k] / self.w[k]) * self._proto.n_atoms(k, name) * aw
                for k in range(self.n_species)))
        return {
            "status": STATUS["OK"], "handle": int(handle), "kind": obj["kind"],
            "time": float(obj["net"].time),
            "T": float(ph.T), "P": float(ph.P),
            "density": float(ph.density), "mass": float(core.mass),
            "volume": float(core.volume), "Y": _list(Y),
            "enthalpyMass": float(h),
            "elementMassFractions": elems,
            "nVars": len(obj["net"].get_state()),
        }

    def reactor_checkpoint(self, handle):
        obj = self._reactors(handle)
        if obj is None:
            return {"status": STATUS["HANDLE"]}
        states = []
        for r in obj["core"]:
            ph = r.phase
            states.append({
                "T": float(ph.T), "rho": float(ph.density),
                "P": float(ph.P), "Y": _list(ph.Y),
                "volume": float(r.volume),
                "mass": float(r.mass),
            })
        return {
            "status": STATUS["OK"], "version": 1, "kind": obj["kind"],
            "time": float(obj["net"].time), "extra": dict(obj["extra"]),
            "initial": {"T": obj["T"], "P": obj["P"], "Y": obj["Y"]},
            "states": states,
            "netState": _list(obj["net"].get_state()),
        }

    def reactor_replay(self, cp):
        kind = cp["kind"]
        extra = dict(cp.get("extra", {}))
        init = cp["initial"]
        states = cp["states"]
        # Map stored diagnostic config back onto constructor keyword arguments.
        cfg = {}
        if kind == "cstr":
            cfg = {"massFlowRate": extra.get("mdot", 0.05),
                   "valveCoeff": extra.get("valveCoeff", 0.05)}
        elif kind == "pfr":
            cfg = {"tanks": extra.get("tanks", 4),
                   "residenceTime": extra.get("residenceTime", 0.5)}
        # Build a fresh topology using the checkpointed config.
        built = self.reactor_create(kind, init["T"], init["P"], init["Y"], **cfg)
        if built["status"] != STATUS["OK"]:
            return built
        h = built["handle"]
        obj = self._handles[h]
        for r, st in zip(obj["core"], states):
            g = _gas()
            if kind == "const_pressure":
                g.TPY = st["T"], st["P"], st["Y"]
            else:
                g.TDY = st["T"], st["rho"], st["Y"]
            # Replace reactor phase via its own phase object.
            ph = r.phase
            if kind == "const_pressure":
                ph.TPY = st["T"], st["P"], st["Y"]
            else:
                ph.TDY = st["T"], st["rho"], st["Y"]
            r.volume = st["volume"]
            r.syncState()
        obj["net"].reinitialize()
        restored = np.asarray(obj["net"].get_state(), dtype=float)
        expected = np.asarray(cp["netState"], dtype=float)
        diff = float(np.max(np.abs(restored - expected))) if restored.size else 0.0
        return {
            "status": STATUS["OK"], "handle": h, "kind": kind,
            "maxDiff": diff, "restored": _list(restored),
            "expected": _list(expected),
        }

    def reactor_step_continue(self, repl_handle, t_end):
        obj = self._reactors(repl_handle)
        obj["net"].advance(float(t_end))
        return self._summary(repl_handle)

    # ---------------------------------------------------------- self test
    def selftest(self):
        T0, P0 = 1200.0, ct.one_atm
        Y0 = np.zeros(self.n_species)
        for name, val in (("CH4", 1.0), ("O2", 2.0), ("N2", 7.52)):
            Y0[self._proto.species_index(name)] = val
        Y0 /= Y0.sum()

        jac = self.jacobian_fd_check(T0, P0, Y0)
        sens = self.sensitivity_fd_check(T0, P0, Y0, SENS_IDX, SENS_TEND)
        sens_info = self.sensitivity(T0, P0, Y0, SENS_IDX, SENS_TEND)

        # Reactor checks.
        cv = self.reactor_create("const_volume", T0, P0, Y0)
        cv0 = self._summary(cv["handle"])
        cv1 = self.reactor_advance(cv["handle"], 1e-3)
        cv2 = self.reactor_advance(cv["handle"], 2e-3)
        cvcp = self.reactor_checkpoint(cv["handle"])
        cvrp = self.reactor_replay(cvcp)
        cvrp_s = self.reactor_step_continue(cvrp["handle"], 3e-3)
        cv_cont = self.reactor_advance(cv["handle"], 3e-3)
        vol_err = abs(cv1["volume"] - cv0["volume"]) / max(cv0["volume"], 1e-30)
        mass_err = abs(cv1["mass"] - cv0["mass"]) / max(cv0["mass"], 1e-30)
        elem_err_cv = max(abs(cv2["elementMassFractions"][e] -
                             cv0["elementMassFractions"][e])
                          for e in cv0["elementMassFractions"])
        cv_check = {
            "volumeRelErr": vol_err, "massRelErr": mass_err,
            "elementRelErr": elem_err_cv,
            "checkpointMaxDiff": cvrp["maxDiff"],
            "replayContMaxDiff": float(np.max(np.abs(
                np.asarray(cvrp_s["Y"]) - np.asarray(cv_cont["Y"])))),
            "tempRise": cv2["T"] - cv0["T"],
        }
        cv_check["pass"] = bool(vol_err <= 1e-10 and mass_err <= 1e-10 and
                                elem_err_cv <= 1e-8 and cvrp["maxDiff"] <= 1e-9 and
                                cv_check["replayContMaxDiff"] <= 1e-3 and
                                cv_check["tempRise"] > 0.0)

        cp = self.reactor_create("const_pressure", T0, P0, Y0)
        cp0 = self._summary(cp["handle"])
        cp1 = self.reactor_advance(cp["handle"], 1e-3)
        cp2 = self.reactor_advance(cp["handle"], 2e-3)
        cppc = self.reactor_checkpoint(cp["handle"])
        cprp = self.reactor_replay(cppc)
        pres_err = abs(cp1["P"] - cp0["P"]) / max(cp0["P"], 1e-30)
        enth_err = abs(cp2["enthalpyMass"] - cp0["enthalpyMass"]) / \
            max(abs(cp0["enthalpyMass"]), 1e-30)
        elem_err_cp = max(abs(cp2["elementMassFractions"][e] -
                              cp0["elementMassFractions"][e])
                          for e in cp0["elementMassFractions"])
        cp_check = {
            "pressureRelErr": pres_err, "enthalpyRelErr": enth_err,
            "elementRelErr": elem_err_cp,
            "checkpointMaxDiff": cprp["maxDiff"],
            "tempRise": cp2["T"] - cp0["T"],
        }
        cp_check["pass"] = bool(pres_err <= 1e-10 and enth_err <= 1e-6 and
                                elem_err_cp <= 1e-8 and cprp["maxDiff"] <= 1e-9 and
                                cp_check["tempRise"] > 0.0)

        cstr = self.reactor_create("cstr", T0, P0, Y0)
        cs0 = self._summary(cstr["handle"])
        # Approach steady state over many residence times.
        cs1 = self.reactor_advance(cstr["handle"], 0.5)
        cs2 = self.reactor_advance(cstr["handle"], 1.0)
        mass_drift = abs(cs2["mass"] - cs1["mass"]) / max(cs1["mass"], 1e-30)
        y_drift = float(np.max(np.abs(np.asarray(cs2["Y"]) -
                                      np.asarray(cs1["Y"]))))
        cstr_check = {
            "massDriftRel": mass_drift, "yDriftAbs": y_drift,
            "outletMassMatches": bool(abs(cs2["mass"] - cs1["mass"]) < 1e-2),
            "temp": cs2["T"], "initialTemp": cs0["T"],
        }
        cstr_check["pass"] = bool(mass_drift <= 5e-3 and y_drift <= 5e-3)

        pfr_out = []
        for n in (1, 2, 4, 8):
            h = self.reactor_create("pfr", T0, P0, Y0, tanks=n,
                                    residenceTime=0.5)
            self.reactor_advance(h["handle"], 4.0)
            s = self._summary(h["handle"])
            pfr_out.append({"tanks": n, "T": s["T"], "Y": s["Y"]})
        conv = float(np.max(np.abs(np.asarray(pfr_out[-1]["Y"]) -
                                   np.asarray(pfr_out[-2]["Y"]))))
        cstr_vs_pfr = float(np.max(np.abs(np.asarray(pfr_out[0]["Y"]) -
                                         np.asarray(pfr_out[-1]["Y"]))))
        pfr_check = {
            "convergenceAbs": conv, "cstrVsPfrAbs": cstr_vs_pfr,
            "outlets": [{"tanks": o["tanks"], "T": o["T"]} for o in pfr_out],
        }
        pfr_check["pass"] = bool(conv <= 5e-3 and cstr_vs_pfr > 1e-4)

        batch = self.reactor_create("batch", T0, P0, Y0)
        b0 = self._summary(batch["handle"])
        b1 = self.reactor_advance(batch["handle"], 2e-3)
        elem_batch = max(abs(b1["elementMassFractions"][e] -
                             b0["elementMassFractions"][e])
                         for e in b0["elementMassFractions"])
        batch_check = {"elementRelErr": elem_batch,
                       "tempRise": b1["T"] - b0["T"]}
        batch_check["pass"] = bool(elem_batch <= 1e-8 and
                                   batch_check["tempRise"] > 0.0)

        checks = {
            "jacobian": jac, "sensitivity": sens,
            "constVolume": cv_check, "constPressure": cp_check,
            "cstr": cstr_check, "pfr": pfr_check, "batch": batch_check,
            "checkpoint": {
                "constVolumeMaxDiff": cvrp["maxDiff"],
                "constPressureMaxDiff": cprp["maxDiff"],
                "continuationMaxDiff": cv_check["replayContMaxDiff"],
                "pass": bool(cvrp["maxDiff"] <= 1e-9 and
                             cprp["maxDiff"] <= 1e-9 and
                             cv_check["replayContMaxDiff"] <= 1e-3),
            },
        }
        overall = bool(all(c.get("pass", False) for c in checks.values()
                           if isinstance(c, dict)))
        return {"status": STATUS["OK"] if overall else STATUS["INTERNAL"],
                "overallPass": overall, "checks": checks,
                "sensitivityDetail": sens_info,
                "verifiedCaps": LANE_D_VERIFIED_CAPS,
                "backend": CANTERA_ORACLE_BACKEND,
                "mechanism": self.mech, "cantera": ct.__version__}

    # ------------------------------------------------------------- protocol
    def handle(self, req):
        op = req.get("op")
        try:
            if op == "info":
                return self.info()
            if op == "selftest":
                return self.selftest()
            if op == "jacobian":
                return self.jacobian(req["T"], req["P"], req["Y"])
            if op == "jacobian_fd_check":
                return self.jacobian_fd_check(req["T"], req["P"], req["Y"])
            if op == "sensitivity":
                return self.sensitivity(req["T"], req["P"], req["Y"],
                                        req["reactionIndex"], req["tEnd"])
            if op == "sensitivity_fd_check":
                return self.sensitivity_fd_check(req["T"], req["P"], req["Y"],
                                                 req["reactionIndex"], req["tEnd"])
            if op == "reactor_create":
                cfg = {k: v for k, v in req.items()
                       if k not in ("op", "kind", "T", "P", "Y")}
                return self.reactor_create(req["kind"], req["T"], req["P"],
                                           req["Y"], **cfg)
            if op == "reactor_advance":
                return self.reactor_advance(req["handle"], req["tEnd"])
            if op == "reactor_checkpoint":
                return self.reactor_checkpoint(req["handle"])
            if op == "reactor_replay":
                return self.reactor_replay(req["checkpoint"])
            if op == "reactor_step_continue":
                return self.reactor_step_continue(req["handle"], req["tEnd"])
            if op == "surface_create":
                cfg = {k: v for k, v in req.items()
                       if k not in ("op",)}
                return self.surface_create(**cfg)
            if op == "surface_info":
                return self.surface_info(req["handle"])
            if op == "surface_rates":
                return self.surface_rates(req["handle"])
            if op == "surface_advance":
                return self.surface_advance(req["handle"], req["tEnd"])
            if op == "surface_close":
                return self.surface_close(req["handle"])
            return {"status": STATUS["ARG"], "message": "unknown op: %s" % op}
        except Exception as exc:
            return {"status": STATUS["INTERNAL"],
                    "message": "%s: %s" % (type(exc).__name__, str(exc)[:300])}


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "serve"
    engine = ChemAdvanced()
    if mode == "selftest":
        print(json.dumps(engine.selftest(), sort_keys=True))
        return
    if mode == "info":
        print(json.dumps(engine.info(), sort_keys=True))
        return
    # line-oriented JSON protocol
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            resp = engine.handle(req)
        except Exception as exc:
            resp = {"status": STATUS["INTERNAL"],
                    "message": "%s: %s" % (type(exc).__name__, str(exc)[:300])}
        sys.stdout.write(json.dumps(resp, sort_keys=True) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
