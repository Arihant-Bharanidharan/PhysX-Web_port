#include "pxw_api.h"
#include <cstdio>

namespace { bool expect(bool ok, const char* text) { if (ok) return true; std::fprintf(stderr, "FAIL: %s (%d)\n", text, pxwGetLastError()); return false; } }

int main() {
    const pxw_world_t world = pxwCreateWorld(0, -9.81f, 0);
    const pxw_body_t plane = pxwCreatePlane(world, 0, 0, 0, 0, 1, 0);
    const pxw_body_t body = pxwCreateBox(world, PXW_BODY_DYNAMIC, 0, 2, 0, .5f, .5f, .5f, 1);
    const pxw_body_t kinematic = pxwCreateBox(world, PXW_BODY_KINEMATIC, 2, 1, 0, .5f, .5f, .5f, 1);
    if (!expect(world && plane && body && kinematic, "create bodies")) return 1;
    for (int i = 0; i < 600; ++i) if (!expect(pxwStep(world, 1.0f / 60.0f), "natural sleep simulation")) return 1;
    int32_t sleeping = 0;
    if (!expect(pxwIsBodySleeping(world, body, &sleeping) && sleeping, "body naturally sleeps")) return 1;
    if (!expect(pxwWakeBody(world, body) && pxwIsBodySleeping(world, body, &sleeping) && !sleeping, "manual wake")) return 1;
    if (!expect(pxwSleepBody(world, body) && pxwIsBodySleeping(world, body, &sleeping) && sleeping, "manual sleep")) return 1;
    const float force[3] = {1, 0, 0};
    if (!expect(pxwAddBodyForce(world, body, force, 1) && pxwIsBodySleeping(world, body, &sleeping) && !sleeping, "force wakes")) return 1;
    if (!expect(pxwSleepBody(world, body), "sleep before impulse")) return 1;
    if (!expect(pxwAddBodyImpulse(world, body, force, 1) && pxwIsBodySleeping(world, body, &sleeping) && !sleeping, "impulse wakes")) return 1;
    const float target[3] = {2, 3, 0}; const float identity[4] = {0, 0, 0, 1};
    if (!expect(pxwSetKinematicTarget(world, kinematic, target, identity) && pxwStep(world, 1.0f / 60.0f), "kinematic target")) return 1;
    float p[3], q[4];
    if (!expect(pxwGetBodyTransform(world, kinematic, p, q) && p[1] > 2.9f, "kinematic motion remains PhysX controlled")) return 1;
    return pxwDestroyWorld(world) ? 0 : 1;
}
