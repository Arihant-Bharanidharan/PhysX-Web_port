#include "pxw_api.h"

#include <cmath>
#include <cstdio>
#include <limits>

namespace {
bool expect(bool value, const char* message) {
    if (value) return true;
    std::fprintf(stderr, "FAIL: %s (error=%d)\n", message, pxwGetLastError());
    return false;
}
bool resting_above_plane(pxw_world_t world, pxw_body_t body, float minimum_y) {
    float p[3], q[4];
    return pxwGetBodyTransform(world, body, p, q) && std::isfinite(p[1]) && p[1] >= minimum_y;
}
}

int main() {
    const pxw_world_t world = pxwCreateWorld(0, -9.81f, 0);
    const pxw_body_t plane = pxwCreatePlane(world, 0, 0, 0, 0, 1, 0);
    if (!expect(world && plane, "create world and horizontal plane")) return 1;

    const pxw_body_t box = pxwCreateBox(world, PXW_BODY_DYNAMIC, -4, 4, 0, .5f, .5f, .5f, 1);
    const pxw_body_t sphere = pxwCreateSphere(world, PXW_BODY_DYNAMIC, -1, 4, 0, .5f, 1);
    const pxw_body_t capsule = pxwCreateCapsule(world, PXW_BODY_DYNAMIC, 2, 4, 0, .4f, .75f, 1);
    const pxw_body_t static_box = pxwCreateBox(world, PXW_BODY_STATIC, 5, .5f, 0, .5f, .5f, .5f, 1);
    const pxw_body_t sphere_on_box = pxwCreateSphere(world, PXW_BODY_DYNAMIC, 5, 3, 0, .4f, 1);
    const pxw_body_t capsule_on_box = pxwCreateCapsule(world, PXW_BODY_DYNAMIC, 7, 3, 0, .35f, .5f, 1);
    const pxw_body_t box_on_sphere = pxwCreateBox(world, PXW_BODY_DYNAMIC, 9, 3, 0, .3f, .3f, .3f, 1);
    const pxw_body_t static_sphere = pxwCreateSphere(world, PXW_BODY_STATIC, 9, .5f, 0, .5f, 1);
    if (!expect(box && sphere && capsule && static_box && sphere_on_box && capsule_on_box && box_on_sphere && static_sphere,
                "create primitive combinations")) return 1;

    for (int i = 0; i < 240; ++i) if (!expect(pxwStep(world, 1.0f / 60.0f), "simulate primitives")) return 1;
    if (!expect(resting_above_plane(world, box, .49f), "box vs plane")) return 1;
    if (!expect(resting_above_plane(world, sphere, .49f), "sphere vs plane")) return 1;
    if (!expect(resting_above_plane(world, capsule, .39f), "capsule vs plane")) return 1;
    if (!expect(resting_above_plane(world, sphere_on_box, 1.3f), "sphere vs box")) return 1;
    if (!expect(resting_above_plane(world, capsule_on_box, .34f), "capsule vs box")) return 1;
    if (!expect(resting_above_plane(world, box_on_sphere, .29f), "box vs sphere")) return 1;

    const float nan = std::numeric_limits<float>::quiet_NaN();
    if (!expect(!pxwCreateSphere(world, PXW_BODY_DYNAMIC, 0, 1, 0, -1, 1) && pxwGetLastError() == PXW_INVALID_ARGUMENT, "negative radius rejected")) return 1;
    if (!expect(!pxwCreateCapsule(world, PXW_BODY_DYNAMIC, 0, 1, 0, .2f, 0, 1) && pxwGetLastError() == PXW_INVALID_ARGUMENT, "zero capsule height rejected")) return 1;
    if (!expect(!pxwCreateBox(world, PXW_BODY_DYNAMIC, nan, 1, 0, .5f, .5f, .5f, 1) && pxwGetLastError() == PXW_INVALID_ARGUMENT, "NaN rejected")) return 1;
    if (!expect(!pxwCreatePlane(world, 0, 0, 0, 0, 0, 0) && pxwGetLastError() == PXW_INVALID_ARGUMENT, "zero plane normal rejected")) return 1;
    if (!expect(pxwDestroyBody(world, sphere) && !pxwDestroyBody(world, sphere) && pxwGetLastError() == PXW_INVALID_HANDLE, "primitive destroy lifecycle")) return 1;
    return pxwDestroyWorld(world) ? 0 : 1;
}
