#pragma once

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef uint32_t pxw_blast_asset_t;

enum pxw_blast_capability_t {
    PXW_BLAST_NONE = 0u,
    PXW_BLAST_NATIVE_FRACTURE = 1u << 0
};

// Native-only Blast ABI. Scalar WASM must report this as unavailable until
// the Blast SDK is linked into that target.
uint32_t pxwGetBlastCapabilities(void);
pxw_blast_asset_t pxwBlastCreateTwoChunkAsset(void);
int32_t pxwBlastApplyRadialDamage(pxw_blast_asset_t asset, float damage,
                                  float x, float y, float z,
                                  float min_radius, float max_radius,
                                  uint32_t* out_split_count);
int32_t pxwBlastDestroyAsset(pxw_blast_asset_t asset);

#ifdef __cplusplus
}
#endif
