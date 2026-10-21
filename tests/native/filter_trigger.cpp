#include "pxw_api.h"
#include <cstdio>

namespace { bool expect(bool ok, const char* text) { if (ok) return true; std::fprintf(stderr, "FAIL: %s (%d)\n", text, pxwGetLastError()); return false; } }

int main() {
    const pxw_world_t world = pxwCreateWorld(0, -9.81f, 0);
    const pxw_body_t plane = pxwCreatePlane(world, 0, 0, 0, 0, 1, 0);
    const pxw_body_t trigger = pxwCreateBox(world, PXW_BODY_STATIC, 0, 1, 0, 1, .1f, 1, 1);
    const pxw_body_t body = pxwCreateBox(world, PXW_BODY_DYNAMIC, 0, 4, 0, .25f, .25f, .25f, 1);
    if (!expect(world && plane && trigger && body, "create filter/trigger actors")) return 1;
    if (!expect(pxwSetBodyFilter(world, trigger, 1, 2) && pxwSetBodyFilter(world, body, 2, 1), "set collision filters")) return 1;
    if (!expect(pxwSetBodyTrigger(world, trigger, 1), "enable trigger shape")) return 1;
    for (int i = 0; i < 120; ++i) if (!expect(pxwStep(world, 1.0f / 60.0f), "trigger simulation")) return 1;
    if (!expect(pxwSetBodyTrigger(world, trigger, 0), "restore simulation shape")) return 1;
    if (!expect(!pxwSetBodyFilter(world, 0, 1, 1) && pxwGetLastError() == PXW_INVALID_HANDLE, "invalid filter handle rejected")) return 1;
    return pxwDestroyWorld(world) ? 0 : 1;
}
