# PhysX-Web SDK documentation

Start with the user-facing SDK manual in DOCS.md. It covers npm and Bun installation, the unified PhysX facade, API tiers, a first simulation, backend discovery, and platform limits.

## API and usage references

- [Quickstart](quickstart.md): discover backends, create a session, add bodies, step, query, checkpoint, and dispose.
- [API reference](api-reference.md): public methods, declarations, physics types, namespaces, and capability status.
- [Examples](examples.md): focused copyable recipes.
- [Installation](installation.md): requirements and package export map.
- [Backend matrix](backend-matrix.md): backend selection and tested platform boundaries.
- [Limitations](limitations.md): unsupported routes and qualification limits.

## Subsystem guides

- [Native guide](native-guide.md): native runtime requirements and advanced host injection.
- [Chemistry guide](chemistry-guide.md): chemistry backends and user-provided mechanism data.
- [Render interop](render-interop.md): shared device and resource ownership.
- [Troubleshooting](troubleshooting.md): common backend and initialization failures.

Capabilities are reported per route and backend. An export or optional dependency alone does not imply platform qualification. See THIRD_PARTY_NOTICES.md and LICENSES/ for licenses and upstream credits.