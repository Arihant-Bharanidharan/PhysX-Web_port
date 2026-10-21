#include "pxw_api.h"

#include <cstdio>
#include <vector>

namespace {
bool expect(bool condition, const char* message) {
    if (condition) return true;
    std::fprintf(stderr, "FAIL: %s (error=%d)\n", message, pxwGetLastError());
    return false;
}

bool test_invalid_handles() {
    if (!expect(pxwCreateDynamicBox(0, 0, 1, 0, .5f, .5f, .5f, 1) == 0, "zero world rejected")) return false;
    if (!expect(pxwGetLastError() == PXW_INVALID_HANDLE, "zero world error")) return false;
    const pxw_world_t world = pxwCreateWorld(0, -9.81f, 0);
    if (!expect(world != 0, "world creates")) return false;
    if (!expect(pxwDestroyBody(world, 0) == 0, "zero body rejected")) return false;
    if (!expect(pxwGetLastError() == PXW_INVALID_HANDLE, "zero body error")) return false;
    return expect(pxwDestroyWorld(world) == 1, "invalid-handles cleanup");
}

bool test_lifecycle() {
    const pxw_world_t world = pxwCreateWorld(0, -9.81f, 0);
    if (!expect(world && pxwCreateGroundPlane(world), "lifecycle world")) return false;
    std::vector<pxw_body_t> bodies;
    for (int i = 0; i < 100; ++i) {
        const pxw_body_t body = pxwCreateDynamicBox(world, float(i % 10), 2.0f + float(i / 10), 0, .25f, .25f, .25f, 1);
        if (!expect(body != 0, "100-body creation")) return false;
        bodies.push_back(body);
    }
    for (int frame = 0; frame < 30; ++frame) if (!expect(pxwStep(world, 1.0f / 60.0f), "100-body stepping")) return false;
    float p[3], q[4];
    if (!expect(pxwGetBodyTransform(world, bodies.back(), p, q), "live body transform")) return false;
    for (size_t i = 0; i < bodies.size(); i += 2) if (!expect(pxwDestroyBody(world, bodies[i]), "mixed body destroy")) return false;
    for (size_t i = 0; i < bodies.size(); i += 2) {
        if (!expect(pxwDestroyBody(world, bodies[i]) == 0, "double destroy rejected")) return false;
        if (!expect(pxwGetLastError() == PXW_INVALID_HANDLE, "double destroy error")) return false;
    }
    for (int i = 0; i < 50; ++i) if (!expect(pxwCreateDynamicBox(world, 0, 5 + float(i), 1, .25f, .25f, .25f, 1) != 0, "slot reuse")) return false;
    return expect(pxwDestroyWorld(world) == 1, "world cleanup with live bodies");
}

bool test_destroyed_world() {
    const pxw_world_t world = pxwCreateWorld(0, -9.81f, 0);
    if (!expect(world != 0, "world creates for destruction")) return false;
    const pxw_body_t body = pxwCreateDynamicBox(world, 0, 2, 0, .5f, .5f, .5f, 1);
    if (!expect(body != 0 && pxwDestroyWorld(world), "world destroys with live body")) return false;
    float p[3], q[4];
    if (!expect(pxwGetBodyTransform(world, body, p, q) == 0, "destroyed world rejected")) return false;
    return expect(pxwGetLastError() == PXW_INVALID_HANDLE, "destroyed world error");
}
}

int main() {
    return test_invalid_handles() && test_lifecycle() && test_destroyed_world() ? 0 : 1;
}
