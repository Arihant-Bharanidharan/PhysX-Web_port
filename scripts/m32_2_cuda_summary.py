"""Summarize the six serial M32.2 public CUDA API profile logs."""
import pathlib
import re
import statistics
import sys

root = pathlib.Path(sys.argv[1])
for variant in ('baseline', 'optimized'):
    samples = {'production': [], 'rate': []}
    for trial in range(1, 4):
        text = (root / f'{variant}-{trial}.log').read_text()
        rows = re.findall(r'PROFILE trial=\d+ production_ms=([\d.]+) rate_ms=([\d.]+)', text)
        alloc = re.search(r'PROFILE_STATE_ALLOCATIONS count=(\d+) bytes=(\d+)', text)
        if len(rows) != 20 or not alloc:
            raise SystemExit(f'incomplete profile: {variant}-{trial}')
        for production, rate in rows:
            samples['production'].append(float(production))
            samples['rate'].append(float(rate))
        print(variant, 'trial', trial, 'state_allocations', alloc.group(1), 'state_bytes', alloc.group(2))
    for name, values in samples.items():
        values.sort()
        print(variant, name, 'samples', len(values), 'median_ms', statistics.median(values), 'p95_ms', values[56])
print('M32_2_CUDA_PROFILE_PASS')
