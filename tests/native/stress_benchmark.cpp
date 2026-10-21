#include "pxw_api.h"
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <vector>

static double median(std::vector<double> values) { std::sort(values.begin(), values.end()); return values[values.size() / 2]; }

int main() {
    for (int count : {1000, 10000, 50000}) {
        pxw_world_t world = pxwCreateWorld(0, -9.81f, 0); if (!world || !pxwCreateGroundPlane(world)) return 1;
        std::vector<pxw_body_t> bodies; bodies.reserve(count);
        for (int i = 0; i < count; ++i) { pxw_body_t body = pxwCreateDynamicBox(world, float(i % 100) * 1.1f, 1.0f + float(i / 100) * 1.1f, 0, .5f, .5f, .5f, 1); if (!body) return 1; bodies.push_back(body); }
        std::vector<pxw_body_state_t> states(count); std::vector<double> step_ms, bulk_ms;
        for (int sample = 0; sample < 5; ++sample) {
            auto start = std::chrono::steady_clock::now();
            for (int frame = 0; frame < 10; ++frame) if (!pxwStep(world, 1.0f / 60.0f)) return 1;
            auto after_step = std::chrono::steady_clock::now();
            int extracted = pxwGetBodyStates(world, states.data(), count); if (extracted != count) return 1;
            auto after_bulk = std::chrono::steady_clock::now();
            step_ms.push_back(std::chrono::duration<double, std::milli>(after_step - start).count() / 10.0);
            bulk_ms.push_back(std::chrono::duration<double, std::milli>(after_bulk - after_step).count());
        }
        std::printf("bodies=%d step_ms_median=%.3f bulk_ms_median=%.3f\n", count, median(step_ms), median(bulk_ms));
        if (!pxwDestroyWorld(world)) return 1;
    }
    return 0;
}
