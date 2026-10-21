#include "pxw_api.h"
#include <cstdio>
namespace { bool expect(bool ok, const char* text) { if (ok) return true; std::fprintf(stderr, "FAIL: %s (%d)\n", text, pxwGetLastError()); return false; } }
int main() {
    pxw_world_t world = pxwCreateWorld(0, -9.81f, 0);
    pxw_body_t a = pxwCreateBox(world, PXW_BODY_DYNAMIC, 0, 2, 0, .5f, .5f, .5f, 1);
    pxw_body_t b = pxwCreateBox(world, PXW_BODY_DYNAMIC, 0, 3, 0, .5f, .5f, .5f, 1);
    if (!expect(world && a && b, "create joint bodies")) return 1;
    pxw_joint_t joint = pxwCreateFixedJoint(world, a, b);
    if (!expect(joint, "create fixed joint")) return 1;
    for (int i = 0; i < 30; ++i) if (!expect(pxwStep(world, 1.0f / 60.0f), "joint simulation")) return 1;
    if (!expect(pxwDestroyJoint(world, joint) && !pxwDestroyJoint(world, joint) && pxwGetLastError() == PXW_INVALID_HANDLE, "joint lifecycle")) return 1;
    return pxwDestroyWorld(world) ? 0 : 1;
}
