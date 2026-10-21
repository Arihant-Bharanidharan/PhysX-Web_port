#include "PxPhysicsAPI.h"
#include "PxDeformableSurface.h"
#include "extensions/PxDeformableSurfaceExt.h"
#include "extensions/PxCudaHelpersExt.h"
#include "cudamanager/PxCudaContextManager.h"
#include "extensions/PxDefaultCpuDispatcher.h"
#include "extensions/PxDefaultSimulationFilterShader.h"
#include "cooking/PxCooking.h"
#include <cmath>
#include <cstdio>
#include <vector>

class SurfaceErrorCallback final : public physx::PxErrorCallback {
public: void reportError(physx::PxErrorCode::Enum c, const char* m, const char* f, int l) override {
    std::fprintf(stderr, "physx_error=%d %s (%s:%d)\n", int(c), m, f, l);
}};

int main() {
    using namespace physx;
    PxDefaultAllocator allocator; SurfaceErrorCallback errors;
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
    sd.broadPhaseType = PxBroadPhaseType::eGPU; sd.gpuMaxNumPartitions = 8; sd.solverType = PxSolverType::eTGS; sd.cpuDispatcher = dispatcher;
    sd.filterShader = PxDefaultSimulationFilterShader;
    PxScene* scene = physics->createScene(sd);
    PxDeformableSurfaceMaterial* mat = physics->createDeformableSurfaceMaterial(1.e8f, 0.3f, 0.5f, 0.01f, 0.001f);
    constexpr PxU32 side = 4, vertexCount = side * side;
    std::vector<PxVec3> verts(vertexCount);
    std::vector<PxU32> indices;
    for (PxU32 x = 0; x < side; ++x) for (PxU32 z = 0; z < side; ++z)
        verts[x * side + z] = PxVec3(-1.f + 2.f * x / (side - 1), 0.f, -1.f + 2.f * z / (side - 1));
    for (PxU32 x = 1; x < side; ++x) for (PxU32 z = 1; z < side; ++z) {
        const PxU32 a = (x - 1) * side + (z - 1), b = x * side + (z - 1), c = (x - 1) * side + z, d = x * side + z;
        indices.insert(indices.end(), {a, b, c, c, b, d});
    }
    PxTriangleMeshDesc meshDesc; meshDesc.points.count = vertexCount; meshDesc.points.stride = sizeof(PxVec3); meshDesc.points.data = verts.data();
    meshDesc.triangles.count = PxU32(indices.size() / 3); meshDesc.triangles.stride = 3 * sizeof(PxU32); meshDesc.triangles.data = indices.data();
    PxCookingParams cookingParams(scale);
    cookingParams.meshWeldTolerance = 0.001f;
    cookingParams.meshPreprocessParams = PxMeshPreprocessingFlags(PxMeshPreprocessingFlag::eWELD_VERTICES | PxMeshPreprocessingFlag::eENABLE_VERT_MAPPING);
    cookingParams.buildTriangleAdjacencies = false;
    cookingParams.buildGPUData = true;
    cookingParams.midphaseDesc = PxMeshMidPhase::eBVH34;
    PxTriangleMesh* mesh = PxCreateTriangleMesh(cookingParams, meshDesc, physics->getPhysicsInsertionCallback());
    PxDeformableSurface* surface = physics->createDeformableSurface(*cuda);
    bool ok = scene && mat && mesh && surface;
    PxShape* shape = nullptr; PxVec4 initial(0.f), final(0.f);
    PxDeformableSurfaceMaterial* materials[1] = { mat };
    if (ok) {
        std::fprintf(stderr, "mesh_vertices=%u mesh_triangles=%u\n", mesh->getNbVertices(), mesh->getNbTriangles());
        PxShapeFlags shapeFlags = PxShapeFlag::eVISUALIZATION | PxShapeFlag::eSCENE_QUERY_SHAPE | PxShapeFlag::eSIMULATION_SHAPE;
        shape = physics->createShape(PxTriangleMeshGeometry(mesh), materials, 1, true, shapeFlags);
        const bool attached = shape && surface->attachShape(*shape);
        std::fprintf(stderr, "shape_created=%s attach=%s\n", shape ? "true" : "false", attached ? "true" : "false");
        ok = attached;
        ok = scene->addActor(*surface);
        if (ok) {
            std::vector<PxVec3> velocities(vertexCount, PxVec3(0.f));
            PxVec4 *posPinned = nullptr, *velPinned = nullptr, *restPinned = nullptr;
            PxU32 n = PxDeformableSurfaceExt::allocateAndInitializeHostMirror(*surface, verts.data(), velocities.data(), verts.data(), 0.5f, PxTransform(PxVec3(0.f, 4.f, 0.f)), cuda, posPinned, velPinned, restPinned);
            std::vector<PxReal> triangleMasses(meshDesc.triangles.count, 0.005f);
            if (n != vertexCount) ok = false;
            if (ok) {
                for (PxU32 z = 0; z < side; ++z) posPinned[z].w = 0.f;
                PxDeformableSurfaceExt::distributeTriangleMassToVertices(*surface, triangleMasses.data(), posPinned);
                PxShape* attachedShape = surface->getShape();
                attachedShape->setContactOffset(0.02f); attachedShape->setRestOffset(0.01f);
                attachedShape->setDeformableSurfaceMaterials(materials, 1);
                PxDeformableSurfaceExt::copyToDevice(*surface, PxDeformableSurfaceDataFlag::eALL, vertexCount, posPinned, velPinned, restPinned);
            }
            PX_EXT_PINNED_MEMORY_FREE(*cuda, posPinned);
            PX_EXT_PINNED_MEMORY_FREE(*cuda, velPinned);
            PX_EXT_PINNED_MEMORY_FREE(*cuda, restPinned);
            Ext::PxCudaHelpersExt::copyDToH(*cuda, &initial, surface->getPositionInvMassBufferD(), 1);
            for (int i = 0; i < 30; ++i) { scene->simulate(1.f / 60.f); if (!scene->fetchResults(true)) { ok = false; break; } }
            Ext::PxCudaHelpersExt::copyDToH(*cuda, &final, surface->getPositionInvMassBufferD(), 1);
        }
    }
    const bool finite = std::isfinite(final.x) && std::isfinite(final.y) && std::isfinite(final.z);
    const bool moved = final.y < initial.y - 0.001f;
    std::printf("cuda_deformable device=\"%s\" vertices=%u initial=(%.6f,%.6f,%.6f) final=(%.6f,%.6f,%.6f) finite=%s moved=%s\n",
        cuda->getDeviceName() ? cuda->getDeviceName() : "unknown", vertexCount, initial.x, initial.y, initial.z, final.x, final.y, final.z,
        finite ? "true" : "false", moved ? "true" : "false");
    if (scene && surface) scene->removeActor(*surface);
    if (shape) shape->release(); if (surface) surface->release(); if (mesh) mesh->release(); if (mat) mat->release();
    if (scene) scene->release(); if (dispatcher) dispatcher->release(); if (physics) physics->release(); cuda->release(); foundation->release();
    return ok && finite && moved ? 0 : 3;
}
