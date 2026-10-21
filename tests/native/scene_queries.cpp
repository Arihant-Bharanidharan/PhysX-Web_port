#include "pxw_api.h"
#include <cstdio>
#include <cmath>

namespace { bool expect(bool ok, const char* text) { if (ok) return true; std::fprintf(stderr, "FAIL: %s (%d)\n", text, pxwGetLastError()); return false; } }

int main() {
    const pxw_world_t world = pxwCreateWorld(0, 0, 0);
    const pxw_body_t box = pxwCreateBox(world, PXW_BODY_STATIC, 0, 0, 0, 1, 1, 1, 1);
    if (!expect(world && box, "create query target")) return 1;
    const float origin[3] = {-5, 0, 0}, forward[3] = {1, 0, 0}, center[3] = {0, 0, 0};
    pxw_query_hit_t hit{};
    if (!expect(pxwRaycast(world, origin, forward, 10, &hit) && hit.hit && hit.body == box && std::fabs(hit.distance - 4) < .01f, "closest raycast hit")) return 1;
    if (!expect(pxwSweepSphere(world, .5f, origin, forward, 10, &hit) && hit.hit && hit.body == box && hit.distance < 4, "sphere sweep hit")) return 1;
    if (!expect(pxwOverlapSphere(world, .5f, center, &hit) && hit.hit && hit.body == box, "sphere overlap hit")) return 1;
    const float zero[3] = {0, 0, 0};
    if (!expect(!pxwRaycast(world, origin, zero, 10, &hit) && pxwGetLastError() == PXW_INVALID_ARGUMENT, "zero direction rejected")) return 1;
    if (!expect(!pxwSweepSphere(world, -1, origin, forward, 10, &hit) && pxwGetLastError() == PXW_INVALID_ARGUMENT, "negative sweep radius rejected")) return 1;
    if (!expect(!pxwOverlapSphere(world, .5f, center, nullptr) && pxwGetLastError() == PXW_INVALID_ARGUMENT, "null result rejected")) return 1;
    return pxwDestroyWorld(world) ? 0 : 1;
}
