#include "pxw_api.h"

#include <cmath>
#include <cstdio>

namespace {
bool near(float a, float b) { return std::fabs(a - b) < 1.0e-5f; }
bool overlaps(const pxw_broadphase_aabb_t& a, const pxw_broadphase_aabb_t& b) {
    return a.min_x <= b.max_x && a.max_x >= b.min_x &&
           a.min_y <= b.max_y && a.max_y >= b.min_y &&
           a.min_z <= b.max_z && a.max_z >= b.min_z;
}
}

int main() {
    const pxw_world_t world = pxwCreateWorld(0.0f, 0.0f, 0.0f);
    if (!world || pxwGetBroadphaseBoundsCount(world) != 0 || pxwGetBroadphaseBounds(world, nullptr, 0) != 0) {
        std::fprintf(stderr, "empty scene bounds failed\n"); return 1;
    }
    const pxw_body_t fixed = pxwCreateBox(world, PXW_BODY_STATIC, 0, 0, 0, 1, 1, 1, 1);
    const pxw_body_t moving = pxwCreateBox(world, PXW_BODY_DYNAMIC, 3, 0, 0, 1, 1, 1, 1);
    if (!fixed || !moving || pxwGetBroadphaseBoundsCount(world) != 2) {
        std::fprintf(stderr, "actor creation/bounds count failed\n"); return 2;
    }
    pxw_broadphase_aabb_t entries[2]{};
    if (pxwGetBroadphaseBounds(world, entries, 1) != -1 || pxwGetLastError() != PXW_BUFFER_TOO_SMALL) {
        std::fprintf(stderr, "capacity error was not explicit\n"); return 3;
    }
    if (pxwGetBroadphaseBounds(world, entries, 2) != 2) {
        std::fprintf(stderr, "bounds export failed\n"); return 4;
    }
    const pxw_broadphase_aabb_t* fixed_bounds = entries[0].object_id == fixed ? &entries[0] : &entries[1];
    const pxw_broadphase_aabb_t* moving_bounds = entries[0].object_id == moving ? &entries[0] : &entries[1];
    if (fixed_bounds->object_id != fixed || moving_bounds->object_id != moving ||
        !near(fixed_bounds->min_x, -1) || !near(fixed_bounds->max_x, 1) ||
        !near(moving_bounds->min_x, 2) || !near(moving_bounds->max_x, 4) ||
        overlaps(*fixed_bounds, *moving_bounds)) {
        std::fprintf(stderr, "initial world-space bounds mismatch\n"); return 5;
    }
    const float position[3] = {1, 0, 0};
    const float rotation[4] = {0, 0, 0, 1};
    if (!pxwSetBodyTransform(world, moving, position, rotation, 1) ||
        pxwGetBroadphaseBounds(world, entries, 2) != 2) {
        std::fprintf(stderr, "moving actor bounds update failed\n"); return 6;
    }
    moving_bounds = entries[0].object_id == moving ? &entries[0] : &entries[1];
    fixed_bounds = entries[0].object_id == fixed ? &entries[0] : &entries[1];
    if (!near(moving_bounds->min_x, 0) || !near(moving_bounds->max_x, 2) ||
        !overlaps(*fixed_bounds, *moving_bounds)) {
        std::fprintf(stderr, "updated bounds did not reflect PhysX actor pose\n"); return 7;
    }
    if (!pxwDestroyBody(world, fixed) || pxwGetBroadphaseBoundsCount(world) != 1 ||
        !pxwDestroyWorld(world)) {
        std::fprintf(stderr, "destroy/lifecycle failed\n"); return 8;
    }
    std::puts("BROADPHASE_PHYSX_BOUNDS_PASS objects=2 moving=1 capacity_guard=1 lifecycle=pass");
    return 0;
}
