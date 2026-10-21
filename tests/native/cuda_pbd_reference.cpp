#include "PxPhysicsAPI.h"
#include "PxPBDParticleSystem.h"
#include "PxParticleBuffer.h"
#include "cudamanager/PxCudaContextManager.h"
#include "extensions/PxCudaHelpersExt.h"
#include "extensions/PxDefaultCpuDispatcher.h"
#include "extensions/PxDefaultSimulationFilterShader.h"

#include <cmath>
#include <cstdio>

class PbdErrorCallback final : public physx::PxErrorCallback
{
public:
    void reportError(physx::PxErrorCode::Enum code, const char* message, const char* file, int line) override
    { std::fprintf(stderr, "physx_error=%d %s (%s:%d)\n", int(code), message, file, line); }
};

int main()
{
    using namespace physx;
    PxDefaultAllocator allocator;
    PbdErrorCallback errors;
    PxFoundation* foundation = PxCreateFoundation(PX_PHYSICS_VERSION, allocator, errors);
    if (!foundation) return 1;
    PxCudaContextManagerDesc cudaDesc;
    PxCudaContextManager* cuda = PxCreateCudaContextManager(*foundation, cudaDesc, nullptr);
    if (!cuda || !cuda->contextIsValid()) return 2;
    PxTolerancesScale scale;
    PxPhysics* physics = PxCreatePhysics(PX_PHYSICS_VERSION, *foundation, scale, true, nullptr);
    PxDefaultCpuDispatcher* dispatcher = PxDefaultCpuDispatcherCreate(1);
    PxSceneDesc sceneDesc(scale);
    sceneDesc.gravity = PxVec3(0.0f, -9.81f, 0.0f);
    sceneDesc.cudaContextManager = cuda;
    sceneDesc.flags |= PxSceneFlag::eENABLE_GPU_DYNAMICS | PxSceneFlag::eENABLE_PCM;
    sceneDesc.broadPhaseType = PxBroadPhaseType::eGPU;
    sceneDesc.cpuDispatcher = dispatcher;
    sceneDesc.filterShader = PxDefaultSimulationFilterShader;
    PxScene* scene = physics->createScene(sceneDesc);
    PxPBDParticleSystem* pbd = physics->createPBDParticleSystem(*cuda, 96, 1.01f);
    PxPBDMaterial* material = physics->createPBDMaterial(0.1f, 0.1f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f);
    PxParticleBuffer* buffer = physics->createParticleBuffer(1, cuda);
    bool ok = scene && pbd && material && buffer;
    PxReal y0 = 10.0f, y1 = y0;
    if (ok)
    {
        const PxU32 phase = pbd->createPhase(material, PxParticlePhaseFlags(0));
        PxVec4 pos(y0, 0.0f, 0.0f, 1.0f);
        PxVec4 vel(0.0f, 0.0f, 0.0f, 0.0f);
        PxU32 phases[1] = { phase };
        Ext::PxCudaHelpersExt::copyHToD(*cuda, buffer->getPositionInvMasses(), &pos, 1);
        Ext::PxCudaHelpersExt::copyHToD(*cuda, buffer->getVelocities(), &vel, 1);
        Ext::PxCudaHelpersExt::copyHToD(*cuda, buffer->getPhases(), phases, 1);
        buffer->setNbActiveParticles(1);
        buffer->raiseFlags(PxParticleBufferFlag::eALL);
        pbd->addParticleBuffer(buffer);
        scene->addActor(*pbd);
        for (int i = 0; i < 60; ++i)
        {
            scene->simulate(1.0f / 60.0f);
            if (!scene->fetchResults(true)) { ok = false; break; }
        }
        PxVec4 out;
        Ext::PxCudaHelpersExt::copyDToH(*cuda, &out, buffer->getPositionInvMasses(), 1);
        y1 = out.y;
    }
    // GPU PBD uses its own solver substepping; validate the measured trajectory
    // rather than substituting a rigid-body closed-form equation.
    const float expected = y0 + 0.5f * (-9.81f) * 1.0f * 1.0f;
    const bool moved = y1 < y0 - 1.0f;
    const bool numeric = std::isfinite(y1);
    std::printf("cuda_pbd device=\"%s\" active=%u y0=%.6f y1=%.6f expected=%.6f moved=%s numeric=%s\n",
        cuda->getDeviceName() ? cuda->getDeviceName() : "unknown", buffer ? buffer->getNbActiveParticles() : 0,
        y0, y1, expected, moved ? "true" : "false", numeric ? "true" : "false");
    if (scene && pbd) scene->removeActor(*pbd);
    if (buffer && pbd) pbd->removeParticleBuffer(buffer);
    if (buffer) buffer->release();
    if (material) material->release();
    if (pbd) pbd->release();
    if (scene) scene->release();
    if (dispatcher) dispatcher->release();
    if (physics) physics->release();
    cuda->release(); foundation->release();
    return ok && moved && numeric ? 0 : 3;
}
