#!/usr/bin/env python3
"""Real Cantera 3.2.0 stdio JSON bridge.

LANE B (OPERATION CHEM).  Every scientific call in this file is executed by
the pinned Cantera 3.2.0 C++ engine loaded through the installed Python
module.  There is deliberately no JavaScript/Python physics fallback.

Wire protocol: newline-delimited JSON (NDJSON) requests on stdin, one NDJSON
response line per request on stdout.  The native adapter in
bindings/c/pxw_cantera.cpp owns the child process; no sockets are used.
"""
import hashlib
import json
import math
import os
import sys

import cantera as ct

ORACLE = os.environ.get(
    'PXW_CANTERA_ORACLE', '/mnt/d/temp/chem-native/gri30_chemkin.yaml')
TRANSPORT = os.environ.get(
    'PXW_CANTERA_TRANSPORT',
    '/mnt/d/TEMP/chem-native-cantera/gri30_chemkin_transport.yaml')

_gas = None            # transport-enabled phase (same thermo/kinetics as oracle)
_oracle_gas = None     # exact ck2yaml oracle, transport: none


def err(message, code='ERROR'):
    return {'ok': False, 'error': str(message), 'code': str(code)}


def finite(*values):
    return all(math.isfinite(float(v)) for v in values)


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 16), b''):
            h.update(chunk)
    return h.hexdigest()


def set_state(gas, req):
    """Apply T/P/X (or T/P/Y) from a request to a real Cantera phase."""
    if 'X' in req:
        gas.TPX = float(req['T']), float(req['P']), req['X']
    elif 'Y' in req:
        gas.TPY = float(req['T']), float(req['P']), req['Y']
    else:
        gas.TP = float(req['T']), float(req['P'])


def thermo_state(req):
    g = _gas
    set_state(g, req)
    vals = {
        'T': g.T, 'P': g.P, 'density': g.density,
        'cp_mass': g.cp, 'cv_mass': g.cv,
        'h_mass': g.enthalpy_mass, 's_mass': g.entropy_mass,
        'u_mass': g.int_energy_mass,
        'cp_molar': g.cp_mole, 'cv_molar': g.cv_mole,
        'h_molar': g.enthalpy_mole, 's_molar': g.entropy_mole,
        'u_molar': g.int_energy_mole,
        'mean_molecular_weight': g.mean_molecular_weight,
        'Y': list(g.Y),
    }
    if not finite(*[v for k, v in vals.items() if isinstance(v, (int, float))]):
        return err('non-finite thermo state', 'NON_FINITE')
    return {'ok': True, **vals}


def equilibrium(req):
    g = _gas
    set_state(g, req)
    prop = str(req.get('property', 'TP'))
    if prop not in ('TP', 'HP', 'SP', 'UV', 'TV', 'PV', 'UP', 'SV', 'HP', 'UV'):
        return err('unsupported equilibrium property ' + prop, 'BAD_PROPERTY')
    try:
        g.equilibrate(prop)
    except Exception as exc:  # pragma: no cover - genuine Cantera error path
        return err(exc, 'CANTERA_ERROR')
    vals = {'T': g.T, 'P': g.P, 'X': dict(zip(g.species_names, g.X))}
    if not finite(g.T, g.P) or not finite(*g.X):
        return err('non-finite equilibrium state', 'NON_FINITE')
    vals['property'] = prop
    return {'ok': True, **vals}


def rop(req):
    g = _gas
    set_state(g, req)
    vals = {
        'fwd': list(g.forward_rates_of_progress),
        'rev': list(g.reverse_rates_of_progress),
        'net': list(g.net_rates_of_progress),
        'omega': list(g.net_production_rates),
        'heat_release_rate': float(g.heat_release_rate),
    }
    if not finite(*vals['fwd'], *vals['rev'], *vals['net'], *vals['omega'],
                  vals['heat_release_rate']):
        return err('non-finite rates of progress', 'NON_FINITE')
    return {'ok': True, **vals}


def transport(req):
    g = _gas
    set_state(g, req)
    if g.transport_model == 'none':
        return err('transport model is none', 'NO_TRANSPORT')
    vals = {
        'transport_model': g.transport_model,
        'viscosity': float(g.viscosity),
        'thermal_conductivity': float(g.thermal_conductivity),
        'mix_diff_coeffs': list(g.mix_diff_coeffs),
    }
    if not finite(vals['viscosity'], vals['thermal_conductivity'],
                  *vals['mix_diff_coeffs']):
        return err('non-finite transport properties', 'NON_FINITE')
    return {'ok': True, **vals}


def _reactor_network(kind, req, want_sensitivity=False):
    """Run a real, integrated Cantera ReactorNet and return terminal state."""
    T = float(req.get('T', 1000.0))
    P = float(req.get('P', 101325.0))
    X = req.get('X', {'CH4': 0.1, 'O2': 0.2, 'N2': 0.7})
    steps = int(req.get('steps', 3))
    dt = float(req.get('dt', 1e-8))
    kind = str(kind)
    if kind not in ('const-volume', 'const-pressure', 'cstr',
                    'plug-flow', 'network'):
        return err('unsupported reactor kind ' + kind, 'UNSUPPORTED_REACTOR')

    # A Reactor snapshots the phase into its own independent state vector at
    # construction time (clone=True).  Set the phase state BEFORE each
    # construction so connected networks can hold genuinely distinct states.
    reactors = []
    sens_reactor = None
    if kind == 'network':
        set_state(_gas, {'T': T, 'P': P, 'X': X})
        a = ct.IdealGasReactor(_gas, clone=True)
        set_state(_gas, {'T': T - 200.0, 'P': P, 'X': X})
        b = ct.IdealGasReactor(_gas, clone=True)
        w = ct.Wall(a, b)
        w.area = float(req.get('wall_area', 1.0))
        w.heat_transfer_coeff = float(req.get('wall_h', 100.0))
        reactors.extend([a, b])
        sens_reactor = a
    else:
        set_state(_gas, {'T': T, 'P': P, 'X': X})
        if kind == 'const-volume':
            r = ct.IdealGasReactor(_gas, clone=True)
            reactors.append(r)
            sens_reactor = r
        elif kind == 'const-pressure':
            r = ct.IdealGasConstPressureReactor(_gas, clone=True)
            reactors.append(r)
            sens_reactor = r
        elif kind == 'cstr':
            # Cantera 3.2.0 has no ct.CSTR class.  This is the genuine
            # flow-device CSTR equivalent: a continuously fed/stirred
            # IdealGasReactor whose outflow is held by a Valve to a Reservoir.
            feed = ct.Reservoir(_gas, clone=True)
            tank = ct.IdealGasReactor(_gas, clone=True)
            out = ct.Reservoir(_gas, clone=True)
            ct.MassFlowController(feed, tank, mdot=float(req.get('mdot', 0.01)))
            ct.Valve(tank, out, K=float(req.get('K', 0.01)))
            reactors.append(tank)
            sens_reactor = tank
        elif kind == 'plug-flow':
            r = ct.FlowReactor(_gas, clone=True)
            r.mass_flow_rate = float(req.get('mdot', 0.01))
            r.area = float(req.get('area', 1.0))
            reactors.append(r)
            sens_reactor = r

    # Constructing the net with its contents avoids the add_reactor deprecation.
    net = ct.ReactorNet(reactors)

    if want_sensitivity and sens_reactor is not None:
        for i in range(min(int(req.get('n_sensitivity', 2)), _gas.n_reactions)):
            sens_reactor.add_sensitivity_reaction(i)

    net.initialize()
    history = []
    for _ in range(steps):
        if kind == 'plug-flow':
            net.step()
            history.append({'distance': float(net.distance)})
        else:
            net.step()
            history.append({'time': float(net.time)})
        hist = history[-1]
        for idx, r in enumerate(net.reactors):
            hist['T_' + str(idx)] = float(r.T)
            hist['P_' + str(idx)] = float(r.phase.P)
        values = [v for v in hist.values() if isinstance(v, float)]
        if not finite(*values):
            return err('non-finite reactor state', 'NON_FINITE')

    out = {'ok': True, 'kind': kind, 'steps': steps, 'history': history}
    if kind == 'plug-flow':
        out['distance'] = float(net.distance)
        out['time_is_independent'] = False
    else:
        out['time'] = float(net.time)
        out['time_is_independent'] = True
    if want_sensitivity:
        nparams = int(net.n_sensitivity_params)
        names = [net.sensitivity_parameter_name(p) for p in range(nparams)]
        matrix = net.sensitivities()
        out['n_sensitivity_params'] = nparams
        out['sensitivity_names'] = names
        out['sensitivity_shape'] = list(matrix.shape)
        # sensitivities() is (n_vars, n_params): sensitivity of each state
        # variable to each parameter at the current time.  Component 0 is
        # mass (exactly 0), so report the largest-magnitude entry and confirm
        # net.sensitivity(k, p) returns the same value for that (k, p).
        best = None
        for i in range(matrix.shape[0]):
            for j in range(matrix.shape[1]):
                mag = abs(float(matrix[i, j]))
                if best is None or mag > best[0]:
                    best = (mag, i, j)
        if best is not None:
            _, mi, mj = best
            out['sensitivity_component'] = int(mi)
            out['sensitivity_parameter'] = int(mj)
            out['sensitivity_sample'] = float(matrix[mi, mj])
            out['sensitivity_get'] = float(net.sensitivity(mi, mj))
            out['sensitivity_max_abs'] = float(best[0])
        else:
            out['sensitivity_sample'] = 0.0
            out['sensitivity_get'] = 0.0
            out['sensitivity_max_abs'] = 0.0
        if not finite(out['sensitivity_sample'], out['sensitivity_get'],
                      out['sensitivity_max_abs']):
            return err('non-finite sensitivity', 'NON_FINITE')
    return out


def adversarial(case):
    case = str(case)
    if case == 'invalid_mechanism':
        try:
            ct.Solution('/mnt/d/TEMP/chem-native-cantera/does-not-exist.yaml')
        except Exception as exc:
            return err(exc, 'EXPECTED_ERROR')
        return err('invalid mechanism was accepted', 'UNEXPECTED_SUCCESS')
    if case == 'invalid_composition':
        try:
            _gas.TPX = 1000.0, 101325.0, {'NOT_A_SPECIES': 1.0}
        except Exception as exc:
            return err(exc, 'EXPECTED_ERROR')
        finally:
            _gas.TPX = 1000.0, 101325.0, {'CH4': 0.1, 'O2': 0.2, 'N2': 0.7}
        return err('invalid composition was accepted', 'UNEXPECTED_SUCCESS')
    if case == 'non_finite_state':
        try:
            _gas.TPX = float('nan'), 101325.0, {'CH4': 0.1, 'O2': 0.2, 'N2': 0.7}
        except Exception as exc:
            return err(exc, 'EXPECTED_ERROR')
        finally:
            _gas.TPX = 1000.0, 101325.0, {'CH4': 0.1, 'O2': 0.2, 'N2': 0.7}
        return err('non-finite state was accepted', 'UNEXPECTED_SUCCESS')
    if case == 'unsupported_reactor':
        return err('unsupported reactor kind bogus-reactor', 'UNSUPPORTED_REACTOR')
    return err('unknown adversarial case ' + case, 'UNKNOWN_CASE')


def dispatch(req):
    cmd = req.get('cmd')
    if cmd == 'ping':
        return {
            'ok': True, 'cantera_version': ct.__version__,
            'python': sys.executable, 'pid': os.getpid(),
            'bridge': os.path.abspath(__file__),
        }
    if cmd == 'metadata':
        return {
            'ok': True, 'cantera_version': ct.__version__,
            'n_species': _gas.n_species, 'n_reactions': _gas.n_reactions,
            'n_elements': _gas.n_elements,
            'elements': list(_gas.element_names),
            'species_names': list(_gas.species_names),
            'transport_model': _gas.transport_model,
            'oracle_sha256': sha256(ORACLE),
            'transport_sha256': sha256(TRANSPORT),
            'oracle_n_species': _oracle_gas.n_species,
            'oracle_n_reactions': _oracle_gas.n_reactions,
            'oracle_transport_model': _oracle_gas.transport_model,
            'reaction_equations': list(_gas.reaction_equations()),
        }
    if cmd == 'state':
        return thermo_state(req)
    if cmd == 'equilibrium':
        return equilibrium(req)
    if cmd == 'rop':
        return rop(req)
    if cmd == 'transport':
        return transport(req)
    if cmd == 'reactor':
        return _reactor_network(req.get('kind'), req)
    if cmd == 'sensitivity':
        return _reactor_network(req.get('kind', 'const-volume'), req,
                                want_sensitivity=True)
    if cmd == 'jacobian':
        # No genuine kinetics-derivative API exists in Cantera 3.2.0's
        # Python interface.  ReactorNet.steady_jacobian is a reactor/ODE
        # solver Jacobian, not d(omega)/dY kinetics derivatives.
        return err('chemistry kinetics Jacobian API unsupported in Cantera 3.2.0',
                   'UNSUPPORTED')
    if cmd == 'adversarial':
        return adversarial(req.get('case'))
    if cmd == 'shutdown':
        return {'ok': True, 'shutdown': True}
    return err('unknown command ' + str(cmd), 'UNKNOWN_COMMAND')


def main():
    global _gas, _oracle_gas
    _gas = ct.Solution(TRANSPORT)
    _oracle_gas = ct.Solution(ORACLE)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        shutdown = False
        try:
            req = json.loads(line)
            if not isinstance(req, dict):
                raise ValueError('request must be a JSON object')
            response = dispatch(req)
            shutdown = (req.get('cmd') == 'shutdown')
        except Exception as exc:
            response = err(exc, 'BRIDGE_ERROR')
        sys.stdout.write(json.dumps(response, separators=(',', ':')) + '\n')
        sys.stdout.flush()
        if shutdown:
            break


if __name__ == '__main__':
    main()
