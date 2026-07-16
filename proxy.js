const http = require("http");
const https = require("https");
const { URL } = require("url");

const PORT = 3000;
const API_BASE = "https://api.openai.com";

const proxy = (req, res) => {
  const url = new URL(req.url, API_BASE);
  const options = {
    hostname: url.hostname,
    port: url.port || 443,
    path: url.pathname + url.search,
    method: req.method,
    headers: {
      ...req.headers,
      host: url.hostname,
      "Content-Length": req.headers["content-length"],
    },
  };

  options.agent = new https.Agent({
    proxy: "http://127.0.0.1:7890",
  });

  const proxyReq = (url.protocol === "https:" ? https : http).request(
    options,
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode, proxyRes.headers);
      proxyRes.pipe(res, { end: true });
    }
  );

  proxyReq.on("error", (err) => {
    console.error("Proxy error:", err.message);
    res.writeHead(502, { "Content-Type": "text/plain" });
    res.end("Bad Gateway: " + err.message);
  });

  req.pipe(proxyReq, { end: true });
};

http.createServer(proxy).listen(PORT, "127.0.0.1", () => {
  console.log("OpenAI proxy running at http://127.0.0.1:" + PORT);
  console.log("Clash system proxy: http://127.0.0.1:7890");
});
