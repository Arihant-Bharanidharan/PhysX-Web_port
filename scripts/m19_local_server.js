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
  return http.createServer((request, response) => {
    let requestPath = decodeURIComponent(request.url.split("?")[0]);
    if (requestPath === "/" || requestPath.endsWith("/")) requestPath += "index.html";
    const filename = path.resolve(root, `.${requestPath}`);
    if (!filename.startsWith(root) || !fs.existsSync(filename)) {
      response.writeHead(404); response.end("not found"); return;
    }
    response.writeHead(200, { "Content-Type": mime[path.extname(filename)] || "application/octet-stream", "Cache-Control": "no-store" });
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
