#include "PxPhysicsAPI.h"
#include <cmath>
#include <cstdio>

using namespace physx;

namespace {
class SmokeErrorCallback final : public PxErrorCallback {
public:
    void reportError(PxErrorCode::Enum code, const char* message, const char* file, int line) override {
        std::fprintf(stderr, "physx_error code=%u %s (%s:%d)\n", unsigned(code), message, file, line);
    }
};

struct Result { bool ok = false; PxVec3 p = PxVec3(0); };

Result run(bool cuda, SmokeErrorCallback& errors) {
    PxDefaultAllocator allocator;
    PxFoundation* foundation = PxCreateFoundation(PX_PHYSICS_VERSION, allocator, errors);
    if (!foundation) return {};
    PxCudaContextManager* cudaContext = nullptr;
    if (cuda) {
        PxCudaContextManagerDesc desc;
        cudaContext = PxCreateCudaContextManager(*foundation, desc, nullptr);
        if (!cudaContext || !cudaContext->contextIsValid()) return {};
    }
    PxPhysics* physics = PxCreatePhysics(PX_PHYSICS_VERSION, *foundation, PxTolerancesScale(), false, nullptr);
    if (!physics) return {};
    PxDefaultCpuDispatcher* dispatcher = PxDefaultCpuDispatcherCreate(2);
    PxSceneDesc sceneDesc(physics->getTolerancesScale());
    sceneDesc.gravity = PxVec3(0, -9.81f, 0);
    sceneDesc.cpuDispatcher = dispatcher;
    sceneDesc.filterShader = PxDefaultSimulationFilterShader;
    if (cuda) {
        sceneDesc.cudaContextManager = cudaContext;
        sceneDesc.flags |= PxSceneFlag::eENABLE_GPU_DYNAMICS;
        sceneDesc.flags |= PxSceneFlag::eENABLE_PCM;
    }
    PxScene* scene = physics->createScene(sceneDesc);
    if (!scene) return {};
    PxMaterial* material = physics->createMaterial(0.5f, 0.5f, 0.2f);
    PxRigidDynamic* body = physics->createRigidDynamic(PxTransform(PxVec3(0, 5, 0)));
    PxShape* shape = physics->createShape(PxBoxGeometry(0.5f, 0.5f, 0.5f), *material);
    if (!material || !body || !shape || !body->attachShape(*shape)) return {};
    PxRigidBodyExt::updateMassAndInertia(*body, 1.0f);
    scene->addActor(*body);
    for (int i = 0; i < 60; ++i) {
        scene->simulate(1.0f / 60.0f);
        if (!scene->fetchResults(true)) return {};
    }
    Result result;
    result.p = body->getGlobalPose().p;
    result.ok = std::isfinite(result.p.y);
    scene->removeActor(*body);
    body->release(); shape->release(); material->release(); scene->release();
    dispatcher->release(); physics->release();
    if (cudaContext) cudaContext->release();
    foundation->release();
    return result;
}
}

int main() {
    SmokeErrorCallback errors;
    const Result cpu = run(false, errors);
    const Result gpu = run(true, errors);
    const float delta = std::fabs(cpu.p.y - gpu.p.y);
    std::printf("cpu_cuda_compare cpu_ok=%s gpu_ok=%s cpu_y=%.6f gpu_y=%.6f delta=%.6f\n",
        cpu.ok ? "true" : "false", gpu.ok ? "true" : "false", cpu.p.y, gpu.p.y, delta);
    return (cpu.ok && gpu.ok && delta < 0.25f) ? 0 : 1;
}
