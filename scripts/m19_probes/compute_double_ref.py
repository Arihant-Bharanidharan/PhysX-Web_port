import math

# Exact inputs from native trace (box-local space)
p = (0.880005002, 1.68000007, 0.879999995)
q = (0.880004764, 0.0799998641, 0.879999995)
a = (0.75, -0.75, 0.75)
b = (0.75, 0.75, 0.75)
normal = (0.707119823, 0.0, 0.707093656)

def sub(u, v):
    return (u[0]-v[0], u[1]-v[1], u[2]-v[2])

def add(u, v):
    return (u[0]+v[0], u[1]+v[1], u[2]+v[2])

def scale(v, s):
    return (v[0]*s, v[1]*s, v[2]*s)

def scale_add(v, s, a):
    return (v[0]*s + a[0], v[1]*s + a[1], v[2]*s + a[2])

def dot(u, v):
    return u[0]*v[0] + u[1]*v[1] + u[2]*v[2]

def cross(u, v):
    return (u[1]*v[2] - u[2]*v[1],
            u[2]*v[0] - u[0]*v[2],
            u[0]*v[1] - u[1]*v[0])

def neg_scale_sub(v, s, a):
    return (a[0] - v[0]*s, a[1] - v[1]*s, a[2] - v[2]*s)

print("=== DOUBLE PRECISION REFERENCE ===")

# ab = b - a
ab = sub(b, a)
print(f"ab = {ab}")

# n = cross(ab, normal)
n = cross(ab, normal)
print(f"n = {n}")

# d = dot(n, a)
d = dot(n, a)
print(f"d = {d}")

# np = dot(n, p)
np = dot(n, p)
print(f"np = {np}")

# nq = dot(n, q)
nq = dot(n, q)
print(f"nq = {nq}")

# signP = np - d, signQ = nq - d
signP = np - d
signQ = nq - d
print(f"signP = {signP}")
print(f"signQ = {signQ}")

# temp = signP * signQ
temp = signP * signQ
print(f"temp = {temp}")

# pq = q - p
pq = sub(q, p)
print(f"pq = {pq}")

# npq = dot(n, pq)
npq = dot(n, pq)
print(f"npq = {npq}")

# segTValue = (d - np) / npq
segTValue = (d - np) / npq
print(f"segTValue = {segTValue}")

# localPointA = p + segTValue * pq
localPointA = scale_add(pq, segTValue, p)
print(f"localPointA = {localPointA}")

# perNormal = cross(normal, pq)
perNormal = cross(normal, pq)
print(f"perNormal = {perNormal}")

# ap = localPointA - a
ap = sub(localPointA, a)
print(f"ap = {ap}")

# nom = dot(perNormal, ap)
nom = dot(perNormal, ap)
print(f"nom = {nom}")

# denom = dot(perNormal, ab)
denom = dot(perNormal, ab)
print(f"denom = {denom}")

# tValue = nom / denom
tValue = nom / denom
print(f"tValue = {tValue}")

# Band test
expandedRatio = 0.005
max_band = 1.0 + expandedRatio
min_band = -expandedRatio
bandFail = (tValue > max_band) or (min_band > tValue)
print(f"bandFail = {bandFail}, max = {max_band}, min = {min_band}")

# v = ap - tValue * ab
v = neg_scale_sub(ab, tValue, ap)
print(f"v = {v}")

# signedDist = dot(v, normal)
signedDist = dot(v, normal)
print(f"signedDist = {signedDist}")

# inflatedRadius test
inflatedRadius = 0.4
accept = inflatedRadius >= signedDist
print(f"accept = {accept}, inflatedRadius = {inflatedRadius}, signedDist = {signedDist}")

if accept:
    localPointB = sub(localPointA, v)
    print(f"localPointB (witnessB) = {localPointB}")
    print(f"localPointA (witnessA) = {localPointA}")
    print(f"normal = {normal}")
    print(f"penetration = {signedDist}")

print("\n=== COMPARISON TABLE ===")
print("Value              Native(x87)      JS(f32)         CUDA(f32)       WGSL(f32)       Double")
print(f"segTValue          0.707119942      0.837654829     0.568000048     ?               {segTValue:.9f}")
print(f"localPointA.y      0.548608065      0.339752227     0.106901816     0.45713073      {localPointA[1]:.9f}")
print(f"perNormal.x        1.13134992       1.13134992      1.132816        ?               {perNormal[0]:.9f}")
print(f"perNormal.z        -1.13139176      -1.13139176     -1.132839       ?               {perNormal[2]:.9f}")
print(f"ap.y               1.29860806       1.089752197     1.23190188      ?               {ap[1]:.9f}")
print(f"nom                -2.04023721e-7   -1.61104225e-7  -0.159000004    ?               {nom:.9e}")
print(f"denom              -2.5287639e-7    -2.5287639e-7   -0.106699996    ?               {denom:.9e}")
print(f"tValue             0.806812048      0.637086868     0.809468        ?               {tValue:.9f}")
print(f"v.y                0.0883899927     0.134121895     0.002047        ?               {v[1]:.9f}")
print(f"signedDist         0.183851153      0.183851153     0.001788696     0.18385124      {signedDist:.9f}")
print(f"witnessA.y         2.00996553e-08   0.339752227     0.106901816     0.45713073      {localPointA[1]:.9f}")
print(f"witnessB.y         0.460218072      0.205630332     0.104854        0.48746043      {localPointB[1]:.9f}")
print(f"penetration        0.183851153      0.183851153     0.001788696     0.18385124      {signedDist:.9f}")