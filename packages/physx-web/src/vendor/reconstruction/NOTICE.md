# Vendored reconstruction assets — source and license notice

This directory holds model weights for the optional browser WebGPU denoising path.

## Intel Open Image Denoise weights

The four `.tza` files are copied from `pmndrs/denoiser-weights`, immutable `models-v3`, and are identified by that upstream repository as Intel Open Image Denoise weights licensed under Apache-2.0. They are consumed by `denoiser@2.1.0`'s WGSL runtime. Intel OIDN source code is not vendored here.

| File | SHA-256 |
|---|---|
| `tzas/rt_hdr_calb_cnrm_small.tza` | `A6C43BFDBFF01BDD8A9C777E139720F9E58B872A50C8DB07079BDDD007482DC5` |
| `tzas/rt_hdr_small.tza` | `C9171947F2BCEB4367725B7A0D5B4E0D663AC44108386AF42F1B49E4361952E7` |
| `tzas/rt_hdr_calb_cnrm.tza` | `D0057057BD76C64E3E67B449728EF8F4FD2F11CCFB74C1E59B9D50DAFD50EE0E` |
| `tzas/rt_ldr_small.tza` | `D50AD6CA693EC8F2BDFAC5D4657C4CB7C0763B20A9768E66F0402A00046B704C` |

The Apache-2.0 text is included at `LICENSES/Apache-2.0.txt`. No DLSS, NRD, OptiX, AMD FSR, or other proprietary model is included.
