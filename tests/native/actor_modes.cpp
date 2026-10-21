#include "pxw_api.h"

#include <cmath>
#include <cstdio>

namespace {
bool expect(bool value, const char* message) {
    if (value) return true;
    std::fprintf(stderr, "FAIL: %s (error=%d)\n", message, pxwGetLastError());
    return false;
}
bool near(float a, float b) { return std::fabs(a - b) < 1e-3f; }
}

int main() {
    const pxw_world_t world = pxwCreateWorld(0, -9.81f, 0);
    if (!expect(world && pxwCreateGroundPlane(world), "world")) return 1;
    const pxw_body_t stat = pxwCreateBox(world, PXW_BODY_STATIC, -2, 1, 0, .5f, .5f, .5f, 1);
    const pxw_body_t dynamic = pxwCreateBox(world, PXW_BODY_DYNAMIC, 0, 5, 0, .5f, .5f, .5f, 1);
    const pxw_body_t kinematic = pxwCreateBox(world, PXW_BODY_KINEMATIC, 2, 1, 0, .5f, .5f, .5f, 1);
    int32_t mode = -1;
    if (!expect(stat && dynamic && kinematic, "create all modes")) return 1;
    if (!expect(pxwGetBodyMode(world, stat, &mode) && mode == PXW_BODY_STATIC, "static mode")) return 1;
    if (!expect(pxwGetBodyMode(world, dynamic, &mode) && mode == PXW_BODY_DYNAMIC, "dynamic mode")) return 1;
    if (!expect(pxwGetBodyMode(world, kinematic, &mode) && mode == PXW_BODY_KINEMATIC, "kinematic mode")) return 1;

    const float linear[3] = {2, 0, 0};
    const float impulse[3] = {0, 3, 0};
    const float torque[3] = {0, 0, 1};
    const float target_p[3] = {2, 3, 0};
    const float identity[4] = {0, 0, 0, 1};
    if (!expect(pxwSleepBody(world, dynamic) && pxwIsBodySleeping(world, dynamic, &mode) && mode == 1, "sleep")) return 1;
    if (!expect(pxwWakeBody(world, dynamic) && pxwIsBodySleeping(world, dynamic, &mode) && mode == 0, "wake")) return 1;
    if (!expect(pxwSetBodyLinearVelocity(world, dynamic, linear, 1), "set linear velocity")) return 1;
    if (!expect(pxwAddBodyImpulse(world, dynamic, impulse, 1), "impulse")) return 1;
    if (!expect(pxwAddBodyTorque(world, dynamic, torque, 1), "torque")) return 1;
    if (!expect(pxwSetKinematicTarget(world, kinematic, target_p, identity), "kinematic target")) return 1;
    if (!expect(pxwSetKinematicTarget(world, dynamic, target_p, identity) == 0 && pxwGetLastError() == PXW_INVALID_ARGUMENT, "dynamic target rejected")) return 1;
    for (int i = 0; i < 4; ++i) if (!expect(pxwStep(world, 1.0f / 60.0f), "step")) return 1;
    float p[3], q[4], lv[3], av[3];
    if (!expect(pxwGetBodyTransform(world, kinematic, p, q) && near(p[1], 3), "kinematic move")) return 1;
    if (!expect(pxwGetBodyVelocity(world, dynamic, lv, av) && lv[0] > 1, "dynamic velocity")) return 1;
    if (!expect(pxwSetBodyLinearVelocity(world, stat, linear, 1) == 0 && pxwGetLastError() == PXW_INVALID_ARGUMENT, "static velocity rejected")) return 1;
    return pxwDestroyWorld(world) ? 0 : 1;
}
