# Third-party notices

This file records third-party components identified during the chemistry
dependency investigation. It is derived from the repository-root
`THIRD_PARTY_CHEMISTRY.md` acquisition evidence. It is **an inventory for legal
review, not a grant of rights and not a reproduction of third-party license
text**. The license texts below were observed by filename in the pinned source
trees; they are not copied here because they were not part of the audited
package snapshot. Obtain the complete, authoritative texts from the pinned
upstream trees before publishing.

> **Legal review is required before any publish.** No redistribution
> determination has been made for the components below. Do not treat this file
> as clearance.

## Chemistry dependencies (pinned acquisitions)

| Component | Version | License file | Pinned commit |
|---|---|---|---|
| Cantera | v3.2.0 | `License.txt` | `4a8358eb80cfeb50474386b5f9ec0b3a83519889` |
| TChem | v2.2.1 | `LICENSE` | `7ac5f7e84fc3ddab2abf4a7f8d074237b38d18cb` |
| Tines | (untagged) | `LICENSE` | `a718f2c67e9e77059ccf39558846f69e18fa9737` |

Evidence source: `THIRD_PARTY_CHEMISTRY.md` and
`tools/chemistry/inspect_sources.sh`. Cantera 3.2.0 provides the advanced
Cantera oracle path; TChem 2.2.1 and Tines provide the native TChem path; the
`m30_chemistry.js` generated mechanism is derived from GRI-Mech 3.0 data.

## GRI-Mech 3.0 data

GRI-Mech 3.0 appears in the pinned sources at:

```
TChem/src/example/data/ignition-zero-d/gri3.0
TChem/src/example/runs/gri3.0_IgnDelay
cantera/data/gri30.yaml
cantera/data/gri30_highT.yaml
cantera/data/gri30_ion.yaml
```

Its redistribution terms must be reviewed separately from the software licenses
above. The mechanism used by the verified paths is GRI-Mech 3.0 with 53 species
and 325 reactions.

## Upstream PhysX

The package's own license is the repository-root BSD 3-Clause license, copied
verbatim into `LICENSE.md` in this package directory. Upstream PhysX SDK source
carries its own license at `physx/LICENSE.md`, which must remain intact in any
redistribution. The package uses real upstream PhysX; it adds no JavaScript
physics fallback.

## Pinned upstream graphics dependencies (installed packages)

The three newly resolved non-V2 graphics blockers are driven by real upstream
packages installed into this workspace. They are recorded here for legal
review; no license text is reproduced and no redistribution determination is
made. Versions and `license` fields were read from each installed package's
`package.json`, and the `@yong_three/three-clouds` / `three` license file is
named `LICENSE`.

| Component | Version | License field | License file | Upstream source |
|---|---|---|---|---|
| `@yong_three/three-clouds` (WebGPU ray-marched clouds, `CloudsNode` / `CloudShadowNode`) | `0.1.3` | `MIT` | `LICENSE` | `https://github.com/ly05010419/three-geospatial/tree/main/packages/clouds` |
| `@takram/three-atmosphere` (Bruneton aerial perspective / `getSunDirectionECEF`) | `0.19.1` | `MIT` | (no license file shipped in the installed package; `license: MIT` in `package.json`) | `https://github.com/takram-design-engineering/three-geospatial/tree/main/packages/atmosphere` |
| `@takram/three-geospatial` (`Ellipsoid.WGS84`, shaders, STBN assets) | `0.9.1` | `MIT` | (no license file shipped in the installed package; `license: MIT` in `package.json`) | `https://github.com/takram-design-engineering/three-geospatial/tree/main/packages/core` |
| `three` (`three/webgpu`, `three/tsl`, `three/addons/tsl/display/GaussianBlurNode.js`) | `0.187.0` | `MIT` | `LICENSE` | `https://threejs.org/` |

Attribution notes:

- The volumetric-cloud route uses the upstream WebGPU entry
  `@yong_three/three-clouds/webgpu`; the pinned peer expects
  `three >= 0.184.0 < 0.185.0` while this repository pins `three@0.187.0`.
  The drift is surfaced rather than hidden, and a TSL `struct` compatibility
  shim (`examples/shared/three-tsl-struct-shim.js`) re-exports real TSL while
  overriding only `struct`. Neither the shim nor the package reimplements
  physics or rendering.
- The atmospheric route uses `@takram/three-atmosphere/webgpu` and
  `@takram/three-geospatial/shaders` through a postprocessing/import-map shim
  (`examples/shared/postprocessing-shim.js`). These are upstream modules; no
  transport model is fabricated locally.
- The contact-shadow route uses the official three.js example's device depth
  target plus the upstream `GaussianBlurNode.js` `gaussianBlur` factory; it is
  not GTAO, SSAO, or CSM.
- Installed package versions are pinned in `packages/physx-web/package.json`;
  the exact license texts must be obtained from the upstream trees above before
  any publish.

## OPERATION RESONANCE dependencies (optional, lazily loaded)

M31 introduces two optional dependencies. They are declared in
`optionalDependencies`, are **not** copied into `dist/` by `build.mjs`, and are
never imported by `physx-web/index.js` at load time. The production audio and
acoustics paths execute on native Web Audio only; the Steam Audio package is
detected lazily and its convolution/hybrid reflection effects are reported as
`unsupported` upstream rather than emulated.

| Component | Version | License field | License file | Role |
|---|---|---|---|---|
| `xstate` | `5.33.4` | `MIT` | `LICENSE` | Real actor-based Idle/Walk/Run/Jump/Land character state machine (`animation.ts`, lazily loaded). |
| `three-steam-audio` | `0.1.0-beta.3` | `Apache-2.0` | `LICENSE` (+ `THIRDPARTY.md`) | Optional Steam Audio capability probe only. React / `@react-three/fiber` peers are intentionally not installed because only the core Three.js-facing API is used. |

`three-steam-audio` declares the following upstream third-party components in
its own `THIRDPARTY.md` (listed here by name for legal review; license text is
**not** reproduced here): Intel Integrated Performance Primitives (IPP, Intel
Simplified Software License), FFTS, PFFFT, MySOFA, Intel Embree, AMD
RadeonRays, AMD TrueAudio Next, the CIPIC HRTF Database (The Regents of the
University of California, 2001), and the Google Spherical Harmonics Library
(Apache License). Its WASM runtime (`phonon_bindings.wasm`), reflection worker
and AudioWorklet processors remain inside that package; no binary is vendored
or redistributed by this package. The CIPIC notice requires its copyright
notice to accompany any reproduction of those materials; no CIPIC data is
copied into this repository.

`steam-audio` and `algo-acoustics` were evaluated first and are not available
as installable npm packages; no success marker is derived from dependency
presence, and no wave-equation solver is claimed.

## Scope and exclusions

- The acquisition record's earlier "dependency blocker" classification was
  superseded by a 2026-11-28 functional update (`M30_CHEMISTRY_INTEGRATION_REPORT.md`).
  The stale note claiming a native-CUDA blocker is **not** promoted here as a
  capability statement; no native CUDA PASS is claimed.
- No third-party license text is reproduced in this file. Reviewers must consult
  the license files named above at the pinned commits.
- No gate, build, pack, or publish was performed to produce this notices file.
  No legal determination is implied by its presence.
# Optional Meshoptimizer decoder

The optional lossless vertex-stream route uses `meshoptimizer` 1.3.0 by Arseny
Kapoulkine, distributed under the MIT License. Its installed package includes
`LICENSE.md`; the upstream source is <https://github.com/zeux/meshoptimizer>.
The encoder/decoder operates on the original vertex bytes without quantization
or lossy filters in the HYPERSTREAM path.
