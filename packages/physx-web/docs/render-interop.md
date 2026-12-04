# Render interop

PhysX-Web can share a WebGPU device between simulation and rendering routes when the selected backend exposes the required interop capability. Use the same device object for related GPU work and follow the ownership information returned by the API.

## Public surface

The unified PhysX facade exposes device resolution and renderer helpers through PhysX.graphics and PhysX.simple.render. Direct named exports are available from the rendering entrypoint.

A basic setup:

    import { PhysX } from "physx-web";

    const resolved = await PhysX.graphics.resolveSharedDevice();
    const renderer = await PhysX.simple.render(canvas, resolved.device);

The helper creates a Three.js WebGPU renderer. Supply the canvas from a secure browser page. The application owns the renderer, scene, camera, and lifecycle.

## Direct versus copy paths

Direct interop is available only when the simulation and renderer can safely share the relevant GPU resources. Otherwise the route may use an explicit copy path. Query the returned backend, ownership, and capability values; do not assume that a buffer from one device can be consumed by another device.

Do not map or synchronously read a GPU buffer merely to feed rendering if a device-resident route is available. CPU readback remains appropriate for authoritative application queries, but it has a cost and is separate from renderer ownership.

## Preconditions and scope

WebGPU requires HTTPS or localhost, navigator.gpu, and a compatible adapter. The current release exercised selected rendered-frame paths on one Chrome/Intel Gen12LP adapter. This does not qualify all features or other GPUs. Per-operation GPU execution telemetry remains null when a provider does not expose actual completed timing; queue completion latency is not presented as GPU execution time.

Dispose resources according to the ownership fields returned by the SDK. See the API reference and limitations page for backend boundaries.