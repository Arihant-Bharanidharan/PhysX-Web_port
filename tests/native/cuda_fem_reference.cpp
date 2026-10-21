#include "PxPhysicsAPI.h"
#include "PxDeformableVolume.h"
#include "extensions/PxDeformableVolumeExt.h"
#include "extensions/PxCudaHelpersExt.h"
#include "cudamanager/PxCudaContextManager.h"
#include "extensions/PxDefaultCpuDispatcher.h"
#include "extensions/PxDefaultSimulationFilterShader.h"
#include <cmath>
#include <cstdio>

class FemErrorCallback final : public physx::PxErrorCallback {
public: void reportError(physx::PxErrorCode::Enum c, const char* m, const char* f, int l) override {
    std::fprintf(stderr, "physx_error=%d %s (%s:%d)\n", int(c), m, f, l);
}};

int main() {
    using namespace physx;
    PxDefaultAllocator allocator; FemErrorCallback errors;
    PxFoundation* foundation = PxCreateFoundation(PX_PHYSICS_VERSION, allocator, errors);
    if (!foundation) return 1;
    PxCudaContextManagerDesc cudaDesc;
    PxCudaContextManager* cuda = PxCreateCudaContextManager(*foundation, cudaDesc, nullptr);
    if (!cuda || !cuda->contextIsValid()) return 2;
    PxTolerancesScale scale;
    PxPhysics* physics = PxCreatePhysics(PX_PHYSICS_VERSION, *foundation, scale, true, nullptr);
    PxDefaultCpuDispatcher* dispatcher = PxDefaultCpuDispatcherCreate(1);
    PxSceneDesc sd(scale); sd.gravity = PxVec3(0.f, -9.81f, 0.f); sd.cudaContextManager = cuda;
    sd.flags |= PxSceneFlag::eENABLE_GPU_DYNAMICS | PxSceneFlag::eENABLE_PCM;
    sd.broadPhaseType = PxBroadPhaseType::eGPU; sd.cpuDispatcher = dispatcher;
    sd.filterShader = PxDefaultSimulationFilterShader;
    PxScene* scene = physics->createScene(sd);
    PxDeformableVolumeMaterial* mat = physics->createDeformableVolumeMaterial(30000.f, 0.45f, 0.2f, 0.01f);
    PxDeformableVolume* volume = PxDeformableVolumeExt::createDeformableVolumeBox(
        PxTransform(PxVec3(0.f, 4.f, 0.f)), PxVec3(1.f, 1.f, 1.f), *mat, *cuda, -1.f, 100.f, 4u, 1.f);
    bool ok = scene && mat && volume;
    PxShape* shape = nullptr; PxVec4 initial(0.f), final(0.f);
    PxVec4 *simPos = nullptr, *simVel = nullptr, *collPos = nullptr, *restPos = nullptr;
    PxU32 vertexCount = 0;
    if (ok) {
        PxTetrahedronMesh* simMesh = volume->getSimulationMesh();
        // createDeformableVolumeBox is the upstream constructor for a boxed
        // deformable instance; do not attach a second ad-hoc shape here.
        ok = simMesh != nullptr;
        // The box helper owns its cooked initial buffers; no second upload is
        // performed until a valid collision mirror is available.
        if (ok) ok = scene->addActor(*volume);
        if (ok) {
            vertexCount = simMesh->getNbVertices();
            PxVec4* d = volume->getSimPositionInvMassBufferD();
            Ext::PxCudaHelpersExt::copyDToH(*cuda, &initial, d, 1);
            for (int i = 0; i < 30; ++i) { scene->simulate(1.f / 60.f); if (!scene->fetchResults(true)) { ok = false; break; } }
            Ext::PxCudaHelpersExt::copyDToH(*cuda, &final, d, 1);
        }
    }
    const bool finite = std::isfinite(final.x) && std::isfinite(final.y) && std::isfinite(final.z);
    const bool moved = final.y < initial.y - 0.001f;
    std::printf("cuda_fem device=\"%s\" vertices=%u initial=(%.6f,%.6f,%.6f) final=(%.6f,%.6f,%.6f) finite=%s moved=%s\n",
        cuda->getDeviceName() ? cuda->getDeviceName() : "unknown", vertexCount,
        initial.x, initial.y, initial.z, final.x, final.y, final.z,
        finite ? "true" : "false", moved ? "true" : "false");
    if (scene && volume) scene->removeActor(*volume);
    if (shape) shape->release();
    if (volume) volume->release();
    if (mat) mat->release();
    if (scene) scene->release();
    if (dispatcher) dispatcher->release();
    if (physics) physics->release();
    cuda->release(); foundation->release();
    return ok && finite && moved ? 0 : 3;
}
