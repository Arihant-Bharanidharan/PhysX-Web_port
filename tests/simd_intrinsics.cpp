#include <xmmintrin.h>
#include <emmintrin.h>

int main() {
    alignas(16) float a[4] = {1, 2, 3, 4};
    __m128 x = _mm_load_ps(a);
    __m128 y = _mm_set1_ps(3.0f);
    __m128 c = _mm_cmpngt_ps(x, y);
    return _mm_movemask_ps(c);
}
