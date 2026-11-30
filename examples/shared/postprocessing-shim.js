// Minimal browser-side stub for the optional `postprocessing` peer dependency.
//
// @takram/three-atmosphere 0.19.1's base entry point (`build/index.js`) reaches
// `getSunDirectionECEF` through `build/shared.js`, which imports several classes
// from the `postprocessing` package for its EffectComposer integration. The
// `postprocessing` package is an optional peer that is not installed here, and
// the celestial-direction helper we consume does not touch any of those classes.
//
// This shim exists only to satisfy that unused import edge so the genuine,
// unmodified upstream build can be loaded in the browser. Every symbol we read
// (`getSunDirectionECEF`, `astronomy-engine` math) still comes from the real
// pinned upstream package; nothing here reimplements physics or rendering.

class Stub {
  constructor(...args) {
    this.args = args;
  }
}

export const BlendFunction = {
  NORMAL: 0,
  ADD: 1,
  ALPHA: 2,
  AVERAGE: 3,
  SCREEN: 4,
  SKIP: 5,
  SET: 6,
  MULTIPLY: 7,
};
export const EffectAttribute = {
  NONE: 0,
  DEPTH: 1,
  CONVOLUTION: 2,
};
export const DepthTestStrategy = {
  ALWAYS: 0,
  NEVER: 1,
  LESS: 2,
};

export class Effect extends Stub {}
export class Pass extends Stub {}
export class Selection extends Stub {}
export class RenderPass extends Stub {}
export class DepthCopyPass extends Stub {}
export class ClearPass extends Stub {}
export class DepthMaskMaterial extends Stub {}
export class ShaderPass extends Stub {}
