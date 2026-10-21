#include "pxw_api.h"
#include <fstream>
#include <iomanip>
#include <iostream>

static void vec(std::ofstream& out, const float* v, int n) { out << '['; for (int i = 0; i < n; ++i) { if (i) out << ','; out << std::setprecision(9) << v[i]; } out << ']'; }

int main(int argc, char** argv) {
    if (argc != 2) { std::cerr << "usage: trace_producer_native output.json\n"; return 2; }
    std::ofstream out(argv[1]); if (!out) return 2;
    pxw_world_t world = pxwCreateWorld(0, -9.81f, 0); if (!world || !pxwCreateGroundPlane(world)) return 1;
    pxw_body_t body = pxwCreateDynamicBox(world, 0, 10, 0, .5f, .5f, .5f, 1); if (!body) return 1;
    out << "[\n";
    for (int frame = 0; frame < 300; ++frame) {
        if (!pxwStep(world, 1.0f / 60.0f)) return 1;
        if (frame % 30 != 0) continue;
        float p[3], q[4], lv[3], av[3]; if (!pxwGetBodyTransform(world, body, p, q) || !pxwGetBodyVelocity(world, body, lv, av)) return 1;
        if (frame != 0) out << ",\n";
        out << "  {\"frame\":" << frame << ",\"position\":"; vec(out, p, 3); out << ",\"orientation\":"; vec(out, q, 4); out << ",\"linearVelocity\":"; vec(out, lv, 3); out << ",\"angularVelocity\":"; vec(out, av, 3); out << ",\"dt\":0.0166666667,\"backend\":\"native\",\"physxRevision\":\"5.11.0\"}";
    }
    out << "\n]\n"; return pxwDestroyWorld(world) ? 0 : 1;
}
