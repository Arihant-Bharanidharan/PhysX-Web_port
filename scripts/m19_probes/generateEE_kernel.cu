#include <cuda_runtime.h>
#include <stdio.h>
#include <stdint.h>
#include <vector_types.h>
#include <vector_functions.h>

// IEEE-754 raw bits printer
#define PRINT_FLOAT(name, val) \
    printf("M19CUDA|%s=0x%08x %a\n", name, __float_as_uint(val), (double)val)

#define PRINT_FLOAT3(name, vec) \
    printf("M19CUDA|%s_x=0x%08x %a\n", name, __float_as_uint(vec.x), (double)vec.x); \
    printf("M19CUDA|%s_y=0x%08x %a\n", name, __float_as_uint(vec.y), (double)vec.y); \
    printf("M19CUDA|%s_z=0x%08x %a\n", name, __float_as_uint(vec.z), (double)vec.z)

// V3NegScaleSub equivalent: v = ap - ab * tValue
__device__ float3 negScaleSub(const float3& ab, float tValue, const float3& ap) {
    return make_float3(ap.x - ab.x * tValue, ap.y - ab.y * tValue, ap.z - ab.z * tValue);
}

// Vector operators
__device__ float3 operator-(const float3& a, const float3& b) {
    return make_float3(a.x - b.x, a.y - b.y, a.z - b.z);
}

__device__ float3 operator+(const float3& a, const float3& b) {
    return make_float3(a.x + b.x, a.y + b.y, a.z + b.z);
}

__device__ float3 operator*(const float3& a, float s) {
    return make_float3(a.x * s, a.y * s, a.z * s);
}

__device__ float3 operator*(float s, const float3& a) {
    return make_float3(a.x * s, a.y * s, a.z * s);
}

__device__ float dot(const float3& a, const float3& b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
}

__device__ float3 cross(const float3& a, const float3& b) {
    return make_float3(
        a.y * b.z - a.z * b.y,
        a.z * b.x - a.x * b.z,
        a.x * b.y - a.y * b.x
    );
}

// Kernel: single-thread, single-block, all inputs via kernel arguments
__global__ void generateEE_kernel(
    // Capsule segment endpoints in box local space
    float px, float py, float pz,
    float qx, float qy, float qz,
    // Box edge vertices a, b (ab = b - a)
    float ax, float ay, float az,
    float bx, float by, float bz,
    // Contact normal from VF/GJK
    float nx, float ny, float nz,
    // Inflated radius = capsuleRadius + boxRadius (contactDist)
    float inflatedRadius
) {
    // Only thread 0 executes
    if (threadIdx.x != 0 || blockIdx.x != 0) return;

    // Build vectors from scalar args
    float3 p = make_float3(px, py, pz);
    float3 q = make_float3(qx, qy, qz);
    float3 a = make_float3(ax, ay, az);
    float3 b = make_float3(bx, by, bz);
    float3 normal = make_float3(nx, ny, nz);

    PRINT_FLOAT3("input_p", p);
    PRINT_FLOAT3("input_q", q);
    PRINT_FLOAT3("input_a", a);
    PRINT_FLOAT3("input_b", b);
    PRINT_FLOAT3("input_normal", normal);
    PRINT_FLOAT("input_inflatedRadius", inflatedRadius);

    // === EXACT generateEE math sequence (lines 325-362 equivalent) ===

    // ab = b - a
    float3 ab = b - a;
    PRINT_FLOAT3("ab", ab);

    // n = cross(ab, normal)
    float3 n = cross(ab, normal);
    PRINT_FLOAT3("n", n);

    // d = dot(n, a)
    float d = dot(n, a);
    PRINT_FLOAT("d", d);

    // np = dot(n, p)
    float np = dot(n, p);
    PRINT_FLOAT("np", np);

    // nq = dot(n, q)
    float nq = dot(n, q);
    PRINT_FLOAT("nq", nq);

    // signP = np - d, signQ = nq - d
    float signP = np - d;
    float signQ = nq - d;
    PRINT_FLOAT("signP", signP);
    PRINT_FLOAT("signQ", signQ);

    // temp = signP * signQ, early-out if temp > 0
    float temp = signP * signQ;
    PRINT_FLOAT("temp", temp);
    if (temp > 0.0f) {
        printf("M19CUDA|EARLY_OUT=same_side\n");
        return;
    }

    // pq = q - p
    float3 pq = q - p;
    PRINT_FLOAT3("pq", pq);

    // npq = dot(n, pq), early-out if npq == 0
    float npq = dot(n, pq);
    PRINT_FLOAT("npq", npq);
    if (npq == 0.0f) {
        printf("M19CUDA|EARLY_OUT=parallel\n");
        return;
    }

    // segTValue = (d - np) / npq
    float segTValue = (d - np) / npq;
    PRINT_FLOAT("segTValue", segTValue);

    // localPointA = p + segTValue * pq
    float3 localPointA = p + pq * segTValue;
    PRINT_FLOAT3("localPointA", localPointA);

    // perNormal = cross(normal, pq)
    float3 perNormal = cross(normal, pq);
    PRINT_FLOAT3("perNormal", perNormal);
    // DEBUG: print inputs to cross
    PRINT_FLOAT3("DEBUG_normal", normal);
    PRINT_FLOAT3("DEBUG_pq", pq);
    // DEBUG: manual cross computation
    float manual_x = normal.y * pq.z - normal.z * pq.y;
    float manual_y = normal.z * pq.x - normal.x * pq.z;
    float manual_z = normal.x * pq.y - normal.y * pq.x;
    printf("M19CUDA|MANUAL_perNormal_x=0x%08x %a\n", __float_as_uint(manual_x), (double)manual_x);
    printf("M19CUDA|MANUAL_perNormal_y=0x%08x %a\n", __float_as_uint(manual_y), (double)manual_y);
    printf("M19CUDA|MANUAL_perNormal_z=0x%08x %a\n", __float_as_uint(manual_z), (double)manual_z);

    // ap = localPointA - a
    float3 ap = localPointA - a;
    PRINT_FLOAT3("ap", ap);

    // nom = dot(perNormal, ap)
    float nom = dot(perNormal, ap);
    PRINT_FLOAT("nom", nom);

    // denom = dot(perNormal, ab)
    float denom = dot(perNormal, ab);
    PRINT_FLOAT("denom", denom);

    // tValue = nom / denom
    float tValue = nom / denom;
    PRINT_FLOAT("tValue", tValue);

    // Band test: tValue in [-0.005, 1.005]
    const float expandedRatio = 0.005f;
    const float max = 1.0f + expandedRatio;
    const float min = -expandedRatio;
    bool bandTestFail = (tValue > max) || (min > tValue);
    PRINT_FLOAT("bandTest_max", max);
    PRINT_FLOAT("bandTest_min", min);
    printf("M19CUDA|bandTest=%s\n", bandTestFail ? "FAIL" : "PASS");
    if (bandTestFail) {
        printf("M19CUDA|EARLY_OUT=edge_band\n");
        return;
    }

    // v = ap - tValue * ab (V3NegScaleSub)
    float3 v = negScaleSub(ab, tValue, ap);
    PRINT_FLOAT3("v", v);

    // signedDist = dot(v, normal)
    float signedDist = dot(v, normal);
    PRINT_FLOAT("signedDist", signedDist);

    // inflatedRadius test
    bool radiusTestPass = (inflatedRadius >= signedDist);
    PRINT_FLOAT("inflatedRadius", inflatedRadius);
    printf("M19CUDA|inflatedRadiusTest=%s\n", radiusTestPass ? "PASS" : "FAIL");

    if (radiusTestPass) {
        // localPointB = localPointA - v
        float3 localPointB = localPointA - v;
        PRINT_FLOAT3("localPointB", localPointB);

        // witnessA = aToB.transformInv(localPointA) - but we don't have aToB here
        // For this test, aToB is identity (capsule already in box local space)
        float3 witnessA = localPointA;
        float3 witnessB = localPointB;
        PRINT_FLOAT3("witnessA", witnessA);
        PRINT_FLOAT3("witnessB", witnessB);
        PRINT_FLOAT3("output_normal", normal);
        PRINT_FLOAT("penetration", signedDist);

        // Compute edgeT for reference (tValue is edge parameter along ab)
        PRINT_FLOAT("edgeT", tValue);
    }
}

int main() {
    // Geometry from corpus-08 fixture (oracle values)
    // p, q: capsule segment endpoints in box local space
    // From native trace: capsule_segment_p0_space=BOX_LOCAL|capsule_segment_p0=(0.880005002,1.68000007,0.879999995)
    //                    capsule_segment_p1_space=BOX_LOCAL|capsule_segment_p1=(0.880004764,0.0799998641,0.879999995)
    float px = 0.880005002f;
    float py = 1.68000007f;
    float pz = 0.879999995f;

    float qx = 0.880004764f;
    float qy = 0.0799998641f;
    float qz = 0.879999995f;

    // Box edge: a = vertex 5, b = vertex 6
    // Box halfExtents = 0.75, edge along Y from -0.75 to +0.75 at x=0.75, z=0.75
    float ax = 0.75f;
    float ay = -0.75f;
    float az = 0.75f;

    float bx = 0.75f;
    float by = 0.75f;
    float bz = 0.75f;

    // Oracle normal from VF/GJK
    float nx = 0.707119823f;
    float ny = 0.0f;
    float nz = 0.707093656f;

    // Inflated radius = capsuleRadius (0.4) + boxRadius/contactDist (0.0)
    float inflatedRadius = 0.4f + 0.0f;

    // Launch single thread, single block
    generateEE_kernel<<<1, 1>>>(
        px, py, pz,
        qx, qy, qz,
        ax, ay, az,
        bx, by, bz,
        nx, ny, nz,
        inflatedRadius
    );

    cudaError_t err = cudaDeviceSynchronize();
    if (err != cudaSuccess) {
        fprintf(stderr, "CUDA error: %s\n", cudaGetErrorString(err));
        return 1;
    }

    return 0;
}