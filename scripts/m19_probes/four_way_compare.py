import struct

def decode(hex_val):
    return struct.unpack("f", struct.pack("I", hex_val))[0]

# Key CUDA values from output
cuda = {}
cuda['segTValue'] = decode(0x3f48a002)
cuda['localPointA_x'] = decode(0x3f6147ff)
cuda['localPointA_y'] = decode(0x3eda28ee)
cuda['localPointA_z'] = decode(0x3f6147ae)
cuda['perNormal_x'] = decode(0x3f90d013)
cuda['perNormal_y'] = decode(0xb4350417)
cuda['perNormal_z'] = decode(0xbf90d172)
cuda['ap_x'] = decode(0x3e051ffc)
cuda['ap_y'] = decode(0x3f968a3c)
cuda['ap_z'] = decode(0x3e051eb8)
cuda['nom'] = decode(0xb43b7cbe)
cuda['denom'] = decode(0xb487c311)
cuda['tValue'] = decode(0x3f30c49b)
cuda['v_x'] = decode(0x3e051ffc)
cuda['v_y'] = decode(0x3e0fb63e)
cuda['v_z'] = decode(0x3e051eb8)
cuda['signedDist'] = decode(0x3e3c437b)
cuda['localPointB_x'] = decode(0x3f400000)
cuda['localPointB_y'] = decode(0x3e924dcf)
cuda['localPointB_z'] = decode(0x3f400000)
cuda['penetration'] = decode(0x3e3c437b)

print("=== CUDA MX450 (float32) ===")
for k, v in cuda.items():
    print(f"{k:20s} = {v:.9e}")

# Double precision reference (from earlier)
print("\n=== DOUBLE PRECISION ===")
double = {}
double['segTValue'] = 0.8242288652486394
double['localPointA_y'] = 0.36123371589345354
double['perNormal_x'] = 1.1313499951905837
double['perNormal_z'] = -1.1313918623959716
double['ap_y'] = 1.1112337158934535
double['nom'] = -1.8700762186019126e-07
double['denom'] = -2.524324351180081e-07
double['tValue'] = 0.7408224770036712
double['v_y'] = 3.879467858070029e-10
double['signedDist'] = 0.1838511470346869
double['localPointB_y'] = 0.36123371550550676
double['penetration'] = 0.1838511470346869
for k, v in double.items():
    print(f"{k:20s} = {v:.9e}")

# Native (x87) from trace
print("\n=== NATIVE (x87) ===")
native = {}
native['segTValue'] = 0.707119942
native['localPointA_y'] = 0.548608065
native['perNormal_x'] = 1.13134992
native['perNormal_z'] = -1.13139176
native['ap_y'] = 1.29860806
native['nom'] = -2.04023721e-07
native['denom'] = -2.5287639e-07
native['tValue'] = 0.806812048
native['v_y'] = 0.0883899927
native['signedDist'] = 0.183851153
native['localPointB_y'] = 0.460218072
native['penetration'] = 0.183851153
for k, v in native.items():
    print(f"{k:20s} = {v:.9e}")

# JS (float32 with fround)
print("\n=== JS (float32) ===")
js = {}
js['segTValue'] = 0.837654829
js['localPointA_y'] = 0.339752227
js['perNormal_x'] = 1.13134992
js['perNormal_z'] = -1.13139176
js['ap_y'] = 1.089752197
js['nom'] = -1.61104225e-07
js['denom'] = -2.5287639e-07
js['tValue'] = 0.637086868
js['v_y'] = 0.134121895
js['signedDist'] = 0.183851153
js['localPointB_y'] = 0.205630332
js['penetration'] = 0.183851153
for k, v in js.items():
    print(f"{k:20s} = {v:.9e}")

# WGSL (Intel Iris) from conversation
print("\n=== WGSL (Intel Iris) ===")
wgsl = {}
wgsl['localPointA_y'] = 0.45713073
wgsl['localPointB_y'] = 0.48746043
wgsl['penetration'] = 0.18385124
for k, v in wgsl.items():
    print(f"{k:20s} = {v:.9e}")

# Comparison table
print("\n=== FOUR-WAY COMPARISON TABLE ===")
print(f"{'Value':25s} {'Native(x87)':>15s} {'JS(f32)':>15s} {'CUDA(f32)':>15s} {'WGSL(f32)':>15s} {'Double':>15s}")
print(f"{'segTValue':25s} {native['segTValue']:15.9f} {js['segTValue']:15.9f} {cuda['segTValue']:15.9f} {'?':>15s} {double['segTValue']:15.9f}")
print(f"{'localPointA.y':25s} {native['localPointA_y']:15.9f} {js['localPointA_y']:15.9f} {cuda['localPointA_y']:15.9f} {wgsl['localPointA_y']:15.9f} {double['localPointA_y']:15.9f}")
print(f"{'perNormal.x':25s} {native['perNormal_x']:15.9f} {js['perNormal_x']:15.9f} {cuda['perNormal_x']:15.9f} {'?':>15s} {double['perNormal_x']:15.9f}")
print(f"{'perNormal.z':25s} {native['perNormal_z']:15.9f} {js['perNormal_z']:15.9f} {cuda['perNormal_z']:15.9f} {'?':>15s} {double['perNormal_z']:15.9f}")
print(f"{'ap.y':25s} {native['ap_y']:15.9f} {js['ap_y']:15.9f} {cuda['ap_y']:15.9f} {'?':>15s} {double['ap_y']:15.9f}")
print(f"{'nom':25s} {native['nom']:15.9e} {js['nom']:15.9e} {cuda['nom']:15.9e} {'?':>15s} {double['nom']:15.9e}")
print(f"{'denom':25s} {native['denom']:15.9e} {js['denom']:15.9e} {cuda['denom']:15.9e} {'?':>15s} {double['denom']:15.9e}")
print(f"{'tValue':25s} {native['tValue']:15.9f} {js['tValue']:15.9f} {cuda['tValue']:15.9f} {'?':>15s} {double['tValue']:15.9f}")
print(f"{'v.y':25s} {native['v_y']:15.9f} {js['v_y']:15.9f} {cuda['v_y']:15.9f} {'?':>15s} {double['v_y']:15.9e}")
print(f"{'signedDist/penetration':25s} {native['penetration']:15.9f} {js['penetration']:15.9f} {cuda['penetration']:15.9f} {wgsl['penetration']:15.9f} {double['penetration']:15.9f}")
print(f"{'witnessA.y':25s} {native['localPointA_y']:15.9f} {js['localPointA_y']:15.9f} {cuda['localPointA_y']:15.9f} {wgsl['localPointA_y']:15.9f} {double['localPointA_y']:15.9f}")
print(f"{'witnessB.y':25s} {native['localPointB_y']:15.9f} {js['localPointB_y']:15.9f} {cuda['localPointB_y']:15.9f} {wgsl['localPointB_y']:15.9f} {double['localPointB_y']:15.9f}")