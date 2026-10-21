#include "pxw_api.h"
#include <cstdio>
int main() {
    pxw_world_t world = pxwCreateWorld(0, -9.81f, 0); pxw_body_t a = pxwCreateBox(world, PXW_BODY_DYNAMIC, 0, 2, 0, .5f, .5f, .5f, 1); pxw_body_t b = pxwCreateSphere(world, PXW_BODY_DYNAMIC, 2, 3, 0, .5f, 1);
    pxw_body_state_t states[2]{}; int count = pxwGetBodyStates(world, states, 2);
    if (!world || !a || !b || count != 2 || states[0].body == 0 || states[1].body == 0) { std::fprintf(stderr, "bulk state failed (%d)\n", pxwGetLastError()); return 1; }
    if (pxwGetBodyStates(world, nullptr, 1) != -1) return 1;
    return pxwDestroyWorld(world) ? 0 : 1;
}
