#include "NvBlast.h"
#include "NvBlastExtDamageShaders.h"

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>

namespace {
void* aligned_zeroed(std::size_t size) {
    void* p = nullptr;
    if (posix_memalign(&p, 16u, size) != 0) return nullptr;
    return std::memset(p, 0, size);
}
void log_message(int, const char*, const char*, int) {}
}

int main() {
    const NvBlastChunkDesc chunks[] = {
        {{0.f, 0.f, 0.f}, 2.f, UINT32_MAX, NvBlastChunkDesc::NoFlags, 0u},
        {{-0.5f, 0.f, 0.f}, 1.f, 0u, NvBlastChunkDesc::SupportFlag, 1u},
        {{0.5f, 0.f, 0.f}, 1.f, 0u, NvBlastChunkDesc::SupportFlag, 2u},
    };
    const NvBlastBondDesc bonds[] = {
        {{{1.f, 0.f, 0.f}, 1.f, {0.f, 0.f, 0.f}, 0u}, {1u, 2u}},
    };
    const NvBlastAssetDesc desc = {3u, chunks, 1u, bonds};
    const std::size_t asset_scratch_size = NvBlastGetRequiredScratchForCreateAsset(&desc, log_message);
    std::vector<unsigned char> asset_scratch(asset_scratch_size);
    void* asset_memory = aligned_zeroed(NvBlastGetAssetMemorySize(&desc, log_message));
    NvBlastAsset* asset = NvBlastCreateAsset(asset_memory, &desc, asset_scratch.data(), log_message);
    if (!asset) return 1;

    void* family_memory = aligned_zeroed(NvBlastAssetGetFamilyMemorySize(asset, log_message));
    NvBlastFamily* family = NvBlastAssetCreateFamily(family_memory, asset, log_message);
    if (!family) return 2;
    NvBlastActorDesc actor_desc = {};
    actor_desc.uniformInitialBondHealth = 1.f;
    actor_desc.uniformInitialLowerSupportChunkHealth = 1.f;
    std::vector<unsigned char> actor_scratch(
        NvBlastFamilyGetRequiredScratchForCreateFirstActor(family, log_message));
    NvBlastActor* actor = NvBlastFamilyCreateFirstActor(family, &actor_desc, actor_scratch.data(), log_message);
    if (!actor) return 3;

    NvBlastExtRadialDamageDesc damage = {2.f, {0.f, 0.f, 0.f}, 0.f, 2.f};
    NvBlastExtProgramParams params(&damage);
    NvBlastDamageProgram program = {NvBlastExtFalloffGraphShader, nullptr};
    NvBlastBondFractureData bond_events[1] = {};
    NvBlastChunkFractureData chunk_events[2] = {};
    NvBlastFractureBuffers events = {1u, 2u, bond_events, chunk_events};
    NvBlastActorGenerateFracture(&events, actor, program, &params, log_message, nullptr);
    const uint32_t generated_bonds = events.bondFractureCount;
    NvBlastActorApplyFracture(&events, actor, &events, log_message, nullptr);
    const bool split_required = NvBlastActorIsSplitRequired(actor, log_message);
    NvBlastActorSplitEvent split = {};
    NvBlastActor* new_actors[2] = {};
    split.newActors = new_actors;
    std::vector<unsigned char> split_scratch(NvBlastActorGetRequiredScratchForSplit(actor, log_message));
    const uint32_t split_count = split_required
        ? NvBlastActorSplit(&split, actor, 2u, split_scratch.data(), log_message, nullptr) : 0u;
    for (uint32_t i = 0; i < split_count; ++i) NvBlastActorDeactivate(new_actors[i], log_message);
    std::printf("blast_fracture generated_bonds=%u split_required=%s split_count=%u\n",
        generated_bonds, split_required ? "true" : "false", split_count);
    std::free(family_memory);
    std::free(asset_memory);
    return (generated_bonds > 0u && split_required && split_count > 1u) ? 0 : 4;
}
