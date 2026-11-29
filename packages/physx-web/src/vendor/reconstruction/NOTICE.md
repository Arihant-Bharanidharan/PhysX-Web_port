# Vendored reconstruction assets — source and license notice

This directory holds neural-network weights vendored for the **browser WebGPU**
denoising path in `physx-web/reconstruction`. They are shipped so the browser
gate and offline consumers never need a CDN.

## Open Image Denoise (OIDN) `.tza` weights

| File | Origin | Upstream project | Upstream version/tag | License |
|---|---|---|---|---|
| `tzas/rt_hdr_small.tza` | `denoiser-weights@models-v3/tzas/rt_hdr_small.tza` | pmndrs/denoiser-weights | `models-v3` | MIT |
| `tzas/rt_hdr_calb_cnrm_small.tza` | `denoiser-weights@models-v3/tzas/rt_hdr_calb_cnrm_small.tza` | pmndrs/denoiser-weights | `models-v3` | MIT |
| `tzas/rt_hdr_calb_cnrm.tza` | `denoiser-weights@models-v3/tzas/rt_hdr_calb_cnrm.tza` | pmndrs/denoiser-weights | `models-v3` | MIT |
| `tzas/rt_ldr_small.tza` | `denoiser-weights@models-v3/tzas/rt_ldr_small.tza` | pmndrs/denoiser-weights | `models-v3` | MIT |

These are the exact weights the `denoiser@2.1.0` WGSL runtime fetches by default
from `https://cdn.jsdelivr.net/gh/pmndrs/denoiser-weights@models-v3/tzas`. They
are copied byte-for-byte into this directory; the browser fixture serves them
from the same origin via a local import map, and `reconstruction.ts` derives the
runtime's `tzaUrl` from `import.meta.url`. `rt_ldr_small.tza` is included because
`Denoiser.create()` eagerly primes the default LDR model at construction before
any HDR denoise call selects `rt_hdr_small` / `rt_hdr_calb_cnrm_small`; omitting it
produces a 404 during initialization even though the actual denoise runs on an
HDR variant.

The OIDN neural networks are Intel Open Image Denoise models distributed by the
pmndrs/denoiser-weights repository under the MIT license. Intel OIDN itself is
licensed under the Apache License 2.0; no OIDN source code is vendored here —
only the trained `.tza` weight blobs consumed by `denoiser`'s WGSL runtime.

SHA-256 (verified at acquisition):

```
A6C43BFDBFF01BDD8A9C777E139720F9E58B872A50C8DB07079BDDD007482DC5  rt_hdr_calb_cnrm_small.tza
C9171947F2BCEB4367725B7A0D5B4E0D663AC44108386AF42F1B49E4361952E7  rt_hdr_small.tza
D0057057BD76C64E3E67B449728EF8F4FD2F11CCFB74C1E59B9D50DAFD50EE0E  rt_hdr_calb_cnrm.tza
D50AD6CA693EC8F2BDFAC5D4657C4CB7C0763B20A9768E66F0402A00046B704C  rt_ldr_small.tza
```

## Scope

This notice records provenance only. Legal review is required before any
publication or redistribution. No export-controlled or proprietary model is
included: NVIDIA DLSS / NRD / OptiX and AMD FSR Ray Regeneration interfaces are
exposed as explicit fail-by-default stubs and ship no vendor binaries or models.
