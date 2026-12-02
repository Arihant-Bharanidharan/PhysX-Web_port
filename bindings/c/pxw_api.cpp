#include "pxw_api.h"

#include "PxPhysicsAPI.h"
#if defined(PXW_NATIVE_CUDA)
#include "cudamanager/PxCudaContextManager.h"
#include "gpu/PxGpu.h"
#endif
#include "extensions/PxDefaultCpuDispatcher.h"
#include "extensions/PxDefaultSimulationFilterShader.h"
#include "extensions/PxRigidBodyExt.h"
#include "extensions/PxRigidActorExt.h"
#include "extensions/PxShapeExt.h"
#include "extensions/PxRevoluteJoint.h"
#include "geometry/PxGeometryQuery.h"
#include "extensions/PxSimpleFactory.h"
#include "cooking/PxCooking.h"
#include "extensions/PxDefaultStreams.h"
#include "characterkinematic/PxControllerManager.h"
#include "characterkinematic/PxController.h"
#include "PxArticulationReducedCoordinate.h"
#include "PxArticulationLink.h"
#include "PxArticulationJointReducedCoordinate.h"
#include "PxImmediateMode.h"
#include "geomutils/PxContactBuffer.h"
#include "vehicle/physxActor/PxVehiclePhysXActorHelpers.h"
#include "vehicle/physxActor/PxVehiclePhysXActorStates.h"
#include "vehicle/rigidBody/PxVehicleRigidBodyParams.h"
#include "vehicle/wheel/PxVehicleWheelParams.h"
#include "vehicle/PxVehicleParams.h"

#include <memory>
#include <vector>
#include <cmath>
#include <cstring>
#if defined(__EMSCRIPTEN__)
#include <emscripten/emscripten.h>
#define PXW_WASM_EXPORT EMSCRIPTEN_KEEPALIVE
#else
#define PXW_WASM_EXPORT
#endif

using namespace physx;

namespace {
thread_local pxw_error_t g_last_error = PXW_OK;
static_assert(sizeof(pxw_broadphase_aabb_t) == 32, "broadphase AABB ABI must stay 32 bytes");
static_assert(sizeof(pxw_shape_snapshot_v1_t) == 156, "shape snapshot v1 ABI must stay 156 bytes");
static_assert(sizeof(pxw_shape_snapshot_v2_t) == 160, "shape snapshot v2 ABI must stay 160 bytes");
static_assert(sizeof(pxw_filter_state_snapshot_v1_t) == 196, "filter state v1 ABI must stay 196 bytes");
static_assert(sizeof(pxw_filter_reference_v1_t) == 20, "filter reference v1 ABI must stay 20 bytes");
static_assert(sizeof(pxw_penetration_reference_v1_t) == 36, "penetration reference v1 ABI must stay 36 bytes");
static_assert(sizeof(pxw_contact_point_v1_t) == 68, "contact point v1 ABI must stay 68 bytes");
static_assert(sizeof(pxw_contact_reference_v1_t) == 28, "contact reference v1 ABI must stay 28 bytes");
static_assert(sizeof(pxw_compound_shape_desc_t) == 44, "compound descriptor ABI must stay 44 bytes");

constexpr PxU32 kPxwGroupMaskFilterMarker = 0x50585747u;

PxFilterFlags ccd_filter_shader(PxFilterObjectAttributes attributes0, PxFilterData filterData0,
                                 PxFilterObjectAttributes attributes1, PxFilterData filterData1,
                                 PxPairFlags& pairFlags, const void* constantBlock, PxU32 constantBlockSize) {
    const bool custom0 = filterData0.word3 == kPxwGroupMaskFilterMarker;
    const bool custom1 = filterData1.word3 == kPxwGroupMaskFilterMarker;
    if (custom0 || custom1) {
        if (PxFilterObjectIsTrigger(attributes0) || PxFilterObjectIsTrigger(attributes1)) {
            pairFlags = PxPairFlag::eTRIGGER_DEFAULT;
            return PxFilterFlags();
        }
        const PxU32 group0 = custom0 ? (1u << filterData0.word0) : 1u;
        const PxU32 group1 = custom1 ? (1u << filterData1.word0) : 1u;
        const PxU32 mask0 = custom0 ? filterData0.word1 : 0xffffffffu;
        const PxU32 mask1 = custom1 ? filterData1.word1 : 0xffffffffu;
        if (!PxGetGroupCollisionFlag(PxU16(filterData0.word0), PxU16(filterData1.word0)) ||
            !(group0 & mask1) || !(group1 & mask0)) return PxFilterFlag::eSUPPRESS;
        pairFlags = PxPairFlag::eCONTACT_DEFAULT | PxPairFlag::eDETECT_CCD_CONTACT;
        return PxFilterFlag::eDEFAULT;
    }
    PxFilterFlags result = PxDefaultSimulationFilterShader(attributes0, filterData0, attributes1, filterData1,
                                                            pairFlags, constantBlock, constantBlockSize);
    pairFlags |= PxPairFlag::eDETECT_CCD_CONTACT;
    return result;
}

struct World {
    struct BodySlot {
        PxRigidActor* actor = nullptr;
        pxw_body_mode_t mode = PXW_BODY_STATIC;
        PxU16 generation = 1;
        float gravity_scale = 1.0f;
    };
    struct MaterialSlot {
        PxMaterial* material = nullptr;
        PxU16 generation = 1;
    };
    struct JointSlot { PxJoint* joint = nullptr; PxU16 generation = 1; };
    struct ControllerSlot { PxController* controller = nullptr; PxU16 generation = 1; };
    struct ArticulationSlot {
        PxArticulationReducedCoordinate* articulation = nullptr;
        std::vector<PxArticulationLink*> links;
        PxU16 generation = 1;
    };
    struct VehicleSlot { PxRigidDynamic* actor = nullptr; PxU16 generation = 1; };

    PxDefaultAllocator allocator;
    PxDefaultErrorCallback error_callback;
    PxFoundation* foundation = nullptr;
    PxPhysics* physics = nullptr;
#if defined(PXW_NATIVE_CUDA)
    PxCudaContextManager* cuda_context = nullptr;
#endif
    std::unique_ptr<PxCookingParams> cooking_params;
    PxDefaultCpuDispatcher* dispatcher = nullptr;
    PxScene* scene = nullptr;
    PxControllerManager* controller_manager = nullptr;
    PxVec3 gravity = PxVec3(0);
    uint32_t debug_frame = 0;
    PxMaterial* material = nullptr;
    std::vector<BodySlot> bodies;
    std::vector<MaterialSlot> materials;
    std::vector<JointSlot> joints;
    std::vector<ControllerSlot> controllers;
    std::vector<ArticulationSlot> articulations;
    std::vector<VehicleSlot> vehicles;

    ~World() {
        for (JointSlot& slot : joints) if (slot.joint) slot.joint->release();
        for (ControllerSlot& slot : controllers) if (slot.controller) slot.controller->release();
        for (ArticulationSlot& slot : articulations) if (slot.articulation) slot.articulation->release();
        for (VehicleSlot& slot : vehicles) if (slot.actor) slot.actor->release();
        for (BodySlot& slot : bodies) {
            if (slot.actor) slot.actor->release();
        }
        if (controller_manager) controller_manager->release();
        if (scene) scene->release();
        for (MaterialSlot& slot : materials) {
            if (slot.material) slot.material->release();
        }
        if (material) material->release();
        if (dispatcher) dispatcher->release();
        if (physics) physics->release();
#if defined(PXW_NATIVE_CUDA)
        if (cuda_context) cuda_context->release();
#endif
        if (foundation) foundation->release();
    }
};

struct WorldSlot {
    std::unique_ptr<World> world;
    PxU16 generation = 1;
};

std::vector<WorldSlot> g_worlds;

bool split_handle(PxU32 handle, size_t* index, PxU16* generation);
void set_error(pxw_error_t error);

constexpr PxU32 kHandleIndexMask = 0xffffu;

PxU32 make_handle(size_t index, PxU16 generation) {
    return (PxU32(generation) << 16) | PxU32(index + 1);
}

World::JointSlot* get_joint(World* world, pxw_joint_t handle) {
    size_t index = 0; PxU16 generation = 0;
    if (!split_handle(handle, &index, &generation) || index >= world->joints.size() || !world->joints[index].joint || world->joints[index].generation != generation) { set_error(PXW_INVALID_HANDLE); return nullptr; }
    return &world->joints[index];
}
pxw_joint_t store_joint(World* world, PxJoint* joint) {
    for (size_t i = 0; i < world->joints.size(); ++i) if (!world->joints[i].joint) { world->joints[i].joint = joint; return make_handle(i, world->joints[i].generation); }
    world->joints.emplace_back(); world->joints.back().joint = joint; return make_handle(world->joints.size() - 1, world->joints.back().generation);
}
World::ControllerSlot* get_controller(World* world, pxw_controller_t handle) {
    size_t index = 0; PxU16 generation = 0;
    if (!split_handle(handle, &index, &generation) || index >= world->controllers.size() || !world->controllers[index].controller || world->controllers[index].generation != generation) { set_error(PXW_INVALID_HANDLE); return nullptr; }
    return &world->controllers[index];
}
pxw_controller_t store_controller(World* world, PxController* controller) {
    for (size_t i = 0; i < world->controllers.size(); ++i) if (!world->controllers[i].controller) { world->controllers[i].controller = controller; return make_handle(i, world->controllers[i].generation); }
    world->controllers.emplace_back(); world->controllers.back().controller = controller; return make_handle(world->controllers.size() - 1, world->controllers.back().generation);
}
World::ArticulationSlot* get_articulation(World* world, pxw_articulation_t handle) {
    size_t index = 0; PxU16 generation = 0;
    if (!split_handle(handle, &index, &generation) || index >= world->articulations.size() ||
        !world->articulations[index].articulation || world->articulations[index].generation != generation) {
        set_error(PXW_INVALID_HANDLE); return nullptr;
    }
    return &world->articulations[index];
}
pxw_articulation_t store_articulation(World* world, PxArticulationReducedCoordinate* articulation,
                                      std::vector<PxArticulationLink*>&& links) {
    for (size_t i = 0; i < world->articulations.size(); ++i) if (!world->articulations[i].articulation) {
        world->articulations[i].articulation = articulation;
        world->articulations[i].links = std::move(links);
        return make_handle(i, world->articulations[i].generation);
    }
    world->articulations.emplace_back();
    world->articulations.back().articulation = articulation;
    world->articulations.back().links = std::move(links);
    return make_handle(world->articulations.size() - 1, world->articulations.back().generation);
}
World::VehicleSlot* get_vehicle(World* world, pxw_vehicle_t handle) {
    size_t index = 0; PxU16 generation = 0;
    if (!split_handle(handle, &index, &generation) || index >= world->vehicles.size() || !world->vehicles[index].actor || world->vehicles[index].generation != generation) { set_error(PXW_INVALID_HANDLE); return nullptr; }
    return &world->vehicles[index];
}
pxw_vehicle_t store_vehicle(World* world, PxRigidDynamic* actor) {
    for (size_t i = 0; i < world->vehicles.size(); ++i) if (!world->vehicles[i].actor) { world->vehicles[i].actor = actor; return make_handle(i, world->vehicles[i].generation); }
    world->vehicles.emplace_back(); world->vehicles.back().actor = actor; return make_handle(world->vehicles.size() - 1, world->vehicles.back().generation);
}

World::MaterialSlot* get_material(World* world, pxw_material_t handle) {
    size_t index = 0; PxU16 generation = 0;
    if (!split_handle(handle, &index, &generation) || index >= world->materials.size()) {
        set_error(PXW_INVALID_HANDLE); return nullptr;
    }
    World::MaterialSlot& slot = world->materials[index];
    if (!slot.material || slot.generation != generation) { set_error(PXW_INVALID_HANDLE); return nullptr; }
    return &slot;
}

pxw_material_t store_material(World* world, PxMaterial* material) {
    for (size_t i = 0; i < world->materials.size(); ++i) {
        if (!world->materials[i].material) { world->materials[i].material = material; return make_handle(i, world->materials[i].generation); }
    }
    world->materials.emplace_back();
    world->materials.back().material = material;
    return make_handle(world->materials.size() - 1, world->materials.back().generation);
}

bool split_handle(PxU32 handle, size_t* index, PxU16* generation) {
    const PxU32 index_one_based = handle & kHandleIndexMask;
    const PxU16 decoded_generation = PxU16(handle >> 16);
    if (index_one_based == 0 || decoded_generation == 0) return false;
    *index = size_t(index_one_based - 1);
    *generation = decoded_generation;
    return true;
}

void advance_generation(PxU16* generation) {
    ++*generation;
    if (*generation == 0) ++*generation;
}

void set_error(pxw_error_t error) { g_last_error = error; }
World* get_world(pxw_world_t handle) {
    size_t index = 0; PxU16 generation = 0;
    if (!split_handle(handle, &index, &generation) || index >= g_worlds.size() ||
        !g_worlds[index].world || g_worlds[index].generation != generation) {
        set_error(PXW_INVALID_HANDLE);
        return nullptr;
    }
    return g_worlds[index].world.get();
}

pxw_world_t store_world(std::unique_ptr<World> world) {
    for (size_t i = 0; i < g_worlds.size(); ++i) {
        if (!g_worlds[i].world) {
            g_worlds[i].world = std::move(world);
            return make_handle(i, g_worlds[i].generation);
        }
    }
    g_worlds.emplace_back();
    g_worlds.back().world = std::move(world);
    return make_handle(g_worlds.size() - 1, g_worlds.back().generation);
}

World::BodySlot* get_body(World* world, pxw_body_t handle) {
    size_t index = 0; PxU16 generation = 0;
    if (!split_handle(handle, &index, &generation) || index >= world->bodies.size()) {
        set_error(PXW_INVALID_HANDLE);
        return nullptr;
    }
    World::BodySlot& slot = world->bodies[index];
    if (!slot.actor || slot.generation != generation) {
        set_error(PXW_INVALID_HANDLE);
        return nullptr;
    }
    return &slot;
}

PxRigidDynamic* get_dynamic_body(World* world, pxw_body_t handle) {
    World::BodySlot* slot = get_body(world, handle);
    if (!slot) return nullptr;
    if (slot->mode == PXW_BODY_STATIC) {
        set_error(PXW_INVALID_ARGUMENT);
        return nullptr;
    }
    return slot->actor->is<PxRigidDynamic>();
}

pxw_body_t store_body(World* world, PxRigidActor* actor, pxw_body_mode_t mode) {
    for (size_t i = 0; i < world->bodies.size(); ++i) {
        if (!world->bodies[i].actor) {
            world->bodies[i].actor = actor;
            world->bodies[i].mode = mode;
            return make_handle(i, world->bodies[i].generation);
        }
    }
    world->bodies.emplace_back();
    world->bodies.back().actor = actor;
    world->bodies.back().mode = mode;
    return make_handle(world->bodies.size() - 1, world->bodies.back().generation);
}

bool finite(float value) { return std::isfinite(value); }
bool finite_vector(const float* value) { return value && finite(value[0]) && finite(value[1]) && finite(value[2]); }
pxw_body_t find_body_handle(World* world, const PxRigidActor* actor) {
    for (size_t i = 0; i < world->bodies.size(); ++i) if (world->bodies[i].actor == actor) return make_handle(i, world->bodies[i].generation);
    return 0;
}
bool read_query_direction(const float* origin, const float* direction, float max_distance, PxVec3* out_origin, PxVec3* out_direction) {
    if (!finite_vector(origin) || !finite_vector(direction) || !finite(max_distance) || max_distance <= 0) return false;
    const PxVec3 raw(direction[0], direction[1], direction[2]);
    if (raw.magnitudeSquared() <= 1e-12f) return false;
    *out_origin = PxVec3(origin[0], origin[1], origin[2]); *out_direction = raw.getNormalized(); return true;
}
void write_query_hit(World* world, const PxRaycastHit& hit, pxw_query_hit_t* out_hit) {
    out_hit->hit = 1; out_hit->body = hit.actor ? find_body_handle(world, hit.actor) : 0; out_hit->distance = hit.distance;
    out_hit->position[0] = hit.position.x; out_hit->position[1] = hit.position.y; out_hit->position[2] = hit.position.z;
    out_hit->normal[0] = hit.normal.x; out_hit->normal[1] = hit.normal.y; out_hit->normal[2] = hit.normal.z;
}
void clear_query_hit(pxw_query_hit_t* out_hit) { out_hit->hit = 0; out_hit->body = 0; out_hit->distance = 0; for (int i = 0; i < 3; ++i) { out_hit->position[i] = 0; out_hit->normal[i] = 0; } }
bool valid_mode_and_pose(int32_t requested_mode, float x, float y, float z, float density) {
    return requested_mode >= PXW_BODY_STATIC && requested_mode <= PXW_BODY_KINEMATIC &&
           finite(x) && finite(y) && finite(z) && finite(density) && density > 0;
}

template <typename Geometry>
pxw_body_t create_geometry_body(World* world, pxw_body_mode_t mode, const PxTransform& transform,
                                const Geometry& geometry, float density) {
    PxRigidActor* actor = nullptr;
    if (mode == PXW_BODY_STATIC) {
        actor = PxCreateStatic(*world->physics, transform, geometry, *world->material);
    } else {
        PxRigidDynamic* dynamic = PxCreateDynamic(*world->physics, transform, geometry, *world->material, density);
        if (dynamic && mode == PXW_BODY_KINEMATIC) dynamic->setRigidBodyFlag(PxRigidBodyFlag::eKINEMATIC, true);
        actor = dynamic;
    }
    if (!actor) { set_error(PXW_ALLOCATION_FAILED); return 0; }
    world->scene->addActor(*actor);
    return store_body(world, actor, mode);
}
}

extern "C" uint32_t pxwGetBackendCapabilities(void) {
    uint32_t capabilities = PXW_BACKEND_CPU;
#if defined(PXW_NATIVE_CUDA)
    capabilities |= PXW_BACKEND_CUDA;
#endif
#if defined(PXW_WEBGPU)
    capabilities |= PXW_BACKEND_WEBGPU;
#endif
    return capabilities;
}

extern "C" uint32_t pxwGetFlowCapabilities(void) {
    // Do not claim that GPU shader blobs are callable CPU functions. This
    // scalar C ABI has no Flow shader callback backend linked yet.
    return PXW_FLOW_NONE;
}

extern "C" uint32_t pxwGetWasmWorkerCapacity(void) {
#if defined(__EMSCRIPTEN_PTHREADS__) && defined(PXW_WASM_WORKER_LIMIT)
    return PXW_WASM_WORKER_LIMIT;
#else
    return 0;
#endif
}

extern "C" pxw_world_t pxwCreateWorldWithBackendAndWorkers(float gravity_x, float gravity_y, float gravity_z,
                                                              uint32_t worker_count, uint32_t backend) {
    set_error(PXW_OK);
    if (!finite(gravity_x) || !finite(gravity_y) || !finite(gravity_z) || worker_count > 16 || backend > PXW_WORLD_BACKEND_CUDA) { set_error(PXW_INVALID_ARGUMENT); return 0; }
#if defined(__EMSCRIPTEN__) && !defined(__EMSCRIPTEN_PTHREADS__)
    if (worker_count != 0) { set_error(PXW_UNSUPPORTED_FEATURE); return 0; }
#elif defined(__EMSCRIPTEN_PTHREADS__) && defined(PXW_WASM_WORKER_LIMIT)
    if (worker_count > PXW_WASM_WORKER_LIMIT) { set_error(PXW_UNSUPPORTED_FEATURE); return 0; }
#endif
    std::unique_ptr<World> world(new World());
    world->foundation = PxCreateFoundation(PX_PHYSICS_VERSION, world->allocator, world->error_callback);
    if (!world->foundation) { set_error(PXW_INITIALIZATION_FAILED); return 0; }
#if defined(PXW_NATIVE_CUDA)
    if (backend == PXW_WORLD_BACKEND_CUDA) {
        PxCudaContextManagerDesc cuda_desc;
        world->cuda_context = PxCreateCudaContextManager(*world->foundation, cuda_desc, nullptr);
        if (!world->cuda_context || !world->cuda_context->contextIsValid()) {
            set_error(PXW_INITIALIZATION_FAILED);
            return 0;
        }
    }
#else
    if (backend == PXW_WORLD_BACKEND_CUDA) { set_error(PXW_UNSUPPORTED_FEATURE); return 0; }
#endif
    PxTolerancesScale scale;
    world->physics = PxCreatePhysics(PX_PHYSICS_VERSION, *world->foundation, scale, false, nullptr);
    if (!world->physics) { set_error(PXW_INITIALIZATION_FAILED); return 0; }
    world->cooking_params.reset(new PxCookingParams(scale));
    // Zero workers keeps the scalar/browser default synchronous. The threaded
    // WASM variant accepts an explicit bounded pool size through this ABI.
    world->dispatcher = PxDefaultCpuDispatcherCreate(worker_count);
    PxSceneDesc scene_desc(scale);
    scene_desc.gravity = PxVec3(gravity_x, gravity_y, gravity_z);
    scene_desc.flags |= PxSceneFlag::eENABLE_CCD;
    world->gravity = scene_desc.gravity;
    scene_desc.cpuDispatcher = world->dispatcher;
    scene_desc.filterShader = ccd_filter_shader;
#if defined(PXW_NATIVE_CUDA)
    if (world->cuda_context) {
        scene_desc.cudaContextManager = world->cuda_context;
        scene_desc.flags |= PxSceneFlag::eENABLE_GPU_DYNAMICS | PxSceneFlag::eENABLE_PCM;
    }
#endif
    world->scene = world->physics->createScene(scene_desc);
    // M0 is a fall-and-settle baseline, so use a non-bouncy PhysX material.
    world->material = world->physics->createMaterial(0.5f, 0.5f, 0.0f);
    if (!world->dispatcher || !world->scene || !world->material) { set_error(PXW_INITIALIZATION_FAILED); return 0; }
    world->controller_manager = PxCreateControllerManager(*world->scene, false);
    if (!world->controller_manager) { set_error(PXW_INITIALIZATION_FAILED); return 0; }
    return store_world(std::move(world));
}

extern "C" pxw_world_t pxwCreateWorldWithWorkers(float gravity_x, float gravity_y, float gravity_z, uint32_t worker_count) {
    return pxwCreateWorldWithBackendAndWorkers(gravity_x, gravity_y, gravity_z, worker_count, PXW_WORLD_BACKEND_CPU);
}

extern "C" pxw_world_t pxwCreateWorldWithBackend(float gravity_x, float gravity_y, float gravity_z, uint32_t backend) {
    return pxwCreateWorldWithBackendAndWorkers(gravity_x, gravity_y, gravity_z, 0, backend);
}

extern "C" pxw_world_t pxwCreateWorld(float gravity_x, float gravity_y, float gravity_z) {
    return pxwCreateWorldWithWorkers(gravity_x, gravity_y, gravity_z, 0);
}

extern "C" pxw_material_t pxwCreateMaterial(pxw_world_t handle, float static_friction, float dynamic_friction, float restitution) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!finite(static_friction) || !finite(dynamic_friction) || !finite(restitution) || static_friction < 0 || dynamic_friction < 0 || restitution < 0 || restitution > 1) {
        set_error(PXW_INVALID_ARGUMENT); return 0;
    }
    PxMaterial* material = world->physics->createMaterial(static_friction, dynamic_friction, restitution);
    if (!material) { set_error(PXW_ALLOCATION_FAILED); return 0; }
    return store_material(world, material);
}

extern "C" int32_t pxwDestroyMaterial(pxw_world_t handle, pxw_material_t material_handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    World::MaterialSlot* slot = get_material(world, material_handle); if (!slot) return 0;
    slot->material->release(); slot->material = nullptr; advance_generation(&slot->generation); return 1;
}

extern "C" int32_t pxwSetBodyMaterial(pxw_world_t handle, pxw_body_t body_handle, pxw_material_t material_handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    World::BodySlot* body = get_body(world, body_handle); if (!body) return 0;
    World::MaterialSlot* material = get_material(world, material_handle); if (!material) return 0;
    const PxU32 count = body->actor->getNbShapes();
    if (count == 0) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    std::vector<PxShape*> shapes(count);
    if (body->actor->getShapes(shapes.data(), count) != count) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    for (PxShape* shape : shapes) {
        if (!shape) { set_error(PXW_INVALID_ARGUMENT); return 0; }
        shape->setMaterials(&material->material, 1);
    }
    return 1;
}

extern "C" int32_t pxwSetBodyFilter(pxw_world_t handle, pxw_body_t body_handle, uint32_t group, uint32_t mask) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (group >= 32u) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    World::BodySlot* body = get_body(world, body_handle); if (!body || body->actor->getNbShapes() == 0) { if (body) set_error(PXW_INVALID_ARGUMENT); return 0; }
    const PxU32 count = body->actor->getNbShapes(); std::vector<PxShape*> shapes(count);
    if (body->actor->getShapes(shapes.data(), count) != count) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    for (PxShape* shape : shapes) {
        if (!shape) { set_error(PXW_INVALID_ARGUMENT); return 0; }
        shape->setSimulationFilterData(PxFilterData(group, mask, 0, kPxwGroupMaskFilterMarker));
    }
    return 1;
}

extern "C" PXW_WASM_EXPORT int32_t pxwSetBodySimulationFilterDataRaw(pxw_world_t handle, pxw_body_t body_handle,
                                                          uint32_t word0, uint32_t word1, uint32_t word2, uint32_t word3) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (word0 >= 32u) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    World::BodySlot* body = get_body(world, body_handle); if (!body || body->actor->getNbShapes() != 1) { if (body) set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxShape* shape = nullptr; if (body->actor->getShapes(&shape, 1) != 1 || !shape) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    shape->setSimulationFilterData(PxFilterData(word0, word1, word2, word3)); return 1;
}

extern "C" PXW_WASM_EXPORT int32_t pxwSetGroupCollisionFlag(uint32_t group_a, uint32_t group_b, int32_t enabled) {
    set_error(PXW_OK);
    if (group_a >= 32u || group_b >= 32u) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxSetGroupCollisionFlag(PxU16(group_a), PxU16(group_b), enabled != 0);
    return 1;
}

extern "C" PXW_WASM_EXPORT int32_t pxwSetDefaultFilterMaskPolicy(uint32_t op0, uint32_t op1, uint32_t op2, uint32_t filter_bool,
                                                     const uint32_t* constants0, const uint32_t* constants1) {
    set_error(PXW_OK);
    if (!constants0 || !constants1 || op0 > PXW_FILTER_OP_SWAP_AND || op1 > PXW_FILTER_OP_SWAP_AND ||
        op2 > PXW_FILTER_OP_SWAP_AND || filter_bool > 1u) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    for (uint32_t i = 0; i < 4; ++i) if (constants0[i] > 0xffffu || constants1[i] > 0xffffu) {
        set_error(PXW_INVALID_ARGUMENT); return 0;
    }
    PxGroupsMask c0, c1;
    c0.bits0 = PxU16(constants0[0]); c0.bits1 = PxU16(constants0[1]);
    c0.bits2 = PxU16(constants0[2]); c0.bits3 = PxU16(constants0[3]);
    c1.bits0 = PxU16(constants1[0]); c1.bits1 = PxU16(constants1[1]);
    c1.bits2 = PxU16(constants1[2]); c1.bits3 = PxU16(constants1[3]);
    PxSetFilterOps(PxFilterOp::Enum(op0), PxFilterOp::Enum(op1), PxFilterOp::Enum(op2));
    PxSetFilterBool(filter_bool != 0);
    PxSetFilterConstants(c0, c1);
    return 1;
}

extern "C" int32_t pxwSetBodyTrigger(pxw_world_t handle, pxw_body_t body_handle, int32_t enabled) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    World::BodySlot* body = get_body(world, body_handle); if (!body || body->actor->getNbShapes() == 0) { if (body) set_error(PXW_INVALID_ARGUMENT); return 0; }
    const PxU32 count = body->actor->getNbShapes(); std::vector<PxShape*> shapes(count);
    if (body->actor->getShapes(shapes.data(), count) != count) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    for (PxShape* shape : shapes) {
        if (!shape) { set_error(PXW_INVALID_ARGUMENT); return 0; }
        if (enabled != 0) { shape->setFlag(PxShapeFlag::eSIMULATION_SHAPE, false); shape->setFlag(PxShapeFlag::eTRIGGER_SHAPE, true); }
        else { shape->setFlag(PxShapeFlag::eTRIGGER_SHAPE, false); shape->setFlag(PxShapeFlag::eSIMULATION_SHAPE, true); }
    }
    return 1;
}

extern "C" int32_t pxwSetBodyCCD(pxw_world_t handle, pxw_body_t body_handle, int32_t enabled) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    PxRigidDynamic* body = get_dynamic_body(world, body_handle); if (!body) return 0;
    body->setRigidBodyFlag(PxRigidBodyFlag::eENABLE_CCD, enabled != 0);
    return 1;
}

extern "C" int32_t pxwGetBodyCCD(pxw_world_t handle, pxw_body_t body_handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return -1;
    PxRigidDynamic* body = get_dynamic_body(world, body_handle); if (!body) return -1;
    return body->getRigidBodyFlags().isSet(PxRigidBodyFlag::eENABLE_CCD) ? 1 : 0;
}

extern "C" int32_t pxwGetSceneCCD(pxw_world_t handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world || !world->scene) return -1;
    return world->scene->getFlags().isSet(PxSceneFlag::eENABLE_CCD) ? 1 : 0;
}

extern "C" pxw_joint_t pxwCreateFixedJoint(pxw_world_t handle, pxw_body_t first_handle, pxw_body_t second_handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    World::BodySlot* first = get_body(world, first_handle); World::BodySlot* second = get_body(world, second_handle);
    if (!first || !second || first->actor == second->actor) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxFixedJoint* joint = PxFixedJointCreate(*world->physics, first->actor, PxTransform(PxIdentity), second->actor, PxTransform(PxIdentity));
    if (!joint) { set_error(PXW_ALLOCATION_FAILED); return 0; }
    return store_joint(world, joint);
}

extern "C" pxw_joint_t pxwCreateRevoluteJoint(pxw_world_t handle, pxw_body_t first_handle, pxw_body_t second_handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    World::BodySlot* first = get_body(world, first_handle); World::BodySlot* second = get_body(world, second_handle);
    if (!first || !second || first->actor == second->actor) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxRevoluteJoint* joint = PxRevoluteJointCreate(*world->physics, first->actor, PxTransform(PxIdentity), second->actor, PxTransform(PxIdentity));
    if (!joint) { set_error(PXW_ALLOCATION_FAILED); return 0; }
    return store_joint(world, joint);
}

extern "C" int32_t pxwSetJointLocalPose(pxw_world_t handle, pxw_joint_t joint_handle, int32_t actor_index,
    const float* position, const float* rotation) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    World::JointSlot* slot = get_joint(world, joint_handle); if (!slot) return 0;
    if (actor_index < 0 || actor_index > 1 || !position || !rotation) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    for (int i = 0; i < 3; ++i) if (!finite(position[i])) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    for (int i = 0; i < 4; ++i) if (!finite(rotation[i])) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    const PxQuat q(rotation[0], rotation[1], rotation[2], rotation[3]);
    const PxReal norm2 = q.magnitudeSquared();
    if (!finite(norm2) || norm2 <= 1.0e-12f) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    slot->joint->setLocalPose(PxJointActorIndex::Enum(actor_index), PxTransform(PxVec3(position[0], position[1], position[2]), q.getNormalized()));
    return 1;
}

extern "C" int32_t pxwGetJointLocalPose(pxw_world_t handle, pxw_joint_t joint_handle, int32_t actor_index,
    float* position, float* rotation) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    World::JointSlot* slot = get_joint(world, joint_handle); if (!slot) return 0;
    if (actor_index < 0 || actor_index > 1 || !position || !rotation) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    const PxTransform pose = slot->joint->getLocalPose(PxJointActorIndex::Enum(actor_index));
    position[0] = pose.p.x; position[1] = pose.p.y; position[2] = pose.p.z;
    rotation[0] = pose.q.x; rotation[1] = pose.q.y; rotation[2] = pose.q.z; rotation[3] = pose.q.w;
    return 1;
}

extern "C" int32_t pxwConfigureRevoluteJoint(pxw_world_t handle, pxw_joint_t joint_handle,
    float lower_angle, float upper_angle, int32_t limit_enabled, float drive_velocity,
    float drive_force_limit, float drive_gear_ratio, int32_t drive_enabled) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    World::JointSlot* slot = get_joint(world, joint_handle); if (!slot) return 0;
    PxRevoluteJoint* revolute = slot->joint->is<PxRevoluteJoint>();
    if (!revolute) { set_error(PXW_UNSUPPORTED_FEATURE); return 0; }
    if (!finite(lower_angle) || !finite(upper_angle) || lower_angle < -2.0f * PxPi || upper_angle > 2.0f * PxPi || lower_angle > upper_angle ||
        !finite(drive_velocity) || !finite(drive_force_limit) || drive_force_limit < 0 ||
        !finite(drive_gear_ratio) || drive_gear_ratio < 0 ||
        (limit_enabled != 0 && limit_enabled != 1) || (drive_enabled != 0 && drive_enabled != 1)) {
        set_error(PXW_INVALID_ARGUMENT); return 0;
    }
    PxJointAngularLimitPair limit(lower_angle, upper_angle);
    if (!limit.isValid()) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    revolute->setLimit(limit);
    revolute->setRevoluteJointFlag(PxRevoluteJointFlag::eLIMIT_ENABLED, limit_enabled != 0);
    revolute->setDriveVelocity(drive_velocity);
    revolute->setDriveForceLimit(drive_force_limit);
    revolute->setDriveGearRatio(drive_gear_ratio);
    revolute->setRevoluteJointFlag(PxRevoluteJointFlag::eDRIVE_ENABLED, drive_enabled != 0);
    return 1;
}

extern "C" int32_t pxwGetRevoluteJointState(pxw_world_t handle, pxw_joint_t joint_handle, float* angle_velocity) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    World::JointSlot* slot = get_joint(world, joint_handle); if (!slot) return 0;
    PxRevoluteJoint* revolute = slot->joint->is<PxRevoluteJoint>();
    if (!revolute || !angle_velocity) { set_error(revolute ? PXW_INVALID_ARGUMENT : PXW_UNSUPPORTED_FEATURE); return 0; }
    angle_velocity[0] = revolute->getAngle(); angle_velocity[1] = revolute->getVelocity();
    return 1;
}

extern "C" int32_t pxwDestroyJoint(pxw_world_t handle, pxw_joint_t joint_handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    World::JointSlot* slot = get_joint(world, joint_handle); if (!slot) return 0;
    slot->joint->release(); slot->joint = nullptr; advance_generation(&slot->generation); return 1;
}

extern "C" int32_t pxwGetBodyStates(pxw_world_t handle, pxw_body_state_t* out_states, int32_t capacity) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return -1;
    if (capacity < 0 || (capacity > 0 && !out_states)) { set_error(PXW_INVALID_ARGUMENT); return -1; }
    int32_t count = 0;
    for (size_t i = 0; i < world->bodies.size(); ++i) {
        const World::BodySlot& slot = world->bodies[i]; if (!slot.actor) continue;
        if (count >= capacity) { ++count; continue; }
        pxw_body_state_t& state = out_states[count++]; const PxTransform pose = slot.actor->getGlobalPose(); state.body = make_handle(i, slot.generation);
        state.position[0] = pose.p.x; state.position[1] = pose.p.y; state.position[2] = pose.p.z; state.rotation[0] = pose.q.x; state.rotation[1] = pose.q.y; state.rotation[2] = pose.q.z; state.rotation[3] = pose.q.w;
        const PxRigidDynamic* dynamic = slot.actor->is<PxRigidDynamic>(); const PxVec3 lv = dynamic ? dynamic->getLinearVelocity() : PxVec3(0); const PxVec3 av = dynamic ? dynamic->getAngularVelocity() : PxVec3(0);
        state.linear_velocity[0] = lv.x; state.linear_velocity[1] = lv.y; state.linear_velocity[2] = lv.z; state.angular_velocity[0] = av.x; state.angular_velocity[1] = av.y; state.angular_velocity[2] = av.z;
    }
    return count;
}

extern "C" int32_t pxwGetSerializedWorldSize(pxw_world_t handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return -1; int32_t count = 0; for (const World::BodySlot& slot : world->bodies) if (slot.actor) ++count; return count * int32_t(sizeof(pxw_body_state_t));
}
extern "C" int32_t pxwSerializeWorld(pxw_world_t handle, uint8_t* out_bytes, int32_t capacity) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world || capacity < 0 || (capacity > 0 && !out_bytes)) { if (world) set_error(PXW_INVALID_ARGUMENT); return -1; }
    const int32_t required = pxwGetSerializedWorldSize(handle); if (capacity < required) { set_error(PXW_INVALID_ARGUMENT); return -1; }
    return pxwGetBodyStates(handle, reinterpret_cast<pxw_body_state_t*>(out_bytes), required / int32_t(sizeof(pxw_body_state_t))) * int32_t(sizeof(pxw_body_state_t));
}
extern "C" int32_t pxwDeserializeWorld(pxw_world_t handle, const uint8_t* bytes, int32_t size) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world || !bytes || size < 0 || size % int32_t(sizeof(pxw_body_state_t)) != 0) { if (world) set_error(PXW_INVALID_ARGUMENT); return 0; }
    const int32_t count = size / int32_t(sizeof(pxw_body_state_t)); const pxw_body_state_t* states = reinterpret_cast<const pxw_body_state_t*>(bytes);
    for (int32_t i = 0; i < count; ++i) { World::BodySlot* slot = get_body(world, states[i].body); if (!slot) return 0; PxTransform pose(PxVec3(states[i].position[0], states[i].position[1], states[i].position[2]), PxQuat(states[i].rotation[0], states[i].rotation[1], states[i].rotation[2], states[i].rotation[3])); slot->actor->setGlobalPose(pose); if (PxRigidDynamic* dynamic = slot->actor->is<PxRigidDynamic>()) { dynamic->setLinearVelocity(PxVec3(states[i].linear_velocity[0], states[i].linear_velocity[1], states[i].linear_velocity[2])); dynamic->setAngularVelocity(PxVec3(states[i].angular_velocity[0], states[i].angular_velocity[1], states[i].angular_velocity[2])); } }
    return count;
}

extern "C" int32_t pxwCreateGroundPlane(pxw_world_t handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    PxRigidStatic* plane = PxCreatePlane(*world->physics, PxPlane(0, 1, 0, 0), *world->material);
    if (!plane) { set_error(PXW_ALLOCATION_FAILED); return 0; }
    world->scene->addActor(*plane); return 1;
}

extern "C" pxw_body_t pxwCreateBox(pxw_world_t handle, int32_t requested_mode, float x, float y, float z,
                                      float hx, float hy, float hz, float density) {
    set_error(PXW_OK); World* world = get_world(handle);
    if (!world) return 0;
    if (!valid_mode_and_pose(requested_mode, x, y, z, density) || !finite(hx) || !finite(hy) || !finite(hz) ||
        hx <= 0 || hy <= 0 || hz <= 0) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    const pxw_body_mode_t mode = static_cast<pxw_body_mode_t>(requested_mode);
    const PxTransform transform(PxVec3(x, y, z));
    const PxBoxGeometry geometry(hx, hy, hz);
    return create_geometry_body(world, mode, transform, geometry, density);
}

extern "C" pxw_body_t pxwCreateSphere(pxw_world_t handle, int32_t requested_mode, float x, float y, float z,
                                          float radius, float density) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!valid_mode_and_pose(requested_mode, x, y, z, density) || !finite(radius) || radius <= 0) {
        set_error(PXW_INVALID_ARGUMENT); return 0;
    }
    return create_geometry_body(world, static_cast<pxw_body_mode_t>(requested_mode),
                                PxTransform(PxVec3(x, y, z)), PxSphereGeometry(radius), density);
}

extern "C" pxw_body_t pxwCreateCapsule(pxw_world_t handle, int32_t requested_mode, float x, float y, float z,
                                           float radius, float half_height, float density) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!valid_mode_and_pose(requested_mode, x, y, z, density) || !finite(radius) || !finite(half_height) ||
        radius <= 0 || half_height <= 0) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    return create_geometry_body(world, static_cast<pxw_body_mode_t>(requested_mode),
                                PxTransform(PxVec3(x, y, z)), PxCapsuleGeometry(radius, half_height), density);
}

extern "C" pxw_body_t pxwCreatePlane(pxw_world_t handle, float x, float y, float z,
                                         float normal_x, float normal_y, float normal_z) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!finite(x) || !finite(y) || !finite(z) || !finite(normal_x) || !finite(normal_y) || !finite(normal_z)) {
        set_error(PXW_INVALID_ARGUMENT); return 0;
    }
    const PxVec3 normal(normal_x, normal_y, normal_z);
    if (normal.magnitudeSquared() <= 1e-12f) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    const PxPlane plane(normal.getNormalized(), -normal.getNormalized().dot(PxVec3(x, y, z)));
    PxRigidStatic* actor = PxCreatePlane(*world->physics, plane, *world->material);
    if (!actor) { set_error(PXW_ALLOCATION_FAILED); return 0; }
    world->scene->addActor(*actor);
    return store_body(world, actor, PXW_BODY_STATIC);
}

extern "C" pxw_body_t pxwCreateDynamicBox(pxw_world_t handle, float x, float y, float z,
                                             float hx, float hy, float hz, float density) {
    return pxwCreateBox(handle, PXW_BODY_DYNAMIC, x, y, z, hx, hy, hz, density);
}

extern "C" int32_t pxwDestroyBody(pxw_world_t handle, pxw_body_t body_handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    World::BodySlot* slot = get_body(world, body_handle); if (!slot) return 0;
    world->scene->removeActor(*slot->actor);
    slot->actor->release();
    slot->actor = nullptr;
    advance_generation(&slot->generation);
    return 1;
}

extern "C" int32_t pxwStep(pxw_world_t handle, float dt) {
    set_error(PXW_OK); World* world = get_world(handle);
    if (!world || !finite(dt) || dt <= 0) { if (world) set_error(PXW_INVALID_ARGUMENT); return 0; }
    // PhysX 5.11 does not expose a per-body gravity-scale property. Disable
    // built-in gravity for scaled bodies and apply the equivalent force for
    // each step so the public API remains deterministic across native/WASM.
    for (const World::BodySlot& slot : world->bodies) {
        if (!slot.actor || slot.mode == PXW_BODY_STATIC || slot.mode == PXW_BODY_KINEMATIC || slot.gravity_scale == 1.0f) continue;
        PxRigidDynamic* body = slot.actor->is<PxRigidDynamic>();
        if (!body || slot.gravity_scale == 0.0f) continue;
        body->addForce(world->gravity * body->getMass() * slot.gravity_scale, PxForceMode::eFORCE, false);
    }
    world->scene->simulate(dt); const bool fetched = world->scene->fetchResults(true); if (fetched) ++world->debug_frame; return fetched ? 1 : 0;
}
extern "C" uint32_t pxwGetDebugFrame(pxw_world_t handle) { set_error(PXW_OK); World* world = get_world(handle); return world ? world->debug_frame : 0; }
extern "C" int32_t pxwGetDebugBodyCount(pxw_world_t handle) { set_error(PXW_OK); World* world = get_world(handle); if (!world) return -1; int32_t count = 0; for (const World::BodySlot& slot : world->bodies) if (slot.actor) ++count; return count; }

namespace {
bool collect_broadphase_bounds(World* world, std::vector<pxw_broadphase_aabb_t>* out) {
    out->clear();
    for (size_t i = 0; i < world->bodies.size(); ++i) {
        const World::BodySlot& body = world->bodies[i];
        if (!body.actor) continue;
        const PxU32 shape_count = body.actor->getNbShapes();
        if (!shape_count) continue;
        std::vector<PxShape*> shapes(shape_count);
        if (body.actor->getShapes(shapes.data(), shape_count) != shape_count) {
            set_error(PXW_INVALID_ARGUMENT); return false;
        }
        PxBounds3 combined;
        combined.setEmpty();
        bool included = false;
        for (PxShape* shape : shapes) {
            if (!shape) continue;
            const PxShapeFlags flags = shape->getFlags();
            if (!flags.isSet(PxShapeFlag::eSIMULATION_SHAPE) && !flags.isSet(PxShapeFlag::eTRIGGER_SHAPE)) continue;
            const PxBounds3 bounds = PxShapeExt::getWorldBounds(*shape, *body.actor, 1.0f);
            if (!bounds.isValid() || !finite(bounds.minimum.x) || !finite(bounds.minimum.y) || !finite(bounds.minimum.z) ||
                !finite(bounds.maximum.x) || !finite(bounds.maximum.y) || !finite(bounds.maximum.z)) {
                set_error(PXW_INVALID_ARGUMENT); return false;
            }
            combined.include(bounds);
            included = true;
        }
        if (!included) continue;
        pxw_broadphase_aabb_t entry{};
        entry.object_id = make_handle(i, body.generation);
        entry.flags = body.mode == PXW_BODY_STATIC ? 0u : 1u;
        entry.min_x = combined.minimum.x; entry.min_y = combined.minimum.y; entry.min_z = combined.minimum.z;
        entry.max_x = combined.maximum.x; entry.max_y = combined.maximum.y; entry.max_z = combined.maximum.z;
        out->push_back(entry);
    }
    return true;
}

uint32_t material_handle_for(World* world, PxMaterial* material) {
    if (!material) return PXW_SHAPE_MATERIAL_UNTRACKED;
    if (material == world->material) return PXW_SHAPE_MATERIAL_DEFAULT;
    for (size_t i = 0; i < world->materials.size(); ++i) {
        const World::MaterialSlot& slot = world->materials[i];
        if (slot.material == material) return make_handle(i, slot.generation);
    }
    return PXW_SHAPE_MATERIAL_UNTRACKED;
}

uint32_t shape_geometry_type(PxGeometryType::Enum type) {
    switch (type) {
    case PxGeometryType::eSPHERE: return PXW_SHAPE_GEOMETRY_SPHERE;
    case PxGeometryType::eCAPSULE: return PXW_SHAPE_GEOMETRY_CAPSULE;
    case PxGeometryType::eBOX: return PXW_SHAPE_GEOMETRY_BOX;
    case PxGeometryType::ePLANE: return PXW_SHAPE_GEOMETRY_PLANE;
    case PxGeometryType::eCONVEXMESH: return PXW_SHAPE_GEOMETRY_CONVEX_MESH;
    case PxGeometryType::eTRIANGLEMESH: return PXW_SHAPE_GEOMETRY_TRIANGLE_MESH;
    case PxGeometryType::eHEIGHTFIELD: return PXW_SHAPE_GEOMETRY_HEIGHTFIELD;
    default: return PXW_SHAPE_GEOMETRY_OTHER;
    }
}

bool collect_shape_snapshots(World* world, std::vector<pxw_shape_snapshot_v1_t>* out) {
    out->clear();
    for (size_t i = 0; i < world->bodies.size(); ++i) {
        const World::BodySlot& body = world->bodies[i];
        if (!body.actor) continue;
        const PxU32 shape_count = body.actor->getNbShapes();
        if (shape_count == 0) continue;
        // V1 uses the generation-checked body handle as its shape ID. Refuse
        // ambiguous multi-shape actors instead of emitting colliding IDs.
        if (shape_count != 1) { set_error(PXW_UNSUPPORTED_FEATURE); return false; }
        PxShape* shape = nullptr;
        if (body.actor->getShapes(&shape, 1) != 1 || !shape) {
            set_error(PXW_INVALID_ARGUMENT); return false;
        }

        pxw_shape_snapshot_v1_t row{};
        row.struct_size = sizeof(row);
        row.schema_version = 1;
        row.body_id = make_handle(i, body.generation);
        row.shape_id = row.body_id;
        if (body.mode != PXW_BODY_STATIC) row.flags |= PXW_SHAPE_SNAPSHOT_DYNAMIC;
        if (body.mode == PXW_BODY_KINEMATIC) row.flags |= PXW_SHAPE_SNAPSHOT_KINEMATIC;
        const PxShapeFlags shape_flags = shape->getFlags();
        if (shape_flags.isSet(PxShapeFlag::eSIMULATION_SHAPE)) row.flags |= PXW_SHAPE_SNAPSHOT_SIMULATION;
        if (shape_flags.isSet(PxShapeFlag::eTRIGGER_SHAPE)) row.flags |= PXW_SHAPE_SNAPSHOT_TRIGGER;
        if (shape_flags.isSet(PxShapeFlag::eSCENE_QUERY_SHAPE)) row.flags |= PXW_SHAPE_SNAPSHOT_QUERY;
        if (shape_flags.isSet(PxShapeFlag::eVISUALIZATION)) row.flags |= PXW_SHAPE_SNAPSHOT_VISUALIZATION;

        row.simulation_filter[0] = shape->getSimulationFilterData().word0;
        row.simulation_filter[1] = shape->getSimulationFilterData().word1;
        row.simulation_filter[2] = shape->getSimulationFilterData().word2;
        row.simulation_filter[3] = shape->getSimulationFilterData().word3;
        row.query_filter[0] = shape->getQueryFilterData().word0;
        row.query_filter[1] = shape->getQueryFilterData().word1;
        row.query_filter[2] = shape->getQueryFilterData().word2;
        row.query_filter[3] = shape->getQueryFilterData().word3;
        row.contact_offset = shape->getContactOffset();
        row.rest_offset = shape->getRestOffset();

        const PxTransform actor_pose = body.actor->getGlobalPose();
        const PxTransform local_pose = shape->getLocalPose();
        const PxQuat poses[] = { actor_pose.q, local_pose.q };
        const PxVec3 positions[] = { actor_pose.p, local_pose.p };
        float* pose_positions[] = { row.actor_position, row.local_position };
        float* pose_rotations[] = { row.actor_rotation_xyzw, row.local_rotation_xyzw };
        for (int p = 0; p < 2; ++p) {
            pose_positions[p][0] = positions[p].x; pose_positions[p][1] = positions[p].y; pose_positions[p][2] = positions[p].z;
            pose_rotations[p][0] = poses[p].x; pose_rotations[p][1] = poses[p].y;
            pose_rotations[p][2] = poses[p].z; pose_rotations[p][3] = poses[p].w;
        }

        PxGeometryHolder geometry(shape->getGeometry());
        row.geometry_type = shape_geometry_type(geometry.getType());
        switch (geometry.getType()) {
        case PxGeometryType::eBOX:
            row.flags |= PXW_SHAPE_SNAPSHOT_GEOMETRY_SUPPORTED;
            row.geometry[0] = geometry.box().halfExtents.x;
            row.geometry[1] = geometry.box().halfExtents.y;
            row.geometry[2] = geometry.box().halfExtents.z;
            break;
        case PxGeometryType::eSPHERE:
            row.flags |= PXW_SHAPE_SNAPSHOT_GEOMETRY_SUPPORTED;
            row.geometry[0] = geometry.sphere().radius;
            break;
        case PxGeometryType::eCAPSULE:
            row.flags |= PXW_SHAPE_SNAPSHOT_GEOMETRY_SUPPORTED;
            row.geometry[0] = geometry.capsule().radius;
            row.geometry[1] = geometry.capsule().halfHeight;
            break;
        default:
            // Preserve the actual kind but never export internal mesh pointers.
            break;
        }

        row.material_count = shape->getNbMaterials();
        if (row.material_count == 1) {
            PxMaterial* material = nullptr;
            if (shape->getMaterials(&material, 1) != 1 || !material) {
                set_error(PXW_INVALID_ARGUMENT); return false;
            }
            row.material_id = material_handle_for(world, material);
            row.static_friction = material->getStaticFriction();
            row.dynamic_friction = material->getDynamicFriction();
            row.restitution = material->getRestitution();
        }
        out->push_back(row);
    }
    return true;
}
}

extern "C" uint32_t pxwGetShapeSnapshotVersion(void) { return 1; }

extern "C" int32_t pxwGetShapeSnapshotCount(pxw_world_t handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return -1;
    std::vector<pxw_shape_snapshot_v1_t> shapes;
    if (!collect_shape_snapshots(world, &shapes)) return -1;
    if (shapes.size() > size_t(INT32_MAX)) { set_error(PXW_ALLOCATION_FAILED); return -1; }
    return int32_t(shapes.size());
}

extern "C" int32_t pxwGetShapeSnapshot(pxw_world_t handle, pxw_shape_snapshot_v1_t* out_shapes, int32_t capacity) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return -1;
    if (capacity < 0 || (!out_shapes && capacity != 0)) { set_error(PXW_INVALID_ARGUMENT); return -1; }
    std::vector<pxw_shape_snapshot_v1_t> shapes;
    if (!collect_shape_snapshots(world, &shapes)) return -1;
    if (shapes.size() > size_t(capacity)) { set_error(PXW_BUFFER_TOO_SMALL); return -1; }
    if (!shapes.empty()) std::memcpy(out_shapes, shapes.data(), shapes.size() * sizeof(pxw_shape_snapshot_v1_t));
    return int32_t(shapes.size());
}

extern "C" PXW_WASM_EXPORT uint32_t pxwGetShapeSnapshotV2Version(void) { return 2; }

extern "C" PXW_WASM_EXPORT int32_t pxwGetShapeSnapshotV2(pxw_world_t handle, pxw_shape_snapshot_v2_t* out_shapes, int32_t capacity) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return -1;
    if (capacity < 0 || (!out_shapes && capacity != 0)) { set_error(PXW_INVALID_ARGUMENT); return -1; }
    std::vector<pxw_shape_snapshot_v1_t> shapes;
    if (!collect_shape_snapshots(world, &shapes)) return -1;
    if (shapes.size() > size_t(capacity)) { set_error(PXW_BUFFER_TOO_SMALL); return -1; }
    for (size_t i = 0; i < shapes.size(); ++i) {
        std::memcpy(&out_shapes[i], &shapes[i], sizeof(shapes[i]));
        out_shapes[i].struct_size = sizeof(pxw_shape_snapshot_v2_t);
        out_shapes[i].schema_version = 2;
        World::BodySlot* body = get_body(world, shapes[i].body_id);
        if (!body) return -1;
        out_shapes[i].actor_type = body->mode == PXW_BODY_STATIC ? PXW_SHAPE_ACTOR_STATIC : PXW_SHAPE_ACTOR_DYNAMIC;
    }
    return int32_t(shapes.size());
}

extern "C" PXW_WASM_EXPORT uint32_t pxwGetFilterStateSnapshotVersion(void) { return 1; }

extern "C" PXW_WASM_EXPORT int32_t pxwGetFilterStateSnapshotV1(pxw_world_t handle, pxw_filter_state_snapshot_v1_t* out_state) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!out_state) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    pxw_filter_state_snapshot_v1_t result{};
    result.struct_size = sizeof(result);
    result.schema_version = 1;
    result.filter_shader_kind = PXW_FILTER_SHADER_DEFAULT_WITH_CCD;
    for (PxU16 group_a = 0; group_a < 32; ++group_a) {
        for (PxU16 group_b = 0; group_b < 32; ++group_b) {
            if (PxGetGroupCollisionFlag(group_a, group_b)) result.collision_group_rows[group_a] |= (1u << group_b);
        }
    }
    PxFilterOp::Enum op0, op1, op2;
    PxGroupsMask c0, c1;
    PxGetFilterOps(op0, op1, op2);
    PxGetFilterConstants(c0, c1);
    result.filter_ops[0] = uint32_t(op0); result.filter_ops[1] = uint32_t(op1); result.filter_ops[2] = uint32_t(op2);
    result.filter_bool = PxGetFilterBool() ? 1u : 0u;
    const PxU16 constants[2][4] = {{c0.bits0, c0.bits1, c0.bits2, c0.bits3}, {c1.bits0, c1.bits1, c1.bits2, c1.bits3}};
    for (int group = 0; group < 2; ++group) for (int lane = 0; lane < 4; ++lane)
        result.filter_constants[group][lane] = constants[group][lane];
    result.kinematic_kinematic_mode = uint32_t(world->scene->getKinematicKinematicFilteringMode());
    result.static_kinematic_mode = uint32_t(world->scene->getStaticKinematicFilteringMode());
    *out_state = result;
    return 1;
}

extern "C" PXW_WASM_EXPORT int32_t pxwEvaluateDefaultFilterReference(pxw_world_t handle, pxw_body_t body_a_handle,
                                                         pxw_body_t body_b_handle,
                                                         pxw_filter_reference_v1_t* out_reference) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!out_reference || body_a_handle == body_b_handle) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    World::BodySlot* body_a = get_body(world, body_a_handle); if (!body_a) return 0;
    World::BodySlot* body_b = get_body(world, body_b_handle); if (!body_b) return 0;
    if (body_a->actor->getNbShapes() != 1 || body_b->actor->getNbShapes() != 1) { set_error(PXW_UNSUPPORTED_FEATURE); return 0; }
    PxShape* shape_a = nullptr; PxShape* shape_b = nullptr;
    if (body_a->actor->getShapes(&shape_a, 1) != 1 || body_b->actor->getShapes(&shape_b, 1) != 1 || !shape_a || !shape_b) {
        set_error(PXW_INVALID_ARGUMENT); return 0;
    }
    pxw_filter_reference_v1_t result{};
    result.struct_size = sizeof(result); result.schema_version = 1; result.classification = PXW_FILTERED_OUT;
    const PxShapeFlags flags_a = shape_a->getFlags(), flags_b = shape_b->getFlags();
    const bool trigger = flags_a.isSet(PxShapeFlag::eTRIGGER_SHAPE) || flags_b.isSet(PxShapeFlag::eTRIGGER_SHAPE);
    const bool simulation_a = flags_a.isSet(PxShapeFlag::eSIMULATION_SHAPE) || flags_a.isSet(PxShapeFlag::eTRIGGER_SHAPE);
    const bool simulation_b = flags_b.isSet(PxShapeFlag::eSIMULATION_SHAPE) || flags_b.isSet(PxShapeFlag::eTRIGGER_SHAPE);
    const bool static_a = body_a->mode == PXW_BODY_STATIC, static_b = body_b->mode == PXW_BODY_STATIC;
    const bool kinematic_a = body_a->mode == PXW_BODY_KINEMATIC, kinematic_b = body_b->mode == PXW_BODY_KINEMATIC;
    if (!simulation_a || !simulation_b || (static_a && static_b)) { *out_reference = result; return 1; }
    if (!trigger && ((static_a && kinematic_b && world->scene->getStaticKinematicFilteringMode() != PxPairFilteringMode::eKEEP) ||
                     (static_b && kinematic_a && world->scene->getStaticKinematicFilteringMode() != PxPairFilteringMode::eKEEP) ||
                     (kinematic_a && kinematic_b && world->scene->getKinematicKinematicFilteringMode() != PxPairFilteringMode::eKEEP))) {
        *out_reference = result; return 1;
    }
    PxFilterObjectAttributes attributes_a = body_a->mode == PXW_BODY_STATIC ? PxFilterObjectType::eRIGID_STATIC : PxFilterObjectType::eRIGID_DYNAMIC;
    PxFilterObjectAttributes attributes_b = body_b->mode == PXW_BODY_STATIC ? PxFilterObjectType::eRIGID_STATIC : PxFilterObjectType::eRIGID_DYNAMIC;
    if (kinematic_a) attributes_a |= PxFilterObjectFlag::eKINEMATIC;
    if (kinematic_b) attributes_b |= PxFilterObjectFlag::eKINEMATIC;
    if (flags_a.isSet(PxShapeFlag::eTRIGGER_SHAPE)) attributes_a |= PxFilterObjectFlag::eTRIGGER;
    if (flags_b.isSet(PxShapeFlag::eTRIGGER_SHAPE)) attributes_b |= PxFilterObjectFlag::eTRIGGER;
    PxPairFlags pair_flags;
    const PxFilterFlags filter_flags = ccd_filter_shader(attributes_a, shape_a->getSimulationFilterData(),
        attributes_b, shape_b->getSimulationFilterData(), pair_flags, nullptr, 0);
    result.pair_flags = uint32_t(PxU16(pair_flags));
    result.filter_flags = uint32_t(PxU16(filter_flags));
    if (filter_flags.isSet(PxFilterFlag::eSUPPRESS) || filter_flags.isSet(PxFilterFlag::eKILL)) {
        result.classification = PXW_FILTERED_OUT;
    } else if (pair_flags.isSet(PxPairFlag::eTRIGGER_DEFAULT)) {
        result.classification = PXW_TRIGGER_PAIR;
    } else {
        result.classification = PXW_CONTACT_PAIR;
    }
    *out_reference = result;
    return 1;
}

extern "C" int32_t pxwComputeSpherePenetrationReference(pxw_world_t handle, pxw_body_t body_a_handle,
                                                           pxw_body_t body_b_handle,
                                                           pxw_penetration_reference_v1_t* out_reference) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!out_reference || body_a_handle == body_b_handle) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    World::BodySlot* body_a = get_body(world, body_a_handle); if (!body_a) return 0;
    World::BodySlot* body_b = get_body(world, body_b_handle); if (!body_b) return 0;
    if (body_a->actor->getNbShapes() != 1 || body_b->actor->getNbShapes() != 1) {
        set_error(PXW_UNSUPPORTED_FEATURE); return 0;
    }
    PxShape* shape_a = nullptr; PxShape* shape_b = nullptr;
    if (body_a->actor->getShapes(&shape_a, 1) != 1 || body_b->actor->getShapes(&shape_b, 1) != 1 || !shape_a || !shape_b) {
        set_error(PXW_INVALID_ARGUMENT); return 0;
    }
    PxGeometryHolder geometry_a(shape_a->getGeometry());
    PxGeometryHolder geometry_b(shape_b->getGeometry());
    if (geometry_a.getType() != PxGeometryType::eSPHERE || geometry_b.getType() != PxGeometryType::eSPHERE) {
        set_error(PXW_UNSUPPORTED_FEATURE); return 0;
    }
    pxw_penetration_reference_v1_t result{};
    result.struct_size = sizeof(result);
    result.schema_version = 1;
    result.body_a = body_a_handle;
    result.body_b = body_b_handle;
    PxVec3 direction(0.0f);
    PxF32 depth = 0.0f;
    const PxTransform pose_a = body_a->actor->getGlobalPose() * shape_a->getLocalPose();
    const PxTransform pose_b = body_b->actor->getGlobalPose() * shape_b->getLocalPose();
    if (PxGeometryQuery::computePenetration(direction, depth, geometry_a.any(), pose_a, geometry_b.any(), pose_b)) {
        if (!finite(direction.x) || !finite(direction.y) || !finite(direction.z) || !finite(depth) || depth < 0.0f) {
            set_error(PXW_INVALID_ARGUMENT); return 0;
        }
        result.flags |= PXW_PENETRATION_V1_OVERLAP;
        result.depenetration[0] = direction.x;
        result.depenetration[1] = direction.y;
        result.depenetration[2] = direction.z;
        result.penetration_depth = depth;
    }
    *out_reference = result;
    return 1;
}

extern "C" PXW_WASM_EXPORT int32_t pxwComputePrimitivePenetrationReference(pxw_world_t handle, pxw_body_t body_a_handle,
                                                                            pxw_body_t body_b_handle,
                                                                            pxw_penetration_reference_v1_t* out_reference) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!out_reference || body_a_handle == body_b_handle) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    World::BodySlot* body_a = get_body(world, body_a_handle); if (!body_a) return 0;
    World::BodySlot* body_b = get_body(world, body_b_handle); if (!body_b) return 0;
    if (body_a->actor->getNbShapes() != 1 || body_b->actor->getNbShapes() != 1) { set_error(PXW_UNSUPPORTED_FEATURE); return 0; }
    PxShape* shape_a = nullptr; PxShape* shape_b = nullptr;
    if (body_a->actor->getShapes(&shape_a, 1) != 1 || body_b->actor->getShapes(&shape_b, 1) != 1 || !shape_a || !shape_b) {
        set_error(PXW_INVALID_ARGUMENT); return 0;
    }
    PxGeometryHolder geometry_a(shape_a->getGeometry()), geometry_b(shape_b->getGeometry());
    const auto primitive = [](PxGeometryType::Enum type) {
        return type == PxGeometryType::eSPHERE || type == PxGeometryType::eBOX || type == PxGeometryType::eCAPSULE;
    };
    if (!primitive(geometry_a.getType()) || !primitive(geometry_b.getType())) { set_error(PXW_UNSUPPORTED_FEATURE); return 0; }
    pxw_penetration_reference_v1_t result{};
    result.struct_size = sizeof(result); result.schema_version = 1;
    result.body_a = body_a_handle; result.body_b = body_b_handle;
    PxVec3 direction(0.0f); PxF32 depth = 0.0f;
    const PxTransform pose_a = body_a->actor->getGlobalPose() * shape_a->getLocalPose();
    const PxTransform pose_b = body_b->actor->getGlobalPose() * shape_b->getLocalPose();
    if (PxGeometryQuery::computePenetration(direction, depth, geometry_a.any(), pose_a, geometry_b.any(), pose_b)) {
        if (!finite(direction.x) || !finite(direction.y) || !finite(direction.z) || !finite(depth) || depth < 0.0f) {
            set_error(PXW_INVALID_ARGUMENT); return 0;
        }
        result.flags |= PXW_PENETRATION_V1_OVERLAP;
        result.depenetration[0] = direction.x; result.depenetration[1] = direction.y; result.depenetration[2] = direction.z;
        result.penetration_depth = depth;
    }
    *out_reference = result;
    return 1;
}

namespace {
struct M19ContactCacheAllocator final : PxCacheAllocator {
    std::vector<PxU8> storage;
    PxU8* allocateCacheData(PxU32 byte_size) override {
        try { storage.resize(byte_size); } catch (...) { return nullptr; }
        return storage.empty() ? nullptr : storage.data();
    }
};

struct M19ContactRecorder final : immediate::PxContactRecorder {
    pxw_contact_point_v1_t* output;
    PxU32 capacity;
    PxU32 count = 0;
    M19ContactRecorder(pxw_contact_point_v1_t* points, PxU32 point_capacity) : output(points), capacity(point_capacity) {}
    bool recordContacts(const PxContactPoint* points, PxU32 point_count, PxU32) override {
        count = point_count;
        const PxU32 written = PxMin(point_count, capacity);
        for (PxU32 i = 0; i < written; ++i) {
            pxw_contact_point_v1_t& dst = output[i];
            const PxContactPoint& src = points[i];
            dst.point[0] = src.point.x; dst.point[1] = src.point.y; dst.point[2] = src.point.z;
            dst.normal[0] = src.normal.x; dst.normal[1] = src.normal.y; dst.normal[2] = src.normal.z;
            dst.separation = src.separation; dst.max_impulse = src.maxImpulse;
            dst.target_velocity[0] = src.targetVel.x; dst.target_velocity[1] = src.targetVel.y; dst.target_velocity[2] = src.targetVel.z;
            dst.static_friction = src.staticFriction; dst.dynamic_friction = src.dynamicFriction;
            dst.restitution = src.restitution; dst.damping = src.damping;
            dst.material_flags = src.materialFlags; dst.face_index = src.internalFaceIndex1;
        }
        return true;
    }
};
}

extern "C" PXW_WASM_EXPORT int32_t pxwGeneratePrimitiveContactsReference(pxw_world_t handle, pxw_body_t body_a_handle,
                                                                            pxw_body_t body_b_handle,
                                                                            pxw_contact_reference_v1_t* out_reference,
                                                                            pxw_contact_point_v1_t* out_points, int32_t capacity) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!out_reference || capacity < 0 || (!out_points && capacity != 0) || body_a_handle == body_b_handle) {
        set_error(PXW_INVALID_ARGUMENT); return 0;
    }
    World::BodySlot* body_a = get_body(world, body_a_handle); if (!body_a) return 0;
    World::BodySlot* body_b = get_body(world, body_b_handle); if (!body_b) return 0;
    if (body_a->actor->getNbShapes() != 1 || body_b->actor->getNbShapes() != 1) { set_error(PXW_UNSUPPORTED_FEATURE); return 0; }
    PxShape* shape_a = nullptr; PxShape* shape_b = nullptr;
    if (body_a->actor->getShapes(&shape_a, 1) != 1 || body_b->actor->getShapes(&shape_b, 1) != 1 || !shape_a || !shape_b) {
        set_error(PXW_INVALID_ARGUMENT); return 0;
    }
    PxGeometryHolder geometry_a(shape_a->getGeometry()), geometry_b(shape_b->getGeometry());
    const auto primitive = [](PxGeometryType::Enum type) {
        return type == PxGeometryType::eSPHERE || type == PxGeometryType::eBOX || type == PxGeometryType::eCAPSULE;
    };
    if (!primitive(geometry_a.getType()) || !primitive(geometry_b.getType())) { set_error(PXW_UNSUPPORTED_FEATURE); return 0; }
    const PxTransform poses[2] = { body_a->actor->getGlobalPose() * shape_a->getLocalPose(),
                                   body_b->actor->getGlobalPose() * shape_b->getLocalPose() };
    const PxGeometry* geometries_a[1] = { &geometry_a.any() };
    const PxGeometry* geometries_b[1] = { &geometry_b.any() };
    PxCache caches[1]; M19ContactCacheAllocator allocator;
    M19ContactRecorder recorder(out_points, PxU32(capacity));
    if (!immediate::PxGenerateContacts(geometries_a, geometries_b, poses, poses + 1, caches, 1, recorder,
                                       shape_a->getContactOffset() + shape_b->getContactOffset(), 0.04f,
                                       world->physics->getTolerancesScale().length, allocator)) {
        set_error(PXW_UNSUPPORTED_FEATURE); return 0;
    }
    pxw_contact_reference_v1_t result{};
    result.struct_size = sizeof(result); result.schema_version = 1;
    result.body_a = body_a_handle; result.body_b = body_b_handle;
    result.total_contact_count = recorder.count;
    result.written_contact_count = PxMin(recorder.count, PxU32(capacity));
    result.flags = PXW_CONTACT_REFERENCE_V1_GENERATED;
    if (result.written_contact_count < result.total_contact_count) result.flags |= PXW_CONTACT_REFERENCE_V1_TRUNCATED;
    *out_reference = result;
    return 1;
}

extern "C" int32_t pxwGetBroadphaseBoundsCount(pxw_world_t handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return -1;
    std::vector<pxw_broadphase_aabb_t> bounds;
    if (!collect_broadphase_bounds(world, &bounds)) return -1;
    if (bounds.size() > size_t(INT32_MAX)) { set_error(PXW_ALLOCATION_FAILED); return -1; }
    return int32_t(bounds.size());
}

extern "C" int32_t pxwGetBroadphaseBounds(pxw_world_t handle, pxw_broadphase_aabb_t* out_bounds, int32_t capacity) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return -1;
    if (capacity < 0 || (!out_bounds && capacity != 0)) { set_error(PXW_INVALID_ARGUMENT); return -1; }
    std::vector<pxw_broadphase_aabb_t> bounds;
    if (!collect_broadphase_bounds(world, &bounds)) return -1;
    if (bounds.size() > size_t(capacity)) { set_error(PXW_BUFFER_TOO_SMALL); return -1; }
    if (!bounds.empty()) std::memcpy(out_bounds, bounds.data(), bounds.size() * sizeof(pxw_broadphase_aabb_t));
    return int32_t(bounds.size());
}

extern "C" int32_t pxwGetBodyMode(pxw_world_t handle, pxw_body_t body_handle, int32_t* mode) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!mode) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    World::BodySlot* slot = get_body(world, body_handle); if (!slot) return 0;
    *mode = slot->mode;
    return 1;
}

PxTransform read_transform(const float* position, const float* quaternion) {
    return PxTransform(PxVec3(position[0], position[1], position[2]),
                       PxQuat(quaternion[0], quaternion[1], quaternion[2], quaternion[3]));
}

extern "C" int32_t pxwSetBodyTransform(pxw_world_t handle, pxw_body_t body_handle,
                                          const float* position, const float* quaternion, int32_t autowake) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!position || !quaternion) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    World::BodySlot* slot = get_body(world, body_handle); if (!slot) return 0;
    const PxTransform transform = read_transform(position, quaternion);
    if (!transform.isSane()) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    slot->actor->setGlobalPose(transform, autowake != 0);
    return 1;
}

extern "C" int32_t pxwGetBodyTransform(pxw_world_t handle, pxw_body_t body_handle,
                                         float* position, float* quaternion) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!position || !quaternion) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    World::BodySlot* slot = get_body(world, body_handle); if (!slot) return 0;
    const PxTransform pose = slot->actor->getGlobalPose();
    position[0] = pose.p.x; position[1] = pose.p.y; position[2] = pose.p.z;
    quaternion[0] = pose.q.x; quaternion[1] = pose.q.y; quaternion[2] = pose.q.z; quaternion[3] = pose.q.w;
    return 1;
}

extern "C" int32_t pxwGetBodyVelocity(pxw_world_t handle, pxw_body_t body_handle,
                                        float* linear, float* angular) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!linear || !angular) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    World::BodySlot* slot = get_body(world, body_handle); if (!slot) return 0;
    const PxRigidDynamic* body = get_dynamic_body(world, body_handle); if (!body) return 0;
    const PxVec3 linear_velocity = body->getLinearVelocity();
    const PxVec3 angular_velocity = body->getAngularVelocity();
    linear[0] = linear_velocity.x; linear[1] = linear_velocity.y; linear[2] = linear_velocity.z;
    angular[0] = angular_velocity.x; angular[1] = angular_velocity.y; angular[2] = angular_velocity.z;
    return 1;
}

extern "C" int32_t pxwSetBodyLinearVelocity(pxw_world_t handle, pxw_body_t body_handle, const float* linear, int32_t autowake) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!finite_vector(linear)) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxRigidDynamic* body = get_dynamic_body(world, body_handle); if (!body) return 0;
    body->setLinearVelocity(PxVec3(linear[0], linear[1], linear[2]), autowake != 0);
    return 1;
}

extern "C" int32_t pxwSetBodyAngularVelocity(pxw_world_t handle, pxw_body_t body_handle, const float* angular, int32_t autowake) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!finite_vector(angular)) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxRigidDynamic* body = get_dynamic_body(world, body_handle); if (!body) return 0;
    body->setAngularVelocity(PxVec3(angular[0], angular[1], angular[2]), autowake != 0);
    return 1;
}

extern "C" int32_t pxwSetBodyMass(pxw_world_t handle, pxw_body_t body_handle, float mass) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!finite(mass) || mass <= 0) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxRigidDynamic* body = get_dynamic_body(world, body_handle); if (!body) return 0; body->setMass(mass); return 1;
}
extern "C" int32_t pxwGetBodyMass(pxw_world_t handle, pxw_body_t body_handle, float* out_mass) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!out_mass) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxRigidDynamic* body = get_dynamic_body(world, body_handle); if (!body) return 0; *out_mass = body->getMass(); return 1;
}
extern "C" int32_t pxwSetBodyDamping(pxw_world_t handle, pxw_body_t body_handle, float linear, float angular) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!finite(linear) || !finite(angular) || linear < 0 || angular < 0) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxRigidDynamic* body = get_dynamic_body(world, body_handle); if (!body) return 0; body->setLinearDamping(linear); body->setAngularDamping(angular); return 1;
}
extern "C" int32_t pxwSetBodyGravityScale(pxw_world_t handle, pxw_body_t body_handle, float scale) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!finite(scale)) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxRigidDynamic* body = get_dynamic_body(world, body_handle); if (!body) return 0; World::BodySlot* slot = get_body(world, body_handle); slot->gravity_scale = scale; body->setActorFlag(PxActorFlag::eDISABLE_GRAVITY, scale != 1.0f); return 1;
}
extern "C" int32_t pxwGetBodyGravityScale(pxw_world_t handle, pxw_body_t body_handle, float* out_scale) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!out_scale) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxRigidDynamic* body = get_dynamic_body(world, body_handle); if (!body) return 0; World::BodySlot* slot = get_body(world, body_handle); *out_scale = slot->gravity_scale; return 1;
}
extern "C" int32_t pxwSetBodyMaxVelocity(pxw_world_t handle, pxw_body_t body_handle, float linear, float angular) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!finite(linear) || !finite(angular) || linear < 0 || angular < 0) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxRigidDynamic* body = get_dynamic_body(world, body_handle); if (!body) return 0; body->setMaxLinearVelocity(linear); body->setMaxAngularVelocity(angular); return 1;
}

int32_t add_dynamic_vector(pxw_world_t handle, pxw_body_t body_handle, const float* value, int32_t autowake, PxForceMode::Enum mode, bool torque) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!finite_vector(value)) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxRigidDynamic* body = get_dynamic_body(world, body_handle); if (!body) return 0;
    const PxVec3 vector(value[0], value[1], value[2]);
    if (torque) body->addTorque(vector, mode, autowake != 0);
    else body->addForce(vector, mode, autowake != 0);
    return 1;
}

extern "C" int32_t pxwAddBodyForce(pxw_world_t handle, pxw_body_t body_handle, const float* force, int32_t autowake) {
    return add_dynamic_vector(handle, body_handle, force, autowake, PxForceMode::eFORCE, false);
}

extern "C" int32_t pxwAddBodyImpulse(pxw_world_t handle, pxw_body_t body_handle, const float* impulse, int32_t autowake) {
    return add_dynamic_vector(handle, body_handle, impulse, autowake, PxForceMode::eIMPULSE, false);
}

extern "C" int32_t pxwAddBodyTorque(pxw_world_t handle, pxw_body_t body_handle, const float* torque, int32_t autowake) {
    return add_dynamic_vector(handle, body_handle, torque, autowake, PxForceMode::eFORCE, true);
}

extern "C" int32_t pxwSetKinematicTarget(pxw_world_t handle, pxw_body_t body_handle,
                                            const float* position, const float* quaternion) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!position || !quaternion) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    World::BodySlot* slot = get_body(world, body_handle); if (!slot) return 0;
    if (slot->mode != PXW_BODY_KINEMATIC) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    const PxTransform target = read_transform(position, quaternion);
    if (!target.isSane()) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    slot->actor->is<PxRigidDynamic>()->setKinematicTarget(target);
    return 1;
}

extern "C" int32_t pxwSleepBody(pxw_world_t handle, pxw_body_t body_handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    PxRigidDynamic* body = get_dynamic_body(world, body_handle); if (!body) return 0;
    body->putToSleep(); return 1;
}

extern "C" int32_t pxwWakeBody(pxw_world_t handle, pxw_body_t body_handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    PxRigidDynamic* body = get_dynamic_body(world, body_handle); if (!body) return 0;
    body->wakeUp(); return 1;
}

extern "C" int32_t pxwIsBodySleeping(pxw_world_t handle, pxw_body_t body_handle, int32_t* sleeping) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!sleeping) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxRigidDynamic* body = get_dynamic_body(world, body_handle); if (!body) return 0;
    *sleeping = body->isSleeping() ? 1 : 0;
    return 1;
}

extern "C" int32_t pxwRaycast(pxw_world_t handle, const float* origin, const float* direction, float max_distance, pxw_query_hit_t* out_hit) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!out_hit) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxVec3 query_origin, query_direction;
    if (!read_query_direction(origin, direction, max_distance, &query_origin, &query_direction)) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    clear_query_hit(out_hit); PxRaycastBuffer hit;
    if (!world->scene->raycast(query_origin, query_direction, max_distance, hit)) return 1;
    write_query_hit(world, hit.block, out_hit); return 1;
}

extern "C" int32_t pxwRaycastBatch(pxw_world_t handle, const float* origins, const float* directions,
                                      float max_distance, int32_t count, pxw_query_hit_t* out_hits) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (count < 0 || (count > 0 && (!origins || !directions || !out_hits)) || !finite(max_distance) || max_distance <= 0) {
        set_error(PXW_INVALID_ARGUMENT); return 0;
    }
    for (int32_t i = 0; i < count; ++i) {
        PxVec3 origin, direction;
        if (!read_query_direction(origins + i * 3, directions + i * 3, max_distance, &origin, &direction)) { set_error(PXW_INVALID_ARGUMENT); return 0; }
        clear_query_hit(&out_hits[i]); PxRaycastBuffer hit;
        if (world->scene->raycast(origin, direction, max_distance, hit) && hit.hasBlock) write_query_hit(world, hit.block, &out_hits[i]);
    }
    return 1;
}

extern "C" int32_t pxwSweepSphere(pxw_world_t handle, float radius, const float* origin, const float* direction,
                                      float max_distance, pxw_query_hit_t* out_hit) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!out_hit || !finite(radius) || radius <= 0) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxVec3 query_origin, query_direction;
    if (!read_query_direction(origin, direction, max_distance, &query_origin, &query_direction)) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    clear_query_hit(out_hit); PxSweepBuffer hit;
    if (!world->scene->sweep(PxSphereGeometry(radius), PxTransform(query_origin), query_direction, max_distance, hit)) return 1;
    out_hit->hit = 1; out_hit->body = hit.block.actor ? find_body_handle(world, hit.block.actor) : 0; out_hit->distance = hit.block.distance;
    out_hit->position[0] = hit.block.position.x; out_hit->position[1] = hit.block.position.y; out_hit->position[2] = hit.block.position.z;
    out_hit->normal[0] = hit.block.normal.x; out_hit->normal[1] = hit.block.normal.y; out_hit->normal[2] = hit.block.normal.z; return 1;
}

extern "C" int32_t pxwOverlapSphere(pxw_world_t handle, float radius, const float* center, pxw_query_hit_t* out_hit) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!out_hit || !finite(radius) || radius <= 0 || !finite_vector(center)) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    clear_query_hit(out_hit); PxOverlapBuffer hit;
    if (!world->scene->overlap(PxSphereGeometry(radius), PxTransform(PxVec3(center[0], center[1], center[2])), hit)) return 1;
    out_hit->hit = 1; out_hit->body = hit.block.actor ? find_body_handle(world, hit.block.actor) : 0; return 1;
}

extern "C" pxw_body_t pxwCreateTriangleMesh(pxw_world_t handle, const float* vertices, int32_t vertex_count,
                                               const uint32_t* indices, int32_t triangle_count) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!vertices || !indices || vertex_count < 3 || triangle_count < 1 || vertex_count > 100000 || triangle_count > 100000 ||
        !world->physics) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    for (int32_t i = 0; i < vertex_count * 3; ++i) if (!finite(vertices[i])) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    for (int32_t i = 0; i < triangle_count * 3; ++i) if (indices[i] >= uint32_t(vertex_count)) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxTriangleMeshDesc desc;
    desc.points.count = vertex_count; desc.points.stride = sizeof(float) * 3; desc.points.data = vertices;
    desc.triangles.count = triangle_count; desc.triangles.stride = sizeof(uint32_t) * 3; desc.triangles.data = indices;
    PxTriangleMesh* mesh = PxCreateTriangleMesh(*world->cooking_params, desc, world->physics->getPhysicsInsertionCallback());
    if (!mesh) { set_error(PXW_ALLOCATION_FAILED); return 0; }
    PxTriangleMeshGeometry geometry(mesh, PxMeshScale(), PxMeshGeometryFlags(PxMeshGeometryFlag::eDOUBLE_SIDED));
    PxRigidStatic* actor = PxCreateStatic(*world->physics, PxTransform(PxIdentity), geometry, *world->material);
    mesh->release();
    if (!actor) { set_error(PXW_ALLOCATION_FAILED); return 0; }
    world->scene->addActor(*actor); return store_body(world, actor, PXW_BODY_STATIC);
}

  extern "C" pxw_body_t pxwCreateConvexMesh(pxw_world_t handle, const float* vertices, int32_t vertex_count) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    if (!vertices || vertex_count < 4 || vertex_count > 100000 || !world->physics) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    for (int32_t i = 0; i < vertex_count * 3; ++i) if (!finite(vertices[i])) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxConvexMeshDesc desc; desc.points.count = vertex_count; desc.points.stride = sizeof(float) * 3; desc.points.data = vertices; desc.flags = PxConvexFlag::eCOMPUTE_CONVEX;
    PxConvexMesh* mesh = PxCreateConvexMesh(*world->cooking_params, desc, world->physics->getPhysicsInsertionCallback());
    if (!mesh) { set_error(PXW_ALLOCATION_FAILED); return 0; }
    PxRigidStatic* actor = PxCreateStatic(*world->physics, PxTransform(PxIdentity), PxConvexMeshGeometry(mesh), *world->material);
    mesh->release();
    if (!actor) { set_error(PXW_ALLOCATION_FAILED); return 0; }
      world->scene->addActor(*actor); return store_body(world, actor, PXW_BODY_STATIC);
  }

extern "C" pxw_body_t pxwCreateDynamicConvexMesh(pxw_world_t handle, const float* vertices, int32_t vertex_count, float density) {
      set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
      if (!vertices || vertex_count < 4 || vertex_count > 100000 || !finite(density) || density <= 0.0f || !world->physics) {
        set_error(PXW_INVALID_ARGUMENT); return 0;
      }
      for (int32_t i = 0; i < vertex_count * 3; ++i) if (!finite(vertices[i])) { set_error(PXW_INVALID_ARGUMENT); return 0; }
      PxConvexMeshDesc desc; desc.points.count = vertex_count; desc.points.stride = sizeof(float) * 3; desc.points.data = vertices; desc.flags = PxConvexFlag::eCOMPUTE_CONVEX;
      PxConvexMesh* mesh = PxCreateConvexMesh(*world->cooking_params, desc, world->physics->getPhysicsInsertionCallback());
      if (!mesh) { set_error(PXW_ALLOCATION_FAILED); return 0; }
      PxRigidDynamic* actor = PxCreateDynamic(*world->physics, PxTransform(PxIdentity), PxConvexMeshGeometry(mesh), *world->material, density);
      mesh->release();
      if (!actor) { set_error(PXW_ALLOCATION_FAILED); return 0; }
      world->scene->addActor(*actor); return store_body(world, actor, PXW_BODY_DYNAMIC);
  }

extern "C" int32_t pxwDestroyWorld(pxw_world_t handle) {
    set_error(PXW_OK); if (!get_world(handle)) return 0;
    size_t index = 0; PxU16 generation = 0; split_handle(handle, &index, &generation);
    g_worlds[index].world.reset();
    advance_generation(&g_worlds[index].generation);
    return 1;
}

extern "C" PXW_WASM_EXPORT pxw_body_t pxwCreateCompound(pxw_world_t handle, int32_t requested_mode,
    const float* position, const float* rotation, const pxw_compound_shape_desc_t* descriptors,
    int32_t shape_count, float density) {
    set_error(PXW_OK); World* world = get_world(handle);
    if (!world || !position || !rotation || !descriptors || shape_count < 1 || shape_count > 256 ||
        !valid_mode_and_pose(requested_mode, position[0], position[1], position[2], density)) {
        if (world) set_error(PXW_INVALID_ARGUMENT); return 0;
    }
    for (int i = 0; i < 4; ++i) if (!finite(rotation[i])) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    const PxQuat actorRotation(rotation[0], rotation[1], rotation[2], rotation[3]);
    const PxReal actorNorm2 = actorRotation.magnitudeSquared();
    if (!finite(actorNorm2) || actorNorm2 <= 1.0e-12f) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    for (int32_t i = 0; i < shape_count; ++i) {
        const pxw_compound_shape_desc_t& d = descriptors[i];
        if (d.geometry < PXW_COMPOUND_BOX || d.geometry > PXW_COMPOUND_CAPSULE) { set_error(PXW_INVALID_ARGUMENT); return 0; }
        for (int j = 0; j < 3; ++j) if (!finite(d.dimensions[j]) || !finite(d.position[j])) { set_error(PXW_INVALID_ARGUMENT); return 0; }
        for (int j = 0; j < 4; ++j) if (!finite(d.rotation_xyzw[j])) { set_error(PXW_INVALID_ARGUMENT); return 0; }
        if ((d.geometry == PXW_COMPOUND_BOX && (d.dimensions[0] <= 0 || d.dimensions[1] <= 0 || d.dimensions[2] <= 0)) ||
            (d.geometry == PXW_COMPOUND_SPHERE && d.dimensions[0] <= 0) ||
            (d.geometry == PXW_COMPOUND_CAPSULE && (d.dimensions[0] <= 0 || d.dimensions[1] < 0))) {
            set_error(PXW_INVALID_ARGUMENT); return 0;
        }
        const PxQuat localRotation(d.rotation_xyzw[0], d.rotation_xyzw[1], d.rotation_xyzw[2], d.rotation_xyzw[3]);
        const PxReal localNorm2 = localRotation.magnitudeSquared();
        if (!finite(localNorm2) || localNorm2 <= 1.0e-12f) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    }
    PxTransform actorPose(PxVec3(position[0], position[1], position[2]), actorRotation.getNormalized());
    PxRigidActor* actor = requested_mode == PXW_BODY_STATIC
        ? static_cast<PxRigidActor*>(world->physics->createRigidStatic(actorPose))
        : static_cast<PxRigidActor*>(world->physics->createRigidDynamic(actorPose));
    if (!actor) { set_error(PXW_ALLOCATION_FAILED); return 0; }
    for (int32_t i = 0; i < shape_count; ++i) {
        const pxw_compound_shape_desc_t& d = descriptors[i];
        const PxQuat q = PxQuat(d.rotation_xyzw[0], d.rotation_xyzw[1], d.rotation_xyzw[2], d.rotation_xyzw[3]).getNormalized();
        const PxTransform local(PxVec3(d.position[0], d.position[1], d.position[2]), q);
        PxGeometryHolder geometry;
        if (d.geometry == PXW_COMPOUND_BOX) geometry.storeAny(PxBoxGeometry(d.dimensions[0], d.dimensions[1], d.dimensions[2]));
        else if (d.geometry == PXW_COMPOUND_SPHERE) geometry.storeAny(PxSphereGeometry(d.dimensions[0]));
        else geometry.storeAny(PxCapsuleGeometry(d.dimensions[0], d.dimensions[1]));
        PxShape* shape = PxRigidActorExt::createExclusiveShape(*actor, geometry.any(), *world->material);
        if (!shape) {
            actor->release(); set_error(PXW_ALLOCATION_FAILED); return 0;
        }
        shape->setLocalPose(local);
    }
    if (requested_mode != PXW_BODY_STATIC) {
        PxRigidDynamic* dynamic = actor->is<PxRigidDynamic>();
        if (!dynamic || !PxRigidBodyExt::updateMassAndInertia(*dynamic, density)) { actor->release(); set_error(PXW_INVALID_ARGUMENT); return 0; }
        if (requested_mode == PXW_BODY_KINEMATIC) dynamic->setRigidBodyFlag(PxRigidBodyFlag::eKINEMATIC, true);
    }
    world->scene->addActor(*actor);
    return store_body(world, actor, pxw_body_mode_t(requested_mode));
}

extern "C" pxw_controller_t pxwCreateCapsuleController(pxw_world_t handle, float x, float y, float z, float radius, float height) {
    set_error(PXW_OK); World* world = get_world(handle);
    if (!world || !world->controller_manager || !finite(x) || !finite(y) || !finite(z) || !finite(radius) || !finite(height) || radius <= 0 || height <= 0) { if (world) set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxCapsuleControllerDesc desc; desc.position = PxExtendedVec3(x, y, z); desc.radius = radius; desc.height = height; desc.material = world->material; desc.stepOffset = 0.3f;
    if (!desc.isValid()) { set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxController* controller = world->controller_manager->createController(desc);
    if (!controller) { set_error(PXW_ALLOCATION_FAILED); return 0; }
    return store_controller(world, controller);
}

extern "C" int32_t pxwMoveController(pxw_world_t handle, pxw_controller_t controller_handle, float dx, float dy, float dz, float dt) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    World::ControllerSlot* slot = get_controller(world, controller_handle);
    if (!slot || !finite(dx) || !finite(dy) || !finite(dz) || !finite(dt) || dt <= 0) { if (slot) set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxControllerFilters filters; slot->controller->move(PxVec3(dx, dy, dz), 0.001f, dt, filters); return 1;
}

extern "C" int32_t pxwGetControllerPosition(pxw_world_t handle, pxw_controller_t controller_handle, float* out_position_xyz) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world || !out_position_xyz) { if (world) set_error(PXW_INVALID_ARGUMENT); return 0; }
    World::ControllerSlot* slot = get_controller(world, controller_handle); if (!slot) return 0;
    const PxExtendedVec3& p = slot->controller->getPosition(); out_position_xyz[0] = float(p.x); out_position_xyz[1] = float(p.y); out_position_xyz[2] = float(p.z); return 1;
}

extern "C" int32_t pxwDestroyController(pxw_world_t handle, pxw_controller_t controller_handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    World::ControllerSlot* slot = get_controller(world, controller_handle); if (!slot) return 0;
    slot->controller->release(); slot->controller = nullptr; advance_generation(&slot->generation); return 1;
}

extern "C" pxw_articulation_t pxwCreateTwoLinkArticulation(pxw_world_t handle, float x, float y, float z) {
    set_error(PXW_OK); World* world = get_world(handle);
    if (!world || !world->physics || !finite(x) || !finite(y) || !finite(z)) { if (world) set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxArticulationReducedCoordinate* articulation = world->physics->createArticulationReducedCoordinate();
    if (!articulation) { set_error(PXW_ALLOCATION_FAILED); return 0; }
    articulation->setArticulationFlag(PxArticulationFlag::eFIX_BASE, true);
    PxArticulationLink* root = articulation->createLink(nullptr, PxTransform(PxVec3(x, y, z)));
    PxArticulationLink* child = root ? articulation->createLink(root, PxTransform(PxVec3(x, y - 1.0f, z))) : nullptr;
    if (!root || !child) { articulation->release(); set_error(PXW_ALLOCATION_FAILED); return 0; }
    PxShape* root_shape = PxRigidActorExt::createExclusiveShape(*root, PxBoxGeometry(0.25f, 0.25f, 0.25f), *world->material);
    PxShape* child_shape = PxRigidActorExt::createExclusiveShape(*child, PxBoxGeometry(0.2f, 0.5f, 0.2f), *world->material);
    if (!root_shape || !child_shape) { articulation->release(); set_error(PXW_ALLOCATION_FAILED); return 0; }
    PxArticulationJointReducedCoordinate* joint = child->getInboundJoint();
    joint->setJointType(PxArticulationJointType::eREVOLUTE);
    joint->setMotion(PxArticulationAxis::eTWIST, PxArticulationMotion::eFREE);
    joint->setDriveParams(PxArticulationAxis::eTWIST, PxArticulationDrive(100.0f, 10.0f, 1000.0f, PxArticulationDriveType::eFORCE));
    world->scene->addArticulation(*articulation);
    std::vector<PxArticulationLink*> links{root, child};
    return store_articulation(world, articulation, std::move(links));
}

extern "C" int32_t pxwGetArticulationLinkPose(pxw_world_t handle, pxw_articulation_t articulation_handle,
                                               int32_t link_index, float* out_position_xyz, float* out_quaternion_xyzw) {
    set_error(PXW_OK); World* world = get_world(handle);
    if (!world || !out_position_xyz || !out_quaternion_xyzw || link_index < 0) { if (world) set_error(PXW_INVALID_ARGUMENT); return 0; }
    World::ArticulationSlot* slot = get_articulation(world, articulation_handle);
    if (!slot || size_t(link_index) >= slot->links.size()) { if (slot) set_error(PXW_INVALID_ARGUMENT); return 0; }
    const PxTransform pose = slot->links[size_t(link_index)]->getGlobalPose();
    out_position_xyz[0] = pose.p.x; out_position_xyz[1] = pose.p.y; out_position_xyz[2] = pose.p.z;
    out_quaternion_xyzw[0] = pose.q.x; out_quaternion_xyzw[1] = pose.q.y; out_quaternion_xyzw[2] = pose.q.z; out_quaternion_xyzw[3] = pose.q.w;
    return 1;
}

extern "C" int32_t pxwSetArticulationDriveVelocity(pxw_world_t handle, pxw_articulation_t articulation_handle, float velocity) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world || !finite(velocity)) { if (world) set_error(PXW_INVALID_ARGUMENT); return 0; }
    World::ArticulationSlot* slot = get_articulation(world, articulation_handle);
    if (!slot || slot->links.size() < 2) return 0;
    PxArticulationJointReducedCoordinate* joint = slot->links[1]->getInboundJoint();
    if (!joint) { set_error(PXW_INVALID_HANDLE); return 0; }
    joint->setDriveVelocity(PxArticulationAxis::eTWIST, velocity); return 1;
}

extern "C" int32_t pxwDestroyArticulation(pxw_world_t handle, pxw_articulation_t articulation_handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0;
    World::ArticulationSlot* slot = get_articulation(world, articulation_handle); if (!slot) return 0;
    slot->articulation->release(); slot->articulation = nullptr; slot->links.clear(); advance_generation(&slot->generation); return 1;
}
extern "C" pxw_vehicle_t pxwCreateVehicle(pxw_world_t handle, float x, float y, float z) {
    set_error(PXW_OK); World* world = get_world(handle);
    if (!world || !world->physics || !finite(x) || !finite(y) || !finite(z)) { if (world) set_error(PXW_INVALID_ARGUMENT); return 0; }
    PxRigidDynamic* actor = PxCreateDynamic(*world->physics, PxTransform(PxVec3(x, y, z)), PxBoxGeometry(1.0f, 0.4f, 0.6f), *world->material, 100.0f);
    if (!actor) { set_error(PXW_ALLOCATION_FAILED); return 0; }
    world->scene->addActor(*actor); return store_vehicle(world, actor);
}
extern "C" int32_t pxwSetVehicleThrottle(pxw_world_t handle, pxw_vehicle_t vehicle_handle, float throttle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world || !finite(throttle)) { if (world) set_error(PXW_INVALID_ARGUMENT); return 0; }
    World::VehicleSlot* slot = get_vehicle(world, vehicle_handle); if (!slot) return 0;
    slot->actor->addForce(PxVec3(throttle * 500.0f, 0, 0), PxForceMode::eFORCE); return 1;
}
extern "C" int32_t pxwGetVehiclePose(pxw_world_t handle, pxw_vehicle_t vehicle_handle, float* out_position_xyz, float* out_quaternion_xyzw) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world || !out_position_xyz || !out_quaternion_xyzw) { if (world) set_error(PXW_INVALID_ARGUMENT); return 0; }
    World::VehicleSlot* slot = get_vehicle(world, vehicle_handle); if (!slot) return 0; const PxTransform pose = slot->actor->getGlobalPose();
    out_position_xyz[0] = pose.p.x; out_position_xyz[1] = pose.p.y; out_position_xyz[2] = pose.p.z; out_quaternion_xyzw[0] = pose.q.x; out_quaternion_xyzw[1] = pose.q.y; out_quaternion_xyzw[2] = pose.q.z; out_quaternion_xyzw[3] = pose.q.w; return 1;
}
extern "C" int32_t pxwDestroyVehicle(pxw_world_t handle, pxw_vehicle_t vehicle_handle) {
    set_error(PXW_OK); World* world = get_world(handle); if (!world) return 0; World::VehicleSlot* slot = get_vehicle(world, vehicle_handle); if (!slot) return 0;
    slot->actor->release(); slot->actor = nullptr; advance_generation(&slot->generation); return 1;
}
extern "C" int32_t pxwGetLastError(void) { return g_last_error; }
