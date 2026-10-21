#include "pxw_blast_api.h"
#include <cstdio>

int main() {
    if (pxwGetBlastCapabilities() != PXW_BLAST_NATIVE_FRACTURE) return 1;
    pxw_blast_asset_t asset = pxwBlastCreateTwoChunkAsset();
    uint32_t split_count = 0;
    const int32_t fractured = pxwBlastApplyRadialDamage(asset, 2.f, 0.f, 0.f, 0.f, 0.f, 2.f, &split_count);
    const int32_t destroyed = pxwBlastDestroyAsset(asset);
    std::printf("blast_c_api fractured=%s split_count=%u destroyed=%s\n",
        fractured ? "true" : "false", split_count, destroyed ? "true" : "false");
    return asset != 0 && fractured && split_count > 1u && destroyed ? 0 : 1;
}
