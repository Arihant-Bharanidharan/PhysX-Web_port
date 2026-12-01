// Local-only static server for the browser headless gates.  It deliberately
// has no upload endpoint and is not part of a production runtime.
//
// Port selection (in priority order):
//   1. explicit argv[3] (the supervisor passes its OS-assigned port here);
//   2. PHYSX_GATE_PORT env override ("0" asks the OS for a free port);
//   3. legacy hardcoded default 8088.
// A request for port 0 binds an OS-assigned port and prints the ACTUAL bound
// URL, which the headless driver parses before starting Chrome.  Nonzero ports
// keep the original "try port+1" fallback when the requested port is busy.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { brotliCompressSync, constants: zlibConstants } = require("zlib");

const root = path.resolve(process.argv[2] || ".");
const portArg = process.argv[3];
const rawPort = portArg !== undefined && portArg !== "" ? portArg : process.env.PHYSX_GATE_PORT;
const requestedPort = rawPort !== undefined && rawPort !== "" ? Number(rawPort) : 8088;
const maxPort = Math.min(requestedPort + 20, 65535);
const mime = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".json": "application/json", ".css": "text/css" };

if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
  throw new Error(`invalid port: ${rawPort}`);
}

function createServer() {
  const interrupted = new Set();
  const compressedRuntime = new Map();
  return http.createServer((request, response) => {
    if (process.env.PHYSX_M32_ISOLATE === '1') {
      response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
      response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    }
    let requestPath = decodeURIComponent(request.url.split("?")[0]);
    if (requestPath === "/" || requestPath.endsWith("/")) requestPath += "index.html";
    const filename = path.resolve(root, `.${requestPath}`);
    if (!filename.startsWith(root) || !fs.existsSync(filename)) {
      response.writeHead(404); response.end("not found"); return;
    }
    // Opt-in local gate fixture: drop one response after a prefix, then serve a
    // standards-compliant range. Never enabled by the ordinary static server.
    if (process.env.PHYSX_M32_INTERRUPT_TEST === '1' && request.url.includes('?m32interrupt=1')) {
      const bytes = fs.readFileSync(filename);
      const match = /^bytes=(\d+)-$/.exec(request.headers.range || '');
      if (match) {
        const start = Number(match[1]);
        if (start >= bytes.length) { response.writeHead(416); response.end(); return; }
        response.writeHead(206, { 'Content-Length': bytes.length-start,
          'Content-Range': `bytes ${start}-${bytes.length-1}/${bytes.length}`, 'Cache-Control':'no-store' });
        response.end(bytes.subarray(start)); return;
      }
      if (!interrupted.has(filename)) {
        interrupted.add(filename);
        response.writeHead(200, { 'Content-Length': bytes.length, 'Cache-Control':'no-store' });
        response.write(bytes.subarray(0, Math.min(8192, bytes.length)));
        setTimeout(() => response.destroy(), 50); return;
      }
    }
    const rate = Number(process.env.PHYSX_M31_B_BYTES_PER_SECOND || 0);
    if (rate > 0 && requestPath.includes('/assets/') && (requestPath.endsWith('.gz') || requestPath.endsWith('.meshopt'))) {
      // Test-only shaping: two parallel asset streams each receive half of the
      // specified aggregate rate, with a fixed initial latency.
      const data=fs.readFileSync(filename), chunkSize=32768;
      response.writeHead(200,{"Content-Type":"application/octet-stream","Content-Length":data.length,"Cache-Control":"no-store"});
      let offset=0;
      const send=()=>{
        if(response.destroyed) return;
        const end=Math.min(data.length,offset+chunkSize);
        response.write(data.subarray(offset,end)); offset=end;
        if(offset===data.length) { response.end(); return; }
        setTimeout(send,Math.max(1,Math.ceil(chunkSize*2000/rate)));
      };
      setTimeout(send,Number(process.env.PHYSX_M31_B_LATENCY_MS || 0)); return;
    }
    // The generated fixture directory is unique to this immutable package.
    // Opt-in cache headers model a versioned production runtime deployment.
    const runtimeCache=process.env.PHYSX_M31_B_RUNTIME_CACHE==='1' &&
      /^\/build\/m32-3-play-[A-Za-z0-9]+\/node_modules\//.test(requestPath) && /\.(?:js|mjs|wasm)$/.test(filename);
    const cacheControl=runtimeCache?'public, max-age=31536000, immutable':'no-store';
    if (process.env.PHYSX_M31_B_RUNTIME_BR === '1' && /\.(?:js|mjs)$/.test(filename) &&
        /(?:^|,)\s*br\s*(?:,|;|$)/i.test(request.headers['accept-encoding'] || '')) {
      let payload=compressedRuntime.get(filename);
      if(!payload) {
        payload=brotliCompressSync(fs.readFileSync(filename),{params:{[zlibConstants.BROTLI_PARAM_QUALITY]:4}});
        compressedRuntime.set(filename,payload);
      }
      response.writeHead(200,{"Content-Type":"text/javascript","Content-Encoding":"br",
        "Content-Length":payload.length,"Vary":"Accept-Encoding","Cache-Control":cacheControl});
      response.end(payload); return;
    }
    response.writeHead(200, { "Content-Type": mime[path.extname(filename)] || "application/octet-stream", "Cache-Control": cacheControl });
    fs.createReadStream(filename).pipe(response);
  });
}

function listen(port) {
  const server = createServer();
  server.once("error", (error) => {
    // Port 0 is OS-assigned and cannot be "busy"; only apply the legacy
    // incremental fallback to explicit nonzero ports.
    if (port !== 0 && error.code === "EADDRINUSE" && port < maxPort) {
      console.warn(`M19 local server port ${port} is occupied; trying ${port + 1}.`);
      listen(port + 1);
      return;
    }
    console.error(`M19 local server could not bind 127.0.0.1:${port}: ${error.message}`);
    process.exitCode = 1;
  });
  server.listen(port, "127.0.0.1", () => {
    // Report the bound address, not the requested one, so port 0 works.
    const address = server.address();
    const boundPort = address && address.port ? address.port : port;
    console.log(`M19 local server http://127.0.0.1:${boundPort}`);
  });
}

listen(requestedPort);
