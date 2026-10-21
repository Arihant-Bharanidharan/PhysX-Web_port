#include "pxw_api.h"

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <initializer_list>

#if defined(PXW_M19_PCM_TRACE)
#include "../../physx/source/geomutils/src/pcm/GuPCMContactCapsuleBoxTrace.h"
#endif

namespace {
bool near(float a, float b, float epsilon = 1.0e-4f) { return std::fabs(a - b) <= epsilon; }
const pxw_shape_snapshot_v1_t* find(const pxw_shape_snapshot_v1_t* rows, int count, pxw_body_t body) {
    for (int i = 0; i < count; ++i) if (rows[i].body_id == body) return &rows[i];
    return nullptr;
}
}

int main() {
#if defined(PXW_M19_PCM_TRACE)
    if (!std::freopen("m19_pcm_trace.log", "w", stderr)) return 61;
#endif
    if (pxwGetShapeSnapshotVersion() != 1) return 1;
    if (pxwGetShapeSnapshotV2Version() != 2 || pxwGetFilterStateSnapshotVersion() != 1) return 22;
    const pxw_world_t world = pxwCreateWorld(0, 0, 0);
    if (!world || pxwGetShapeSnapshotCount(world) != 0 || pxwGetShapeSnapshot(world, nullptr, 0) != 0) return 2;

    const pxw_body_t box = pxwCreateBox(world, PXW_BODY_STATIC, 3, -2, 7, 1, 2, 3, 1);
    const pxw_body_t sphere = pxwCreateSphere(world, PXW_BODY_DYNAMIC, -4, 1, 2, 0.75f, 1);
    const pxw_body_t capsule = pxwCreateCapsule(world, PXW_BODY_KINEMATIC, 0, 5, -1, 0.5f, 1.25f, 1);
    const pxw_body_t plane = pxwCreatePlane(world, 0, -3, 0, 0, 1, 0);
    if (!box || !sphere || !capsule || !plane) return 3;

    const pxw_material_t material = pxwCreateMaterial(world, 0.3f, 0.4f, 0.2f);
    if (!material || !pxwSetBodyMaterial(world, box, material) || !pxwSetBodyFilter(world, box, 0x12u, 0x34u) ||
        !pxwSetBodyTrigger(world, box, 1)) return 4;
    if (!pxwSetBodySimulationFilterDataRaw(world, sphere, 1u, 0x12345678u, 0x00010001u, 0x80000002u)) return 23;
    const float position[3] = {3, -2, 7};
    const float rotation[4] = {0, 0, 0.70710678118f, 0.70710678118f};
    if (!pxwSetBodyTransform(world, box, position, rotation, 0)) return 5;

    if (pxwGetShapeSnapshotCount(world) != 4) return 6;
    pxw_shape_snapshot_v1_t rows[4]{};
    if (pxwGetShapeSnapshot(world, rows, 3) != -1 || pxwGetLastError() != PXW_BUFFER_TOO_SMALL) return 7;
    if (pxwGetShapeSnapshot(world, rows, 4) != 4) return 8;

    const pxw_shape_snapshot_v1_t* box_row = find(rows, 4, box);
    const pxw_shape_snapshot_v1_t* sphere_row = find(rows, 4, sphere);
    const pxw_shape_snapshot_v1_t* capsule_row = find(rows, 4, capsule);
    const pxw_shape_snapshot_v1_t* plane_row = find(rows, 4, plane);
    if (!box_row || !sphere_row || !capsule_row || !plane_row) return 9;
    if (box_row->struct_size != sizeof(*box_row) || box_row->schema_version != 1 ||
        box_row->shape_id != box || box_row->material_id != material || box_row->material_count != 1 ||
        box_row->geometry_type != PXW_SHAPE_GEOMETRY_BOX ||
        !(box_row->flags & PXW_SHAPE_SNAPSHOT_GEOMETRY_SUPPORTED) ||
        !(box_row->flags & PXW_SHAPE_SNAPSHOT_TRIGGER) || (box_row->flags & PXW_SHAPE_SNAPSHOT_SIMULATION) ||
        !(box_row->flags & PXW_SHAPE_SNAPSHOT_QUERY) ||
        box_row->simulation_filter[0] != 0x12u || box_row->simulation_filter[1] != 0x34u ||
        !near(box_row->static_friction, 0.3f) || !near(box_row->dynamic_friction, 0.4f) || !near(box_row->restitution, 0.2f) ||
        !near(box_row->contact_offset, 0.02f) || !near(box_row->rest_offset, 0.0f) ||
        !near(box_row->actor_position[0], 3) || !near(box_row->actor_position[1], -2) ||
        !near(box_row->actor_rotation_xyzw[2], 0.70710678f) || !near(box_row->local_position[0], 0) ||
        !near(box_row->local_rotation_xyzw[3], 1) || !near(box_row->geometry[0], 1) ||
        !near(box_row->geometry[1], 2) || !near(box_row->geometry[2], 3)) return 10;
    if (sphere_row->simulation_filter[0] != 1u || sphere_row->simulation_filter[1] != 0x12345678u ||
        sphere_row->simulation_filter[2] != 0x00010001u || sphere_row->simulation_filter[3] != 0x80000002u) return 24;
    if (sphere_row->geometry_type != PXW_SHAPE_GEOMETRY_SPHERE ||
        !(sphere_row->flags & PXW_SHAPE_SNAPSHOT_GEOMETRY_SUPPORTED) ||
        !(sphere_row->flags & PXW_SHAPE_SNAPSHOT_DYNAMIC) || (sphere_row->flags & PXW_SHAPE_SNAPSHOT_KINEMATIC) ||
        sphere_row->material_id != PXW_SHAPE_MATERIAL_DEFAULT || !near(sphere_row->geometry[0], 0.75f)) return 11;
    if (capsule_row->geometry_type != PXW_SHAPE_GEOMETRY_CAPSULE ||
        !(capsule_row->flags & PXW_SHAPE_SNAPSHOT_GEOMETRY_SUPPORTED) ||
        !(capsule_row->flags & PXW_SHAPE_SNAPSHOT_DYNAMIC) || !(capsule_row->flags & PXW_SHAPE_SNAPSHOT_KINEMATIC) ||
        !near(capsule_row->geometry[0], 0.5f) || !near(capsule_row->geometry[1], 1.25f)) return 12;
    if (plane_row->geometry_type != PXW_SHAPE_GEOMETRY_PLANE ||
        (plane_row->flags & PXW_SHAPE_SNAPSHOT_GEOMETRY_SUPPORTED) || plane_row->geometry[0] != 0) return 13;

    pxw_shape_snapshot_v2_t rows_v2[4]{};
    if (pxwGetShapeSnapshotV2(world, rows_v2, 3) != -1 || pxwGetLastError() != PXW_BUFFER_TOO_SMALL ||
        pxwGetShapeSnapshotV2(world, rows_v2, 4) != 4) return 25;
    const pxw_shape_snapshot_v2_t* v2_sphere = nullptr; const pxw_shape_snapshot_v2_t* v2_capsule = nullptr;
    for (const auto& row : rows_v2) {
        if (row.struct_size != sizeof(row) || row.schema_version != 2) return 26;
        if (row.body_id == sphere) v2_sphere = &row;
        if (row.body_id == capsule) v2_capsule = &row;
    }
    if (!v2_sphere || !v2_capsule || v2_sphere->actor_type != PXW_SHAPE_ACTOR_DYNAMIC ||
        v2_capsule->actor_type != PXW_SHAPE_ACTOR_DYNAMIC || !(v2_capsule->flags & PXW_SHAPE_SNAPSHOT_KINEMATIC)) return 27;

    pxw_filter_state_snapshot_v1_t filter_state{};
    if (!pxwGetFilterStateSnapshotV1(world, &filter_state) || filter_state.struct_size != sizeof(filter_state) ||
        filter_state.schema_version != 1 || filter_state.filter_shader_kind != PXW_FILTER_SHADER_DEFAULT_WITH_CCD ||
        filter_state.filter_ops[0] != PXW_FILTER_OP_AND || filter_state.filter_ops[1] != PXW_FILTER_OP_AND ||
        filter_state.filter_ops[2] != PXW_FILTER_OP_AND || filter_state.filter_bool != 0 ||
        filter_state.filter_constants[0][0] != 0 || filter_state.filter_constants[1][0] != 0 ||
        filter_state.static_kinematic_mode > 2 || filter_state.kinematic_kinematic_mode > 2) return 28;
    for (int group_a = 0; group_a < 32; ++group_a) for (int group_b = 0; group_b < 32; ++group_b)
        if (((filter_state.collision_group_rows[group_a] >> group_b) & 1u) == 0u) return 29;
    pxw_filter_reference_v1_t filter_reference{};
    if (!pxwEvaluateDefaultFilterReference(world, sphere, plane, &filter_reference) ||
        filter_reference.classification != PXW_CONTACT_PAIR || filter_reference.schema_version != 1) return 30;
    if (!pxwEvaluateDefaultFilterReference(world, sphere, box, &filter_reference) ||
        filter_reference.classification != PXW_TRIGGER_PAIR) return 31;
    if (!pxwSetGroupCollisionFlag(1, 0, 0) || !pxwGetFilterStateSnapshotV1(world, &filter_state) ||
        ((filter_state.collision_group_rows[1] >> 0) & 1u) != 0u ||
        !pxwEvaluateDefaultFilterReference(world, sphere, plane, &filter_reference) ||
        filter_reference.classification != PXW_FILTERED_OUT) return 32;
    if (!pxwSetGroupCollisionFlag(1, 0, 1) || !pxwEvaluateDefaultFilterReference(world, sphere, plane, &filter_reference) ||
        filter_reference.classification != PXW_CONTACT_PAIR) return 33;
    const uint32_t mask_c0[4] = {1, 0, 0, 0}, mask_c1[4] = {1, 0, 0, 0};
    if (!pxwSetBodySimulationFilterDataRaw(world, plane, 0, 0, 1, 0)) return 39;
    if (!pxwSetDefaultFilterMaskPolicy(PXW_FILTER_OP_AND, PXW_FILTER_OP_AND, PXW_FILTER_OP_AND, 0, mask_c0, mask_c1) ||
        !pxwEvaluateDefaultFilterReference(world, sphere, plane, &filter_reference) ||
        filter_reference.classification != PXW_FILTERED_OUT) return 34;
    if (!pxwSetDefaultFilterMaskPolicy(PXW_FILTER_OP_AND, PXW_FILTER_OP_AND, PXW_FILTER_OP_AND, 1, mask_c0, mask_c1) ||
        !pxwEvaluateDefaultFilterReference(world, sphere, plane, &filter_reference) ||
        filter_reference.classification != PXW_CONTACT_PAIR) return 35;
    if (!pxwSetDefaultFilterMaskPolicy(PXW_FILTER_OP_AND, PXW_FILTER_OP_AND, PXW_FILTER_OP_AND, 0,
                                      filter_state.filter_constants[0], filter_state.filter_constants[1])) return 36;
    if (!pxwSetBodyFilter(world, sphere, 1, 0x12345678u)) return 37;
    if (!pxwSetBodySimulationFilterDataRaw(world, plane, 0, 0, 0, 0)) return 40;
    if (!pxwEvaluateDefaultFilterReference(world, capsule, plane, &filter_reference) ||
        filter_reference.classification != PXW_FILTERED_OUT) return 38;

    const pxw_body_t overlapping_sphere = pxwCreateSphere(world, PXW_BODY_STATIC, -3, 1, 2, 0.5f, 1);
    if (!overlapping_sphere) return 14;
    pxw_penetration_reference_v1_t penetration{};
    if (!pxwComputeSpherePenetrationReference(world, sphere, overlapping_sphere, &penetration) ||
        penetration.struct_size != sizeof(penetration) || penetration.schema_version != 1 ||
        penetration.body_a != sphere || penetration.body_b != overlapping_sphere ||
        !(penetration.flags & PXW_PENETRATION_V1_OVERLAP) || !near(penetration.penetration_depth, 0.25f) ||
        !near(penetration.depenetration[0], -1) || !near(penetration.depenetration[1], 0) ||
        !near(penetration.depenetration[2], 0)) return 15;
    const pxw_body_t separated_sphere = pxwCreateSphere(world, PXW_BODY_STATIC, 20, 1, 2, 0.5f, 1);
    if (!separated_sphere || !pxwComputeSpherePenetrationReference(world, sphere, separated_sphere, &penetration) ||
        penetration.flags != 0 || penetration.penetration_depth != 0) return 16;
    if (pxwComputeSpherePenetrationReference(world, box, sphere, &penetration) != 0 ||
        pxwGetLastError() != PXW_UNSUPPORTED_FEATURE) return 17;
    const pxw_body_t primitive_sphere = pxwCreateSphere(world, PXW_BODY_STATIC, 0, 0, 0, 0.5f, 1);
    const pxw_body_t primitive_sphere_2 = pxwCreateSphere(world, PXW_BODY_STATIC, 0.5f, 0, 0, 0.5f, 1);
    const pxw_body_t primitive_box = pxwCreateBox(world, PXW_BODY_STATIC, 0, 0, 0, 0.75f, 0.75f, 0.75f, 1);
    const pxw_body_t primitive_box_2 = pxwCreateBox(world, PXW_BODY_STATIC, 1, 0, 0, 0.75f, 0.75f, 0.75f, 1);
    const pxw_body_t primitive_capsule = pxwCreateCapsule(world, PXW_BODY_STATIC, 0, 0, 0, 0.4f, 0.8f, 1);
    const pxw_body_t primitive_capsule_2 = pxwCreateCapsule(world, PXW_BODY_STATIC, 0, 0.4f, 0, 0.4f, 0.8f, 1);
    if (!primitive_sphere || !primitive_sphere_2 || !primitive_box || !primitive_box_2 || !primitive_capsule || !primitive_capsule_2) return 41;
    const pxw_body_t primitive_pairs[][2] = {
        {primitive_sphere, primitive_sphere_2}, {primitive_sphere, primitive_box}, {primitive_box, primitive_sphere},
        {primitive_box, primitive_box_2}, {primitive_sphere, primitive_capsule}, {primitive_capsule, primitive_sphere},
        {primitive_capsule, primitive_capsule_2},
        {primitive_capsule, primitive_box}, {primitive_box, primitive_capsule}
    };
    for (const auto& pair : primitive_pairs) {
        if (!pxwComputePrimitivePenetrationReference(world, pair[0], pair[1], &penetration) ||
            !(penetration.flags & PXW_PENETRATION_V1_OVERLAP) || !std::isfinite(penetration.penetration_depth)) return 42;
    }
    pxw_contact_reference_v1_t contacts{}; pxw_contact_point_v1_t contact_points[255]{};
    if (!pxwGeneratePrimitiveContactsReference(world, primitive_sphere, primitive_sphere_2, &contacts,
                                                contact_points, 255) || contacts.struct_size != sizeof(contacts) ||
        contacts.schema_version != 1 || contacts.body_a != primitive_sphere || contacts.body_b != primitive_sphere_2 ||
        !(contacts.flags & PXW_CONTACT_REFERENCE_V1_GENERATED) || contacts.total_contact_count == 0 ||
        contacts.written_contact_count != contacts.total_contact_count ||
        !std::isfinite(contact_points[0].point[0]) || !near(contact_points[0].normal[0], -1.0f) ||
        !near(contact_points[0].separation, -0.5f)) return 44;
    pxw_contact_reference_v1_t truncated_contacts{};
    if (!pxwGeneratePrimitiveContactsReference(world, primitive_sphere, primitive_sphere_2, &truncated_contacts,
                                                nullptr, 0) || truncated_contacts.total_contact_count == 0 ||
        truncated_contacts.written_contact_count != 0 || !(truncated_contacts.flags & PXW_CONTACT_REFERENCE_V1_TRUNCATED)) return 45;
    pxw_contact_reference_v1_t separated_contacts{};
    if (!pxwGeneratePrimitiveContactsReference(world, primitive_sphere, separated_sphere, &separated_contacts,
                                                nullptr, 0) || separated_contacts.total_contact_count != 0) return 46;
    const pxw_body_t offset_a = pxwCreateSphere(world, PXW_BODY_STATIC, 30.0f, 0, 0, 0.5f, 1);
    const pxw_body_t offset_within = pxwCreateSphere(world, PXW_BODY_STATIC, 31.03f, 0, 0, 0.5f, 1);
    const pxw_body_t offset_boundary_a = pxwCreateSphere(world, PXW_BODY_STATIC, 0.0f, 0, 0, 0.5f, 1);
    const pxw_body_t offset_boundary_b = pxwCreateSphere(world, PXW_BODY_STATIC, 1.04f, 0, 0, 0.5f, 1);
    const pxw_body_t offset_beyond_a = pxwCreateSphere(world, PXW_BODY_STATIC, 50.0f, 0, 0, 0.5f, 1);
    const pxw_body_t offset_beyond_b = pxwCreateSphere(world, PXW_BODY_STATIC, 51.0501f, 0, 0, 0.5f, 1);
    if (!offset_a || !offset_within || !offset_boundary_a || !offset_boundary_b || !offset_beyond_a || !offset_beyond_b) return 48;
    const pxw_body_t offset_pairs[][2] = {{offset_a, offset_within}, {offset_boundary_a, offset_boundary_b}, {offset_beyond_a, offset_beyond_b}};
    const float expected_separation[] = {0.03f, 0.04f, 0.0501f};
    for (int i = 0; i < 3; ++i) {
        pxw_contact_reference_v1_t offset_contacts{};
        if (!pxwGeneratePrimitiveContactsReference(world, offset_pairs[i][0], offset_pairs[i][1], &offset_contacts,
                                                    contact_points, 255)) return 49;
        if (i == 0) {
            if (offset_contacts.total_contact_count == 0 || offset_contacts.written_contact_count == 0 ||
                !near(contact_points[0].separation, expected_separation[i], 2.0e-4f)) return 50;
        } else if (offset_contacts.total_contact_count != 0) return 51;
    }
    const int offset_shape_count = pxwGetShapeSnapshotCount(world);
    if (offset_shape_count < 6) return 52;
    pxw_shape_snapshot_v1_t offset_rows[32]{};
    if (pxwGetShapeSnapshot(world, offset_rows, 32) != offset_shape_count) return 53;
    for (const pxw_body_t body : {offset_a, offset_within, offset_boundary_a, offset_boundary_b, offset_beyond_a, offset_beyond_b}) {
        const auto* row = find(offset_rows, offset_shape_count, body);
        if (!row || !near(row->contact_offset, 0.02f) || !std::isfinite(row->rest_offset) || row->rest_offset > row->contact_offset) return 54;
    }
    for (const auto& pair : primitive_pairs) {
        pxw_contact_reference_v1_t pair_contacts{};
        if (!pxwGeneratePrimitiveContactsReference(world, pair[0], pair[1], &pair_contacts, contact_points, 255) ||
            !(pair_contacts.flags & PXW_CONTACT_REFERENCE_V1_GENERATED) || pair_contacts.total_contact_count == 0 ||
                            pair_contacts.written_contact_count != pair_contacts.total_contact_count ||
            !std::isfinite(contact_points[0].separation) ||
            !near(std::sqrt(contact_points[0].normal[0] * contact_points[0].normal[0] +
                            contact_points[0].normal[1] * contact_points[0].normal[1] +
                            contact_points[0].normal[2] * contact_points[0].normal[2]), 1.0f, 1e-3f)) return 47;
    }
    const pxw_body_t trace_capsule = pxwCreateCapsule(world, PXW_BODY_STATIC, 300.5f, 0.5f, 0.0f, 0.4f, 0.8f, 1);
    const pxw_body_t trace_box = pxwCreateBox(world, PXW_BODY_STATIC, 300.0f, 0.0f, 0.0f, 0.75f, 0.75f, 0.75f, 1);
    if (!trace_capsule || !trace_box) return 56;
    pxw_contact_reference_v1_t trace_contacts{};
    if (!pxwGeneratePrimitiveContactsReference(world, trace_capsule, trace_box, &trace_contacts, contact_points, 255) ||
        trace_contacts.total_contact_count != 2 || trace_contacts.written_contact_count != 2) return 57;
    const float expected_live_points[2][3] = {{299.700012f, 0.1f, 0.0f}, {300.75f, 0.1f, 0.0f}};
    for (int i = 0; i < 2; ++i) {
        if (!near(contact_points[i].point[0], expected_live_points[i][0], 1.0e-5f) ||
            !near(contact_points[i].point[1], expected_live_points[i][1], 1.0e-5f) ||
            !near(contact_points[i].point[2], expected_live_points[i][2], 1.0e-5f) ||
            !near(contact_points[i].normal[0], 0.0f, 1.0e-5f) ||
            !near(contact_points[i].normal[1], 1.0f, 1.0e-5f) ||
            !near(contact_points[i].normal[2], 0.0f, 1.0e-5f) ||
            !near(contact_points[i].separation, -0.65f, 1.0e-5f)) return 65;
    }
    pxw_contact_point_v1_t trace_forward[2]{};
    std::memcpy(trace_forward, contact_points, sizeof(trace_forward));
    pxw_contact_reference_v1_t trace_reversed{};
    if (!pxwGeneratePrimitiveContactsReference(world, trace_box, trace_capsule, &trace_reversed, contact_points, 255) ||
        trace_reversed.total_contact_count != 2 || trace_reversed.written_contact_count != 2) return 58;
    for (int i = 0; i < 2; ++i) {
        if (!near(trace_forward[i].point[0], contact_points[i].point[0]) ||
            !near(trace_forward[i].point[1], contact_points[i].point[1]) ||
            !near(trace_forward[i].point[2], contact_points[i].point[2]) ||
            !near(trace_forward[i].normal[0], -contact_points[i].normal[0]) ||
            !near(trace_forward[i].normal[1], -contact_points[i].normal[1]) ||
            !near(trace_forward[i].normal[2], -contact_points[i].normal[2]) ||
            !near(trace_forward[i].separation, contact_points[i].separation)) return 59;
    }
#if defined(PXW_M19_PCM_TRACE)
    std::fprintf(stderr, "M19PCM|fixture=known-live-one-vs-two|stage=oracle_integrity|ordered_counts=2,2|reversed_points_and_separations=preserved|reversed_normals=flipped\n");
    for (int i = 0; i < 2; ++i) std::fprintf(stderr,
        "M19PCM|fixture=known-live-one-vs-two|stage=oracle_contact|id=%d|space=WORLD|position=(%.9g,%.9g,%.9g)|normal=(%.9g,%.9g,%.9g)|separation=%.9g\n",
        i, double(trace_forward[i].point[0]), double(trace_forward[i].point[1]), double(trace_forward[i].point[2]),
        double(trace_forward[i].normal[0]), double(trace_forward[i].normal[1]), double(trace_forward[i].normal[2]), double(trace_forward[i].separation));
#endif
    struct PcmTraceCase { const char* name; float box_x; float capsule_dx; float capsule_y; float qz; float qw; bool expects_contact; };
    const PcmTraceCase pcm_trace_cases[] = {
        {"face-dominant", 500.0f, 0.98f, 0.0f, 0.70710678f, 0.70710678f, true},
        {"edge-dominant", 510.0f, 0.98f, 0.98f, 0.70710678f, 0.70710678f, true},
        {"endcap", 520.0f, 0.0f, 1.47f, 0.70710678f, 0.70710678f, true},
        {"side-contact", 530.0f, 0.98f, 0.35f, 0.70710678f, 0.70710678f, true},
        {"deep-penetration", 540.0f, 0.1f, 0.0f, 0.0f, 1.0f, true},
        {"contact-offset-only", 550.0f, 1.18f, 0.0f, 0.70710678f, 0.70710678f, true},
        {"separated", 560.0f, 2.0f, 0.0f, 0.70710678f, 0.70710678f, false},
    };
    for (const PcmTraceCase& fixture : pcm_trace_cases) {
        const pxw_body_t trace_case_capsule = pxwCreateCapsule(world, PXW_BODY_STATIC, fixture.box_x + fixture.capsule_dx,
            fixture.capsule_y, 0.0f, 0.4f, 0.8f, 1);
        const pxw_body_t trace_case_box = pxwCreateBox(world, PXW_BODY_STATIC, fixture.box_x, 0.0f, 0.0f, 0.75f, 0.75f, 0.75f, 1);
        const float fixture_position[3] = {fixture.box_x + fixture.capsule_dx, fixture.capsule_y, 0.0f};
        const float fixture_rotation[4] = {0.0f, 0.0f, fixture.qz, fixture.qw};
        if (!trace_case_capsule || !trace_case_box || !pxwSetBodyTransform(world, trace_case_capsule, fixture_position, fixture_rotation, 0)) return 62;
        pxw_contact_reference_v1_t fixture_contacts{};
        if (!pxwGeneratePrimitiveContactsReference(world, trace_case_capsule, trace_case_box, &fixture_contacts, contact_points, 255) ||
            (fixture.expects_contact ? fixture_contacts.total_contact_count == 0 : fixture_contacts.total_contact_count != 0)) return 63;
#if defined(PXW_M19_PCM_TRACE)
        std::fprintf(stderr, "M19PCM|fixture=%s|stage=oracle_integrity|final_contact_count=%u|expected_contact=%s\n",
            fixture.name, unsigned(fixture_contacts.total_contact_count), fixture.expects_contact ? "true" : "false");
#endif
        if (!pxwDestroyBody(world, trace_case_capsule) || !pxwDestroyBody(world, trace_case_box)) return 64;
    }
#if defined(PXW_M19_PCM_TRACE)
    // Mirror the browser's complete 24-fixture capsule/box oracle and add
    // deterministic overlap-SAT fallback probes. Each ordered call carries an
    // explicit label so the PCM trace records the native terminal path.
    struct PcmCorpusCase { const char* name; float x, y, z, qx, qy, qz, qw, boxQx, boxQy, boxQz, boxQw, halfHeight; };
    const float q45 = 0.70710678f;
    const float q22 = 0.382683432f, q67 = 0.923879533f;
    const float nearQ = std::sin((3.14159265358979323846f / 2.0f - 0.01f) / 2.0f);
    const float nearW = std::cos((3.14159265358979323846f / 2.0f - 0.01f) / 2.0f);
    const PcmCorpusCase pcm_corpus_cases[] = {
        {"side-face", .98f,0,0, 0,0,q45,q45, 0,0,0,1, .8f}, {"parallel-face", .98f,0,0, 0,0,q45,q45, 0,0,0,1, .8f},
        {"endcap-face", 0,1.47f,0, 0,0,q45,q45, 0,0,0,1, .8f}, {"near-perpendicular-face", 0,1.47f,0, 0,0,q45,q45, 0,0,0,1, .8f},
        {"endcap-edge", .98f,1.47f,0, 0,0,q45,q45, 0,0,0,1, .8f}, {"side-edge", .98f,.98f,0, 0,0,q45,q45, 0,0,0,1, .8f},
        {"parallel-edge", .98f,.98f,0, 0,0,q45,q45, 0,0,0,1, .8f}, {"near-parallel-edge", .98f,.98f,0, 0,0,nearQ,nearW, 0,0,0,1, .8f},
        {"corner", .88f,.88f,.88f, 0,0,q45,q45, 0,0,0,1, .8f}, {"crossing", 0,0,0, 0,q45,0,q45, 0,0,0,1, 1.1f},
        {"centerline-inside", 0,0,0, 0,0,0,1, 0,0,0,1, .1f}, {"deep", .1f,0,0, 0,0,0,1, 0,0,0,1, .8f},
        {"shallow", 1.14f,0,0, 0,0,q45,q45, 0,0,0,1, .8f}, {"contact-offset", 1.18f,0,0, 0,0,q45,q45, 0,0,0,1, .8f},
        {"offset-below-boundary", 1.1899f,0,0, 0,0,q45,q45, 0,0,0,1, .8f}, {"offset-boundary", 1.19f,0,0, 0,0,q45,q45, 0,0,0,1, .8f},
        {"offset-above-boundary", 1.1901f,0,0, 0,0,q45,q45, 0,0,0,1, .8f}, {"offset-beyond", 1.2f,0,0, 0,0,q45,q45, 0,0,0,1, .8f},
        {"rotated-capsule", .9f,0,0, 0,0,q22,q67, 0,0,0,1, .8f}, {"rotated-box", .9f,0,0, 0,0,0,1, 0,0,q22,q67, .8f},
        {"both-rotated", .9f,0,0, 0,0,q22,q67, 0,0,q22,q67, .8f}, {"known-live-one-vs-two", .5f,.5f,0, 0,0,0,1, 0,0,0,1, .8f},
        {"separated", 2,0,0, 0,0,q45,q45, 0,0,0,1, .8f}, {"far-origin", .98f,0,0, 0,0,q45,q45, 0,0,0,1, .8f},
        {"sat-probe-centered-x", 0,0,0, 0,0,0,1, 0,0,0,1, .8f},
        {"sat-probe-centered-y", 0,0,0, 0,0,q45,q45, 0,0,0,1, .8f},
        {"sat-probe-centered-z", 0,0,0, 0,0,1,0, 0,0,0,1, .8f},
        {"sat-probe-tangent-x", .75f,0,0, 0,0,0,1, 0,0,0,1, .8f},
        // Frozen from sat-search-3092 and sat-search-3875 after native traces
        // proved actual overlap-SAT entry (GJK_DEGENERATE and EPA_DEGENERATE).
        {"sat-gjk-degenerate", .956542969f,.354739964f,-.27376315f,
            .308385849f,.636279285f,-.30857873f,.636259437f, 0,0,0,1, .428193629f},
        {"sat-epa-degenerate", -.521484375f,.664306104f,.227890924f,
            -.0497128889f,.210194945f,-.083739236f,-.972797334f, 0,0,0,1, .108365759f},
    };
    for (unsigned i = 0; i < sizeof(pcm_corpus_cases) / sizeof(pcm_corpus_cases[0]); ++i) {
        const PcmCorpusCase& fixture = pcm_corpus_cases[i];
        const bool satFallbackFixture = std::strcmp(fixture.name, "sat-gjk-degenerate") == 0 || std::strcmp(fixture.name, "sat-epa-degenerate") == 0;
        const float origin = std::strcmp(fixture.name, "far-origin") == 0 ? 131072.0f :
            (satFallbackFixture ? 3000.0f : 1200.0f + float(i) * 8.0f);
        const pxw_body_t corpus_capsule = pxwCreateCapsule(world, PXW_BODY_STATIC, origin + fixture.x, fixture.y, fixture.z, .4f, fixture.halfHeight, 1);
        const pxw_body_t corpus_box = pxwCreateBox(world, PXW_BODY_STATIC, origin, 0, 0, .75f, .75f, .75f, 1);
        const float capsule_position[3] = {origin + fixture.x, fixture.y, fixture.z};
        const float capsule_rotation[4] = {fixture.qx, fixture.qy, fixture.qz, fixture.qw};
        const float box_position[3] = {origin, 0, 0};
        const float box_rotation[4] = {fixture.boxQx, fixture.boxQy, fixture.boxQz, fixture.boxQw};
        if (!corpus_capsule || !corpus_box || !pxwSetBodyTransform(world, corpus_capsule, capsule_position, capsule_rotation, 0) || !pxwSetBodyTransform(world, corpus_box, box_position, box_rotation, 0)) return 66;
        for (const bool reversed : {false, true}) {
            char label[96]; std::snprintf(label, sizeof(label), "corpus-%02u-%s-%s", i, fixture.name, reversed ? "box-capsule" : "capsule-box");
            physx::Gu::gPxwM19PcmTraceFixture = label;
            pxw_contact_reference_v1_t summary{};
            const pxw_body_t a = reversed ? corpus_box : corpus_capsule, b = reversed ? corpus_capsule : corpus_box;
            if (!pxwGeneratePrimitiveContactsReference(world, a, b, &summary, contact_points, 255)) return 67;
            std::printf("M19PCM|fixture=%s|stage=corpus_summary|fixture_id=%u|pair_order=%s|final_contact_count=%u\n", label, i,
                reversed ? "box/capsule" : "capsule/box", unsigned(summary.total_contact_count));
            physx::Gu::gPxwM19PcmTraceFixture = nullptr;
        }
        if (!pxwDestroyBody(world, corpus_capsule) || !pxwDestroyBody(world, corpus_box)) return 68;
    }

#endif
    if (!pxwDestroyBody(world, primitive_sphere) || !pxwDestroyBody(world, primitive_sphere_2) ||
        !pxwDestroyBody(world, primitive_box) || !pxwDestroyBody(world, primitive_box_2) ||
        !pxwDestroyBody(world, primitive_capsule) || !pxwDestroyBody(world, primitive_capsule_2)) return 43;
    if (!pxwDestroyBody(world, trace_capsule) || !pxwDestroyBody(world, trace_box)) return 60;
    for (const pxw_body_t body : {offset_a, offset_within, offset_boundary_a, offset_boundary_b, offset_beyond_a, offset_beyond_b})
        if (!pxwDestroyBody(world, body)) return 55;
    if (!pxwDestroyBody(world, overlapping_sphere) || !pxwDestroyBody(world, separated_sphere)) return 18;

    if (!pxwDestroyBody(world, sphere)) return 19;
    const pxw_body_t replacement = pxwCreateSphere(world, PXW_BODY_STATIC, 9, 0, 0, 2, 1);
    if (!replacement || replacement == sphere || pxwGetShapeSnapshot(world, rows, 4) != 4 ||
        find(rows, 4, sphere) || !find(rows, 4, replacement)) return 20;
    if (!pxwDestroyWorld(world)) return 21;
    std::puts("M19_NATIVE_FILTER_SNAPSHOT_PASS shape_v2=160 filter_v1=196 raw_words=preserved default_group/contact=pass disabled_group=pass mask_ops/bool=pass trigger=pass kinematic_gate=pass penetration_reference=pass PxGenerateContacts=all-nine-primitive-orders,capacity-truncation,separated=pass contactOffset=within,boundary,beyond=pass");
    return 0;
}
