// Serviços falsos que imitam o formato documentado das APIs oficiais (usados só nos testes).
const http = require("node:http");

const SITUACOES = [
  { id: 1, codigo: "000", descricao: "Tributação integral", classificacoesTributarias: [{ codigo: "000001", descricao: "Situações tributadas integralmente" }] },
  { id: 2, codigo: "200", descricao: "Alíquota reduzida", classificacoesTributarias: [
    { codigo: "200003", descricao: "Cesta básica nacional" },
    { codigo: "200028", descricao: "Serviços de educação" },
    { codigo: "200035", descricao: "Produção agropecuária" },
  ] },
];

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}
function body(req) {
  return new Promise((resolve) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => resolve(Buffer.concat(c))); });
}
const json = (res, status, obj, headers = {}) => {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(obj));
};

function calcMock() {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    const p = u.pathname;
    if (p === "/api/calculadora/dados-abertos/ufs") return json(res, 200, [{ sigla: "RS", nome: "Rio Grande do Sul", codigo: 43 }, { sigla: "SP", nome: "São Paulo", codigo: 35 }]);
    if (p === "/api/calculadora/dados-abertos/ufs/municipios") return json(res, 200, [{ codigo: 4314902, nome: "Porto Alegre" }, { codigo: 4305108, nome: "Caxias do Sul" }]);
    if (p === "/api/calculadora/dados-abertos/situacoes-tributarias/cbs-ibs") {
      if (!u.searchParams.get("data")) return json(res, 400, { title: "Parâmetro obrigatório", detail: "data é obrigatória" });
      return json(res, 200, SITUACOES);
    }
    if (p === "/api/calculadora/observabilidade/regime-geral" && req.method === "POST") {
      const op = JSON.parse((await body(req)).toString());
      seen.push(op);
      const objetos = op.itens.map((it) => {
        if (it.ncm === "02013000") {
          return { nObj: it.numero, estadoItem: "INCONSISTENCIA_ENTRADA", erros: [{ code: "REG-011", title: "NCM não vinculada", pointer: `#/itens/${it.numero - 1}/ncm`, detail: `NCM de código ${it.ncm} não vinculada à Classificação Tributária de código ${it.cClassTrib}` }] };
        }
        return { nObj: it.numero, estadoItem: "CALCULO_SIMULADO", tribCalc: { IBSCBS: { CST: it.cst, cClassTrib: it.cClassTrib, gIBSCBS: {
          vBC: it.baseCalculo.toFixed(2),
          gIBSUF: { pIBSUF: "0.05", gRed: { pRedAliq: "60.00", pAliqEfet: "0.02" }, vIBSUF: "0.24" },
          gIBSMun: { pIBSMun: "0.05", gRed: { pRedAliq: "60.00", pAliqEfet: "0.02" }, vIBSMun: "0.24" },
          vIBS: "0.48",
          gCBS: { pCBS: "8.80", gRed: { pRedAliq: "60.00", pAliqEfet: "3.52" }, vCBS: "42.24" },
        } } } };
      });
      return json(res, 200, { objetos, total: { tribCalc: { IBSCBSTot: { vBCIBSCBS: "1200.00", gIBS: { vIBS: "0.48" }, gCBS: { vCBS: "42.24" } } } } }, { "x-warning-dados-simulados": "1" });
    }
    json(res, 404, { title: "Not found" });
  });
  return { server, seen, listen: () => listen(server) };
}

function danfseMock() {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    if (req.url === "/health/ready") return json(res, 200, { status: "ok" });
    if (req.url === "/api/danfse" && req.method === "POST") {
      const xml = (await body(req)).toString();
      seen.push({ type: req.headers["content-type"], xml });
      if (!xml.includes("<NFSe")) return json(res, 400, { sucesso: false, mensagem: "XML inválido: elemento raiz NFSe não encontrado." });
      res.writeHead(200, { "Content-Type": "application/pdf" });
      return res.end(Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF"));
    }
    json(res, 404, { mensagem: "no" });
  });
  return { server, seen, listen: () => listen(server) };
}

module.exports = { calcMock, danfseMock };
