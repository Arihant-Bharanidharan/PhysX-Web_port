#include <node_api.h>

#include "pxw_api.h"

#include <algorithm>
#include <climits>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>

#ifndef PXW_NODE_BACKEND_CUDA
#define PXW_NODE_BACKEND_CUDA 0
#endif

namespace {

void check(napi_env env, napi_status status, const char* message) {
    if (status != napi_ok) napi_throw_error(env, nullptr, message);
}

napi_value number(napi_env env, double value) {
    napi_value result;
    check(env, napi_create_double(env, value, &result), "cannot create number");
    return result;
}

napi_value boolean(napi_env env, bool value) {
    napi_value result;
    check(env, napi_get_boolean(env, value, &result), "cannot create boolean");
    return result;
}

napi_value string(napi_env env, const char* value) {
    napi_value result;
    check(env, napi_create_string_utf8(env, value, NAPI_AUTO_LENGTH, &result), "cannot create string");
    return result;
}

void set(napi_env env, napi_value object, const char* key, napi_value value) {
    check(env, napi_set_named_property(env, object, key, value), "cannot set property");
}

napi_value object(napi_env env) {
    napi_value result;
    check(env, napi_create_object(env, &result), "cannot create object");
    return result;
}

napi_value array(napi_env env, const float* values, size_t count) {
    napi_value result;
    check(env, napi_create_array_with_length(env, count, &result), "cannot create array");
    for (size_t i = 0; i < count; ++i) {
        check(env, napi_set_element(env, result, static_cast<uint32_t>(i), number(env, values[i])), "cannot set array element");
    }
    return result;
}

bool named(napi_env env, napi_value source, const char* key, napi_value* out) {
    bool present = false;
    check(env, napi_has_named_property(env, source, key, &present), "cannot inspect property");
    if (!present) return false;
    check(env, napi_get_named_property(env, source, key, out), "cannot read property");
    return true;
}

double as_number(napi_env env, napi_value value, double fallback = 0.0) {
    napi_valuetype type;
    check(env, napi_typeof(env, value, &type), "cannot inspect numeric argument");
    if (type != napi_number) return fallback;
    double out = fallback;
    check(env, napi_get_value_double(env, value, &out), "cannot read numeric argument");
    return out;
}

double prop_number(napi_env env, napi_value source, const char* key, double fallback) {
    napi_value value;
    return named(env, source, key, &value) ? as_number(env, value, fallback) : fallback;
}

bool vec3(napi_env env, napi_value value, float out[3]) {
    bool is_array = false;
    check(env, napi_is_array(env, value, &is_array), "cannot inspect vector");
    if (!is_array) return false;
    uint32_t length = 0;
    check(env, napi_get_array_length(env, value, &length), "cannot inspect vector length");
    if (length != 3) return false;
    for (uint32_t i = 0; i < 3; ++i) {
        napi_value element;
        check(env, napi_get_element(env, value, i, &element), "cannot read vector component");
        out[i] = static_cast<float>(as_number(env, element, NAN));
        if (!std::isfinite(out[i])) return false;
    }
    return true;
}

bool prop_vec3(napi_env env, napi_value source, const char* key, float out[3], const float fallback[3]) {
    napi_value value;
    if (!named(env, source, key, &value)) {
        std::copy(fallback, fallback + 3, out);
        return true;
    }
    return vec3(env, value, out);
}

bool vec4(napi_env env, napi_value value, float out[4]) {
    bool is_array = false;
    check(env, napi_is_array(env, value, &is_array), "cannot inspect quaternion");
    if (!is_array) return false;
    uint32_t length = 0;
    check(env, napi_get_array_length(env, value, &length), "cannot inspect quaternion length");
    if (length != 4) return false;
    for (uint32_t i = 0; i < 4; ++i) {
        napi_value element;
        check(env, napi_get_element(env, value, i, &element), "cannot read quaternion component");
        out[i] = static_cast<float>(as_number(env, element, NAN));
        if (!std::isfinite(out[i])) return false;
    }
    const float norm2 = out[0]*out[0] + out[1]*out[1] + out[2]*out[2] + out[3]*out[3];
    if (norm2 <= 1e-12f) return false;
    const float inv_norm = 1.0f / std::sqrt(norm2);
    for (float& component : *reinterpret_cast<float (*)[4]>(out)) component *= inv_norm;
    return true;
}

bool prop_quat(napi_env env, napi_value source, float out[4]) {
    const float identity[4] = {0, 0, 0, 1};
    napi_value value;
    if (!named(env, source, "rotation", &value)) {
        std::copy(identity, identity + 4, out);
        return true;
    }
    return vec4(env, value, out);
}

bool set_rotation(napi_env env, pxw_world_t world, pxw_body_t body, const float pos[3], const float rotation[4]) {
    const bool identity = rotation[0] == 0 && rotation[1] == 0 && rotation[2] == 0 && rotation[3] == 1;
    if (identity) return true;
    if (!pxwSetBodyTransform(world, body, pos, rotation, 1)) {
        napi_throw_error(env, "ERR_PHYSX_BODY", "PhysX rejected body rotation");
        return false;
    }
    return true;
}

bool args(napi_env env, napi_callback_info info, size_t expected, napi_value* values) {
    size_t count = expected;
    check(env, napi_get_cb_info(env, info, &count, values, nullptr, nullptr), "cannot read function arguments");
    return count >= expected;
}

uint32_t u32(napi_env env, napi_value value) {
    uint32_t out = 0;
    check(env, napi_get_value_uint32(env, value, &out), "expected an unsigned handle");
    return out;
}

pxw_world_t world_arg(napi_env env, napi_value value) { return static_cast<pxw_world_t>(u32(env, value)); }
pxw_body_t body_arg(napi_env env, napi_value value) {
    napi_value id;
    if (named(env, value, "id", &id)) return static_cast<pxw_body_t>(u32(env, id));
    return static_cast<pxw_body_t>(u32(env, value));
}

int32_t mode_arg(napi_env env, napi_value desc) {
    napi_value value;
    if (!named(env, desc, "mode", &value)) return PXW_BODY_DYNAMIC;
    char mode[20] = {};
    size_t copied = 0;
    if (napi_get_value_string_utf8(env, value, mode, sizeof(mode), &copied) != napi_ok) return PXW_BODY_DYNAMIC;
    if (std::strcmp(mode, "static") == 0) return PXW_BODY_STATIC;
    if (std::strcmp(mode, "kinematic") == 0) return PXW_BODY_KINEMATIC;
    return PXW_BODY_DYNAMIC;
}

napi_value body_handle(napi_env env, pxw_body_t id, const char* kind) {
    napi_value result = object(env);
    set(env, result, "id", number(env, id));
    set(env, result, "generation", number(env, id >> 16));
    set(env, result, "kind", string(env, kind));
    return result;
}

napi_value capabilities(napi_env env, napi_callback_info) {
    bool available = true;
#if PXW_NODE_BACKEND_CUDA
    static bool probed = false;
    static bool cuda_available = false;
    if (!probed) {
        const pxw_world_t probe = pxwCreateWorldWithBackend(0.0f, -9.81f, 0.0f, PXW_WORLD_BACKEND_CUDA);
        cuda_available = probe != 0 && pxwStep(probe, 1.0f / 60.0f) != 0;
        if (probe) pxwDestroyWorld(probe);
        probed = true;
    }
    available = cuda_available;
#endif
    napi_value result = object(env);
    set(env, result, "backend", string(env, PXW_NODE_BACKEND_CUDA ? "native-cuda" : "native-cpu"));
    set(env, result, "available", boolean(env, available));
    napi_value physics; check(env, napi_create_array_with_length(env, 1, &physics), "cannot create capabilities");
    check(env, napi_set_element(env, physics, 0, string(env, "upstream-physx")), "cannot set capabilities");
    set(env, result, "physicsFeatures", physics);
    napi_value compute; check(env, napi_create_array_with_length(env, 1, &compute), "cannot create capabilities");
    check(env, napi_set_element(env, compute, 0, string(env, PXW_NODE_BACKEND_CUDA ? "cuda-physx" : "cpu-physx")), "cannot set capabilities");
    set(env, result, "computeFeatures", compute);
    return result;
}

napi_value create_world(napi_env env, napi_callback_info info) {
    napi_value argv[1];
    if (!args(env, info, 1, argv)) return number(env, 0);
    const float fallback[3] = {0.0f, -9.81f, 0.0f};
    float gravity[3];
    if (!vec3(env, argv[0], gravity)) std::copy(fallback, fallback + 3, gravity);
#if PXW_NODE_BACKEND_CUDA
    return number(env, pxwCreateWorldWithBackend(gravity[0], gravity[1], gravity[2], PXW_WORLD_BACKEND_CUDA));
#else
    return number(env, pxwCreateWorld(gravity[0], gravity[1], gravity[2]));
#endif
}

napi_value destroy_world(napi_env env, napi_callback_info info) {
    napi_value argv[1];
    if (!args(env, info, 1, argv)) return boolean(env, false);
    return boolean(env, pxwDestroyWorld(world_arg(env, argv[0])) != 0);
}

napi_value step_world(napi_env env, napi_callback_info info) {
    napi_value argv[2];
    if (!args(env, info, 2, argv)) return boolean(env, false);
    const int ok = pxwStep(world_arg(env, argv[0]), static_cast<float>(as_number(env, argv[1], 0.0)));
    if (!ok) napi_throw_error(env, "ERR_PHYSX_STEP", "PhysX simulation step failed");
    return boolean(env, ok != 0);
}

napi_value add_box(napi_env env, napi_callback_info info) {
    napi_value argv[2];
    if (!args(env, info, 2, argv)) return nullptr;
    const float zero[3] = {0, 0, 0}; const float half[3] = {0.5f, 0.5f, 0.5f};
    float pos[3], ext[3], rotation[4];
    if (!prop_vec3(env, argv[1], "position", pos, zero) || !prop_vec3(env, argv[1], "halfExtents", ext, half) || !prop_quat(env, argv[1], rotation)) {
        napi_throw_type_error(env, "ERR_PHYSX_DESC", "box pose and halfExtents must be finite vectors with a non-zero quaternion"); return nullptr;
    }
    const pxw_world_t world = world_arg(env, argv[0]);
    const pxw_body_t body = pxwCreateBox(world, mode_arg(env, argv[1]), pos[0], pos[1], pos[2],
        ext[0], ext[1], ext[2], static_cast<float>(prop_number(env, argv[1], "mass", 1.0)));
    if (!body) { napi_throw_error(env, "ERR_PHYSX_BODY", "PhysX rejected box descriptor"); return nullptr; }
    if (!set_rotation(env, world, body, pos, rotation)) return nullptr;
    return body_handle(env, body, "box");
}

napi_value add_sphere(napi_env env, napi_callback_info info) {
    napi_value argv[2];
    if (!args(env, info, 2, argv)) return nullptr;
    const float zero[3] = {0, 0, 0}; float pos[3], rotation[4];
    if (!prop_vec3(env, argv[1], "position", pos, zero) || !prop_quat(env, argv[1], rotation)) { napi_throw_type_error(env, "ERR_PHYSX_DESC", "invalid sphere pose"); return nullptr; }
    const pxw_world_t world = world_arg(env, argv[0]);
    const pxw_body_t body = pxwCreateSphere(world, mode_arg(env, argv[1]), pos[0], pos[1], pos[2],
        static_cast<float>(prop_number(env, argv[1], "radius", 0.5)), static_cast<float>(prop_number(env, argv[1], "mass", 1.0)));
    if (!body) { napi_throw_error(env, "ERR_PHYSX_BODY", "PhysX rejected sphere descriptor"); return nullptr; }
    if (!set_rotation(env, world, body, pos, rotation)) return nullptr;
    return body_handle(env, body, "sphere");
}

napi_value add_capsule(napi_env env, napi_callback_info info) {
    napi_value argv[2];
    if (!args(env, info, 2, argv)) return nullptr;
    const float zero[3] = {0, 0, 0}; float pos[3], rotation[4];
    if (!prop_vec3(env, argv[1], "position", pos, zero) || !prop_quat(env, argv[1], rotation)) { napi_throw_type_error(env, "ERR_PHYSX_DESC", "invalid capsule pose"); return nullptr; }
    const pxw_world_t world = world_arg(env, argv[0]);
    const pxw_body_t body = pxwCreateCapsule(world, mode_arg(env, argv[1]), pos[0], pos[1], pos[2],
        static_cast<float>(prop_number(env, argv[1], "radius", 0.5)), static_cast<float>(prop_number(env, argv[1], "halfHeight", 0.5)),
        static_cast<float>(prop_number(env, argv[1], "mass", 1.0)));
    if (!body) { napi_throw_error(env, "ERR_PHYSX_BODY", "PhysX rejected capsule descriptor"); return nullptr; }
    if (!set_rotation(env, world, body, pos, rotation)) return nullptr;
    return body_handle(env, body, "capsule");
}

napi_value add_ground(napi_env env, napi_callback_info info) {
    napi_value argv[2];
    if (!args(env, info, 1, argv)) return nullptr;
    const float zero[3] = {0, 0, 0}; float pos[3] = {0, 0, 0};
    if (args(env, info, 2, argv)) {
        napi_valuetype type;
        check(env, napi_typeof(env, argv[1], &type), "cannot inspect ground descriptor");
        if (type == napi_undefined || type == napi_null) argv[1] = object(env);
        if (!prop_vec3(env, argv[1], "position", pos, zero)) {
            napi_throw_type_error(env, "ERR_PHYSX_DESC", "invalid ground position"); return nullptr;
        }
    }
    const pxw_body_t body = pxwCreatePlane(world_arg(env, argv[0]), pos[0], pos[1], pos[2], 0, 1, 0);
    if (!body) { napi_throw_error(env, "ERR_PHYSX_BODY", "PhysX rejected ground plane"); return nullptr; }
    return body_handle(env, body, "plane");
}

napi_value remove_body(napi_env env, napi_callback_info info) {
    napi_value argv[2]; if (!args(env, info, 2, argv)) return boolean(env, false);
    return boolean(env, pxwDestroyBody(world_arg(env, argv[0]), body_arg(env, argv[1])) != 0);
}

napi_value set_velocity(napi_env env, napi_callback_info info) {
    napi_value argv[3]; if (!args(env, info, 3, argv)) return boolean(env, false);
    float v[3]; if (!vec3(env, argv[2], v)) { napi_throw_type_error(env, "ERR_PHYSX_DESC", "velocity must be a finite 3-vector"); return nullptr; }
    return boolean(env, pxwSetBodyLinearVelocity(world_arg(env, argv[0]), body_arg(env, argv[1]), v, 1) != 0);
}

napi_value get_bodies(napi_env env, napi_callback_info info) {
    napi_value argv[1]; if (!args(env, info, 1, argv)) return nullptr;
    const pxw_world_t world = world_arg(env, argv[0]);
    const int32_t count = pxwGetBodyStates(world, nullptr, 0);
    if (count < 0) { napi_throw_error(env, "ERR_PHYSX_BODY", "cannot enumerate PhysX bodies"); return nullptr; }
    std::vector<pxw_body_state_t> states(static_cast<size_t>(count));
    if (count > 0 && pxwGetBodyStates(world, states.data(), count) != count) { napi_throw_error(env, "ERR_PHYSX_BODY", "cannot read PhysX body states"); return nullptr; }
    napi_value result; check(env, napi_create_array_with_length(env, states.size(), &result), "cannot create body list");
    for (size_t i = 0; i < states.size(); ++i) {
        const auto& state = states[i]; int32_t mode = PXW_BODY_STATIC;
        if (!pxwGetBodyMode(world, state.body, &mode)) continue;
        napi_value item = body_handle(env, state.body, mode == PXW_BODY_STATIC ? "static" : mode == PXW_BODY_KINEMATIC ? "kinematic" : "dynamic");
        set(env, item, "position", array(env, state.position, 3));
        set(env, item, "rotation", array(env, state.rotation, 4));
        set(env, item, "linearVelocity", array(env, state.linear_velocity, 3));
        set(env, item, "angularVelocity", array(env, state.angular_velocity, 3));
        check(env, napi_set_element(env, result, static_cast<uint32_t>(i), item), "cannot set body state");
    }
    return result;
}

napi_value raycast(napi_env env, napi_callback_info info) {
    napi_value argv[3]; if (!args(env, info, 3, argv)) return nullptr;
    float from[3], to[3];
    if (!vec3(env, argv[1], from) || !vec3(env, argv[2], to)) { napi_throw_type_error(env, "ERR_PHYSX_QUERY", "ray endpoints must be finite 3-vectors"); return nullptr; }
    float direction[3] = {to[0]-from[0], to[1]-from[1], to[2]-from[2]};
    const float distance = std::sqrt(direction[0]*direction[0] + direction[1]*direction[1] + direction[2]*direction[2]);
    if (distance <= 0) return boolean(env, false);
    for (float& component : direction) component /= distance;
    pxw_query_hit_t hit{};
    const int found = pxwRaycast(world_arg(env, argv[0]), from, direction, distance, &hit);
    if (found < 0) { napi_throw_error(env, "ERR_PHYSX_QUERY", "PhysX raycast failed"); return nullptr; }
    if (!hit.hit) return boolean(env, false);
    napi_value result = object(env);
    set(env, result, "hit", boolean(env, true)); set(env, result, "body", number(env, hit.body));
    set(env, result, "position", array(env, hit.position, 3)); set(env, result, "normal", array(env, hit.normal, 3));
    set(env, result, "distance", number(env, hit.distance));
    return result;
}

napi_value serialize_world(napi_env env, napi_callback_info info) {
    napi_value argv[1]; if (!args(env, info, 1, argv)) return nullptr;
    const pxw_world_t world = world_arg(env, argv[0]);
    const int32_t size = pxwGetSerializedWorldSize(world);
    if (size < 0) { napi_throw_error(env, "ERR_PHYSX_SERIALIZE", "cannot size PhysX snapshot"); return nullptr; }
    std::vector<uint8_t> bytes(static_cast<size_t>(size));
    if (size && pxwSerializeWorld(world, bytes.data(), size) != size) { napi_throw_error(env, "ERR_PHYSX_SERIALIZE", "cannot serialize PhysX snapshot"); return nullptr; }
    napi_value result; void* data = nullptr;
    check(env, napi_create_arraybuffer(env, bytes.size(), &data, &result), "cannot create snapshot buffer");
    if (!bytes.empty()) std::copy(bytes.begin(), bytes.end(), static_cast<uint8_t*>(data));
    return result;
}

napi_value restore_world(napi_env env, napi_callback_info info) {
    napi_value argv[2]; if (!args(env, info, 2, argv)) return boolean(env, false);
    bool is_buffer = false; check(env, napi_is_arraybuffer(env, argv[1], &is_buffer), "cannot inspect snapshot");
    if (!is_buffer) { napi_throw_type_error(env, "ERR_PHYSX_SERIALIZE", "snapshot must be an ArrayBuffer"); return nullptr; }
    void* data = nullptr; size_t size = 0; check(env, napi_get_arraybuffer_info(env, argv[1], &data, &size), "cannot read snapshot");
    if (size > static_cast<size_t>(INT32_MAX)) { napi_throw_range_error(env, "ERR_PHYSX_SERIALIZE", "snapshot too large"); return nullptr; }
    return boolean(env, pxwDeserializeWorld(world_arg(env, argv[0]), static_cast<const uint8_t*>(data), static_cast<int32_t>(size)) >= 0);
}

napi_value init(napi_env env, napi_value exports) {
    napi_property_descriptor methods[] = {
        {"getCapabilities", nullptr, capabilities, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"createWorld", nullptr, create_world, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"destroyWorld", nullptr, destroy_world, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"step", nullptr, step_world, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"addBox", nullptr, add_box, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"addSphere", nullptr, add_sphere, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"addCapsule", nullptr, add_capsule, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"addGroundPlane", nullptr, add_ground, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"removeBody", nullptr, remove_body, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"setVelocity", nullptr, set_velocity, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"getBodies", nullptr, get_bodies, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"raycast", nullptr, raycast, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"serialize", nullptr, serialize_world, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"restore", nullptr, restore_world, nullptr, nullptr, nullptr, napi_default, nullptr},
    };
    check(env, napi_define_properties(env, exports, sizeof(methods)/sizeof(methods[0]), methods), "cannot initialize PhysX Node API");
    return exports;
}

} // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
