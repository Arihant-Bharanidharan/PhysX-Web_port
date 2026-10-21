#!/usr/bin/env python3
import argparse
import json
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

class Handler(SimpleHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/__trace":
            self.send_error(404); return
        length = int(self.headers.get("Content-Length", "0"))
        payload = self.rfile.read(length)
        trace = json.loads(payload.decode("utf-8"))
        output = Path(self.server.trace_output)
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(json.dumps(trace, indent=2) + "\n", encoding="utf-8")
        self.send_response(204); self.end_headers()

parser = argparse.ArgumentParser()
parser.add_argument("--directory", required=True)
parser.add_argument("--output", required=True)
parser.add_argument("--port", type=int, default=8089)
args = parser.parse_args()
os.chdir(args.directory)
server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
server.trace_output = args.output
print(f"trace server listening on {args.port}", flush=True)
server.serve_forever()
