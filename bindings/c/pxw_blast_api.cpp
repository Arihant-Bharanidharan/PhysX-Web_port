#include "pxw_blast_api.h"

#include "NvBlast.h"
#include "NvBlastExtDamageShaders.h"

#include <cstdlib>
#include <cstring>
#include <memory>
#include <vector>

namespace {
struct BlastObject {
    NvBlastAsset* asset = nullptr;
    NvBlastFamily* family = nullptr;
    NvBlastActor* actor = nullptr;
    void* asset_memory = nullptr;
    void* family_memory = nullptr;
};
std::vector<std::unique_ptr<BlastObject>> objects;

void* aligned_zeroed(std::size_t size) {
    void* p = nullptr;
    if (posix_memalign(&p, 16u, size) != 0) return nullptr;
    return std::memset(p, 0, size);
}
void log_message(int, const char*, const char*, int) {}
const NvBlastChunkDesc chunks[] = {
    {{0.f, 0.f, 0.f}, 2.f, UINT32_MAX, NvBlastChunkDesc::NoFlags, 0u},
    {{-0.5f, 0.f, 0.f}, 1.f, 0u, NvBlastChunkDesc::SupportFlag, 1u},
    {{0.5f, 0.f, 0.f}, 1.f, 0u, NvBlastChunkDesc::SupportFlag, 2u},
};
const NvBlastBondDesc bonds[] = {
    {{{1.f, 0.f, 0.f}, 1.f, {0.f, 0.f, 0.f}, 0u}, {1u, 2u}},
};
}

extern "C" pxw_blast_asset_t pxwBlastCreateTwoChunkAsset(void) {
    const NvBlastAssetDesc desc = {3u, chunks, 1u, bonds};
    auto object = std::make_unique<BlastObject>();
    std::vector<unsigned char> scratch(NvBlastGetRequiredScratchForCreateAsset(&desc, log_message));
    object->asset_memory = aligned_zeroed(NvBlastGetAssetMemorySize(&desc, log_message));
    if (!object->asset_memory) return 0;
    object->asset = NvBlastCreateAsset(object->asset_memory, &desc, scratch.data(), log_message);
    if (!object->asset) return 0;
    object->family_memory = aligned_zeroed(NvBlastAssetGetFamilyMemorySize(object->asset, log_message));
    if (!object->family_memory) return 0;
    object->family = NvBlastAssetCreateFamily(object->family_memory, object->asset, log_message);
    if (!object->family) return 0;
    NvBlastActorDesc actor_desc = {};
    actor_desc.uniformInitialBondHealth = 1.f;
    actor_desc.uniformInitialLowerSupportChunkHealth = 1.f;
    std::vector<unsigned char> actor_scratch(
        NvBlastFamilyGetRequiredScratchForCreateFirstActor(object->family, log_message));
    object->actor = NvBlastFamilyCreateFirstActor(object->family, &actor_desc, actor_scratch.data(), log_message);
    if (!object->actor) return 0;
    objects.push_back(std::move(object));
    return static_cast<pxw_blast_asset_t>(objects.size());
}

extern "C" uint32_t pxwGetBlastCapabilities(void) {
    return PXW_BLAST_NATIVE_FRACTURE;
}

extern "C" int32_t pxwBlastApplyRadialDamage(pxw_blast_asset_t handle, float damage,
                                               float x, float y, float z,
                                               float min_radius, float max_radius,
                                               uint32_t* out_split_count) {
    if (!handle || handle > objects.size() || !objects[handle - 1u] || !out_split_count) return 0;
    BlastObject& object = *objects[handle - 1u];
    NvBlastExtRadialDamageDesc desc = {damage, {x, y, z}, min_radius, max_radius};
    NvBlastExtProgramParams params(&desc);
    NvBlastDamageProgram program = {NvBlastExtFalloffGraphShader, nullptr};
    NvBlastBondFractureData bond_events[1] = {};
    NvBlastChunkFractureData chunk_events[2] = {};
    NvBlastFractureBuffers events = {1u, 2u, bond_events, chunk_events};
    NvBlastActorGenerateFracture(&events, object.actor, program, &params, log_message, nullptr);
    NvBlastActorApplyFracture(&events, object.actor, &events, log_message, nullptr);
    if (!NvBlastActorIsSplitRequired(object.actor, log_message)) { *out_split_count = 0u; return 1; }
    NvBlastActorSplitEvent split = {};
    NvBlastActor* new_actors[2] = {};
    split.newActors = new_actors;
    std::vector<unsigned char> scratch(NvBlastActorGetRequiredScratchForSplit(object.actor, log_message));
    *out_split_count = NvBlastActorSplit(&split, object.actor, 2u, scratch.data(), log_message, nullptr);
    for (uint32_t i = 0; i < *out_split_count; ++i) NvBlastActorDeactivate(new_actors[i], log_message);
    return *out_split_count > 1u ? 1 : 0;
}

extern "C" int32_t pxwBlastDestroyAsset(pxw_blast_asset_t handle) {
    if (!handle || handle > objects.size() || !objects[handle - 1u]) return 0;
    auto& object = objects[handle - 1u];
    std::free(object->family_memory);
    std::free(object->asset_memory);
    object.reset();
    return 1;
}
