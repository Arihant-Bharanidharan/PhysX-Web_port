#include "pxw_api.h"
#include <cmath>
#include <cstdio>
#include <vector>

namespace { bool ok(bool value, const char* label) { if (!value) std::fprintf(stderr, "FAIL %s (%d)\n", label, pxwGetLastError()); return value; } }

int main() {
    if (!ok((pxwGetBackendCapabilities() & PXW_BACKEND_CPU) != 0 && (pxwGetBackendCapabilities() & (PXW_BACKEND_CUDA | PXW_BACKEND_WEBGPU)) == 0, "backend capability boundary")) return 1;
    if (!ok(pxwGetFlowCapabilities() == PXW_FLOW_NONE, "Flow capability boundary")) return 1;
    pxw_world_t world = pxwCreateWorld(0, -9.81f, 0);
    if (!ok(world != 0, "world")) return 1;
    if (!ok(pxwGetSceneCCD(world) == 1, "scene CCD flag")) return 1;
    const float floor_vertices[] = {-2,0,-2, 2,0,-2, 2,0,2, -2,0,2};
    const uint32_t floor_indices[] = {0,2,1, 0,3,2};
    const pxw_body_t mesh = pxwCreateTriangleMesh(world, floor_vertices, 4, floor_indices, 2);
    if (!ok(mesh != 0, "triangle mesh")) return 1;
    const pxw_controller_t controller = pxwCreateCapsuleController(world, 0, 2, 0, 0.3f, 1.0f);
    float controller_position[3];
    if (!ok(controller != 0, "capsule controller") || !ok(pxwMoveController(world, controller, 0, -2, 0, 1.0f / 60.0f), "controller move") || !ok(pxwGetControllerPosition(world, controller, controller_position), "controller position") || !ok(std::isfinite(controller_position[1]), "controller finite") || !ok(pxwDestroyController(world, controller), "controller destroy")) return 1;
    const pxw_articulation_t articulation = pxwCreateTwoLinkArticulation(world, 3, 3, 0);
    float link_position[3], link_rotation[4];
    if (!ok(articulation != 0, "reduced-coordinate articulation") ||
        !ok(pxwGetArticulationLinkPose(world, articulation, 1, link_position, link_rotation), "articulation link pose") ||
        !ok(pxwSetArticulationDriveVelocity(world, articulation, 1.0f), "articulation drive") ||
        !ok(pxwStep(world, 1.0f / 60.0f), "articulation step") ||
        !ok(pxwDestroyArticulation(world, articulation), "articulation destroy")) return 1;
    const float hull_vertices[] = {-0.5f,-0.5f,-0.5f, 0.5f,-0.5f,-0.5f, 0.5f,0.5f,-0.5f, -0.5f,0.5f,-0.5f,
                                   -0.5f,-0.5f,0.5f, 0.5f,-0.5f,0.5f, 0.5f,0.5f,0.5f, -0.5f,0.5f,0.5f};
    const pxw_body_t convex = pxwCreateConvexMesh(world, hull_vertices, 8);
    if (!ok(convex != 0, "convex mesh")) return 1;
    float convex_position[3] = {6, 0, 0}, convex_rotation[4] = {0,0,0,1};
    if (!ok(pxwSetBodyTransform(world, convex, convex_position, convex_rotation, 1), "convex placement")) return 1;
    const pxw_body_t box = pxwCreateBox(world, PXW_BODY_DYNAMIC, 0, 2, 0, .5f, .5f, .5f, 1);
    const pxw_body_t hinge = pxwCreateBox(world, PXW_BODY_DYNAMIC, 2, 2, 0, .5f, .5f, .5f, 1);
    if (!ok(box && hinge, "bodies")) return 1;
    if (!ok(pxwSetBodyCCD(world, box, 1), "ccd") || !ok(pxwGetBodyCCD(world, box) == 1, "body CCD flag") || !ok(pxwCreateRevoluteJoint(world, box, hinge) != 0, "revolute")) return 1;
    const float origins[] = {0,5,0, 0,5,1}; const float directions[] = {0,-1,0, 0,-1,0}; pxw_query_hit_t hits[2];
    if (!ok(pxwRaycastBatch(world, origins, directions, 10, 2, hits), "batched raycast") || !ok(hits[0].hit, "ray hit")) return 1;
    for (int i = 0; i < 120; ++i) if (!ok(pxwStep(world, 1.0f / 60.0f), "step")) return 1;
    if (!ok(pxwGetDebugFrame(world) >= 120, "debug frame") || !ok(pxwGetDebugBodyCount(world) >= 1, "debug body count")) return 1;
    float position[3], rotation[4];
    if (!ok(pxwGetBodyTransform(world, box, position, rotation), "mesh collision readback") || !std::isfinite(position[1]) || position[1] < 0.45f) return 1;
    const pxw_vehicle_t vehicle = pxwCreateVehicle(world, -3, 2, 0); float vehicle_position[3], vehicle_rotation[4];
    if (!ok(vehicle != 0, "vehicle create") || !ok(pxwSetVehicleThrottle(world, vehicle, 1.0f), "vehicle throttle") || !ok(pxwStep(world, 1.0f / 60.0f), "vehicle step") || !ok(pxwGetVehiclePose(world, vehicle, vehicle_position, vehicle_rotation), "vehicle pose") || !ok(std::isfinite(vehicle_position[0]), "vehicle finite") || !ok(pxwDestroyVehicle(world, vehicle), "vehicle destroy")) return 1;
    const int32_t serialized_size = pxwGetSerializedWorldSize(world); std::vector<uint8_t> serialized(static_cast<size_t>(serialized_size), uint8_t(0));
    if (!ok(serialized_size > 0, "serialization size") || !ok(pxwSerializeWorld(world, serialized.data(), serialized_size) == serialized_size, "serialize") || !ok(pxwDeserializeWorld(world, serialized.data(), serialized_size) > 0, "deserialize")) return 1;
    if (!ok(pxwDestroyWorld(world), "destroy")) return 1;
    for (int enabled = 0; enabled <= 1; ++enabled) {
        pxw_world_t ccd_world = pxwCreateWorld(0, 0, 0);
        pxw_body_t obstacle = pxwCreateBox(ccd_world, PXW_BODY_STATIC, 0, 0, 0, .05f, 2, 2, 1);
        pxw_body_t projectile = pxwCreateBox(ccd_world, PXW_BODY_DYNAMIC, -5, 0, 0, .1f, .1f, .1f, 1);
        float velocity[3] = {600, 0, 0};
        if (!ok(ccd_world && obstacle && projectile, "ccd scenario setup") || !ok(pxwSetBodyLinearVelocity(ccd_world, projectile, velocity, 1), "ccd velocity")) return 1;
        if (enabled && (!ok(pxwSetBodyCCD(ccd_world, projectile, 1), "ccd enable") || !ok(pxwGetBodyCCD(ccd_world, projectile) == 1, "ccd runtime flag"))) return 1;
        if (!ok(pxwStep(ccd_world, 1.0f / 60.0f), "ccd step")) return 1;
        float p[3], q[4]; if (!ok(pxwGetBodyTransform(ccd_world, projectile, p, q), "ccd readback")) return 1;
        if (enabled ? !ok(p[0] < 1.0f, "ccd stopped") : !ok(p[0] > 1.0f, "discrete tunneled")) return 1;
        if (!ok(pxwDestroyWorld(ccd_world), "ccd destroy")) return 1;
    }
    return 0;
}
