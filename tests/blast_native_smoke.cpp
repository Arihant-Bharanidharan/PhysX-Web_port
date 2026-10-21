#include <cstdio>
#include <cstdlib>
#include "NvBlast.h"

int main()
{
    NvBlastAssetDesc desc{};
    const size_t assetBytes = NvBlastGetAssetMemorySize(&desc, nullptr);
    const size_t scratchBytes = NvBlastGetRequiredScratchForCreateAsset(&desc, nullptr);
    void* assetMem = std::aligned_alloc(16u, assetBytes);
    void* scratch = std::malloc(scratchBytes);
    NvBlastAsset* asset = NvBlastCreateAsset(assetMem, &desc, scratch, nullptr);
    if (asset != assetMem || assetBytes == 0u || scratchBytes == 0u)
    {
        std::fprintf(stderr, "asset construction contract failed: ptr=%p mem=%p bytes=%zu scratch=%zu\n", (void*)asset, assetMem, assetBytes, scratchBytes);
        std::free(scratch);
        std::free(assetMem);
        return 1;
    }
    std::free(scratch);
    std::free(assetMem);
    std::printf("blast_native_smoke=pass empty_asset_constructed=true asset_bytes=%zu scratch_bytes=%zu\n", assetBytes, scratchBytes);
    return 0;
}
