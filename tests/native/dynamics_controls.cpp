#include "pxw_api.h"
#include <cmath>
#include <cstdio>
#include <limits>

namespace { bool expect(bool ok, const char* text) { if (ok) return true; std::fprintf(stderr, "FAIL: %s (%d)\n", text, pxwGetLastError()); return false; } }

int main() {
    const pxw_world_t world = pxwCreateWorld(0, 0, 0);
    const pxw_body_t light = pxwCreateBox(world, PXW_BODY_DYNAMIC, -2, 0, 0, .5f, .5f, .5f, 1);
    const pxw_body_t heavy = pxwCreateBox(world, PXW_BODY_DYNAMIC, 2, 0, 0, .5f, .5f, .5f, 10);
    if (!expect(world && light && heavy, "create density comparison bodies")) return 1;
    const float force[3] = {10, 0, 0}; const float impulse[3] = {0, 2, 0}; const float torque[3] = {0, 0, 1};
    if (!expect(pxwAddBodyForce(world, light, force, 1) && pxwAddBodyForce(world, heavy, force, 1), "apply equal force")) return 1;
    if (!expect(pxwStep(world, 1.0f / 60.0f), "force step")) return 1;
    float light_v[3], heavy_v[3], angular[3];
    if (!expect(pxwGetBodyVelocity(world, light, light_v, angular) && pxwGetBodyVelocity(world, heavy, heavy_v, angular) && light_v[0] > heavy_v[0] * 5, "density affects acceleration")) return 1;
    if (!expect(pxwAddBodyImpulse(world, light, impulse, 1) && pxwAddBodyTorque(world, light, torque, 1), "impulse and torque")) return 1;
    if (!expect(pxwStep(world, 1.0f / 60.0f) && pxwGetBodyVelocity(world, light, light_v, angular) && light_v[1] > 1 && std::fabs(angular[2]) > .01f, "impulse/torque observed")) return 1;
    const float nan = std::numeric_limits<float>::quiet_NaN(); const float invalid[3] = {nan, 0, 0};
    if (!expect(!pxwAddBodyForce(world, light, invalid, 1) && pxwGetLastError() == PXW_INVALID_ARGUMENT, "NaN force rejected")) return 1;
    if (!expect(!pxwSetBodyLinearVelocity(world, light, invalid, 1) && pxwGetLastError() == PXW_INVALID_ARGUMENT, "NaN velocity rejected")) return 1;
    if (!expect(!pxwStep(world, nan) && pxwGetLastError() == PXW_INVALID_ARGUMENT, "NaN dt rejected")) return 1;
    return pxwDestroyWorld(world) ? 0 : 1;
}
