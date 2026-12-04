cmake_minimum_required(VERSION 3.21)

project(PhysXWebM0 LANGUAGES C CXX)

option(PX_WEB_WASM_SIMD "Enable WebAssembly SIMD128 for the web target" OFF)
option(PX_WEB_WASM_THREADS "Enable WebAssembly pthread workers for the web target" OFF)
set(PX_WEB_WASM_MAX_WORKERS 4 CACHE STRING "Maximum prewarmed WebAssembly pthread workers")
option(PXW_ENABLE_BLAST_NATIVE "Build the optional native Blast C ABI" OFF)
option(PXW_M19_PCM_TRACE "Enable test-only trace output for the exact M19 capsule/box regression fixture" OFF)
set(PXW_BLAST_LIB_DIR "" CACHE PATH "Directory containing the native Blast SDK libraries")

# OPERATION CHEM — optional native TChem/Tines chemistry C ABI. OFF by default so
# the M0-M30 web/native build is unaffected and needs no third-party science
# stack. This is the CMake mirror of D:/TEMP/chem-native/compile_validate.sh;
# every dependency must be supplied explicitly (never auto-downloaded, never
# silently replaced with a JavaScript physics/chemistry fallback). WSL2 is the
# canonical native reference environment; the broken Windows MinGW toolchain is
# intentionally excluded by the target guard below.
option(PXW_ENABLE_NATIVE_CHEMISTRY "Build the optional native TChem/Tines chemistry C ABI" OFF)
option(PXW_BUILD_NODE_ADDON "Build a Node-API addon over the PhysX-Web C ABI" OFF)
option(PXW_BUILD_NATIVE_CUDA "Build the optional native PhysX CUDA runtime" OFF)
set(PXW_NODE_API_INCLUDE_DIR "" CACHE PATH "Directory containing Node-API node_api.h")
set(PXW_TCHEM_INCLUDE_DIR "" CACHE PATH "TChem include directory (contains tchem/)")
set(PXW_TINES_INCLUDE_DIR "" CACHE PATH "Tines include directory (contains tines/)")
set(PXW_KOKKOS_INCLUDE_DIR "" CACHE PATH "Kokkos include directory")
set(PXW_KOKKOS_GENERATED_INCLUDE_DIR "" CACHE PATH "Kokkos generated-header (build) include directory")
set(PXW_OPENBLAS_INCLUDE_DIR "" CACHE PATH "OpenBLAS include directory")
set(PXW_YAML_CPP_INCLUDE_DIR "" CACHE PATH "yaml-cpp include directory")
set(PXW_TCHEM_LIBRARY "" CACHE FILEPATH "Full path to libtchem.a")
set(PXW_TINES_LIBRARY "" CACHE FILEPATH "Full path to libtines.a")
set(PXW_KOKKOSCONTAINERS_LIBRARY "" CACHE FILEPATH "Full path to libkokkoscontainers.a")
set(PXW_KOKKOSCORE_LIBRARY "" CACHE FILEPATH "Full path to libkokkoscore.a")
set(PXW_OPENBLAS_LIBRARY "" CACHE FILEPATH "Full path to libopenblas.a")
set(PXW_YAML_CPP_LIBRARY "" CACHE FILEPATH "Full path to libyaml-cpp.a")

# M0 is deliberately CPU-only and single-threaded at the browser boundary.
if(PXW_BUILD_NODE_ADDON AND NOT EMSCRIPTEN)
  if(NOT PXW_NODE_API_INCLUDE_DIR OR NOT EXISTS "${PXW_NODE_API_INCLUDE_DIR}/node_api.h")
    message(FATAL_ERROR "PXW_BUILD_NODE_ADDON requires PXW_NODE_API_INCLUDE_DIR containing node_api.h")
  endif()
  # The module links the upstream static PhysX libraries into a shared Node
  # addon, so those libraries must be compiled as position-independent code.
  set(CMAKE_POSITION_INDEPENDENT_CODE ON)
endif()
if(NOT PXW_BUILD_NATIVE_CUDA)
  set(PX_GENERATE_GPU_PROJECTS OFF CACHE BOOL "" FORCE)
else()
  set(PX_GENERATE_GPU_PROJECTS ON CACHE BOOL "" FORCE)
endif()
set(PX_GENERATE_STATIC_LIBRARIES ON CACHE BOOL "" FORCE)
set(PX_BUILDSNIPPETS OFF CACHE BOOL "" FORCE)
set(PX_BUILDPVDRUNTIME OFF CACHE BOOL "" FORCE)
set(PX_CMAKE_SUPPRESS_REGENERATION ON CACHE BOOL "" FORCE)

# M0 deliberately establishes a scalar baseline. Emscripten advertises x86
# compatibility macros but does not supply SSE intrinsics unless wasm SIMD is
# requested, so PhysX must take its existing non-SIMD paths consistently.
if(EMSCRIPTEN)
  # PhysX's PX_INTEL_FAMILY AABB paths contain literal x86 SSE intrinsics.
  # WASM SIMD is a different ISA; retain PhysX's scalar algorithmic path and
  # let Emscripten/LLVM vectorize eligible code under -msimd128 instead.
  add_compile_definitions(PX_SIMD_DISABLED)
endif()

add_subdirectory(physx)

# Current upstream's Linux component fragment names a non-existent
# include/foundation/linux directory. Emscripten follows the Unix code path and
# the actual headers reside in include/foundation/unix. Keep this correction in
# the web integration layer rather than modifying the upstream checkout.
if(EMSCRIPTEN)
  get_target_property(_px_foundation_includes PhysXFoundation INCLUDE_DIRECTORIES)
  list(REMOVE_ITEM _px_foundation_includes "${CMAKE_CURRENT_SOURCE_DIR}/physx/include/foundation/linux")
  set_property(TARGET PhysXFoundation PROPERTY INCLUDE_DIRECTORIES "${_px_foundation_includes}")
  target_include_directories(PhysXFoundation PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/physx/include/foundation/unix")
  get_target_property(_px_common_includes PhysXCommon INCLUDE_DIRECTORIES)
  list(REMOVE_ITEM _px_common_includes "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/common/src/linux")
  set_property(TARGET PhysXCommon PROPERTY INCLUDE_DIRECTORIES "${_px_common_includes}")
  # The same Linux preset also adds four platform include directories for
  # LowLevel that are not present in this source layout. They are harmless on
  # a Linux checkout with case-insensitive paths, but CMake rejects them for
  # the Windows-hosted Emscripten build. Generic LowLevel include directories
  # already provide the headers, so remove only these stale platform entries.
  get_target_property(_px_lowlevel_includes LowLevel INCLUDE_DIRECTORIES)
  list(REMOVE_ITEM _px_lowlevel_includes
    "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/Common/src/linux"
    "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/LowLevel/software/include/linux"
    "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/LowLevelDynamics/include/linux"
    "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/LowLevel/common/include/pipeline/linux")
  set_property(TARGET LowLevel PROPERTY INCLUDE_DIRECTORIES "${_px_lowlevel_includes}")
  get_target_property(_px_lowlevelaabb_includes LowLevelAABB INCLUDE_DIRECTORIES)
  list(REMOVE_ITEM _px_lowlevelaabb_includes
    "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/Common/src/linux"
    "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/LowLevelAABB/linux/include")
  set_property(TARGET LowLevelAABB PROPERTY INCLUDE_DIRECTORIES "${_px_lowlevelaabb_includes}")
  get_target_property(_px_lowleveldynamics_includes LowLevelDynamics INCLUDE_DIRECTORIES)
  list(REMOVE_ITEM _px_lowleveldynamics_includes
    "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/common/src/linux"
    "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/lowlevel/software/include/linux"
    "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/lowleveldynamics/include/linux"
    "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/lowlevel/common/include/pipeline/linux")
  set_property(TARGET LowLevelDynamics PROPERTY INCLUDE_DIRECTORIES "${_px_lowleveldynamics_includes}")
  get_target_property(_px_scenequery_includes SceneQuery INCLUDE_DIRECTORIES)
  list(REMOVE_ITEM _px_scenequery_includes "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/Common/src/linux")
  set_property(TARGET SceneQuery PROPERTY INCLUDE_DIRECTORIES "${_px_scenequery_includes}")
  get_target_property(_px_simcontroller_includes SimulationController INCLUDE_DIRECTORIES)
  list(REMOVE_ITEM _px_simcontroller_includes
    "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/common/src/linux"
    "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/lowlevel/linux/include")
  set_property(TARGET SimulationController PROPERTY INCLUDE_DIRECTORIES "${_px_simcontroller_includes}")
  get_target_property(_px_extensions_includes PhysXExtensions INCLUDE_DIRECTORIES)
  list(REMOVE_ITEM _px_extensions_includes "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/Common/src/linux")
  set_property(TARGET PhysXExtensions PROPERTY INCLUDE_DIRECTORIES "${_px_extensions_includes}")
  get_target_property(_px_pvdsdk_includes PhysXPvdSDK INCLUDE_DIRECTORIES)
  list(REMOVE_ITEM _px_pvdsdk_includes "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/filebuf/include")
  set_property(TARGET PhysXPvdSDK PROPERTY INCLUDE_DIRECTORIES "${_px_pvdsdk_includes}")
  get_target_property(_px_physx_includes PhysX INCLUDE_DIRECTORIES)
  list(REMOVE_ITEM _px_physx_includes
    "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/immediatemode/include"
    "${CMAKE_CURRENT_SOURCE_DIR}/physx/source/omnipvd")
  set_property(TARGET PhysX PROPERTY INCLUDE_DIRECTORIES "${_px_physx_includes}")
  # PhysX's Linux preset enables Clang's native FP-exception model. Wasm has no
  # such model, and Emscripten 6 diagnoses the flag under the preset's -Werror.
  # Downgrade only that target-specific portability diagnostic for this CPU M0 build.
  foreach(_px_target PhysXFoundation LowLevel LowLevelAABB LowLevelDynamics PhysXTask
      SceneQuery SimulationController PhysX PhysXCommon PhysXExtensions PhysXPvdSDK
      PhysXCooking PhysXCharacterKinematic PhysXVehicle)
    if(TARGET ${_px_target})
      target_compile_options(${_px_target} PRIVATE
        -Wno-error=unsupported-floating-point-opt
        -Wno-error=format
        -Wno-error=tautological-constant-out-of-range-compare
        -Wno-error=tautological-type-limit-compare)
      if(PX_WEB_WASM_SIMD)
        target_compile_options(${_px_target} PRIVATE -msimd128 -msse2)
      endif()
      if(PX_WEB_WASM_THREADS)
        target_compile_options(${_px_target} PRIVATE -pthread)
      endif()
    endif()
  endforeach()
endif()

add_library(physx_web_c STATIC bindings/c/pxw_api.cpp)
target_include_directories(physx_web_c PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/bindings/c)
target_link_libraries(physx_web_c PUBLIC PhysXVehicle PhysXCooking PhysXCharacterKinematic PhysXExtensions PhysX PhysXCommon)
target_compile_definitions(physx_web_c PUBLIC PX_PHYSX_STATIC_LIB)
target_compile_features(physx_web_c PUBLIC cxx_std_14)

if(PXW_BUILD_NATIVE_CUDA AND NOT EMSCRIPTEN)
  if(NOT TARGET PhysXGpu)
    message(FATAL_ERROR "PXW_BUILD_NATIVE_CUDA requires the upstream PhysXGpu target")
  endif()
  add_library(physx_web_cuda_c STATIC bindings/c/pxw_api.cpp)
  target_include_directories(physx_web_cuda_c PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/bindings/c)
  target_link_libraries(physx_web_cuda_c PUBLIC
    PhysXVehicle PhysXCooking PhysXCharacterKinematic PhysXExtensions PhysX PhysXCommon PhysXGpu)
  target_compile_definitions(physx_web_cuda_c PUBLIC PX_PHYSX_STATIC_LIB PXW_NATIVE_CUDA)
  target_compile_features(physx_web_cuda_c PUBLIC cxx_std_14)
endif()

if(PXW_BUILD_NODE_ADDON AND NOT EMSCRIPTEN)
  add_library(physx_web_node_cpu MODULE bindings/node/pxw_node_api.cpp)
  target_include_directories(physx_web_node_cpu PRIVATE
    ${PXW_NODE_API_INCLUDE_DIR}
    ${CMAKE_CURRENT_SOURCE_DIR}/bindings/c)
  target_link_libraries(physx_web_node_cpu PRIVATE physx_web_c)
  target_compile_definitions(physx_web_node_cpu PRIVATE NODE_GYP_MODULE_NAME=physx_native_cpu)
  target_compile_features(physx_web_node_cpu PRIVATE cxx_std_17)
  set_target_properties(physx_web_node_cpu PROPERTIES
    PREFIX "" SUFFIX ".node" OUTPUT_NAME "physx_native_cpu"
    LIBRARY_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/native")
  if(PXW_BUILD_NATIVE_CUDA)
    if(NOT TARGET PhysXGpu)
      message(FATAL_ERROR "PXW_BUILD_NATIVE_CUDA requires the upstream PhysXGpu target")
    endif()
    add_library(physx_web_node_cuda MODULE bindings/node/pxw_node_api.cpp)
    target_include_directories(physx_web_node_cuda PRIVATE
      ${PXW_NODE_API_INCLUDE_DIR}
      ${CMAKE_CURRENT_SOURCE_DIR}/bindings/c)
    target_link_libraries(physx_web_node_cuda PRIVATE physx_web_cuda_c)
    target_compile_definitions(physx_web_node_cuda PRIVATE
      NODE_GYP_MODULE_NAME=physx_native_cuda PXW_NODE_BACKEND_CUDA=1)
    target_compile_features(physx_web_node_cuda PRIVATE cxx_std_17)
    set_target_properties(physx_web_node_cuda PROPERTIES
      PREFIX "" SUFFIX ".node" OUTPUT_NAME "physx_native_cuda"
      LIBRARY_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/native"
      BUILD_RPATH "$ORIGIN")
    add_custom_command(TARGET physx_web_node_cuda POST_BUILD
      COMMAND ${CMAKE_COMMAND} -E copy_if_different
        "$<TARGET_FILE:PhysXGpu>" "$<TARGET_FILE_DIR:physx_web_node_cuda>"
      COMMENT "Co-locating the upstream PhysX CUDA runtime with the Node addon")
  endif()
endif()

if(EMSCRIPTEN)
  add_executable(physx_web_wasm bindings/c/pxw_api.cpp)
  target_include_directories(physx_web_wasm PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/bindings/c)
  target_link_libraries(physx_web_wasm PRIVATE PhysXVehicle PhysXCooking PhysXCharacterKinematic PhysXExtensions PhysX PhysXCommon)
  target_compile_definitions(physx_web_wasm PRIVATE PX_PHYSX_STATIC_LIB)
  target_compile_features(physx_web_wasm PRIVATE cxx_std_14)
  if(PX_WEB_WASM_SIMD)
    target_compile_options(physx_web_wasm PRIVATE -msimd128 -msse2)
  endif()
  if(PX_WEB_WASM_THREADS)
    if(PX_WEB_WASM_MAX_WORKERS LESS 1 OR PX_WEB_WASM_MAX_WORKERS GREATER 16)
      message(FATAL_ERROR "PX_WEB_WASM_MAX_WORKERS must be between 1 and 16")
    endif()
    target_compile_options(physx_web_wasm PRIVATE -pthread)
    target_compile_definitions(physx_web_wasm PRIVATE PXW_WASM_WORKER_LIMIT=${PX_WEB_WASM_MAX_WORKERS})
    target_link_options(physx_web_wasm PRIVATE
      "SHELL:-pthread"
      "SHELL:-s PTHREAD_POOL_SIZE=${PX_WEB_WASM_MAX_WORKERS}"
      "SHELL:-s PTHREAD_POOL_SIZE_STRICT=2"
      "SHELL:-s ENVIRONMENT=web,worker,node")
  endif()
  set_target_properties(physx_web_wasm PROPERTIES OUTPUT_NAME physx-web SUFFIX .js)
  target_link_options(physx_web_wasm PRIVATE
    "SHELL:-s MODULARIZE=1" "SHELL:-s EXPORT_ES6=1" "SHELL:-s EXPORT_NAME=PhysXWebModule"
    "SHELL:-s FILESYSTEM=0" "SHELL:-s ALLOW_MEMORY_GROWTH=1")
  if(NOT PX_WEB_WASM_THREADS AND NOT PX_WEB_WASM_SIMD)
    target_link_options(physx_web_wasm PRIVATE "SHELL:-s ENVIRONMENT=web,worker,node")
  endif()
  target_link_options(physx_web_wasm PRIVATE
    "SHELL:-s EXPORTED_RUNTIME_METHODS=['cwrap']"
    "SHELL:-s EXPORTED_FUNCTIONS=['_malloc','_free','_pxwGetBackendCapabilities','_pxwGetFlowCapabilities','_pxwGetWasmWorkerCapacity','_pxwCreateWorld','_pxwCreateWorldWithWorkers','_pxwCreateMaterial','_pxwDestroyMaterial','_pxwSetBodyMaterial','_pxwSetBodyFilter','_pxwSetBodyTrigger','_pxwSetBodyCCD','_pxwGetBodyCCD','_pxwGetSceneCCD','_pxwCreateFixedJoint','_pxwCreateRevoluteJoint','_pxwSetJointLocalPose','_pxwGetJointLocalPose','_pxwConfigureRevoluteJoint','_pxwGetRevoluteJointState','_pxwDestroyJoint','_pxwGetBodyStates','_pxwGetSerializedWorldSize','_pxwSerializeWorld','_pxwDeserializeWorld','_pxwCreateGroundPlane','_pxwCreatePlane','_pxwCreateBox','_pxwCreateSphere','_pxwCreateCapsule','_pxwCreateCompound','_pxwCreateDynamicBox','_pxwCreateCapsuleController','_pxwMoveController','_pxwGetControllerPosition','_pxwDestroyController','_pxwCreateTwoLinkArticulation','_pxwGetArticulationLinkPose','_pxwSetArticulationDriveVelocity','_pxwDestroyArticulation','_pxwCreateVehicle','_pxwSetVehicleThrottle','_pxwGetVehiclePose','_pxwDestroyVehicle','_pxwCreateTriangleMesh','_pxwCreateConvexMesh','_pxwCreateDynamicConvexMesh','_pxwDestroyBody','_pxwStep','_pxwGetDebugFrame','_pxwGetDebugBodyCount','_pxwGetBroadphaseBoundsCount','_pxwGetBroadphaseBounds','_pxwGetShapeSnapshotVersion','_pxwGetShapeSnapshotCount','_pxwGetShapeSnapshot','_pxwComputeSpherePenetrationReference','_pxwGetBodyMode','_pxwSetBodyTransform','_pxwGetBodyTransform','_pxwSetBodyLinearVelocity','_pxwSetBodyAngularVelocity','_pxwGetBodyVelocity','_pxwGetBodyMass','_pxwSetBodyMass','_pxwSetBodyDamping','_pxwSetBodyGravityScale','_pxwGetBodyGravityScale','_pxwSetBodyMaxVelocity','_pxwAddBodyForce','_pxwAddBodyImpulse','_pxwAddBodyTorque','_pxwSetKinematicTarget','_pxwSleepBody','_pxwWakeBody','_pxwIsBodySleeping','_pxwRaycast','_pxwRaycastBatch','_pxwSweepSphere','_pxwOverlapSphere','_pxwDestroyWorld','_pxwGetLastError']")
endif()

if(PXW_ENABLE_BLAST_NATIVE AND NOT EMSCRIPTEN)
  if(NOT PXW_BLAST_LIB_DIR)
    message(FATAL_ERROR "PXW_ENABLE_BLAST_NATIVE requires PXW_BLAST_LIB_DIR")
  endif()
  add_library(physx_web_blast_c STATIC bindings/c/pxw_blast_api.cpp)
  target_include_directories(physx_web_blast_c PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/bindings/c
    ${CMAKE_CURRENT_SOURCE_DIR}/blast/include/lowlevel
    ${CMAKE_CURRENT_SOURCE_DIR}/blast/include/extensions/shaders
    ${CMAKE_CURRENT_SOURCE_DIR}/blast/include/globals
    ${CMAKE_CURRENT_SOURCE_DIR}/blast/include/shared/NvFoundation
    ${CMAKE_CURRENT_SOURCE_DIR}/blast/include/shared
    ${CMAKE_CURRENT_SOURCE_DIR}/blast/include)
  target_link_directories(physx_web_blast_c PUBLIC ${PXW_BLAST_LIB_DIR})
  target_link_libraries(physx_web_blast_c PUBLIC NvBlastExtShaders NvBlast)
  target_compile_definitions(physx_web_blast_c PRIVATE NDEBUG)
  target_compile_features(physx_web_blast_c PUBLIC cxx_std_17)

  add_executable(blast_c_api_native tests/native/blast_c_api_smoke.cpp)
  target_link_libraries(blast_c_api_native PRIVATE physx_web_blast_c)
  target_compile_features(blast_c_api_native PRIVATE cxx_std_17)
endif()

# OPERATION CHEM — optional native chemistry C ABI over upstream TChem/Tines.
# NOTE: this work adds NO direct patches under physx/; the SDK remains pristine.
# The guard excludes Emscripten (no host science stack in the browser build) and
# Win32 (the broken MinGW toolchain is not a supported native reference). All
# inputs are explicit cache variables so a missing dependency is a hard error
# rather than a silent fallback to an unverified implementation. Mirrors the
# include/link command line in D:/TEMP/chem-native/compile_validate.sh.
if(PXW_ENABLE_NATIVE_CHEMISTRY AND NOT EMSCRIPTEN AND NOT WIN32)
  foreach(_pxw_chem_var
      PXW_TCHEM_INCLUDE_DIR PXW_TINES_INCLUDE_DIR PXW_KOKKOS_INCLUDE_DIR
      PXW_KOKKOS_GENERATED_INCLUDE_DIR PXW_OPENBLAS_INCLUDE_DIR PXW_YAML_CPP_INCLUDE_DIR
      PXW_TCHEM_LIBRARY PXW_TINES_LIBRARY PXW_KOKKOSCONTAINERS_LIBRARY
      PXW_KOKKOSCORE_LIBRARY PXW_OPENBLAS_LIBRARY PXW_YAML_CPP_LIBRARY)
    if(NOT ${_pxw_chem_var})
      message(FATAL_ERROR "PXW_ENABLE_NATIVE_CHEMISTRY requires ${_pxw_chem_var} to be set")
    endif()
  endforeach()

  add_library(physx_web_chemistry_c STATIC bindings/c/pxw_chemistry.cpp)
  target_include_directories(physx_web_chemistry_c PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/bindings/c
    ${PXW_TCHEM_INCLUDE_DIR}
    ${PXW_TINES_INCLUDE_DIR}
    ${PXW_KOKKOS_INCLUDE_DIR}
    ${PXW_KOKKOS_GENERATED_INCLUDE_DIR}
    ${PXW_OPENBLAS_INCLUDE_DIR}
    ${PXW_YAML_CPP_INCLUDE_DIR})
  target_link_libraries(physx_web_chemistry_c PUBLIC
    ${PXW_TCHEM_LIBRARY}
    ${PXW_TINES_LIBRARY}
    ${PXW_KOKKOSCONTAINERS_LIBRARY}
    ${PXW_KOKKOSCORE_LIBRARY}
    ${PXW_OPENBLAS_LIBRARY}
    ${PXW_YAML_CPP_LIBRARY})
  find_package(Threads REQUIRED)
  target_link_libraries(physx_web_chemistry_c PUBLIC Threads::Threads ${CMAKE_DL_LIBS} m)
  # Upstream Tines libraries are built with OpenMP; both compiling this binding
  # and linking its consumers must carry the same flag (a static library has no
  # link step of its own). INTERFACE propagates it to native test executables.
  target_compile_options(physx_web_chemistry_c PRIVATE -fopenmp)
  target_link_options(physx_web_chemistry_c INTERFACE -fopenmp)
  target_compile_features(physx_web_chemistry_c PUBLIC cxx_std_14)
  if(PXW_BUILD_NODE_ADDON)
    add_library(physx_web_chemistry_node MODULE bindings/node/pxw_chemistry_node_api.cpp)
    target_include_directories(physx_web_chemistry_node PRIVATE
      ${PXW_NODE_API_INCLUDE_DIR}
      ${CMAKE_CURRENT_SOURCE_DIR}/bindings/c)
    target_link_libraries(physx_web_chemistry_node PRIVATE physx_web_chemistry_c)
    target_compile_definitions(physx_web_chemistry_node PRIVATE NODE_GYP_MODULE_NAME=physx_chemistry)
    if(PXW_BUILD_NATIVE_CUDA)
      find_package(CUDAToolkit REQUIRED)
      target_compile_definitions(physx_web_chemistry_node PRIVATE PXW_CHEM_NODE_CUDA=1)
      target_link_libraries(physx_web_chemistry_node PRIVATE CUDA::cudart CUDA::cuda_driver)
    endif()
    target_compile_features(physx_web_chemistry_node PRIVATE cxx_std_17)
    set_target_properties(physx_web_chemistry_node PROPERTIES
      PREFIX "" SUFFIX ".node" OUTPUT_NAME "physx_chemistry"
      LIBRARY_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/native")
  endif()
endif()

add_executable(falling_box_native tests/native/falling_box.cpp)
find_package(Threads REQUIRED)
target_link_libraries(falling_box_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(falling_box_native PRIVATE cxx_std_14)

add_executable(m3_m7_batch_native tests/native/m3_m7_batch.cpp)
target_link_libraries(m3_m7_batch_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(m3_m7_batch_native PRIVATE cxx_std_14)

add_executable(multi_body_lifecycle_native tests/native/multi_body_lifecycle.cpp)
target_link_libraries(multi_body_lifecycle_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(multi_body_lifecycle_native PRIVATE cxx_std_14)

add_executable(actor_modes_native tests/native/actor_modes.cpp)
target_link_libraries(actor_modes_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(actor_modes_native PRIVATE cxx_std_14)

add_executable(primitive_geometries_native tests/native/primitive_geometries.cpp)
target_link_libraries(primitive_geometries_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(primitive_geometries_native PRIVATE cxx_std_14)

add_executable(materials_native tests/native/materials.cpp)
target_link_libraries(materials_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(materials_native PRIVATE cxx_std_14)

add_executable(dynamics_controls_native tests/native/dynamics_controls.cpp)
target_link_libraries(dynamics_controls_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(dynamics_controls_native PRIVATE cxx_std_14)

add_executable(sleep_wake_native tests/native/sleep_wake.cpp)
target_link_libraries(sleep_wake_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(sleep_wake_native PRIVATE cxx_std_14)

add_executable(scene_queries_native tests/native/scene_queries.cpp)
target_link_libraries(scene_queries_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(scene_queries_native PRIVATE cxx_std_14)

add_executable(filter_trigger_native tests/native/filter_trigger.cpp)
target_link_libraries(filter_trigger_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(filter_trigger_native PRIVATE cxx_std_14)

add_executable(joints_native tests/native/joints.cpp)
target_link_libraries(joints_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(joints_native PRIVATE cxx_std_14)

add_executable(bulk_state_native tests/native/bulk_state.cpp)
target_link_libraries(bulk_state_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(bulk_state_native PRIVATE cxx_std_14)

add_executable(trace_producer_native tests/native/trace_producer.cpp)
target_link_libraries(trace_producer_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(trace_producer_native PRIVATE cxx_std_14)

add_executable(stress_benchmark_native tests/native/stress_benchmark.cpp)
target_link_libraries(stress_benchmark_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(stress_benchmark_native PRIVATE cxx_std_14)

add_executable(rigid_body_controls_native tests/native/rigid_body_controls.cpp)
target_link_libraries(rigid_body_controls_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(rigid_body_controls_native PRIVATE cxx_std_14)

add_executable(broadphase_bounds_native tests/native/broadphase_bounds.cpp)
target_link_libraries(broadphase_bounds_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(broadphase_bounds_native PRIVATE cxx_std_14)

add_executable(shape_snapshot_native tests/native/shape_snapshot.cpp)
target_link_libraries(shape_snapshot_native PRIVATE physx_web_c Threads::Threads)
target_compile_features(shape_snapshot_native PRIVATE cxx_std_14)
if(PXW_M19_PCM_TRACE)
  target_compile_definitions(PhysXCommon PRIVATE PXW_M19_PCM_TRACE=1)
  target_compile_definitions(shape_snapshot_native PRIVATE PXW_M19_PCM_TRACE=1)
endif()
