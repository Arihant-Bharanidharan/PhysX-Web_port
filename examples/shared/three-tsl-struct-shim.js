// Compatibility shim: three@0.187 changed `struct()` to return a
// nodeProxyConstructor whose `.layout` is no longer a StructTypeNode. The
// upstream @takram packages read `Struct.layout.name` and check
// `layout instanceof StructTypeNode` (imported from `three/webgpu`). This
// module re-exports the real TSL surface and overrides ONLY `struct` so the
// upstream modules load and generate their real GPU node graphs unchanged.
//
// Import-map wiring (per fixture):
//   "three/tsl":      "/examples/shared/three-tsl-struct-shim.js"
//   "three/tsl-real": "/packages/physx-web/node_modules/three/build/three.tsl.js"
//   "three/webgpu":   "/packages/physx-web/node_modules/three/build/three.webgpu.js"
//
// Nothing here reimplements physics or rendering; it only restores the struct
// type metadata the pinned upstream releases were written against.
export * from "three/tsl-real";

import { struct as realStruct } from "three/tsl-real";
import { StructTypeNode } from "three/webgpu";

export function struct(members, name = null) {
  const S = realStruct(members, name);
  S.layout = new StructTypeNode(members, name);
  // three@0.187's nodeProxyConstructor forwards `get`/`set` to the underlying
  // StructTypeNode but installs no `has` trap, so `'layout' in S` falls through
  // to the target function and returns false. Upstream FnLayout.transformType
  // uses exactly that `in` check before reading `.layout` and verifying it is a
  // StructTypeNode. Add only that trap, leaving calls/get/set untouched so the
  // real upstream GPU node graph is generated unchanged.
  return new Proxy(S, {
    has(target, prop) {
      if (prop === "layout") return true;
      return Reflect.has(target, prop);
    },
  });
}
