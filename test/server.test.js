const test = require("node:test");
const assert = require("node:assert/strict");
const { createServer, config } = require("../server");
const { calcMock, danfseMock } = require("./mock-upstreams");

async function setup(over = {}) {
  const calc = calcMock();
  const danfse = danfseMock();
  const cp = await calc.listen();
  const dp = await danfse.listen();
  const cfg = { ...config({}), calcUrl: `http://127.0.0.1:${cp}`, danfseUrl: `http://127.0.0.1:${dp}`, ...over };
  const app = createServer(cfg);
  await new Promise((r) => app.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${app.address().port}`;
  const close = () => Promise.all([calc.server, danfse.server, app].map((s) => new Promise((r) => { s.closeAllConnections?.(); s.close(r); })));
  return { base, calc, danfse, close };
}

test("serve o front-end com cabeçalhos de segurança", async () => {
  const t = await setup();
  const r = await fetch(t.base + "/");
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Painel Fiscal/);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.match(r.headers.get("content-security-policy"), /default-src 'self'/);
  await t.close();
});

test("bloqueia path traversal nos arquivos estáticos", async () => {
  const t = await setup();
  for (const p of ["/..%2fserver.js", "/%2e%2e/package.json", "/..%2f..%2fetc/passwd"]) {
    const r = await fetch(t.base + p);
    assert.ok([403, 404].includes(r.status), `${p} -> ${r.status}`);
    assert.doesNotMatch(await r.text(), /createServer|"name"|root:/);
  }
  await t.close();
});

test("repassa consultas de dados abertos", async () => {
  const t = await setup();
  const ufs = await (await fetch(t.base + "/api/calc/dados-abertos/ufs")).json();
  assert.equal(ufs[0].sigla, "RS");
  const mun = await (await fetch(t.base + "/api/calc/dados-abertos/ufs/municipios?siglaUf=RS")).json();
  assert.equal(mun[0].codigo, 4314902);
  const sit = await fetch(t.base + "/api/calc/dados-abertos/situacoes-tributarias/cbs-ibs?data=2027-03-10");
  assert.equal(sit.status, 200);
  const bad = await fetch(t.base + "/api/calc/dados-abertos/situacoes-tributarias/cbs-ibs");
  assert.equal(bad.status, 400);
  await t.close();
});

test("repassa o cálculo e o aviso de dados simulados", async () => {
  const t = await setup();
  const op = { id: "a".repeat(32), versao: "1.0.0", dhFatoGerador: "2027-03-10T12:00:00-03:00", municipio: 4314902, uf: "RS", itens: [{ numero: 1, nbs: "122011200", cst: "200", cClassTrib: "200028", baseCalculo: 1200 }] };
  const r = await fetch(t.base + "/api/calc/observabilidade/regime-geral", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(op) });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("x-warning-dados-simulados"), "1");
  assert.equal((await r.json()).objetos[0].estadoItem, "CALCULO_SIMULADO");
  assert.equal(t.calc.seen[0].itens[0].nbs, "122011200");
  await t.close();
});

test("gera PDF a partir do XML e repassa o erro do serviço", async () => {
  const t = await setup();
  const ok = await fetch(t.base + "/api/danfse", { method: "POST", headers: { "Content-Type": "text/plain" }, body: "<NFSe><x/></NFSe>" });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "application/pdf");
  assert.match(Buffer.from(await ok.arrayBuffer()).toString(), /^%PDF/);
  assert.equal(t.danfse.seen[0].type, "application/xml");
  const bad = await fetch(t.base + "/api/danfse", { method: "POST", body: "<outro/>" });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).mensagem, /NFSe/);
  await t.close();
});

test("rotas não liberadas ficam fechadas", async () => {
  const t = await setup();
  for (const [m, p] of [["GET", "/api/calc/actuator/env"], ["GET", "/api/calc/xml/generate"], ["POST", "/api/calc/dados-abertos/ufs"], ["GET", "/api/outra"]]) {
    const r = await fetch(t.base + p, { method: m });
    assert.equal(r.status, 404, `${m} ${p}`);
  }
  const post = await fetch(t.base + "/", { method: "POST" });
  assert.equal(post.status, 405);
  await t.close();
});

test("limita o tamanho do XML", async () => {
  const t = await setup({ maxBodyBytes: 100 });
  const r = await fetch(t.base + "/api/danfse", { method: "POST", body: "<NFSe>" + "x".repeat(500) + "</NFSe>" }).catch((e) => e);
  assert.ok(r instanceof Error || r.status === 413);
  await t.close();
});

test("limita a quantidade de consultas por minuto (429)", async () => {
  const t = await setup({ rateLimit: 3 });
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await fetch(t.base + "/api/calc/dados-abertos/ufs")).status);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
  assert.equal((await fetch(t.base + "/health")).status, 200);
  await t.close();
});

test("avisa quando o serviço oficial está fora do ar (502)", async () => {
  const t = await setup({ calcUrl: "http://127.0.0.1:1" });
  const r = await fetch(t.base + "/api/calc/dados-abertos/ufs");
  assert.equal(r.status, 502);
  assert.match((await r.json()).mensagem, /não está disponível/);
  await t.close();
});

test("status mostra quais serviços estão ligados", async () => {
  const t = await setup();
  assert.deepEqual(await (await fetch(t.base + "/api/status")).json(), { calc: true, danfse: true });
  await t.close();
  const off = await setup({ calcUrl: "http://127.0.0.1:1", danfseUrl: "http://127.0.0.1:1" });
  assert.deepEqual(await (await fetch(off.base + "/api/status")).json(), { calc: false, danfse: false });
  await off.close();
});
