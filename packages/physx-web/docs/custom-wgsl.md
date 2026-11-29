# Custom WGSL kernels

`physx-web/advanced` exposes user-authored WGSL physics kernels through the
versioned kernel engine. Kernels run on a real WebGPU device; there is no JS
physics fallback. The scene methods are the public authoring surface, and the
subsystem loaders give access to the engine and its structural checker.

## Scene kernel methods

Methods on the object returned by `createAdvancedScene()`:

| Group | Methods |
|---|---|
| Lifecycle | `registerPhysicsKernel(manifest, options)`, `replacePhysicsKernel`, `enablePhysicsKernel`, `disablePhysicsKernel`, `unregisterPhysicsKernel` |
| Configuration | `configurePhysicsKernel`, `updatePhysicsKernelParams`, `getKernelParams`, `getKernelState`, `setKernelState` |
| Introspection | `listPhysicsKernels`, `inspectPhysicsKernel`, `getKernelStats`, `getKernelDiagnostics`, `getKernelEvents` |

All of these are synchronous bridges; the TypeScript surface is `any`, so validate
the manifest, key, and state shapes at your own boundary. The internal `__m28`
bridge is **not** public.

```js
import { createAdvancedScene } from "physx-web/advanced";

export async function installKernel(scene, manifest, options, key) {
  await scene.registerPhysicsKernel(manifest, options);
  await scene.enablePhysicsKernel(key);
  return scene.listPhysicsKernels();
}
```

## Kernel engine and structural validation

`subsystems.kernelEngine()` loads the engine module. Its ESM exports are
`M28_PHASES`, `M28_ABI_VERSION`, `M28_ABI`, `m28GenerateWgslPrelude`, and
`m28CreateKernelEngine`.

`subsystems.wgslStructural()` loads the static checker. Its ESM exports are
`M28S_FORMAT`, `M28S_VERSION`, `m28sNormalize`, `m28sBalance`,
`m28sCheckBoundedLoops`, `m28sExtract`, and `m28sValidate`.

```js
import { subsystems, getFormats } from "physx-web/advanced";

const kernelEngine = await subsystems.kernelEngine();
const structural = await subsystems.wgslStructural();

console.log(kernelEngine.M28_PHASES, kernelEngine.M28_ABI_VERSION, kernelEngine.M28_ABI);
const report = structural.m28sValidate(wgslSource); // your WGSL text
console.log(report, await getFormats());
```

> **Structural checks are not compilation.** `m28sValidate` and its helpers are
> CPU-side text checks only. They do not replace GPU compile/link, and a passing
> structural report is not proof that a kernel runs correctly on a device.

## Capability scoping and evidence

Kernel state is capability-scoped. The boolean flag `supportsUserPhysicsKernels`
on a successful backend indicates the feature; probe flags and format descriptors
are deliberately narrow and do not imply arbitrary shader or filter support.

Source scripts define `M28_USER_WGSL_PHYSICS_PASS` as a terminal marker. A
documented log exists at `D:/TEMP/final2-m28.log`, but it predates the audited
tree and was not executed for these docs. See [limitations](limitations.md).
