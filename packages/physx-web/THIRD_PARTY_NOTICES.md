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

## Scope and exclusions

- The acquisition record's earlier "dependency blocker" classification was
  superseded by a 2026-11-28 functional update (`M30_CHEMISTRY_INTEGRATION_REPORT.md`).
  The stale note claiming a native-CUDA blocker is **not** promoted here as a
  capability statement; no native CUDA PASS is claimed.
- No third-party license text is reproduced in this file. Reviewers must consult
  the license files named above at the pinned commits.
- No gate, build, pack, or publish was performed to produce this notices file.
  No legal determination is implied by its presence.
