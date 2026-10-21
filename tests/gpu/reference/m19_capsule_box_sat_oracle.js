// Deterministic cases captured from the native PXW_M19_PCM_TRACE path.
// These rows prove both terminal routes into testSATCapsulePoly and preserve
// the VF/reducer/final-contact expectations. They are diagnostics, not dispatch.
export const M19_CAPSULE_BOX_SAT_ORACLE = [
  {
    index: 0,
    name: "sat-gjk-degenerate",
    capsule: { offset: [0.956542969, 0.354739964, -0.27376315], rotation: [0.308385849, 0.636279285, -0.30857873, 0.636259437], radius: 0.4, halfHeight: 0.428193629 },
    box: { halfExtents: [0.75, 0.75, 0.75] },
    nativeGjkStatus: "GJK_DEGENERATE", nativeEpaStatus: "NOT_RUN",
    selectionMode: "overlap_sat", face: 1, minimumOverlap: 0.193518758, separatingAxis: [1, 0, 0],
    vf: [
      { pointA: [0.428193629, 1.13723218e-8, -1.03900675e-8], pointB: [0.75, 0.354640096, -0.701956749], normal: [1, 0, 0], penetration: 0.206481218 },
      { pointA: [-0.428193659, -1.13795977e-8, 1.03900675e-8], pointB: [0.75, 0.354839832, 0.154430479], normal: [1, 0, 0], penetration: 0.206604719 },
    ],
    retained: [
      { pointA: [0.428193629, 1.13723218e-8, -1.03900675e-8], pointB: [0.75, 0.354640096, -0.701956749], normal: [1, 0, 0], penetration: 0.206481218 },
      { pointA: [-0.428193659, -1.13795977e-8, 1.03900675e-8], pointB: [0.75, 0.354839832, 0.154430479], normal: [1, 0, 0], penetration: 0.206604719 },
    ],
    final: [
      { position: [3000.55664, 0.354640126, -0.701956749], normal: [1, 0, 0], separation: -0.193518788 },
      { position: [3000.55664, 0.354839832, 0.154430479], normal: [1, 0, 0], separation: -0.193395287 },
    ],
  },
  {
    index: 1,
    name: "sat-epa-degenerate",
    capsule: { offset: [-0.521484375, 0.664306104, 0.227890924], rotation: [-0.0497128889, 0.210194945, -0.083739236, -0.972797334], radius: 0.4, halfHeight: 0.108365759 },
    box: { halfExtents: [0.75, 0.75, 0.75] },
    nativeGjkStatus: "EPA_CONTACT", nativeEpaStatus: "EPA_DEGENERATE",
    selectionMode: "overlap_sat", face: 4, minimumOverlap: 0.501084447, separatingAxis: [0, 1, 0],
    vf: [
      { pointA: [0.108365834, -2.09547579e-9, 7.4505806e-9], pointB: [-0.424214005, 0.75, 0.273109764], normal: [0, 1, 0], penetration: -0.0703033805 },
      { pointA: [-0.108365744, 1.16415322e-9, 0], pointB: [-0.618754745, 0.75, 0.182672068], normal: [0, 1, 0], penetration: -0.101084411 },
    ],
    retained: [
      { pointA: [0.108365834, -2.09547579e-9, 7.4505806e-9], pointB: [-0.424214005, 0.75, 0.273109764], normal: [0, 1, 0], penetration: -0.0703033805 },
      { pointA: [-0.108365744, 1.16415322e-9, 0], pointB: [-0.618754745, 0.75, 0.182672068], normal: [0, 1, 0], penetration: -0.101084411 },
    ],
    final: [
      { position: [2999.57568, 0.279696614, 0.273109764], normal: [0, 1, 0], separation: -0.470303386 },
      { position: [2999.38135, 0.248915583, 0.182672083], normal: [0, 1, 0], separation: -0.501084447 },
    ],
  },
];
