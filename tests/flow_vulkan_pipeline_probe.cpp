// SPDX-FileCopyrightText: Copyright (c) 2026
// Diagnostic-only Flow Vulkan shader/pipeline creation probe.
// Build with MSVC and the Flow Vulkan headers; link nothing beyond Win32.

#define VK_NO_PROTOTYPES
#include <windows.h>
#include <vulkan.h>

#include <cstdint>
#include <cerrno>
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>
#include <share.h>

namespace
{
    FILE* telemetry = nullptr;

    void log(const char* format, ...)
    {
        va_list args;
        va_start(args, format);
        va_list copy;
        va_copy(copy, args);
        std::vprintf(format, args);
        if (telemetry) std::vfprintf(telemetry, format, copy);
        va_end(copy);
        va_end(args);
        std::fflush(stdout);
        if (telemetry) std::fflush(telemetry);
    }

    using Clock = LARGE_INTEGER;

    double elapsedMs(Clock begin, Clock end, LARGE_INTEGER frequency)
    {
        return 1000.0 * double(end.QuadPart - begin.QuadPart) / double(frequency.QuadPart);
    }

    bool readSpirv(const char* path, std::vector<uint32_t>& words)
    {
        std::ifstream file(path, std::ios::binary);
        if (!file)
        {
            std::fprintf(stderr, "ERROR open_spirv path=%s\n", path);
            return false;
        }
        std::vector<char> bytes((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
        if (bytes.size() < 20u || (bytes.size() % sizeof(uint32_t)) != 0u)
        {
            std::fprintf(stderr, "ERROR invalid_spirv_byte_length bytes=%zu\n", bytes.size());
            return false;
        }
        words.resize(bytes.size() / sizeof(uint32_t));
        std::memcpy(words.data(), bytes.data(), bytes.size());
        if (words[0] != 0x07230203u)
        {
            std::fprintf(stderr, "ERROR invalid_spirv_magic=0x%08x\n", words[0]);
            return false;
        }
        uint64_t instructionCount = 0u;
        size_t word = 5u;
        while (word < words.size())
        {
            const uint32_t count = words[word] >> 16u;
            if (count == 0u || count > words.size() - word)
            {
                std::fprintf(stderr, "ERROR malformed_instruction word=%zu count=%u\n", word, count);
                return false;
            }
            ++instructionCount;
            word += count;
        }
        log("SPIRV bytes=%zu instructions=%llu id_bound=%u\n", bytes.size(),
            static_cast<unsigned long long>(instructionCount), words[3]);
        return true;
    }

    template<typename T>
    T instanceProc(PFN_vkGetInstanceProcAddr getProc, VkInstance instance, const char* name)
    {
        return reinterpret_cast<T>(getProc(instance, name));
    }

    template<typename T>
    T deviceProc(PFN_vkGetDeviceProcAddr getProc, VkDevice device, const char* name)
    {
        return reinterpret_cast<T>(getProc(device, name));
    }

    int run(const char* shaderName, const char* spirvPath, const char* layoutName)
    {
        const bool emitterLayout = std::string(layoutName) == "emitter";
        const bool mediumLayout = std::string(layoutName) == "medium";
        std::vector<uint32_t> words;
        if (!readSpirv(spirvPath, words)) return 2;

        HMODULE loader = LoadLibraryW(L"vulkan-1.dll");
        if (!loader)
        {
            std::fprintf(stderr, "ERROR LoadLibrary(vulkan-1.dll)=%lu\n", GetLastError());
            return 3;
        }
        auto getProc = reinterpret_cast<PFN_vkGetInstanceProcAddr>(GetProcAddress(loader, "vkGetInstanceProcAddr"));
        if (!getProc) return 4;
        auto createInstance = instanceProc<PFN_vkCreateInstance>(getProc, VK_NULL_HANDLE, "vkCreateInstance");
        if (!createInstance) return 5;

        VkApplicationInfo app{};
        app.sType = VK_STRUCTURE_TYPE_APPLICATION_INFO;
        app.pApplicationName = "PhysX-Web Flow pipeline diagnostic";
        app.applicationVersion = 1u;
        app.pEngineName = "Flow pipeline probe";
        app.engineVersion = 1u;
        app.apiVersion = VK_API_VERSION_1_0;
        VkInstanceCreateInfo instanceInfo{};
        instanceInfo.sType = VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO;
        instanceInfo.pApplicationInfo = &app;
        VkInstance instance = VK_NULL_HANDLE;
        VkResult result = createInstance(&instanceInfo, nullptr, &instance);
        if (result != VK_SUCCESS)
        {
            std::fprintf(stderr, "ERROR vkCreateInstance result=%d\n", result);
            return 6;
        }

        auto enumeratePhysicalDevices = instanceProc<PFN_vkEnumeratePhysicalDevices>(getProc, instance, "vkEnumeratePhysicalDevices");
        auto getProperties = instanceProc<PFN_vkGetPhysicalDeviceProperties>(getProc, instance, "vkGetPhysicalDeviceProperties");
        auto getQueueFamilies = instanceProc<PFN_vkGetPhysicalDeviceQueueFamilyProperties>(getProc, instance, "vkGetPhysicalDeviceQueueFamilyProperties");
        auto createDevice = instanceProc<PFN_vkCreateDevice>(getProc, instance, "vkCreateDevice");
        auto destroyInstance = instanceProc<PFN_vkDestroyInstance>(getProc, instance, "vkDestroyInstance");
        if (!enumeratePhysicalDevices || !getProperties || !getQueueFamilies || !createDevice || !destroyInstance) return 7;

        uint32_t physicalCount = 0u;
        result = enumeratePhysicalDevices(instance, &physicalCount, nullptr);
        if (result != VK_SUCCESS || physicalCount == 0u) return 8;
        std::vector<VkPhysicalDevice> physicalDevices(physicalCount);
        result = enumeratePhysicalDevices(instance, &physicalCount, physicalDevices.data());
        if (result != VK_SUCCESS) return 9;

        VkPhysicalDevice physicalDevice = VK_NULL_HANDLE;
        VkPhysicalDeviceProperties properties{};
        for (auto candidate : physicalDevices)
        {
            VkPhysicalDeviceProperties candidateProperties{};
            getProperties(candidate, &candidateProperties);
            if (candidateProperties.vendorID == 0x10deu && candidateProperties.deviceID == 0x1f97u)
            {
                physicalDevice = candidate;
                properties = candidateProperties;
                break;
            }
        }
        if (!physicalDevice)
        {
            std::fprintf(stderr, "ERROR MX450 10de:1f97 not found\n");
            destroyInstance(instance, nullptr);
            return 10;
        }
        log("SHADER %s\nDEVICE %s vendor=0x%04x device=0x%04x api=%u.%u.%u\n", shaderName,
            properties.deviceName, properties.vendorID, properties.deviceID,
            VK_VERSION_MAJOR(properties.apiVersion), VK_VERSION_MINOR(properties.apiVersion), VK_VERSION_PATCH(properties.apiVersion));

        uint32_t familyCount = 0u;
        getQueueFamilies(physicalDevice, &familyCount, nullptr);
        std::vector<VkQueueFamilyProperties> families(familyCount);
        getQueueFamilies(physicalDevice, &familyCount, families.data());
        uint32_t queueFamily = UINT32_MAX;
        for (uint32_t i = 0u; i < familyCount; ++i)
        {
            if (families[i].queueCount && (families[i].queueFlags & VK_QUEUE_COMPUTE_BIT))
            {
                queueFamily = i;
                break;
            }
        }
        if (queueFamily == UINT32_MAX) return 11;

        float priority = 1.f;
        VkDeviceQueueCreateInfo queueInfo{};
        queueInfo.sType = VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO;
        queueInfo.queueFamilyIndex = queueFamily;
        queueInfo.queueCount = 1u;
        queueInfo.pQueuePriorities = &priority;
        VkDeviceCreateInfo deviceInfo{};
        deviceInfo.sType = VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO;
        deviceInfo.queueCreateInfoCount = 1u;
        deviceInfo.pQueueCreateInfos = &queueInfo;
        VkDevice device = VK_NULL_HANDLE;
        result = createDevice(physicalDevice, &deviceInfo, nullptr, &device);
        if (result != VK_SUCCESS)
        {
            std::fprintf(stderr, "ERROR vkCreateDevice result=%d\n", result);
            destroyInstance(instance, nullptr);
            return 12;
        }

        auto getDeviceProc = instanceProc<PFN_vkGetDeviceProcAddr>(getProc, instance, "vkGetDeviceProcAddr");
        auto getDeviceQueue = deviceProc<PFN_vkGetDeviceQueue>(getDeviceProc, device, "vkGetDeviceQueue");
        auto createSetLayout = deviceProc<PFN_vkCreateDescriptorSetLayout>(getDeviceProc, device, "vkCreateDescriptorSetLayout");
        auto createPipelineLayout = deviceProc<PFN_vkCreatePipelineLayout>(getDeviceProc, device, "vkCreatePipelineLayout");
        auto createShaderModule = deviceProc<PFN_vkCreateShaderModule>(getDeviceProc, device, "vkCreateShaderModule");
        auto createPipelineCache = deviceProc<PFN_vkCreatePipelineCache>(getDeviceProc, device, "vkCreatePipelineCache");
        auto createComputePipelines = deviceProc<PFN_vkCreateComputePipelines>(getDeviceProc, device, "vkCreateComputePipelines");
        auto destroyPipeline = deviceProc<PFN_vkDestroyPipeline>(getDeviceProc, device, "vkDestroyPipeline");
        auto destroyPipelineCache = deviceProc<PFN_vkDestroyPipelineCache>(getDeviceProc, device, "vkDestroyPipelineCache");
        auto destroyShaderModule = deviceProc<PFN_vkDestroyShaderModule>(getDeviceProc, device, "vkDestroyShaderModule");
        auto destroyPipelineLayout = deviceProc<PFN_vkDestroyPipelineLayout>(getDeviceProc, device, "vkDestroyPipelineLayout");
        auto destroySetLayout = deviceProc<PFN_vkDestroyDescriptorSetLayout>(getDeviceProc, device, "vkDestroyDescriptorSetLayout");
        auto destroyDevice = deviceProc<PFN_vkDestroyDevice>(getDeviceProc, device, "vkDestroyDevice");
        (void)getDeviceQueue;
        if (!createSetLayout || !createPipelineLayout || !createShaderModule || !createPipelineCache || !createComputePipelines ||
            !destroyPipeline || !destroyPipelineCache || !destroyShaderModule || !destroyPipelineLayout || !destroySetLayout || !destroyDevice) return 13;

        std::vector<VkDescriptorSetLayoutBinding> bindings(emitterLayout ? 13u : (mediumLayout ? 4u : 3u));
        for (uint32_t i = 0u; i < bindings.size(); ++i)
        {
            auto& binding = bindings[i];
            binding.binding = i;
            binding.descriptorCount = 1u;
            binding.stageFlags = VK_SHADER_STAGE_COMPUTE_BIT;
            if (emitterLayout)
            {
                binding.descriptorType = i == 0u ? VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER :
                    (i <= 9u ? VK_DESCRIPTOR_TYPE_STORAGE_BUFFER :
                    (i == 10u ? VK_DESCRIPTOR_TYPE_SAMPLED_IMAGE : VK_DESCRIPTOR_TYPE_STORAGE_IMAGE));
            }
            else if (mediumLayout)
            {
                binding.descriptorType = i == 0u ? VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER :
                    (i <= 2u ? VK_DESCRIPTOR_TYPE_STORAGE_BUFFER : VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);
            }
            else
            {
                binding.descriptorType = i == 0u ? VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER :
                    (i == 1u ? VK_DESCRIPTOR_TYPE_SAMPLED_IMAGE : VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);
            }
        }
        VkDescriptorSetLayoutCreateInfo setInfo{};
        setInfo.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO;
        setInfo.bindingCount = static_cast<uint32_t>(bindings.size());
        setInfo.pBindings = bindings.data();
        VkDescriptorSetLayout setLayout = VK_NULL_HANDLE;
        result = createSetLayout(device, &setInfo, nullptr, &setLayout);
        if (result != VK_SUCCESS) return 14;

        VkPipelineLayoutCreateInfo layoutInfo{};
        layoutInfo.sType = VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO;
        layoutInfo.setLayoutCount = 1u;
        layoutInfo.pSetLayouts = &setLayout;
        VkPipelineLayout pipelineLayout = VK_NULL_HANDLE;
        result = createPipelineLayout(device, &layoutInfo, nullptr, &pipelineLayout);
        if (result != VK_SUCCESS) return 15;

        LARGE_INTEGER frequency{};
        QueryPerformanceFrequency(&frequency);
        Clock begin{}, end{};
        VkShaderModuleCreateInfo moduleInfo{};
        moduleInfo.sType = VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO;
        moduleInfo.codeSize = words.size() * sizeof(uint32_t);
        moduleInfo.pCode = words.data();
        VkShaderModule module = VK_NULL_HANDLE;
        QueryPerformanceCounter(&begin);
        log("vkCreateShaderModule begin qpc=%lld\n", begin.QuadPart);
        result = createShaderModule(device, &moduleInfo, nullptr, &module);
        QueryPerformanceCounter(&end);
        log("vkCreateShaderModule end result=%d elapsed_ms=%.3f qpc=%lld\n", result, elapsedMs(begin, end, frequency), end.QuadPart);
        if (result != VK_SUCCESS) return 16;

        VkPipelineCacheCreateInfo cacheInfo{};
        cacheInfo.sType = VK_STRUCTURE_TYPE_PIPELINE_CACHE_CREATE_INFO;
        VkPipelineCache cache = VK_NULL_HANDLE;
        result = createPipelineCache(device, &cacheInfo, nullptr, &cache);
        if (result != VK_SUCCESS) return 17;

        VkPipelineShaderStageCreateInfo stage{};
        stage.sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO;
        stage.stage = VK_SHADER_STAGE_COMPUTE_BIT;
        stage.module = module;
        stage.pName = "main";
        VkComputePipelineCreateInfo pipelineInfo{};
        pipelineInfo.sType = VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO;
        pipelineInfo.stage = stage;
        pipelineInfo.layout = pipelineLayout;
        pipelineInfo.basePipelineIndex = -1;

        VkPipeline pipeline = VK_NULL_HANDLE;
        QueryPerformanceCounter(&begin);
        log("vkCreateComputePipelines cold begin qpc=%lld thread_id=%lu\n", begin.QuadPart, GetCurrentThreadId());
        result = createComputePipelines(device, cache, 1u, &pipelineInfo, nullptr, &pipeline);
        QueryPerformanceCounter(&end);
        log("vkCreateComputePipelines cold end result=%d elapsed_ms=%.3f qpc=%lld\n", result, elapsedMs(begin, end, frequency), end.QuadPart);
        if (result != VK_SUCCESS) return 18;

        VkPipeline warmPipeline = VK_NULL_HANDLE;
        QueryPerformanceCounter(&begin);
        log("vkCreateComputePipelines warm begin qpc=%lld thread_id=%lu\n", begin.QuadPart, GetCurrentThreadId());
        result = createComputePipelines(device, cache, 1u, &pipelineInfo, nullptr, &warmPipeline);
        QueryPerformanceCounter(&end);
        log("vkCreateComputePipelines warm end result=%d elapsed_ms=%.3f qpc=%lld\n", result, elapsedMs(begin, end, frequency), end.QuadPart);

        if (warmPipeline) destroyPipeline(device, warmPipeline, nullptr);
        if (pipeline) destroyPipeline(device, pipeline, nullptr);
        destroyPipelineCache(device, cache, nullptr);
        destroyShaderModule(device, module, nullptr);
        destroyPipelineLayout(device, pipelineLayout, nullptr);
        destroySetLayout(device, setLayout, nullptr);
        destroyDevice(device, nullptr);
        destroyInstance(instance, nullptr);
        return result == VK_SUCCESS ? 0 : 19;
    }
}

int main(int argc, char** argv)
{
    if (argc != 5)
    {
        std::fprintf(stderr, "usage: flow_vulkan_pipeline_probe <shader-name> <spirv-file> <emitter|medium|small> <telemetry-file>\n");
        return 1;
    }
    telemetry = _fsopen(argv[4], "wx", _SH_DENYNO);
    if (!telemetry)
    {
        std::fprintf(stderr, "ERROR cannot_create_telemetry path=%s errno=%d\n", argv[4], errno);
        return 20;
    }
    const int result = run(argv[1], argv[2], argv[3]);
    std::fclose(telemetry);
    telemetry = nullptr;
    return result;
}
