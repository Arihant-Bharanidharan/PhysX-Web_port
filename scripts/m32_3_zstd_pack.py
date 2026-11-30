#!/usr/bin/env python3
"""Create independently hashed, lossless Zstandard chunks from canonical files.

Requires an installed libzstd shared library; no input file is modified.
"""
import argparse
import ctypes
import ctypes.util
import hashlib
import json
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('--output', required=True)
parser.add_argument('--url-prefix', default='./')
parser.add_argument('--chunk-bytes', type=int, default=65536)
parser.add_argument('--level', type=int, default=3)
parser.add_argument('files', nargs='+')
args = parser.parse_args()
if not 1 <= args.chunk_bytes <= 16 * 1024 * 1024 or not -5 <= args.level <= 19:
    parser.error('chunk size or compression level is outside supported bounds')
library = ctypes.util.find_library('zstd')
if not library:
    raise SystemExit('libzstd not found; install or supply an established Zstandard library')
zstd = ctypes.CDLL(library)
zstd.ZSTD_compressBound.argtypes = [ctypes.c_size_t]
zstd.ZSTD_compressBound.restype = ctypes.c_size_t
zstd.ZSTD_compress.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_int]
zstd.ZSTD_compress.restype = ctypes.c_size_t
zstd.ZSTD_isError.argtypes = [ctypes.c_size_t]
zstd.ZSTD_isError.restype = ctypes.c_uint

out = Path(args.output)
out.mkdir(parents=True, exist_ok=True)
assets, files, seen = [], [], set()
for filename in args.files:
    source = Path(filename)
    if not source.is_file():
        raise SystemExit(f'not a file: {source}')
    digest = hashlib.sha256()
    chunk_ids = []
    total = 0
    with source.open('rb') as stream:
        while chunk := stream.read(args.chunk_bytes):
            digest.update(chunk)
            total += len(chunk)
            identity = hashlib.sha256(chunk).hexdigest()
            chunk_ids.append(identity)
            if identity in seen:
                continue
            seen.add(identity)
            bound = zstd.ZSTD_compressBound(len(chunk))
            dest = ctypes.create_string_buffer(bound)
            source_buffer = ctypes.create_string_buffer(chunk, len(chunk))
            written = zstd.ZSTD_compress(dest, bound, source_buffer, len(chunk), args.level)
            if zstd.ZSTD_isError(written):
                raise RuntimeError('libzstd compression failed')
            encoded = dest.raw[:written]
            target = out / f'{identity}.zst'
            if target.exists():
                if target.read_bytes() != encoded:
                    raise RuntimeError(f'existing encoded chunk differs: {target}')
            else:
                with target.open('xb') as f:
                    f.write(encoded)
            assets.append({'id': identity, 'url': args.url_prefix.rstrip('/') + '/' + target.name,
                           'sha256': identity, 'byteLength': len(chunk), 'encodedByteLength': len(encoded), 'encoding': 'zstd'})
    files.append({'name': source.name, 'sha256': digest.hexdigest(), 'byteLength': total, 'chunks': chunk_ids})
manifest = {'version': 1, 'assets': assets, 'regions': [], 'files': files}
with (out / 'manifest.json').open('x', encoding='utf8') as f:
    json.dump(manifest, f, separators=(',', ':'))
print(json.dumps({'files': len(files), 'uniqueChunks': len(assets), 'canonicalBytes': sum(x['byteLength'] for x in files),
                  'encodedBytes': sum((out / (x['id'] + '.zst')).stat().st_size for x in assets)}))
