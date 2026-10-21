// Test-only M19 PCM trace context. This header is inert unless the diagnostic
// build explicitly defines PXW_M19_PCM_TRACE.
#if defined(PXW_M19_PCM_TRACE)
namespace physx
{
namespace Gu
{
extern thread_local const char* gPxwM19PcmTraceFixture;
}
}
#endif
