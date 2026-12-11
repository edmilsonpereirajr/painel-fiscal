// Servidor do painel: entrega o front-end e repassa as chamadas para os serviços oficiais.
// Sem dependências externas. O repasse existe porque as APIs da Receita não liberam CORS.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const PUBLIC_DIR = path.join(__dirname, "public");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function config(env = process.env) {
  return {
    port: Number(env.PORT) || 3000,
    calcUrl: (env.CALC_URL || "http://localhost:8080").replace(/\/$/, ""),
    danfseUrl: (env.DANFSE_URL || "http://localhost:8081").replace(/\/$/, ""),
    maxBodyBytes: Number(env.MAX_BODY_BYTES) || 5 * 1024 * 1024,
    timeoutMs: Number(env.UPSTREAM_TIMEOUT_MS) || 30000,
    rateLimit: Number(env.RATE_LIMIT_PER_MIN) || 120,
    trustProxy: env.TRUST_PROXY === "1",
  };
}

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
    "frame-src blob:; object-src blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

// Rotas liberadas: caminho do painel -> caminho no serviço oficial.
// Só o que o painel usa é repassado; o resto da API oficial fica fechado.
const ROUTES = [
  { method: "POST", re: /^\/api\/calc\/observabilidade\/regime-geral$/, upstream: "calc", to: () => "/api/calculadora/observabilidade/regime-geral" },
  { method: "GET", re: /^\/api\/calc\/dados-abertos\/(ufs|ufs\/municipios|situacoes-tributarias\/cbs-ibs|ncm|nbs)$/, upstream: "calc", to: (m) => `/api/calculadora/dados-abertos/${m[1]}` },
  { method: "GET", re: /^\/api\/calc\/dados-abertos\/classificacoes-tributarias\/(ncm-aplicavel|nbs-aplicavel)$/, upstream: "calc", to: (m) => `/api/calculadora/dados-abertos/classificacoes-tributarias/${m[1]}` },
  { method: "POST", re: /^\/api\/danfse$/, upstream: "danfse", to: () => "/api/danfse" },
];

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error("Arquivo grande demais."), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJson(res, status, obj, extra = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...SECURITY_HEADERS, ...extra });
  res.end(body);
}

function createServer(cfg = config()) {
  const hits = new Map(); // ip -> { count, resetAt }
  const limiter = setInterval(() => {
    const now = Date.now();
    for (const [ip, h] of hits) if (h.resetAt <= now) hits.delete(ip);
  }, 60000);
  limiter.unref();

  function overLimit(ip) {
    const now = Date.now();
    const h = hits.get(ip);
    if (!h || h.resetAt <= now) {
      hits.set(ip, { count: 1, resetAt: now + 60000 });
      return false;
    }
    h.count += 1;
    return h.count > cfg.rateLimit;
  }

  async function ping(url) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(1500) });
      return r.ok;
    } catch {
      return false;
    }
  }

  async function proxy(req, res, route, match, url) {
    const base = route.upstream === "calc" ? cfg.calcUrl : cfg.danfseUrl;
    const target = base + route.to(match) + url.search;
    const headers = {};
    let body;
    if (route.method === "POST") {
      body = await readBody(req, cfg.maxBodyBytes);
      if (route.upstream === "danfse") headers["Content-Type"] = "application/xml";
      else headers["Content-Type"] = "application/json";
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), cfg.timeoutMs);
    try {
      const up = await fetch(target, { method: route.method, headers, body, signal: ctl.signal });
      const buf = Buffer.from(await up.arrayBuffer());
      const out = { ...SECURITY_HEADERS, "Cache-Control": "no-store" };
      out["Content-Type"] = up.headers.get("content-type") || "application/octet-stream";
      const warn = up.headers.get("x-warning-dados-simulados");
      if (warn) out["x-warning-dados-simulados"] = warn;
      res.writeHead(up.status, out);
      res.end(buf);
    } catch (err) {
      const down = err.name === "AbortError" ? "O serviço demorou demais para responder." : "O serviço de cálculo não está disponível no momento.";
      sendJson(res, 502, { mensagem: down });
    } finally {
      clearTimeout(timer);
    }
  }

  function serveStatic(req, res, pathname) {
    const rel = pathname === "/" ? "/index.html" : pathname;
    let decoded;
    try {
      decoded = decodeURIComponent(rel);
    } catch {
      return sendJson(res, 400, { mensagem: "Endereço inválido." });
    }
    const file = path.normalize(path.join(PUBLIC_DIR, decoded));
    if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) {
      return sendJson(res, 403, { mensagem: "Acesso negado." });
    }
    fs.readFile(file, (err, data) => {
      if (err) return sendJson(res, 404, { mensagem: "Página não encontrada." });
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache", ...SECURITY_HEADERS });
      res.end(req.method === "HEAD" ? undefined : data);
    });
  }

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname === "/health") return sendJson(res, 200, { status: "ok" });

      if (url.pathname.startsWith("/api/")) {
        const fwd = cfg.trustProxy ? String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() : "";
        const ip = fwd || req.socket.remoteAddress || "?";
        if (overLimit(ip)) return sendJson(res, 429, { mensagem: "Muitas consultas seguidas. Aguarde um minuto." }, { "Retry-After": "60" });
        if (url.pathname === "/api/status" && req.method === "GET") {
          const [calc, danfse] = await Promise.all([
            ping(`${cfg.calcUrl}/api/calculadora/dados-abertos/ufs`),
            ping(`${cfg.danfseUrl}/health/ready`),
          ]);
          return sendJson(res, 200, { calc, danfse });
        }
        for (const route of ROUTES) {
          const m = url.pathname.match(route.re);
          if (m && route.method === req.method) return await proxy(req, res, route, m, url);
        }
        return sendJson(res, 404, { mensagem: "Rota não encontrada." });
      }

      if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { mensagem: "Método não permitido." });
      return serveStatic(req, res, url.pathname);
    } catch (err) {
      if (!res.headersSent) sendJson(res, err.status || 500, { mensagem: err.status === 413 ? "Arquivo grande demais." : "Erro interno." });
    }
  });
}

module.exports = { createServer, config };

if (require.main === module) {
  const cfg = config();
  createServer(cfg).listen(cfg.port, () => {
    console.log(`Painel em http://localhost:${cfg.port}  (cálculo: ${cfg.calcUrl} | DANFSe: ${cfg.danfseUrl})`);
  });
}
