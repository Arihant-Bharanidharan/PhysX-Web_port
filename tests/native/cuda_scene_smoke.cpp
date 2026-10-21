#include "PxPhysicsAPI.h"
#include "cudamanager/PxCudaContextManager.h"
#include "extensions/PxDefaultCpuDispatcher.h"
#include "extensions/PxDefaultSimulationFilterShader.h"

#include <cstdio>

class SmokeErrorCallback final : public physx::PxErrorCallback
{
public:
    void reportError(physx::PxErrorCode::Enum code, const char* message, const char* file, int line) override
    {
        std::fprintf(stderr, "physx_error=%d %s (%s:%d)\n", int(code), message, file, line);
    }
};

int main()
{
    std::fprintf(stderr, "stage=foundation\n");
    physx::PxDefaultAllocator allocator;
    SmokeErrorCallback errorCallback;
    physx::PxFoundation* foundation = PxCreateFoundation(PX_PHYSICS_VERSION, allocator, errorCallback);
    if (!foundation)
        return 1;

    physx::PxCudaContextManagerDesc cudaDesc;
    std::fprintf(stderr, "stage=cuda_create\n");
    physx::PxCudaContextManager* cuda = PxCreateCudaContextManager(*foundation, cudaDesc, nullptr);
    if (!cuda || !cuda->contextIsValid())
    {
        std::fprintf(stderr, "cuda_context_invalid\n");
        if (cuda) cuda->release();
        foundation->release();
        return 2;
    }

    physx::PxTolerancesScale scale;
    std::fprintf(stderr, "stage=physics_create\n");
    physx::PxPhysics* physics = PxCreatePhysics(PX_PHYSICS_VERSION, *foundation, scale, true, nullptr);
    physx::PxDefaultCpuDispatcher* dispatcher = physx::PxDefaultCpuDispatcherCreate(1);
    physx::PxSceneDesc sceneDesc(scale);
    sceneDesc.gravity = physx::PxVec3(0.0f, -9.81f, 0.0f);
    sceneDesc.cudaContextManager = cuda;
    sceneDesc.flags |= physx::PxSceneFlag::eENABLE_GPU_DYNAMICS;
    sceneDesc.broadPhaseType = physx::PxBroadPhaseType::eGPU;
    sceneDesc.flags |= physx::PxSceneFlag::eENABLE_PCM;
    sceneDesc.cpuDispatcher = dispatcher;
    sceneDesc.filterShader = physx::PxDefaultSimulationFilterShader;
    std::fprintf(stderr, "stage=scene_create\n");
    physx::PxScene* scene = physics ? physics->createScene(sceneDesc) : nullptr;
    const bool created = scene != nullptr;
    bool simulated = false;
    if (scene)
    {
        std::fprintf(stderr, "stage=simulate\n");
        scene->simulate(1.0f / 60.0f);
        std::fprintf(stderr, "stage=fetch\n");
        simulated = scene->fetchResults(true);
        scene->release();
    }
    std::printf("cuda_scene_created=%s cuda_scene_step=%s\n", created ? "true" : "false", simulated ? "true" : "false");

    if (dispatcher) dispatcher->release();
    if (physics) physics->release();
    cuda->release();
    foundation->release();
    return created && simulated ? 0 : 3;
}
