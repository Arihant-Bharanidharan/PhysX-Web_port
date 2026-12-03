#include "pxw_chemistry.h"

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iomanip>
#include <numeric>
#include <string>
#include <vector>

namespace {
bool readValues(const char *path, std::vector<double> &values) {
  std::ifstream file(path);
  double value = 0;
  while (file >> value) values.push_back(value);
  return file.eof() && !values.empty();
}
bool finite(const std::vector<double> &values) {
  for (double value : values) if (!std::isfinite(value)) return false;
  return true;
}
}

int main(int argc, char **argv) {
  if (argc != 8) {
    std::fprintf(stderr, "usage: tchem_surface_api <gas-chem> <gas-therm> <surface-chem> <surface-therm> <gas-state> <coverages>\n");
    return 2;
  }
  std::vector<double> gas, coverage;
  if (!readValues(argv[5], gas) || !readValues(argv[6], coverage)) {
    std::fprintf(stderr, "cannot read upstream TChem sample states\n"); return 2;
  }
  if (pxwChemInitialize(argc, argv) != PXW_CHEM_OK) return 1;
  PxwChemHandle model = PXW_CHEM_INVALID_HANDLE;
  if (pxwChemCreateSurface(argv[1], argv[2], argv[3], argv[4], &model) != PXW_CHEM_OK) {
    std::fprintf(stderr, "pxwChemCreateSurface: %s\n", pxwChemLastError());
    pxwChemFinalize(); return 1;
  }
  PxwChemSurfaceCapabilities cap{};
  cap.structSize = sizeof(cap);
  cap.abiVersion = PXW_CHEM_DEVICE_BUFFER_ABI_VERSION;
  if (pxwChemGetSurfaceCapabilities(model, &cap) != PXW_CHEM_OK ||
      gas.size() != cap.gasStateStride || coverage.size() != cap.nSurfaceSpecies) {
    std::fprintf(stderr, "surface API sample dimensions mismatch (%s)\n", pxwChemLastError());
    pxwChemDestroy(model); pxwChemFinalize(); return 1;
  }
  const int batch = 1;
  std::vector<double> gasOmega(cap.nGasSpecies), surfaceOmega(cap.nSurfaceSpecies);
  std::vector<double> forward(cap.nSurfaceReactions), reverse(cap.nSurfaceReactions);
  if (pxwChemSurfaceRates(model, batch, gas.data(), coverage.data(), gasOmega.data(),
                          surfaceOmega.data(), forward.data(), reverse.data()) != PXW_CHEM_OK) {
    std::fprintf(stderr, "pxwChemSurfaceRates: %s\n", pxwChemLastError());
    pxwChemDestroy(model); pxwChemFinalize(); return 1;
  }
  double siteRateSum = std::accumulate(surfaceOmega.begin(), surfaceOmega.end(), 0.0);
  double siteRateScale = 0;
  for (double value : surfaceOmega) siteRateScale = std::max(siteRateScale, std::abs(value));
  std::fprintf(stderr, "SURFACE_RATE_METRICS gas0=%.9e surface0=%.9e fwd0=%.9e rev0=%.9e site_sum=%.9e site_scale=%.9e"
               , gasOmega[0], surfaceOmega[0], forward[0], reverse[0], siteRateSum, siteRateScale);
  if (!finite(gasOmega) || !finite(surfaceOmega) || !finite(forward) || !finite(reverse) ||
      siteRateScale == 0 || std::abs(siteRateSum) > 1e-7 * siteRateScale) {
    std::fprintf(stderr, "TChem surface rates are non-finite, zero, or not site-conserving\n");
    pxwChemDestroy(model); pxwChemFinalize(); return 1;
  }
  const double initialCoverage = std::accumulate(coverage.begin(), coverage.end(), 0.0);
  const std::vector<double> initialSurface = coverage;
  double reached = 0, step = 0;
  if (pxwChemSurfaceAdvance(model, batch, gas.data(), coverage.data(), 1e-12, 1e-14,
                            1e-12, 1e-6, &reached, &step) != PXW_CHEM_OK) {
    std::fprintf(stderr, "pxwChemSurfaceAdvance: %s\n", pxwChemLastError());
    pxwChemDestroy(model); pxwChemFinalize(); return 1;
  }
  const double finalCoverage = std::accumulate(coverage.begin(), coverage.end(), 0.0);
  double maximumChange = 0;
  for (size_t i = 0; i < coverage.size(); ++i)
    maximumChange = std::max(maximumChange, std::abs(coverage[i] - initialSurface[i]));
  std::fprintf(stderr, "SURFACE_ADVANCE reached=%.12e step=%.12e coverage_sum=%.12e initial_sum=%.12e max_change=%.12e first=%.12e\n", reached, step, finalCoverage, initialCoverage, maximumChange, coverage[0]);
  std::fprintf(stderr, "SURFACE_COVERAGE");
  for (double value : coverage) std::fprintf(stderr, " %.15e", value);
  std::fprintf(stderr, "\n");
  if (!finite(coverage) || std::abs(finalCoverage - initialCoverage) > 1e-6 ||
      std::abs(reached - 1e-12) > 1e-20 || !std::isfinite(step) || step < 0 || maximumChange <= 1e-12) {
    std::fprintf(stderr, "TChem SimpleSurface did not conserve coverage or reach requested time\n");
    pxwChemDestroy(model); pxwChemFinalize(); return 1;
  }
  std::ofstream json(argv[7]);
  if (!json) { std::fprintf(stderr, "cannot write surface result JSON\n"); return 1; }
  json << std::setprecision(17) << "{";
  auto writeArray = [&](const char *name, const std::vector<double> &values) {
    json << "\"" << name << "\":[";
    for (size_t i = 0; i < values.size(); ++i) {
      if (i) json << ",";
      json << values[i];
    }
    json << "]";
  };
  writeArray("gasOmega", gasOmega); json << ",";
  writeArray("surfaceOmega", surfaceOmega); json << ",";
  writeArray("forward", forward); json << ",";
  writeArray("reverse", reverse); json << ",";
  writeArray("coverage", coverage);
  json << ",\"time\":" << reached << ",\"endTime\":1e-12}\n";
  json.close();  std::printf("SURFACE_SHAPE gas=%u surface=%u reactions=%u site_rate_residual=%.6e coverage_sum=%.12f time=%.9e step=%.9e max_abs_coverage=%.6e\n",
    cap.nGasSpecies, cap.nSurfaceSpecies, cap.nSurfaceReactions,
    siteRateSum, finalCoverage, reached, step, maximumChange);
  pxwChemDestroy(model);
  pxwChemFinalize();
  std::printf("PXW_TCHEM_SURFACE_API_SMOKE\n");
  return 0;
}
