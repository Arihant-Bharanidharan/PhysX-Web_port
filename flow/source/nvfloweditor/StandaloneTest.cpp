// SPDX-FileCopyrightText: Copyright (c) 2014-2025 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: BSD-3-Clause
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions
// are met:
//  * Redistributions of source code must retain the above copyright
//    notice, this list of conditions and the following disclaimer.
//  * Redistributions in binary form must reproduce the above copyright
//    notice, this list of conditions and the following disclaimer in the
//    documentation and/or other materials provided with the distribution.
//  * Neither the name of NVIDIA CORPORATION nor the names of its
//    contributors may be used to endorse or promote products derived
//    from this software without specific prior written permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS ''AS IS'' AND ANY
// EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
// IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
// PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL THE COPYRIGHT OWNER OR
// CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
// EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
// PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
// PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
// OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
// (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
// OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <stdarg.h>
#include <chrono>
#include <string.h>

#include "NvFlowLoader.h"

struct FlowStandaloneInstance;
struct FlowStandaloneBuffer;
struct FlowStandaloneSemaphore;

static const char* flowOracleStage = "startup";
static std::chrono::steady_clock::time_point flowOracleStageStart;

static bool flowOracleReadEnv(const char* name, char* value, size_t valueSize)
{
#if defined(_WIN32)
    size_t valueLength = 0u;
    return getenv_s(&valueLength, value, valueSize, name) == 0 && valueLength > 0u;
#else
    const char* source = getenv(name);
    if (!source || valueSize == 0u)
    {
        return false;
    }
    snprintf(value, valueSize, "%s", source);
    return true;
#endif
}

static void flowOracleMark(uint32_t frame, const char* stage, const char* event)
{
    const auto now = std::chrono::steady_clock::now();
    if (strcmp(event, "end") == 0)
    {
        const double elapsedMs = std::chrono::duration<double, std::milli>(now - flowOracleStageStart).count();
        printf("[FLOW_ORACLE] frame=%u stage=%s event=end elapsed_ms=%.3f\n", frame, stage, elapsedMs);
    }
    else
    {
        flowOracleStage = stage;
        flowOracleStageStart = now;
        printf("[FLOW_ORACLE] frame=%u stage=%s event=begin t_ms=%.3f\n", frame, stage,
            std::chrono::duration<double, std::milli>(now.time_since_epoch()).count());
    }
    fflush(stdout);
}

static uint64_t flowOracleChecksum64(const uint8_t* data, uint64_t size)
{
    uint64_t checksum = 14695981039346656037ull;
    for (uint64_t idx = 0u; data && idx < size; idx++)
    {
        checksum ^= data[idx];
        checksum *= 1099511628211ull;
    }
    return checksum;
}

struct FlowStandaloneOutput
{
    FlowStandaloneBuffer* temperatureNanoVdb;
    FlowStandaloneBuffer* fuelNanoVdb;
    FlowStandaloneBuffer* burnNanoVdb;
    FlowStandaloneBuffer* smokeNanoVdb;
    FlowStandaloneBuffer* velocityNanoVdb;
    FlowStandaloneBuffer* divergenceNanoVdb;

    uint64_t currentFrame;
    uint64_t readbackFrame;
    uint8_t* temperatureNanoVdbReadback;
    uint64_t temperatureNanoVdbReadbackSize;
    uint8_t* fuelNanoVdbReadback;
    uint64_t fuelNanoVdbReadbackSize;
    uint8_t* burnNanoVdbReadback;
    uint64_t burnNanoVdbReadbackSize;
    uint8_t* smokeNanoVdbReadback;
    uint64_t smokeNanoVdbReadbackSize;
    uint8_t* velocityNanoVdbReadback;
    uint64_t velocityNanoVdbReadbackSize;
    uint8_t* divergenceNanoVdbReadback;
    uint64_t divergenceNanoVdbReadbackSize;
};

struct FlowStandaloneInstance
{
    NvFlowLoader loader = {};
    NvFlowContextInterface contextInterface = {};

    NvFlowDeviceManager* deviceManager = nullptr;
    NvFlowDevice* device = nullptr;
    NvFlowDeviceQueue* deviceQueue = nullptr;

    NvFlowGrid* grid = nullptr;
    NvFlowGridParamsNamed* gridParamsNamed = nullptr;

    NvFlowBuffer* temperatureNanoVdb = nullptr;
    NvFlowBuffer* fuelNanoVdb = nullptr;
    NvFlowBuffer* burnNanoVdb = nullptr;
    NvFlowBuffer* smokeNanoVdb = nullptr;
    NvFlowBuffer* velocityNanoVdb = nullptr;
    NvFlowBuffer* divergenceNanoVdb = nullptr;

    bool invalid = false;
};

static void flowLoaderError(const char* str, void* userdata)
{
    printf("omni.flow.usd failed to load Flow library!!!\n%s\n", str);
}

static void logPrint(NvFlowLogLevel level, const char* format, ...)
{
    va_list args;
    va_start(args, format);

    char buf[256u];
    buf[0u] = '\0';

    const char* prefix = "Unknown";
    if (level == eNvFlowLogLevel_error)
    {
        vsnprintf(buf, 256u, format, args);
        printf("FlowError: %s\n", buf);
    }
    else if (level == eNvFlowLogLevel_warning)
    {
        vsnprintf(buf, 256u, format, args);
        printf("FlowWarn: %s\n", buf);
    }
    else if (level == eNvFlowLogLevel_info)
    {
        vsnprintf(buf, 256u, format, args);
        printf("FlowInfo: %s\n", buf);
    }

    va_end(args);
}

bool flowStandaloneInitInstance(FlowStandaloneInstance* ptr, uint32_t deviceIdx, bool cudaInteropEnabled, uint32_t maxBlocks)
{
    flowOracleMark(0u, "loader_init", "begin");
    NvFlowLoaderInit(&ptr->loader, flowLoaderError, nullptr);
    flowOracleMark(0u, "loader_init", "end");

    if (!ptr->loader.module_nvflow || !ptr->loader.module_nvflowext)
    {
        printf("FlowStandaloneInstance init() failed!!!\n");
        return false;
    }

    // initialize graphics
    {
        NvFlowBool32 validation = NV_FLOW_TRUE;

        flowOracleMark(0u, "device_manager_create", "begin");
        ptr->deviceManager = ptr->loader.deviceInterface.createDeviceManager(validation, nullptr, 0u);
        flowOracleMark(0u, "device_manager_create", "end");

        if (!ptr->deviceManager)
        {
            printf("FlowStandaloneInstance init() failed: no device manager (Vulkan GPU unavailable)\n");
            return false;
        }

        NvFlowDeviceDesc deviceDesc = {};
        deviceDesc.deviceIndex = deviceIdx;
        deviceDesc.enableExternalUsage = cudaInteropEnabled;
        deviceDesc.logPrint = logPrint;

        flowOracleMark(0u, "vulkan_device_create", "begin");
        ptr->device = ptr->loader.deviceInterface.createDevice(ptr->deviceManager, &deviceDesc);
        flowOracleMark(0u, "vulkan_device_create", "end");

        if (!ptr->device)
        {
            printf("FlowStandaloneInstance init() failed: no device for index %u (Vulkan GPU unavailable)\n", deviceIdx);
            return false;
        }

        flowOracleMark(0u, "queue_acquire", "begin");
        ptr->deviceQueue = ptr->loader.deviceInterface.getDeviceQueue(ptr->device);
        flowOracleMark(0u, "queue_acquire", "end");

        if (!ptr->deviceQueue)
        {
            printf("FlowStandaloneInstance init() failed: no device queue for index %u\n", deviceIdx);
            return false;
        }

        flowOracleMark(0u, "context_interface", "begin");
        NvFlowContextInterface_duplicate(&ptr->contextInterface, ptr->loader.deviceInterface.getContextInterface(ptr->deviceQueue));
        flowOracleMark(0u, "context_interface", "end");
    }

    NvFlowContext* context = ptr->loader.deviceInterface.getContext(ptr->deviceQueue);

    // initialize grid
    {
        NvFlowGridDesc gridDesc = NvFlowGridDesc_default;

        if (maxBlocks > 0u)
        {
            gridDesc.maxLocations = maxBlocks;
        }

        flowOracleMark(0u, "grid_create", "begin");
        ptr->grid = ptr->loader.gridInterface.createGrid(&ptr->contextInterface, context, ptr->loader.opList_orig, ptr->loader.extOpList_orig, &gridDesc);
        char diagnosticsEnabled[8] = {};
        if (flowOracleReadEnv("FLOW_ORACLE_DIAGNOSTICS", diagnosticsEnabled, sizeof(diagnosticsEnabled)))
        {
            fprintf(stderr, "[GRID_CALLER] event=returned\n");
            fflush(stderr);
        }
        flowOracleMark(0u, "grid_create", "end");
        flowOracleMark(0u, "grid_params_create", "begin");
        ptr->gridParamsNamed = ptr->loader.gridParamsInterface.createGridParamsNamed("flowUsd");
        flowOracleMark(0u, "grid_params_create", "end");
    }

    return true;
}

FlowStandaloneInstance* flowStandaloneCreateInstance(uint32_t deviceIdx, bool cudaInteropEnabled, uint32_t maxBlocks)
{
    auto ptr = new FlowStandaloneInstance();

    if (!flowStandaloneInitInstance(ptr, deviceIdx, cudaInteropEnabled, maxBlocks))
    {
        delete ptr;
        return nullptr;
    }

    return ptr;
}

void flowStandaloneDestroyBuffers(FlowStandaloneInstance* ptr)
{
    NvFlowContext* context = ptr->loader.deviceInterface.getContext(ptr->deviceQueue);

    // release old acquires
    if (ptr->temperatureNanoVdb)
    {
        ptr->contextInterface.destroyBuffer(context, ptr->temperatureNanoVdb);
        ptr->temperatureNanoVdb = nullptr;
    }
    if (ptr->fuelNanoVdb)
    {
        ptr->contextInterface.destroyBuffer(context, ptr->fuelNanoVdb);
        ptr->fuelNanoVdb = nullptr;
    }
    if (ptr->burnNanoVdb)
    {
        ptr->contextInterface.destroyBuffer(context, ptr->burnNanoVdb);
        ptr->burnNanoVdb = nullptr;
    }
    if (ptr->smokeNanoVdb)
    {
        ptr->contextInterface.destroyBuffer(context, ptr->smokeNanoVdb);
        ptr->smokeNanoVdb = nullptr;
    }
    if (ptr->velocityNanoVdb)
    {
        ptr->contextInterface.destroyBuffer(context, ptr->velocityNanoVdb);
        ptr->velocityNanoVdb = nullptr;
    }
    if (ptr->velocityNanoVdb)
    {
        ptr->contextInterface.destroyBuffer(context, ptr->velocityNanoVdb);
        ptr->velocityNanoVdb = nullptr;
    }
}

void flowStandaloneDestroyInstance(FlowStandaloneInstance* ptr)
{
    // wait idle
    {
        ptr->loader.deviceInterface.waitIdle(ptr->deviceQueue);
    }

    flowStandaloneDestroyBuffers(ptr);

    // destroy grid
    {
        NvFlowContext* context = ptr->loader.deviceInterface.getContext(ptr->deviceQueue);

        ptr->loader.gridInterface.destroyGrid(context, ptr->grid);
        ptr->loader.gridParamsInterface.destroyGridParamsNamed(ptr->gridParamsNamed);
    }

    // wait idle
    {
        NvFlowUint64 flushedFrameID = 0u;
        ptr->loader.deviceInterface.flush(ptr->deviceQueue, &flushedFrameID, nullptr, nullptr);

        ptr->loader.deviceInterface.waitIdle(ptr->deviceQueue);
    }

    // destroy graphics
    {
        ptr->loader.deviceInterface.destroyDevice(ptr->deviceManager, ptr->device);
        ptr->loader.deviceInterface.destroyDeviceManager(ptr->deviceManager);
    }

    NvFlowLoaderDestroy(&ptr->loader);

    delete ptr;
}

void flowStandaloneUpdateInstance(FlowStandaloneInstance* ptr, double absoluteSimTime, FlowStandaloneOutput* pOutput, bool cpuWait, FlowStandaloneSemaphore* waitSemaphore, FlowStandaloneSemaphore* signalSemaphore)
{
    FlowStandaloneOutput output = {};
    NvFlowGridRenderData renderData = {};

    if (ptr->invalid)
    {
        if (pOutput)
        {
            *pOutput = output;
        }
        return;
    }

    NvFlowBufferAcquire* temperatureNanoVdbAcquire = nullptr;
    NvFlowBufferAcquire* fuelNanoVdbAcquire = nullptr;
    NvFlowBufferAcquire* burnNanoVdbAcquire = nullptr;
    NvFlowBufferAcquire* smokeNanoVdbAcquire = nullptr;
    NvFlowBufferAcquire* velocityNanoVdbAcquire = nullptr;
    NvFlowBufferAcquire* divergenceNanoVdbAcquire = nullptr;

    NvFlowContext* context = ptr->loader.deviceInterface.getContext(ptr->deviceQueue);

    NvFlowGridParams* gridParams = ptr->loader.gridParamsInterface.mapGridParamsNamed(ptr->gridParamsNamed);

    NvFlowGridParamsDesc gridParamsDesc = {};
    NvFlowGridParamsSnapshot* paramsSnapshot = ptr->loader.gridParamsInterface.getParamsSnapshot(gridParams, absoluteSimTime, 0llu);
    if (ptr->loader.gridParamsInterface.mapParamsDesc(gridParams, paramsSnapshot, &gridParamsDesc))
    {
        flowOracleMark((uint32_t)absoluteSimTime, "gpu_dispatch_submit_prepare", "begin");
        ptr->loader.gridInterface.simulate(
            context,
            ptr->grid,
            &gridParamsDesc,
            NV_FLOW_FALSE
        );
        flowOracleMark((uint32_t)absoluteSimTime, "gpu_dispatch_submit_prepare", "end");

        //ptr->loader.gridInterface.offscreen(context, ptr->grid, &gridParamsDesc);

        flowOracleMark((uint32_t)absoluteSimTime, "readback_request", "begin");
        ptr->loader.gridInterface.getRenderData(context, ptr->grid, &renderData);

        if (renderData.nanoVdb.temperatureNanoVdb)
        {
            temperatureNanoVdbAcquire = ptr->contextInterface.enqueueAcquireBuffer(context, renderData.nanoVdb.temperatureNanoVdb);
        }
        if (renderData.nanoVdb.fuelNanoVdb)
        {
            fuelNanoVdbAcquire = ptr->contextInterface.enqueueAcquireBuffer(context, renderData.nanoVdb.fuelNanoVdb);
        }
        if (renderData.nanoVdb.burnNanoVdb)
        {
            burnNanoVdbAcquire = ptr->contextInterface.enqueueAcquireBuffer(context, renderData.nanoVdb.burnNanoVdb);
        }
        if (renderData.nanoVdb.smokeNanoVdb)
        {
            smokeNanoVdbAcquire = ptr->contextInterface.enqueueAcquireBuffer(context, renderData.nanoVdb.smokeNanoVdb);
        }
        if (renderData.nanoVdb.velocityNanoVdb)
        {
            velocityNanoVdbAcquire = ptr->contextInterface.enqueueAcquireBuffer(context, renderData.nanoVdb.velocityNanoVdb);
        }
        if (renderData.nanoVdb.divergenceNanoVdb)
        {
            divergenceNanoVdbAcquire = ptr->contextInterface.enqueueAcquireBuffer(context, renderData.nanoVdb.divergenceNanoVdb);
        }
        flowOracleMark((uint32_t)absoluteSimTime, "readback_request", "end");

        ptr->loader.gridParamsInterface.unmapParamsDesc(gridParams, paramsSnapshot);
    }

    NvFlowUint64 flushedFrameID = 0llu;
    flowOracleMark((uint32_t)absoluteSimTime, "gpu_submit", "begin");
    int deviceReset = ptr->loader.deviceInterface.flush(ptr->deviceQueue, &flushedFrameID, (NvFlowDeviceSemaphore*)waitSemaphore, (NvFlowDeviceSemaphore*)signalSemaphore);
    flowOracleMark((uint32_t)absoluteSimTime, "gpu_submit", "end");
    if (deviceReset)
    {
        printf("FlowStandalone device reset!\n");
        ptr->invalid = true;
    }

    if (cpuWait)
    {
        flowOracleMark((uint32_t)absoluteSimTime, "sync_wait", "begin");
        ptr->loader.deviceInterface.waitForFrame(ptr->deviceQueue, flushedFrameID);
        flowOracleMark((uint32_t)absoluteSimTime, "sync_wait", "end");
    }

    flowOracleMark((uint32_t)absoluteSimTime, "completion_query", "begin");
    NvFlowUint64 lastCompletedFrame = ptr->contextInterface.getLastFrameCompleted(context);
    flowOracleMark((uint32_t)absoluteSimTime, "completion_query", "end");

    flowOracleMark((uint32_t)absoluteSimTime, "buffer_recycle", "begin");
    flowStandaloneDestroyBuffers(ptr);
    flowOracleMark((uint32_t)absoluteSimTime, "buffer_recycle", "end");

    flowOracleMark((uint32_t)absoluteSimTime, "readback_map", "begin");
    if (temperatureNanoVdbAcquire)
    {
        if (!ptr->contextInterface.getAcquiredBuffer(context, temperatureNanoVdbAcquire, &ptr->temperatureNanoVdb))
        {
            printf("Failed to acquire temperature buffer!!!\n");
        }
    }
    if (fuelNanoVdbAcquire)
    {
        if (!ptr->contextInterface.getAcquiredBuffer(context, fuelNanoVdbAcquire, &ptr->fuelNanoVdb))
        {
            printf("Failed to acquire fuel buffer!!!\n");
        }
    }
    if (burnNanoVdbAcquire)
    {
        if (!ptr->contextInterface.getAcquiredBuffer(context, burnNanoVdbAcquire, &ptr->burnNanoVdb))
        {
            printf("Failed to acquire burn buffer!!!\n");
        }
    }
    if (smokeNanoVdbAcquire)
    {
        if (!ptr->contextInterface.getAcquiredBuffer(context, smokeNanoVdbAcquire, &ptr->smokeNanoVdb))
        {
            printf("Failed to acquire smoke buffer!!!\n");
        }
    }
    if (velocityNanoVdbAcquire)
    {
        if (!ptr->contextInterface.getAcquiredBuffer(context, velocityNanoVdbAcquire, &ptr->velocityNanoVdb))
        {
            printf("Failed to acquire velocity buffer!!!\n");
        }
    }
    if (divergenceNanoVdbAcquire)
    {
        if (!ptr->contextInterface.getAcquiredBuffer(context, divergenceNanoVdbAcquire, &ptr->divergenceNanoVdb))
        {
            printf("Failed to acquire divergence buffer!!!\n");
        }
    }

    flowOracleMark((uint32_t)absoluteSimTime, "readback_map", "end");

    output.temperatureNanoVdb = (FlowStandaloneBuffer*)ptr->temperatureNanoVdb;
    output.fuelNanoVdb = (FlowStandaloneBuffer*)ptr->fuelNanoVdb;
    output.burnNanoVdb = (FlowStandaloneBuffer*)ptr->burnNanoVdb;
    output.smokeNanoVdb = (FlowStandaloneBuffer*)ptr->smokeNanoVdb;
    output.velocityNanoVdb = (FlowStandaloneBuffer*)ptr->velocityNanoVdb;
    output.divergenceNanoVdb = (FlowStandaloneBuffer*)ptr->divergenceNanoVdb;

    // pick latest readback version safe to access
    if (renderData.nanoVdb.readbackCount > 0u)
    {
        for (NvFlowUint64 idx = renderData.nanoVdb.readbackCount - 1u; idx < renderData.nanoVdb.readbackCount; idx--)
        {
            const auto readback = renderData.nanoVdb.readbacks + idx;
            if (lastCompletedFrame >= readback->globalFrameCompleted)
            {
                output.currentFrame = flushedFrameID;
                output.readbackFrame = lastCompletedFrame;
                output.temperatureNanoVdbReadback = readback->temperatureNanoVdbReadback;
                output.temperatureNanoVdbReadbackSize = readback->temperatureNanoVdbReadbackSize;
                output.fuelNanoVdbReadback = readback->fuelNanoVdbReadback;
                output.fuelNanoVdbReadbackSize = readback->fuelNanoVdbReadbackSize;
                output.burnNanoVdbReadback = readback->burnNanoVdbReadback;
                output.burnNanoVdbReadbackSize = readback->burnNanoVdbReadbackSize;
                output.smokeNanoVdbReadback = readback->smokeNanoVdbReadback;
                output.smokeNanoVdbReadbackSize = readback->smokeNanoVdbReadbackSize;
                output.velocityNanoVdbReadback = readback->velocityNanoVdbReadback;
                output.velocityNanoVdbReadbackSize = readback->velocityNanoVdbReadbackSize;
                output.divergenceNanoVdbReadback = readback->divergenceNanoVdbReadback;
                output.divergenceNanoVdbReadbackSize = readback->divergenceNanoVdbReadbackSize;

                break;
            }
        }
    }

    if (pOutput)
    {
        *pOutput = output;
    }
}

void flowStandaloneGetBufferExternalHandle(FlowStandaloneInstance* ptr, FlowStandaloneBuffer* buffer, void* dstHandle, uint64_t dstHandleSize, NvFlowUint64* pBufferSizeInBytes)
{
    auto bufferFlow = (NvFlowBuffer*)buffer;

    NvFlowContext* context = ptr->loader.deviceInterface.getContext(ptr->deviceQueue);

    ptr->loader.deviceInterface.getBufferExternalHandle(context, bufferFlow, dstHandle, dstHandleSize, pBufferSizeInBytes);
}

void flowStandaloneCloseBufferExternalHandle(FlowStandaloneInstance* ptr, FlowStandaloneBuffer* buffer, const void* srcHandle, uint64_t srcHandleSize)
{
    auto bufferFlow = (NvFlowBuffer*)buffer;

    NvFlowContext* context = ptr->loader.deviceInterface.getContext(ptr->deviceQueue);

    ptr->loader.deviceInterface.closeBufferExternalHandle(context, bufferFlow, srcHandle, srcHandleSize);
}

FlowStandaloneSemaphore* flowStandaloneCreateSemaphore(FlowStandaloneInstance* ptr)
{
    return (FlowStandaloneSemaphore*)ptr->loader.deviceInterface.createSemaphore(ptr->device);
}

void flowStandaloneDestroySemaphore(FlowStandaloneInstance* ptr, FlowStandaloneSemaphore* semaphore)
{
    auto semaphoreFlow = (NvFlowDeviceSemaphore*)semaphore;

    ptr->loader.deviceInterface.destroySemaphore(semaphoreFlow);
}

void flowStandaloneGetSemaphoreExternalHandle(FlowStandaloneInstance* ptr, FlowStandaloneSemaphore* semaphore, void* dstHandle, uint64_t dstHandleSize)
{
    auto semaphoreFlow = (NvFlowDeviceSemaphore*)semaphore;

    ptr->loader.deviceInterface.getSemaphoreExternalHandle(semaphoreFlow, dstHandle, dstHandleSize);
}

void flowStandaloneCloseSemaphoreExternalHandle(FlowStandaloneInstance* ptr, FlowStandaloneSemaphore* semaphore, const void* srcHandle, uint64_t srcHandleSize)
{
    auto semaphoreFlow = (NvFlowDeviceSemaphore*)semaphore;

    ptr->loader.deviceInterface.closeSemaphoreExternalHandle(semaphoreFlow, srcHandle, srcHandleSize);
}

/// Test

int testStandaloneMode()
{
    uint32_t deviceIdx = 0u;
    char deviceIndexEnv[16] = {};
    if (flowOracleReadEnv("FLOW_ORACLE_DIAGNOSTICS", deviceIndexEnv, sizeof(deviceIndexEnv)))
    {
        memset(deviceIndexEnv, 0, sizeof(deviceIndexEnv));
        if (flowOracleReadEnv("FLOW_ORACLE_DEVICE_INDEX", deviceIndexEnv, sizeof(deviceIndexEnv)))
        {
            const long parsedDeviceIndex = strtol(deviceIndexEnv, nullptr, 10);
            if (parsedDeviceIndex >= 0 && parsedDeviceIndex < 64)
            {
                deviceIdx = (uint32_t)parsedDeviceIndex;
            }
        }
        printf("[FLOW_ORACLE] requested_device_index=%u\n", deviceIdx);
        fflush(stdout);
    }
    flowOracleMark(0u, "standalone_instance_create", "begin");
    FlowStandaloneInstance* ptr = flowStandaloneCreateInstance(deviceIdx, false, 0u);
    flowOracleMark(0u, "standalone_instance_create", "end");

    if (!ptr)
    {
        printf("Flow standalone oracle unavailable: no Vulkan device\n");
        return 2;
    }
    NvFlowGridParamsNamed* paramSrcNamed = ptr->loader.gridParamsInterface.createGridParamsNamed("flowUsd");
    NvFlowGridParams* paramSrc = ptr->loader.gridParamsInterface.mapGridParamsNamed(paramSrcNamed);

    uint32_t frameCount = 60u;
    char frameCountEnv[16] = {};
    if (flowOracleReadEnv("FLOW_ORACLE_FRAMES", frameCountEnv, sizeof(frameCountEnv)))
    {
        const long parsedFrames = strtol(frameCountEnv, nullptr, 10);
        if (parsedFrames > 0 && parsedFrames <= 60)
        {
            frameCount = (uint32_t)parsedFrames;
        }
    }

    for (uint32_t idx = 0u; idx < frameCount; idx++)
    {
        static NvFlowGridSimulateLayerParams testSimulate = NvFlowGridSimulateLayerParams_default;
        static NvFlowGridEmitterSphereParams testSpheres = NvFlowEmitterSphereParams_default;
        static NvFlowGridOffscreenLayerParams testOffscreen = NvFlowGridOffscreenLayerParams_default;
        static NvFlowGridRenderLayerParams testRender = NvFlowGridRenderLayerParams_default;

        testSimulate.nanoVdbExport.enabled = NV_FLOW_TRUE;
        testSimulate.nanoVdbExport.readbackEnabled = NV_FLOW_TRUE;

        static NvFlowGridSimulateLayerParams* pTestSimulate = &testSimulate;
        static NvFlowGridEmitterSphereParams* pTestSpheres = &testSpheres;
        static NvFlowGridOffscreenLayerParams* pTestOffscreen = &testOffscreen;
        static NvFlowGridRenderLayerParams* pTestRender = &testRender;

        static NvFlowUint64 version = 1u;

        static NvFlowDatabaseTypeSnapshot typeSnapshots[4u] = {
            {version, &NvFlowGridSimulateLayerParams_NvFlowReflectDataType,  (NvFlowUint8**)&pTestSimulate,  1u},
            {version, &NvFlowGridEmitterSphereParams_NvFlowReflectDataType,  (NvFlowUint8**)&pTestSpheres,   1u},
            {version, &NvFlowGridOffscreenLayerParams_NvFlowReflectDataType, (NvFlowUint8**)&pTestOffscreen, 1u},
            {version, &NvFlowGridRenderLayerParams_NvFlowReflectDataType,    (NvFlowUint8**)&pTestRender,    1u}
        };
        static NvFlowDatabaseSnapshot snapshot = {
            version,
            typeSnapshots,
            4u
        };

        static NvFlowGridParamsDescSnapshot gridParamsDescSnapshot = { snapshot, 0.0, 1.f / 60.f, NV_FLOW_FALSE, nullptr, 0u };

        ptr->loader.gridParamsInterface.commitParams(paramSrc, &gridParamsDescSnapshot);

        FlowStandaloneOutput output = {};
        flowOracleMark(idx, "frame", "begin");
        flowOracleMark(idx, "flow_update", "begin");
        flowStandaloneUpdateInstance(ptr, (double)idx, &output, true, nullptr, nullptr);
        flowOracleMark(idx, "flow_update", "end");

        flowOracleMark(idx, "state_extraction", "begin");
        printf("Standalone instance smoke size = %d\n", (uint32_t)output.smokeNanoVdbReadbackSize);
        printf("[FLOW_ORACLE] frame=%u current_frame=%llu readback_frame=%llu smoke_bytes=%llu\n", idx,
            (unsigned long long)output.currentFrame, (unsigned long long)output.readbackFrame,
            (unsigned long long)output.smokeNanoVdbReadbackSize);
        printf("[FLOW_ORACLE] frame=%u smoke_readback_present=%u smoke_fnv1a64=%016llx\n", idx,
            output.smokeNanoVdbReadback != nullptr ? 1u : 0u,
            (unsigned long long)flowOracleChecksum64(output.smokeNanoVdbReadback, output.smokeNanoVdbReadbackSize));
        flowOracleMark(idx, "state_extraction", "end");
        flowOracleMark(idx, "frame", "end");
    }

    ptr->loader.gridParamsInterface.destroyGridParamsNamed(paramSrcNamed);

    flowStandaloneDestroyInstance(ptr);

    return 0;
}
