#include "pxw_api.h"
#include <cstdio>
#include <limits>

namespace { bool expect(bool ok, const char* text) { if (ok) return true; std::fprintf(stderr, "FAIL: %s (%d)\n", text, pxwGetLastError()); return false; } }

int main() {
    const pxw_world_t world = pxwCreateWorld(0, -9.81f, 0);
    const pxw_body_t ground = pxwCreatePlane(world, 0, 0, 0, 0, 1, 0);
    const pxw_material_t rough = pxwCreateMaterial(world, 1.0f, 0.9f, 0.0f);
    const pxw_material_t bouncy = pxwCreateMaterial(world, 0.1f, 0.1f, 0.9f);
    const pxw_body_t first = pxwCreateSphere(world, PXW_BODY_DYNAMIC, -1, 4, 0, .5f, 1);
    const pxw_body_t second = pxwCreateSphere(world, PXW_BODY_DYNAMIC, 1, 4, 0, .5f, 1);
    if (!expect(world && ground && rough && bouncy && first && second, "create materials and bodies")) return 1;
    if (!expect(pxwSetBodyMaterial(world, ground, rough) && pxwSetBodyMaterial(world, first, bouncy) && pxwSetBodyMaterial(world, second, bouncy), "shared material assignment")) return 1;
    if (!expect(pxwDestroyMaterial(world, bouncy), "release material handle while shapes retain PhysX reference")) return 1;
    if (!expect(!pxwSetBodyMaterial(world, first, bouncy) && pxwGetLastError() == PXW_INVALID_HANDLE, "destroyed material handle rejected")) return 1;
    for (int i = 0; i < 100; ++i) if (!expect(pxwStep(world, 1.0f / 60.0f), "simulate material bodies")) return 1;
    float p[3], q[4];
    if (!expect(pxwGetBodyTransform(world, first, p, q) && p[1] > .5f, "high restitution bounce")) return 1;
    const float nan = std::numeric_limits<float>::quiet_NaN();
    if (!expect(!pxwCreateMaterial(world, -1, .5f, .5f) && pxwGetLastError() == PXW_INVALID_ARGUMENT, "negative friction rejected")) return 1;
    if (!expect(!pxwCreateMaterial(world, .5f, .5f, nan) && pxwGetLastError() == PXW_INVALID_ARGUMENT, "NaN restitution rejected")) return 1;
    if (!expect(pxwDestroyMaterial(world, rough) && !pxwDestroyMaterial(world, rough) && pxwGetLastError() == PXW_INVALID_HANDLE, "material lifecycle")) return 1;
    return pxwDestroyWorld(world) ? 0 : 1;
}
