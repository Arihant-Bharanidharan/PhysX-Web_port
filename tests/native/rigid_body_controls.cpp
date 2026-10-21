#include "pxw_api.h"
#include <cmath>
#include <cstdio>
namespace { bool expect(bool ok, const char* text) { if (ok) return true; std::fprintf(stderr, "FAIL: %s (%d)\n", text, pxwGetLastError()); return false; } }
int main() {
    pxw_world_t world = pxwCreateWorld(0, 0, 0); pxw_body_t body = pxwCreateBox(world, PXW_BODY_DYNAMIC, 0, 0, 0, .5f, .5f, .5f, 1);
    if (!expect(world && body, "create rigid body")) return 1;
    float mass = 0;
    if (!expect(pxwSetBodyMass(world, body, 4) && pxwGetBodyMass(world, body, &mass) && std::fabs(mass - 4) < 1e-4f, "mass roundtrip")) return 1;
    if (!expect(pxwSetBodyDamping(world, body, .2f, .3f), "damping")) return 1;
    if (!expect(pxwSetBodyGravityScale(world, body, .5f), "gravity scale set") || !expect(pxwGetBodyGravityScale(world, body, &mass) && std::fabs(mass - .5f) < 1e-4f, "gravity scale get")) return 1;
    if (!expect(pxwSetBodyMaxVelocity(world, body, 20, 10), "velocity limits")) return 1;
    if (!expect(!pxwSetBodyMass(world, body, 0) && pxwGetLastError() == PXW_INVALID_ARGUMENT, "invalid mass rejected")) return 1;
    if (!expect(!pxwSetBodyDamping(world, body, -1, 0) && pxwGetLastError() == PXW_INVALID_ARGUMENT, "invalid damping rejected")) return 1;
    return pxwDestroyWorld(world) ? 0 : 1;
}
