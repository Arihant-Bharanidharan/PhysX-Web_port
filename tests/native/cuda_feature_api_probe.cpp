#include "PxPhysicsAPI.h"
#include <cstdio>

using namespace physx;

namespace {
class Errors final : public PxErrorCallback {
public:
    void reportError(PxErrorCode::Enum, const char* message, const char*, int) override {
        std::fprintf(stderr, "physx_error %s\n", message);
    }
};
}

int main() {
    Errors errors;
    PxDefaultAllocator allocator;
    PxFoundation* foundation = PxCreateFoundation(PX_PHYSICS_VERSION, allocator, errors);
    if (!foundation) return 1;
    PxCudaContextManagerDesc cuda_desc;
    PxCudaContextManager* cuda = PxCreateCudaContextManager(*foundation, cuda_desc, nullptr);
    if (!cuda || !cuda->contextIsValid()) return 2;
    PxPhysics* physics = PxCreatePhysics(PX_PHYSICS_VERSION, *foundation, PxTolerancesScale(), false, nullptr);
    if (!physics) return 3;
    PxDefaultCpuDispatcher* dispatcher = PxDefaultCpuDispatcherCreate(2);
    PxSceneDesc scene_desc(physics->getTolerancesScale());
    scene_desc.gravity = PxVec3(0.f, -9.81f, 0.f);
    scene_desc.cudaContextManager = cuda;
    scene_desc.cpuDispatcher = dispatcher;
    scene_desc.filterShader = PxDefaultSimulationFilterShader;
    scene_desc.flags |= PxSceneFlag::eENABLE_GPU_DYNAMICS;
    scene_desc.broadPhaseType = PxBroadPhaseType::eGPU;
    scene_desc.flags |= PxSceneFlag::eENABLE_PCM;
    PxScene* scene = physics->createScene(scene_desc);
    if (!scene) return 4;
    PxPBDParticleSystem* pbd = physics->createPBDParticleSystem(*cuda);
    PxDeformableVolume* volume = physics->createDeformableVolume(*cuda);
    PxDeformableSurface* surface = physics->createDeformableSurface(*cuda);
    const bool pbd_ok = pbd != nullptr;
    const bool volume_ok = volume != nullptr;
    const bool surface_ok = surface != nullptr;
    if (pbd) scene->addActor(*pbd);
    // The volume/surface objects are API-creation probes only here: PhysX
    // requires cooked simulation meshes/shapes before they can be attached.
    // Do not claim scene integration until those assets are supplied.
    bool stepped = false;
    if (pbd_ok || volume_ok || surface_ok) {
        scene->simulate(1.f / 60.f);
        stepped = scene->fetchResults(true);
    }
    if (pbd) pbd->release();
    if (volume) volume->release();
    if (surface) surface->release();
    std::printf("cuda_feature_api pbd=%s fem_volume=%s deformable_surface=%s scene_step=%s\n",
        pbd_ok ? "available" : "unavailable", volume_ok ? "available" : "unavailable",
        surface_ok ? "available" : "unavailable", stepped ? "true" : "false");
    scene->release();
    dispatcher->release();
    physics->release();
    cuda->release();
    foundation->release();
    return (pbd_ok || volume_ok || surface_ok) && stepped ? 0 : 5;
}
