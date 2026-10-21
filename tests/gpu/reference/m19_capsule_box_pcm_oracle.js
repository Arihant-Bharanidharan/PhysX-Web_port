// Raw feature/candidate targets captured from the opt-in native PhysX PCM trace.
// Coordinates follow the trace: candidate A is capsule-local; candidate B and
// normals are box-local. This fixture table is diagnostic-only, not dispatch.
export const M19_CAPSULE_BOX_PCM_ORACLE = [
  {
    "index": 0,
    "fixture": "corpus-00-side-face-capsule-box",
    "face": 1,
    "status": "GJK_CONTACT",
    "witness": [
      0.75,
      0,
      0
    ],
    "normal": [
      1,
      0,
      0
    ],
    "vf": [],
    "ee": [
      {
        "pointA": [
          -0.750000298,
          2.98023153e-8,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          -0.75,
          0
        ],
        "penetration": 0.22998035,
        "hullVertexStart": 1,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 5,
        "edgeOrdinal": 0
      },
      {
        "pointA": [
          0.750000119,
          -2.98023366e-8,
          0
        ],
        "id": 1,
        "pointB": [
          0.75,
          0.75,
          0
        ],
        "penetration": 0.229980588,
        "hullVertexStart": 6,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 2,
        "edgeOrdinal": 2
      }
    ]
  },
  {
    "index": 1,
    "fixture": "corpus-01-parallel-face-capsule-box",
    "face": 1,
    "status": "GJK_CONTACT",
    "witness": [
      0.75,
      0,
      0
    ],
    "normal": [
      1,
      0,
      0
    ],
    "vf": [],
    "ee": [
      {
        "pointA": [
          -0.750000298,
          2.98023153e-8,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          -0.75,
          0
        ],
        "penetration": 0.22998035,
        "hullVertexStart": 1,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 5,
        "edgeOrdinal": 0
      },
      {
        "pointA": [
          0.750000119,
          -2.98023366e-8,
          0
        ],
        "id": 1,
        "pointB": [
          0.75,
          0.75,
          0
        ],
        "penetration": 0.229980588,
        "hullVertexStart": 6,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 2,
        "edgeOrdinal": 2
      }
    ]
  },
  {
    "index": 2,
    "fixture": "corpus-02-endcap-face-capsule-box",
    "face": 4,
    "status": "EPA_CONTACT",
    "witness": [
      -1.78813934e-7,
      0.75,
      0
    ],
    "normal": [
      0,
      1,
      0
    ],
    "vf": [
      {
        "pointA": [
          -0.80000025,
          0,
          0
        ],
        "pointB": [
          -9.53674331e-8,
          0.75,
          0
        ],
        "id": 0,
        "penetration": -0.0800001025,
        "normal": [
          0,
          1,
          0
        ]
      }
    ],
    "ee": []
  },
  {
    "index": 3,
    "fixture": "corpus-03-near-perpendicular-face-capsule-box",
    "face": 4,
    "status": "EPA_CONTACT",
    "witness": [
      -1.78813934e-7,
      0.75,
      0
    ],
    "normal": [
      0,
      1,
      0
    ],
    "vf": [
      {
        "pointA": [
          -0.80000025,
          0,
          0
        ],
        "pointB": [
          -9.53674331e-8,
          0.75,
          0
        ],
        "id": 0,
        "penetration": -0.0800001025,
        "normal": [
          0,
          1,
          0
        ]
      }
    ],
    "ee": []
  },
  {
    "index": 4,
    "fixture": "corpus-04-endcap-edge-capsule-box",
    "face": 1,
    "status": "GJK_CONTACT",
    "witness": [
      0.75,
      0.669999897,
      5.96046448e-8
    ],
    "normal": [
      1,
      0,
      0
    ],
    "vf": [
      {
        "pointA": [
          -0.80000025,
          2.38418565e-8,
          0
        ],
        "pointB": [
          0.75,
          0.669999897,
          0
        ],
        "id": 0,
        "penetration": 0.22998035,
        "normal": [
          1,
          0,
          0
        ]
      }
    ],
    "ee": [
      {
        "pointA": [
          -0.719999969,
          3.33786261e-8,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          0.75,
          0
        ],
        "penetration": 0.22998035,
        "hullVertexStart": 6,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 2,
        "edgeOrdinal": 2
      }
    ]
  },
  {
    "index": 5,
    "fixture": "corpus-05-side-edge-capsule-box",
    "face": 1,
    "status": "GJK_CONTACT",
    "witness": [
      0.75,
      0.179999948,
      0
    ],
    "normal": [
      1,
      0,
      0
    ],
    "vf": [
      {
        "pointA": [
          -0.80000025,
          2.38418565e-8,
          0
        ],
        "pointB": [
          0.75,
          0.179999888,
          0
        ],
        "id": 0,
        "penetration": 0.22998035,
        "normal": [
          1,
          0,
          0
        ]
      }
    ],
    "ee": [
      {
        "pointA": [
          -0.230000049,
          3.2186513e-8,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          0.75,
          0
        ],
        "penetration": 0.229980409,
        "hullVertexStart": 6,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 2,
        "edgeOrdinal": 2
      }
    ]
  },
  {
    "index": 6,
    "fixture": "corpus-06-parallel-edge-capsule-box",
    "face": 1,
    "status": "GJK_CONTACT",
    "witness": [
      0.75,
      0.179999948,
      0
    ],
    "normal": [
      1,
      0,
      0
    ],
    "vf": [
      {
        "pointA": [
          -0.80000025,
          2.38418565e-8,
          0
        ],
        "pointB": [
          0.75,
          0.179999888,
          0
        ],
        "id": 0,
        "penetration": 0.22998035,
        "normal": [
          1,
          0,
          0
        ]
      }
    ],
    "ee": [
      {
        "pointA": [
          -0.230000049,
          3.2186513e-8,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          0.75,
          0
        ],
        "penetration": 0.229980409,
        "hullVertexStart": 6,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 2,
        "edgeOrdinal": 2
      }
    ]
  },
  {
    "index": 7,
    "fixture": "corpus-07-near-parallel-edge-capsule-box",
    "face": 1,
    "status": "GJK_CONTACT",
    "witness": [
      0.75,
      0.180040002,
      0
    ],
    "normal": [
      1,
      0,
      0
    ],
    "vf": [
      {
        "pointA": [
          -0.800000012,
          -9.31322575e-10,
          0
        ],
        "pointB": [
          0.75,
          0.180040002,
          0
        ],
        "id": 0,
        "penetration": 0.221980572,
        "normal": [
          1,
          0,
          0
        ]
      }
    ],
    "ee": [
      {
        "pointA": [
          -0.230011523,
          -1.86264515e-9,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          0.75,
          0
        ],
        "penetration": 0.227680385,
        "hullVertexStart": 6,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 2,
        "edgeOrdinal": 2
      }
    ]
  },
  {
    "index": 8,
    "fixture": "corpus-08-corner-capsule-box",
    "face": 1,
    "status": "GJK_CONTACT",
    "witness": [
      0.75,
      0.425806403,
      0.75
    ],
    "normal": [
      0.707119823,
      0,
      0.707093656
    ],
    "vf": [],
    "ee": [
      {
        "pointA": [
          -0.129999951,
          -1.54972e-8,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          0.75,
          0.74999994
        ],
        "penetration": 0.183851242,
        "hullVertexStart": 6,
        "normal": [
          0.707119823,
          0,
          0.707093656
        ],
        "hullVertexEnd": 2,
        "edgeOrdinal": 2
      },
      {
        "pointA": [
          -0.33139196,
          2.00996553e-8,
          0
        ],
        "id": 1,
        "pointB": [
          0.75,
          0.460218072,
          0.75
        ],
        "penetration": 0.183851153,
        "hullVertexStart": 5,
        "normal": [
          0.707119823,
          0,
          0.707093656
        ],
        "hullVertexEnd": 6,
        "edgeOrdinal": 3
      }
    ]
  },
  {
    "index": 9,
    "fixture": "corpus-09-crossing-capsule-box",
    "face": 3,
    "status": "EPA_CONTACT",
    "witness": [
      -0.75,
      -2.98023224e-8,
      -0.75
    ],
    "normal": [
      -0.99999994,
      0,
      -1.08372063e-7
    ],
    "vf": [],
    "ee": [
      {
        "pointA": [
          -0.750000119,
          0,
          -1.42108547e-14
        ],
        "id": 0,
        "pointB": [
          -0.75,
          0,
          0.75
        ],
        "penetration": -0.749999821,
        "hullVertexStart": 7,
        "normal": [
          -0.99999994,
          0,
          -1.08372063e-7
        ],
        "hullVertexEnd": 4,
        "edgeOrdinal": 1
      },
      {
        "pointA": [
          0.74999994,
          0,
          0
        ],
        "id": 1,
        "pointB": [
          -0.75,
          0,
          -0.75
        ],
        "penetration": -0.75,
        "hullVertexStart": 0,
        "normal": [
          -0.99999994,
          0,
          -1.08372063e-7
        ],
        "hullVertexEnd": 3,
        "edgeOrdinal": 3
      }
    ]
  },
  {
    "index": 10,
    "fixture": "corpus-10-centerline-inside-capsule-box",
    "face": 5,
    "status": "EPA_CONTACT",
    "witness": [
      0,
      -0.75,
      0
    ],
    "normal": [
      0,
      -1,
      0
    ],
    "vf": [
      {
        "pointA": [
          0.100000001,
          0,
          0
        ],
        "pointB": [
          0.100000001,
          -0.75,
          0
        ],
        "id": 0,
        "penetration": -0.75,
        "normal": [
          0,
          -1,
          0
        ]
      },
      {
        "pointA": [
          -0.100000001,
          0,
          0
        ],
        "pointB": [
          -0.100000001,
          -0.75,
          0
        ],
        "id": 1,
        "penetration": -0.75,
        "normal": [
          0,
          -1,
          0
        ]
      }
    ],
    "ee": []
  },
  {
    "index": 11,
    "fixture": "corpus-11-deep-capsule-box",
    "face": 5,
    "status": "EPA_CONTACT",
    "witness": [
      -0.338721395,
      -0.75,
      -4.47034836e-8
    ],
    "normal": [
      0,
      -1,
      0
    ],
    "vf": [
      {
        "pointA": [
          -0.800000012,
          0,
          0
        ],
        "pointB": [
          -0.700024426,
          -0.75,
          0
        ],
        "id": 0,
        "penetration": -0.75,
        "normal": [
          0,
          -1,
          0
        ]
      }
    ],
    "ee": [
      {
        "pointA": [
          0.650024414,
          0,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          -0.75,
          0
        ],
        "penetration": -0.75,
        "hullVertexStart": 5,
        "normal": [
          0,
          -1,
          0
        ],
        "hullVertexEnd": 1,
        "edgeOrdinal": 3
      }
    ]
  },
  {
    "index": 12,
    "fixture": "corpus-12-shallow-capsule-box",
    "face": 1,
    "status": "GJK_CONTACT",
    "witness": [
      0.75,
      0,
      0
    ],
    "normal": [
      1,
      0,
      0
    ],
    "vf": [],
    "ee": [
      {
        "pointA": [
          -0.750000298,
          2.98023153e-8,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          -0.75,
          0
        ],
        "penetration": 0.390014529,
        "hullVertexStart": 1,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 5,
        "edgeOrdinal": 0
      },
      {
        "pointA": [
          0.750000119,
          -2.98023366e-8,
          0
        ],
        "id": 1,
        "pointB": [
          0.75,
          0.75,
          0
        ],
        "penetration": 0.390014768,
        "hullVertexStart": 6,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 2,
        "edgeOrdinal": 2
      }
    ]
  },
  {
    "index": 13,
    "fixture": "corpus-13-contact-offset-capsule-box",
    "face": 1,
    "status": "GJK_CONTACT",
    "witness": [
      0.75,
      0,
      0
    ],
    "normal": [
      1,
      0,
      0
    ],
    "vf": [],
    "ee": [
      {
        "pointA": [
          -0.750000298,
          2.98023153e-8,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          -0.75,
          0
        ],
        "penetration": 0.430053592,
        "hullVertexStart": 1,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 5,
        "edgeOrdinal": 0
      },
      {
        "pointA": [
          0.750000119,
          -2.98023366e-8,
          0
        ],
        "id": 1,
        "pointB": [
          0.75,
          0.75,
          0
        ],
        "penetration": 0.43005383,
        "hullVertexStart": 6,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 2,
        "edgeOrdinal": 2
      }
    ]
  },
  {
    "index": 14,
    "fixture": "corpus-14-offset-below-boundary-capsule-box",
    "face": 1,
    "status": "GJK_CONTACT",
    "witness": [
      0.75,
      0,
      0
    ],
    "normal": [
      1,
      0,
      0
    ],
    "vf": [],
    "ee": [
      {
        "pointA": [
          -0.750000298,
          2.98023153e-8,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          -0.75,
          0
        ],
        "penetration": 0.439941287,
        "hullVertexStart": 1,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 5,
        "edgeOrdinal": 0
      },
      {
        "pointA": [
          0.750000119,
          -2.98023366e-8,
          0
        ],
        "id": 1,
        "pointB": [
          0.75,
          0.75,
          0
        ],
        "penetration": 0.439941525,
        "hullVertexStart": 6,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 2,
        "edgeOrdinal": 2
      }
    ]
  },
  {
    "index": 15,
    "fixture": "corpus-15-offset-boundary-capsule-box",
    "face": 1,
    "status": "GJK_CONTACT",
    "witness": [
      0.75,
      0,
      0
    ],
    "normal": [
      1,
      0,
      0
    ],
    "vf": [],
    "ee": [
      {
        "pointA": [
          -0.750000298,
          2.98023153e-8,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          -0.75,
          0
        ],
        "penetration": 0.439941287,
        "hullVertexStart": 1,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 5,
        "edgeOrdinal": 0
      },
      {
        "pointA": [
          0.750000119,
          -2.98023366e-8,
          0
        ],
        "id": 1,
        "pointB": [
          0.75,
          0.75,
          0
        ],
        "penetration": 0.439941525,
        "hullVertexStart": 6,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 2,
        "edgeOrdinal": 2
      }
    ]
  },
  {
    "index": 16,
    "fixture": "corpus-16-offset-above-boundary-capsule-box",
    "face": null,
    "status": "GJK_NON_INTERSECT",
    "witness": [],
    "normal": [],
    "vf": [],
    "ee": []
  },
  {
    "index": 17,
    "fixture": "corpus-17-offset-beyond-capsule-box",
    "face": null,
    "status": "GJK_NON_INTERSECT",
    "witness": [],
    "normal": [],
    "vf": [],
    "ee": []
  },
  {
    "index": 18,
    "fixture": "corpus-18-rotated-capsule-capsule-box",
    "face": 1,
    "status": "EPA_CONTACT",
    "witness": [
      0.75,
      -0.565685511,
      0
    ],
    "normal": [
      1,
      0,
      0
    ],
    "vf": [
      {
        "pointA": [
          -0.800000548,
          0,
          0
        ],
        "pointB": [
          0.75,
          -0.56568557,
          0
        ],
        "id": 0,
        "penetration": -0.415661275,
        "normal": [
          1,
          0,
          0
        ]
      }
    ],
    "ee": []
  },
  {
    "index": 19,
    "fixture": "corpus-19-rotated-box-capsule-box",
    "face": 1,
    "status": "EPA_CONTACT",
    "witness": [
      0.75,
      -0.070728004,
      0
    ],
    "normal": [
      1,
      0,
      0
    ],
    "vf": [
      {
        "pointA": [
          -0.800000548,
          0,
          0
        ],
        "pointB": [
          0.75,
          -0.0707279444,
          0
        ],
        "id": 0,
        "penetration": -0.679272056,
        "normal": [
          1,
          0,
          0
        ]
      }
    ],
    "ee": [
      {
        "pointA": [
          0.160635605,
          -1.49011612e-8,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          -0.75,
          0
        ],
        "penetration": 1.1920929e-7,
        "hullVertexStart": 1,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 5,
        "edgeOrdinal": 0
      }
    ]
  },
  {
    "index": 20,
    "fixture": "corpus-20-both-rotated-capsule-box",
    "face": 5,
    "status": "EPA_CONTACT",
    "witness": [
      -0.0791551173,
      -0.74999994,
      2.68220901e-7
    ],
    "normal": [
      0,
      -1,
      0
    ],
    "vf": [
      {
        "pointA": [
          -0.800001562,
          0,
          0
        ],
        "pointB": [
          -0.163587153,
          -0.75,
          0
        ],
        "id": 0,
        "penetration": -0.113586485,
        "normal": [
          0,
          -1,
          0
        ]
      }
    ],
    "ee": [
      {
        "pointA": [
          0.113586597,
          0,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          -0.75,
          0
        ],
        "penetration": -0.113586485,
        "hullVertexStart": 5,
        "normal": [
          0,
          -1,
          0
        ],
        "hullVertexEnd": 1,
        "edgeOrdinal": 3
      }
    ]
  },
  {
    "index": 21,
    "fixture": "corpus-21-known-live-one-vs-two-capsule-box",
    "face": 4,
    "status": "EPA_CONTACT",
    "witness": [
      -0.14516142,
      0.75,
      8.94069672e-8
    ],
    "normal": [
      0,
      1,
      0
    ],
    "vf": [
      {
        "pointA": [
          -0.800000012,
          0,
          0
        ],
        "pointB": [
          -0.300000012,
          0.75,
          0
        ],
        "id": 0,
        "penetration": -0.25,
        "normal": [
          0,
          1,
          0
        ]
      }
    ],
    "ee": [
      {
        "pointA": [
          0.25,
          0,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          0.75,
          0
        ],
        "penetration": -0.25,
        "hullVertexStart": 2,
        "normal": [
          0,
          1,
          0
        ],
        "hullVertexEnd": 6,
        "edgeOrdinal": 3
      }
    ]
  },
  {
    "index": 22,
    "fixture": "corpus-22-separated-capsule-box",
    "face": null,
    "status": "GJK_NON_INTERSECT",
    "witness": [],
    "normal": [],
    "vf": [],
    "ee": []
  },
  {
    "index": 23,
    "fixture": "corpus-23-far-origin-capsule-box",
    "face": 1,
    "status": "GJK_CONTACT",
    "witness": [
      0.75,
      0,
      0
    ],
    "normal": [
      1,
      0,
      0
    ],
    "vf": [],
    "ee": [
      {
        "pointA": [
          -0.750000298,
          2.98023153e-8,
          0
        ],
        "id": 0,
        "pointB": [
          0.75,
          -0.75,
          0
        ],
        "penetration": 0.234374881,
        "hullVertexStart": 1,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 5,
        "edgeOrdinal": 0
      },
      {
        "pointA": [
          0.750000119,
          -2.98023366e-8,
          0
        ],
        "id": 1,
        "pointB": [
          0.75,
          0.75,
          0
        ],
        "penetration": 0.234375119,
        "hullVertexStart": 6,
        "normal": [
          1,
          0,
          0
        ],
        "hullVertexEnd": 2,
        "edgeOrdinal": 2
      }
    ]
  }
];
