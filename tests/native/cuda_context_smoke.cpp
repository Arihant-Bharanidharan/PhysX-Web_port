#include "PxPhysicsAPI.h"
#include "cudamanager/PxCudaContextManager.h"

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
    physx::PxDefaultAllocator allocator;
    SmokeErrorCallback errorCallback;
    physx::PxFoundation* foundation = PxCreateFoundation(PX_PHYSICS_VERSION, allocator, errorCallback);
    if (!foundation)
    {
        std::fprintf(stderr, "foundation_create=fail\n");
        return 1;
    }

    physx::PxCudaContextManagerDesc desc;
    physx::PxCudaContextManager* context = PxCreateCudaContextManager(*foundation, desc, nullptr);
    const bool valid = context != nullptr && context->contextIsValid();
    std::printf("cuda_context_created=%s cuda_context_valid=%s\n", context ? "true" : "false", valid ? "true" : "false");

    if (context)
    {
        context->release();
    }
    foundation->release();
    return valid ? 0 : 2;
}
