#pragma once

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef uint32_t pxw_world_t;
typedef uint32_t pxw_body_t;
typedef uint32_t pxw_material_t;
typedef uint32_t pxw_joint_t;
typedef uint32_t pxw_controller_t;
typedef uint32_t pxw_articulation_t;
typedef uint32_t pxw_vehicle_t;

enum pxw_backend_capability_t {
    PXW_BACKEND_CPU = 1u << 0,
    PXW_BACKEND_CUDA = 1u << 1,
    PXW_BACKEND_WEBGPU = 1u << 2
};

// Flow shader execution is reported separately from the physics backend. The
// scalar C ABI currently has no generated native CPU callbacks and does not
// link a GPU Flow backend.
enum pxw_flow_capability_t {
    PXW_FLOW_NONE = 0u,
    PXW_FLOW_NATIVE_CPU_SHADERS = 1u << 0,
    PXW_FLOW_NATIVE_GPU_SHADERS = 1u << 1
};

typedef struct pxw_query_hit_t {
    int32_t hit;
    pxw_body_t body;
    float position[3];
    float normal[3];
    float distance;
} pxw_query_hit_t;

/* Compound primitive descriptor (44-byte ABI). `dimensions` means half
 * extents for BOX, radius in x for SPHERE, and radius/half-height in x/y for
 * CAPSULE. Pose is local to the single rigid actor; quaternion is xyzw. */
typedef struct pxw_compound_shape_desc_t {
  int32_t geometry;
  float dimensions[3];
  float position[3];
  float rotation_xyzw[4];
} pxw_compound_shape_desc_t;
enum { PXW_COMPOUND_BOX = 0, PXW_COMPOUND_SPHERE = 1, PXW_COMPOUND_CAPSULE = 2 };
// World-space actor AABB snapshot for internal/diagnostic broadphase backends.
// ABI layout is exactly 32 bytes: two uint32 values followed by six float32
// values. IDs are generation-checked pxw_body_t handles, stable until the
// actor is destroyed; flags bit 0 is set for dynamic/kinematic actors.
typedef struct pxw_broadphase_aabb_t {
    uint32_t object_id;
    uint32_t flags;
    float min_x, min_y, min_z;
    float max_x, max_y, max_z;
} pxw_broadphase_aabb_t;
// Versioned per-shape input snapshot for backend narrowphase experiments.
// Version 1 emits one row per shape on pxw-owned bodies only. In this ABI,
// shape_id equals body_id because supported public body constructors create
// exactly one shape per actor; rows for multi-shape actors fail explicitly.
// geometry[4] encodes box half extents, sphere radius, or capsule
// (radius, half-height); unsupported kinds retain geometry_type and set no
// PXW_SHAPE_SNAPSHOT_GEOMETRY_SUPPORTED flag. No PhysX pointers escape.
// material_id uses 0 for the world-owned default, UINT32_MAX when the
// PxMaterial outlives its destroyed public handle, and a pxw_material_t otherwise.
typedef struct pxw_shape_snapshot_v1_t {
    uint32_t struct_size;
    uint32_t schema_version;
    uint32_t body_id;
    uint32_t shape_id;
    uint32_t geometry_type;
    uint32_t flags;
    uint32_t material_id; // 0 means the world-owned default material.
    uint32_t material_count;
    uint32_t simulation_filter[4];
    uint32_t query_filter[4];
    float contact_offset;
    float rest_offset;
    float static_friction;
    float dynamic_friction;
    float restitution;
    float actor_position[3];
    float actor_rotation_xyzw[4];
    float local_position[3];
    float local_rotation_xyzw[4];
    float geometry[4];
} pxw_shape_snapshot_v1_t;
// V2 retains the exact V1 prefix/layout and appends the PhysX filter-object
// actor classification. `schema_version` in this record is 2.
typedef struct pxw_shape_snapshot_v2_t {
    uint32_t struct_size, schema_version, body_id, shape_id, geometry_type, flags;
    uint32_t material_id, material_count;
    uint32_t simulation_filter[4];
    uint32_t query_filter[4];
    float contact_offset, rest_offset, static_friction, dynamic_friction, restitution;
    float actor_position[3], actor_rotation_xyzw[4];
    float local_position[3], local_rotation_xyzw[4];
    float geometry[4];
    uint32_t actor_type;
} pxw_shape_snapshot_v2_t;

// Exact portable snapshot of the process-global PhysX default-filter state
// plus pair modes captured from this world’s PxScene. Group rows are bitsets:
// bit N in collision_group_rows[G] equals PxGetGroupCollisionFlag(G, N).
typedef struct pxw_filter_state_snapshot_v1_t {
    uint32_t struct_size, schema_version, filter_shader_kind;
    uint32_t collision_group_rows[32];
    uint32_t filter_ops[3];
    uint32_t filter_bool;
    uint32_t filter_constants[2][4]; // raw PxGroupsMask 16-bit lanes widened to uint32
    uint32_t kinematic_kinematic_mode;
    uint32_t static_kinematic_mode;
} pxw_filter_state_snapshot_v1_t;

typedef struct pxw_filter_reference_v1_t {
    uint32_t struct_size, schema_version, classification, pair_flags, filter_flags;
} pxw_filter_reference_v1_t;
// CPU reference output for the first geometry-only M19 slice (sphere/sphere).
// `depenetration` and `penetration_depth` follow PxGeometryQuery::computePenetration
// and are populated only when PXW_PENETRATION_V1_OVERLAP is set.
typedef struct pxw_penetration_reference_v1_t {
    uint32_t struct_size;
    uint32_t schema_version;
    uint32_t body_a;
    uint32_t body_b;
    uint32_t flags;
    float depenetration[3];
    float penetration_depth;
} pxw_penetration_reference_v1_t;
#define PXW_PENETRATION_V1_OVERLAP (1u << 0)
// Contact-point output from PhysX immediate-mode PxGenerateContacts. Version 1
// exposes world point/normal, separation and per-point response metadata.
typedef struct pxw_contact_point_v1_t {
    float point[3];
    float normal[3];
    float separation;
    float max_impulse;
    float target_velocity[3];
    float static_friction;
    float dynamic_friction;
    float restitution;
    float damping;
    uint32_t material_flags;
    uint32_t face_index;
} pxw_contact_point_v1_t;
typedef struct pxw_contact_reference_v1_t {
    uint32_t struct_size, schema_version, body_a, body_b;
    uint32_t total_contact_count, written_contact_count, flags;
} pxw_contact_reference_v1_t;
#define PXW_CONTACT_REFERENCE_V1_TRUNCATED (1u << 0)
#define PXW_CONTACT_REFERENCE_V1_GENERATED (1u << 1)
enum pxw_shape_geometry_t {
    PXW_SHAPE_GEOMETRY_UNSUPPORTED = 0,
    PXW_SHAPE_GEOMETRY_SPHERE = 1,
    PXW_SHAPE_GEOMETRY_CAPSULE = 2,
    PXW_SHAPE_GEOMETRY_BOX = 3,
    PXW_SHAPE_GEOMETRY_PLANE = 4,
    PXW_SHAPE_GEOMETRY_CONVEX_MESH = 5,
    PXW_SHAPE_GEOMETRY_TRIANGLE_MESH = 6,
    PXW_SHAPE_GEOMETRY_HEIGHTFIELD = 7,
    PXW_SHAPE_GEOMETRY_OTHER = 255
};
#define PXW_SHAPE_MATERIAL_DEFAULT 0u
#define PXW_SHAPE_MATERIAL_UNTRACKED UINT32_MAX
enum pxw_shape_snapshot_flags_t {
    PXW_SHAPE_SNAPSHOT_SIMULATION = 1u << 0,
    PXW_SHAPE_SNAPSHOT_TRIGGER = 1u << 1,
    PXW_SHAPE_SNAPSHOT_QUERY = 1u << 2,
    PXW_SHAPE_SNAPSHOT_VISUALIZATION = 1u << 3,
    PXW_SHAPE_SNAPSHOT_DYNAMIC = 1u << 4,
    PXW_SHAPE_SNAPSHOT_KINEMATIC = 1u << 5,
    PXW_SHAPE_SNAPSHOT_GEOMETRY_SUPPORTED = 1u << 6
};
enum pxw_shape_actor_type_t { PXW_SHAPE_ACTOR_STATIC = 1, PXW_SHAPE_ACTOR_DYNAMIC = 2 };
enum pxw_filter_shader_kind_t { PXW_FILTER_SHADER_DEFAULT_WITH_CCD = 1 };
enum pxw_filter_classification_t { PXW_FILTERED_OUT = 0, PXW_CONTACT_PAIR = 1, PXW_TRIGGER_PAIR = 2 };
enum pxw_filter_operation_t {
    PXW_FILTER_OP_AND = 0, PXW_FILTER_OP_OR = 1, PXW_FILTER_OP_XOR = 2,
    PXW_FILTER_OP_NAND = 3, PXW_FILTER_OP_NOR = 4, PXW_FILTER_OP_NXOR = 5,
    PXW_FILTER_OP_SWAP_AND = 6
};
typedef struct pxw_body_state_t { pxw_body_t body; float position[3]; float rotation[4]; float linear_velocity[3]; float angular_velocity[3]; } pxw_body_state_t;

enum pxw_error_t {
    PXW_OK = 0,
    PXW_INVALID_ARGUMENT = 1,
    PXW_INVALID_HANDLE = 2,
    PXW_INITIALIZATION_FAILED = 3,
    PXW_ALLOCATION_FAILED = 4,
    PXW_BUFFER_TOO_SMALL = 5,
    PXW_UNSUPPORTED_FEATURE = 6
};

enum pxw_body_mode_t {
    PXW_BODY_STATIC = 0,
    PXW_BODY_DYNAMIC = 1,
    PXW_BODY_KINEMATIC = 2
};

enum pxw_world_backend_t {
    PXW_WORLD_BACKEND_CPU = 0,
    PXW_WORLD_BACKEND_CUDA = 1
};

pxw_world_t pxwCreateWorld(float gravity_x, float gravity_y, float gravity_z);
pxw_world_t pxwCreateWorldWithWorkers(float gravity_x, float gravity_y, float gravity_z, uint32_t worker_count);
pxw_world_t pxwCreateWorldWithBackend(float gravity_x, float gravity_y, float gravity_z, uint32_t backend);
pxw_world_t pxwCreateWorldWithBackendAndWorkers(float gravity_x, float gravity_y, float gravity_z,
                                                uint32_t worker_count, uint32_t backend);
uint32_t pxwGetWasmWorkerCapacity(void);
uint32_t pxwGetBackendCapabilities(void);
uint32_t pxwGetFlowCapabilities(void);
pxw_material_t pxwCreateMaterial(pxw_world_t world, float static_friction, float dynamic_friction, float restitution);
int32_t pxwDestroyMaterial(pxw_world_t world, pxw_material_t material);
int32_t pxwSetBodyMaterial(pxw_world_t world, pxw_body_t body, pxw_material_t material);
int32_t pxwSetBodyFilter(pxw_world_t world, pxw_body_t body, uint32_t group, uint32_t mask);
int32_t pxwSetBodySimulationFilterDataRaw(pxw_world_t world, pxw_body_t body,
                                          uint32_t word0, uint32_t word1, uint32_t word2, uint32_t word3);
int32_t pxwSetGroupCollisionFlag(uint32_t group_a, uint32_t group_b, int32_t enabled);
int32_t pxwSetDefaultFilterMaskPolicy(uint32_t op0, uint32_t op1, uint32_t op2, uint32_t filter_bool,
                                      const uint32_t* constants0, const uint32_t* constants1);
int32_t pxwSetBodyTrigger(pxw_world_t world, pxw_body_t body, int32_t enabled);
int32_t pxwSetBodyCCD(pxw_world_t world, pxw_body_t body, int32_t enabled);
int32_t pxwGetBodyCCD(pxw_world_t world, pxw_body_t body);
int32_t pxwGetSceneCCD(pxw_world_t world);
pxw_joint_t pxwCreateFixedJoint(pxw_world_t world, pxw_body_t first, pxw_body_t second);
pxw_joint_t pxwCreateRevoluteJoint(pxw_world_t world, pxw_body_t first, pxw_body_t second);
int32_t pxwSetJointLocalPose(pxw_world_t world, pxw_joint_t joint, int32_t actor_index, const float* position_xyz, const float* rotation_xyzw);
int32_t pxwGetJointLocalPose(pxw_world_t world, pxw_joint_t joint, int32_t actor_index, float* position_xyz, float* rotation_xyzw);
int32_t pxwConfigureRevoluteJoint(pxw_world_t world, pxw_joint_t joint, float lower_angle, float upper_angle,
    int32_t limit_enabled, float drive_velocity, float drive_force_limit, float drive_gear_ratio, int32_t drive_enabled);
int32_t pxwGetRevoluteJointState(pxw_world_t world, pxw_joint_t joint, float* angle_velocity);
int32_t pxwDestroyJoint(pxw_world_t world, pxw_joint_t joint);
int32_t pxwGetBodyStates(pxw_world_t world, pxw_body_state_t* out_states, int32_t capacity);
int32_t pxwGetSerializedWorldSize(pxw_world_t world);
int32_t pxwSerializeWorld(pxw_world_t world, uint8_t* out_bytes, int32_t capacity);
int32_t pxwDeserializeWorld(pxw_world_t world, const uint8_t* bytes, int32_t size);
pxw_body_t pxwCreateBox(pxw_world_t world, int32_t mode, float x, float y, float z,
                         float hx, float hy, float hz, float density);
pxw_body_t pxwCreateSphere(pxw_world_t world, int32_t mode, float x, float y, float z,
                            float radius, float density);
pxw_body_t pxwCreateCapsule(pxw_world_t world, int32_t mode, float x, float y, float z,
                             float radius, float half_height, float density);
pxw_body_t pxwCreatePlane(pxw_world_t world, float x, float y, float z,
                           float normal_x, float normal_y, float normal_z);
pxw_body_t pxwCreateDynamicBox(pxw_world_t world, float x, float y, float z,
                               float hx, float hy, float hz, float density);
pxw_controller_t pxwCreateCapsuleController(pxw_world_t world, float x, float y, float z, float radius, float height);
int32_t pxwMoveController(pxw_world_t world, pxw_controller_t controller, float dx, float dy, float dz, float dt);
int32_t pxwGetControllerPosition(pxw_world_t world, pxw_controller_t controller, float* out_position_xyz);
int32_t pxwDestroyController(pxw_world_t world, pxw_controller_t controller);
pxw_articulation_t pxwCreateTwoLinkArticulation(pxw_world_t world, float x, float y, float z);
int32_t pxwGetArticulationLinkPose(pxw_world_t world, pxw_articulation_t articulation, int32_t link_index,
                                   float* out_position_xyz, float* out_quaternion_xyzw);
int32_t pxwSetArticulationDriveVelocity(pxw_world_t world, pxw_articulation_t articulation, float velocity);
int32_t pxwDestroyArticulation(pxw_world_t world, pxw_articulation_t articulation);
pxw_vehicle_t pxwCreateVehicle(pxw_world_t world, float x, float y, float z);
int32_t pxwSetVehicleThrottle(pxw_world_t world, pxw_vehicle_t vehicle, float throttle);
int32_t pxwGetVehiclePose(pxw_world_t world, pxw_vehicle_t vehicle, float* out_position_xyz, float* out_quaternion_xyzw);
int32_t pxwDestroyVehicle(pxw_world_t world, pxw_vehicle_t vehicle);
int32_t pxwDestroyBody(pxw_world_t world, pxw_body_t body);
int32_t pxwCreateGroundPlane(pxw_world_t world);
int32_t pxwStep(pxw_world_t world, float dt);
uint32_t pxwGetDebugFrame(pxw_world_t world);
int32_t pxwGetDebugBodyCount(pxw_world_t world);
int32_t pxwGetBroadphaseBoundsCount(pxw_world_t world);
int32_t pxwGetBroadphaseBounds(pxw_world_t world, pxw_broadphase_aabb_t* out_bounds, int32_t capacity);
uint32_t pxwGetShapeSnapshotVersion(void);
int32_t pxwGetShapeSnapshotCount(pxw_world_t world);
int32_t pxwGetShapeSnapshot(pxw_world_t world, pxw_shape_snapshot_v1_t* out_shapes, int32_t capacity);
uint32_t pxwGetShapeSnapshotV2Version(void);
int32_t pxwGetShapeSnapshotV2(pxw_world_t world, pxw_shape_snapshot_v2_t* out_shapes, int32_t capacity);
uint32_t pxwGetFilterStateSnapshotVersion(void);
int32_t pxwGetFilterStateSnapshotV1(pxw_world_t world, pxw_filter_state_snapshot_v1_t* out_state);
int32_t pxwEvaluateDefaultFilterReference(pxw_world_t world, pxw_body_t body_a, pxw_body_t body_b,
                                          pxw_filter_reference_v1_t* out_reference);
int32_t pxwComputePrimitivePenetrationReference(pxw_world_t world, pxw_body_t body_a, pxw_body_t body_b,
                                                pxw_penetration_reference_v1_t* out_reference);
int32_t pxwGeneratePrimitiveContactsReference(pxw_world_t world, pxw_body_t body_a, pxw_body_t body_b,
                                              pxw_contact_reference_v1_t* out_reference,
                                              pxw_contact_point_v1_t* out_points, int32_t capacity);
int32_t pxwComputeSpherePenetrationReference(pxw_world_t world, pxw_body_t body_a, pxw_body_t body_b,
                                             pxw_penetration_reference_v1_t* out_reference);
int32_t pxwGetBodyMode(pxw_world_t world, pxw_body_t body, int32_t* out_mode);
int32_t pxwSetBodyTransform(pxw_world_t world, pxw_body_t body,
                            const float* position_xyz, const float* quaternion_xyzw, int32_t autowake);
int32_t pxwGetBodyTransform(pxw_world_t world, pxw_body_t body,
                            float* out_position_xyz, float* out_quaternion_xyzw);
int32_t pxwSetBodyLinearVelocity(pxw_world_t world, pxw_body_t body, const float* linear_xyz, int32_t autowake);
int32_t pxwSetBodyAngularVelocity(pxw_world_t world, pxw_body_t body, const float* angular_xyz, int32_t autowake);
int32_t pxwGetBodyVelocity(pxw_world_t world, pxw_body_t body,
                           float* out_linear_xyz, float* out_angular_xyz);
int32_t pxwSetBodyMass(pxw_world_t world, pxw_body_t body, float mass);
int32_t pxwGetBodyMass(pxw_world_t world, pxw_body_t body, float* out_mass);
int32_t pxwSetBodyDamping(pxw_world_t world, pxw_body_t body, float linear, float angular);
int32_t pxwSetBodyGravityScale(pxw_world_t world, pxw_body_t body, float scale);
int32_t pxwGetBodyGravityScale(pxw_world_t world, pxw_body_t body, float* out_scale);
int32_t pxwSetBodyMaxVelocity(pxw_world_t world, pxw_body_t body, float linear, float angular);
int32_t pxwAddBodyForce(pxw_world_t world, pxw_body_t body, const float* force_xyz, int32_t autowake);
int32_t pxwAddBodyImpulse(pxw_world_t world, pxw_body_t body, const float* impulse_xyz, int32_t autowake);
int32_t pxwAddBodyTorque(pxw_world_t world, pxw_body_t body, const float* torque_xyz, int32_t autowake);
int32_t pxwSetKinematicTarget(pxw_world_t world, pxw_body_t body,
                              const float* position_xyz, const float* quaternion_xyzw);
int32_t pxwSleepBody(pxw_world_t world, pxw_body_t body);
int32_t pxwWakeBody(pxw_world_t world, pxw_body_t body);
int32_t pxwIsBodySleeping(pxw_world_t world, pxw_body_t body, int32_t* out_sleeping);
int32_t pxwRaycast(pxw_world_t world, const float* origin_xyz, const float* direction_xyz,
                   float max_distance, pxw_query_hit_t* out_hit);
int32_t pxwRaycastBatch(pxw_world_t world, const float* origins_xyz, const float* directions_xyz,
                        float max_distance, int32_t count, pxw_query_hit_t* out_hits);
int32_t pxwSweepSphere(pxw_world_t world, float radius, const float* origin_xyz,
                       const float* direction_xyz, float max_distance, pxw_query_hit_t* out_hit);
int32_t pxwOverlapSphere(pxw_world_t world, float radius, const float* center_xyz, pxw_query_hit_t* out_hit);
pxw_body_t pxwCreateTriangleMesh(pxw_world_t world, const float* vertices_xyz, int32_t vertex_count,
                                 const uint32_t* indices, int32_t triangle_count);
  pxw_body_t pxwCreateConvexMesh(pxw_world_t world, const float* vertices_xyz, int32_t vertex_count);
  pxw_body_t pxwCreateDynamicConvexMesh(pxw_world_t world, const float* vertices_xyz, int32_t vertex_count, float density);
pxw_body_t pxwCreateCompound(pxw_world_t world, int32_t mode, const float* position_xyz,
                             const float* rotation_xyzw, const pxw_compound_shape_desc_t* shapes,
                             int32_t shape_count, float density);
int32_t pxwDestroyWorld(pxw_world_t world);
int32_t pxwGetLastError(void);

#ifdef __cplusplus
}
#endif
