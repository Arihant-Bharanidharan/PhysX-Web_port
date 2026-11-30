# M31 Resonance Lane D — acoustic propagation qualification

This document describes what the M31 acoustic browser gate actually measures. It
is a qualification of the built `physx-web` distribution, not an implementation
of new acoustic source APIs and not a claim of wave-equation simulation.

## Gate and fixture

- Fixture: `examples/m31-resonance-acoustics/` (`index.html`, `main.js`).
- Driver: `node scripts/m31_resonance_driver.mjs` (all five Lane D gates, one at
  a time). A single gate can also be run through `scripts/m31_browser_gate.mjs`.
- Terminal marker: `PHYSX_ACOUSTIC_PROPAGATION_PASS`, emitted only as the FIRST
  line of `<pre id="output">` after every in-page assertion succeeded. A JSON
  payload follows that line; fatal errors go into `<pre id="fatal">`. The
  failure marker is `PHYSX_ACOUSTIC_PROPAGATION_FAIL`.
- All `physx-web/*` modules are loaded with dynamic `import()` inside `try/catch`
  through the document import map, so a missing `dist/` build or missing export
  produces a fast, precise FAIL rather than a fabricated PASS.

## Headless evaluation

`createAcousticPropagator(...).evaluate(query)` is deliberately headless. It
constructs **no** `AudioContext` and **no** `OfflineAudioContext`. The fixture
installs counting subclasses of both constructors before importing any module
and asserts the counters are still zero after import and after three evaluations
(free field, closed room, blocked direct path). Only the explicit
`renderOffline(...)` probe constructs real `OfflineAudioContext` instances, and
never a realtime context.

The propagator evaluates:

- a geometry-free case (`effect: "approximate"`, backend
  `free-field (no geometry)`) with zero rays, zero hits, zero occlusion and zero
  reflected energy;
- a closed six-wall room of real triangles (`effect: "dynamic"`, backend
  `three.Raycaster`) whose rays hit real geometry and produce first-order
  reflection paths with positive propagation delays and a finite Sabine RT60
  estimate;
- a single concrete occluder between source and listener that flips binary
  occlusion to `1` and attenuates direct band energy.

`evaluate()` derives early/late RMS from three-band direct and reflected energy.
The gate requires both to be strictly positive and the room total to exceed the
direct-only free-field total; it does not accept constant or hardcoded values.

## Honest effect labels

| Effect | Backend | Meaning |
| --- | --- | --- |
| `approximate` | `free-field (no geometry)` | Distance/attenuation estimate without raycasting. Not a room simulation. |
| `dynamic` | `three.Raycaster` | Live geometric ray/occlusion/reflection evaluation against supplied triangles. |
| `baked` | `OfflineAudioContext.ConvolverNode` | A real offline convolution of an impulse response derived from evaluated paths. |

`approximate`, `dynamic` and `baked` are reported separately and never promoted
into one another. `renderOffline()` produces real non-zero samples from a real
`ConvolverNode` at 44.1 kHz; it is a bounded probe, not a measured impulse
response of a real space.

## Bounds

The fixture declares and enforces these limits so the gate stays bounded:

- at most **48 rays** per query (hard fixture bound: 512);
- impulse response duration **0.25 s** (hard fixture bound: 1 s);
- 44.1 kHz sample rate, 0.01 s stimulus, eight maximum reflections;
- tiny hand-built triangle-soup geometry (a 6-wall room and one occluder).

The driver independently re-checks the reported `rayLimit === 512` and
`irLimit === 1` in the fixture payload.

## Capabilities and non-promotion

`detectCapabilities()` reports real platform facts: `three`, `raycaster`,
`offlineAudio` and `convolver` must all be `true` for the gate to pass. The
optional `three-steam-audio` dependency is probed lazily and reported only as
`steamAudioModule` / `steamAudioReason`. Its presence is **not** a pass signal,
and convolution/hybrid reflection are reported as unsupported upstream.

Two capability fields are explicitly required to be `false`:

- `waveEquationSolver: false` — no wave-equation solve is implemented or
  claimed by the fixture, the propagator or the gate.
- `successMarker: false` — dependency availability never emits a success
  marker on its own.

The fixture claim states plainly: headless geometric ray approximation plus a
real `ConvolverNode` probe; no wave-equation solve, no measured IR, and no
change to physics authority.

## What this gate does not prove

- No acoustic solver in PhysX C++ or WASM is exercised; this is the built
  `physx-web` TypeScript distribution running in the browser.
- No measured or calibrated impulse response, material database, diffraction,
  scattering simulation or wave-equation/finite-element solve is claimed.
- No real-time `AudioContext` is used, so no audible playback behavior is
  verified.
- Presence of `three-steam-audio` does not imply any of the above.
