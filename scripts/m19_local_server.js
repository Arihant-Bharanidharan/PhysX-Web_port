// Local-only static server for the browser M19 diagnostic.  It deliberately
// has no upload endpoint and is not part of a production runtime.
const http = require("http");
const fs = require("fs");
const path = require("path");

const root = path.resolve(process.argv[2] || ".");
const requestedPort = Number(process.argv[3] || 8088);
const maxPort = Math.min(requestedPort + 20, 65535);
const mime = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".json": "application/json", ".css": "text/css" };

if (!Number.isInteger(requestedPort) || requestedPort < 1 || requestedPort > 65535) {
  throw new Error(`invalid port: ${process.argv[3]}`);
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
    if (error.code === "EADDRINUSE" && port < maxPort) {
      console.warn(`M19 local server port ${port} is occupied; trying ${port + 1}.`);
      listen(port + 1);
      return;
    }
    console.error(`M19 local server could not bind 127.0.0.1:${port}: ${error.message}`);
    process.exitCode = 1;
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`M19 local server http://127.0.0.1:${port}`);
  });
}

listen(requestedPort);
