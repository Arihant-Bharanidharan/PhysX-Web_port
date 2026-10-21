#include "pxw_api.h"

#include <cmath>
#include <cstdio>

int main() {
    for (int pass = 0; pass < 2; ++pass) {
        const pxw_world_t world = pxwCreateWorld(0.0f, -9.81f, 0.0f);
        if (!world || !pxwCreateGroundPlane(world)) return 1;
        const pxw_body_t box = pxwCreateDynamicBox(world, 0.0f, 10.0f, 0.0f, 0.5f, 0.5f, 0.5f, 1.0f);
        if (!box) return 1;
        for (int frame = 0; frame < 300; ++frame) {
            if (!pxwStep(world, 1.0f / 60.0f)) return 1;
            if (pass == 0 && frame % 30 == 0) {
                float p[3], q[4], linear[3], angular[3];
                if (!pxwGetBodyTransform(world, box, p, q) || !pxwGetBodyVelocity(world, box, linear, angular)) return 1;
                std::printf("frame=%d position=(%.3f, %.3f, %.3f) linear_velocity=(%.3f, %.3f, %.3f) quaternion=(%.5f, %.5f, %.5f, %.5f)\n", frame, p[0], p[1], p[2], linear[0], linear[1], linear[2], q[0], q[1], q[2], q[3]);
                if (frame == 0 && !(linear[1] < 0.0f)) return 1;
                if (frame == 270 && !(p[1] > 0.45f && p[1] < 0.55f && std::fabs(linear[1]) < 0.1f)) return 1;
            }
        }
        if (!pxwDestroyWorld(world)) return 1;
    }
    return 0;
}
