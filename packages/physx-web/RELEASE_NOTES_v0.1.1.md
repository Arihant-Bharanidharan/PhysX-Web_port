# PhysX-Web 0.1.1 — Genesis SDK

PhysX-Web 0.1.1 is an early public development release. It is available from npm as physx-web@0.1.1 and installs with npm or Bun. This is not a production-ready V1.0.

## Changes

- Publishes the existing Genesis SDK package to the npm registry as version 0.1.1.
- Adds a single public SDK manual covering the unified facade, access tiers, common calls, package installation, build commands, backend limits, and subsystem docs.
- Aligns the package version reported by PhysX.version with package metadata.
- Keeps the package allow-list focused on runtime artifacts, declarations, user documentation, examples, and required notices. Development test scripts and internal M31/M32 report pages are excluded from the registry tarball.
- Expands upstream and institutional acknowledgements while retaining required license texts and notices.

No Hyperstream performance qualification is added in this release.

## Install

    npm install physx-web@0.1.1

    bun add physx-web@0.1.1

Node.js 20 or later is required. See DOCS.md for the tested quickstart and platform boundaries.

## Verification

The release was prepared from the committed v0.1.0 source history. Build, TypeScript, package verification, targeted PhysX functionality, and clean packaged-consumer checks are recorded with the release provenance artifact. Only checks actually run for this release are included in that provenance.

## Limitations

- Early development package; not production-ready V1.0.
- HYPERSTREAM frame-pacing qualification is incomplete; no streaming stall threshold is guaranteed.
- M32 remains partial and M33 remains deferred to V1.1.
- Bare-metal Linux, broad browser/GPU matrices, non-Linux native addons, and unlisted Node ABIs are not qualified.
- Native Linux x64 qualification is limited to the documented Debian 12 WSL2 / Node 22.4 / NVIDIA MX450 configuration.
- Full legacy regression suites were not run for this release; consult the recorded targeted gates and package verification.
- Chemistry mechanisms and datasets are not bundled. Users supply mechanisms and confirm the applicable rights.

## License and notices

See LICENSE.md, LICENSES/, and THIRD_PARTY_NOTICES.md in the package.