const $ = (id) => document.getElementById(id);

/* ---------- Tema ---------- */
try {
  const t = localStorage.getItem("theme");
  if (t) document.documentElement.dataset.theme = t;
} catch {}
$("themeBtn").addEventListener("click", () => {
  const set = document.documentElement.dataset.theme;
  const isDark = set ? set === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  const next = isDark ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("theme", next); } catch {}
});

/* ---------- Utilidades ---------- */
function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, "");
    else if (v !== false && v != null) node.setAttribute(k, v);
  }
  for (const kid of kids) if (kid != null) node.append(kid);
  return node;
}

// "1.200,50" -> 1200.5 ; "8,8" -> 8.8 ; vazio/inválido -> NaN
function parseBR(text) {
  const s = String(text || "").trim().replace(/\s/g, "");
  if (!s) return NaN;
  const norm = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  return /^\d+(\.\d+)?$/.test(norm) ? Number(norm) : NaN;
}
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const money = (v) => (v == null || v === "" || Number.isNaN(Number(v)) ? "—" : brl.format(Number(v)));
const pct = (v) => (v == null || v === "" ? "—" : `${Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 4 })}%`);
const sumCents = (...vals) => vals.reduce((a, v) => a + Math.round((Number(v) || 0) * 100), 0) / 100;

async function api(path, options = {}) {
  let res;
  try {
    res = await fetch(path, options);
  } catch {
    throw new Error("Sem conexão com o painel. Verifique sua internet.");
  }
  return res;
}
async function errorMessage(res) {
  try {
    const d = await res.clone().json();
    return d.mensagem || d.detail || d.title || `Erro ${res.status}`;
  } catch {
    return `Erro ${res.status}`;
  }
}
async function getJSON(path) {
  const res = await api(path);
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json();
}

/* ---------- Abas ---------- */
const tabs = [["tab-sim", "panel-sim"], ["tab-danfse", "panel-danfse"]];
function selectTab(tabId) {
  for (const [t, p] of tabs) {
    const on = t === tabId;
    $(t).setAttribute("aria-selected", String(on));
    $(t).tabIndex = on ? 0 : -1;
    $(p).hidden = !on;
  }
}
for (const [t] of tabs) {
  $(t).addEventListener("click", () => selectTab(t));
  $(t).addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const i = tabs.findIndex(([id]) => id === t);
    const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length][0];
    selectTab(next);
    $(next).focus();
  });
}

/* ---------- Simulador ---------- */
let situacoes = []; // CSTs com suas classificações, para a data escolhida
let itemCount = 0;

$("fgData").value = "2027-03-10"; // data de exemplo oficial; a pessoa troca à vontade
const year = () => Number(($("fgData").value || "").slice(0, 4));

function setStatus(node, text, isError = false) {
  node.textContent = text;
  node.className = isError ? "status error" : "status";
}

function fillOptions(select, options, placeholder, keep) {
  select.replaceChildren(el("option", { value: "", text: placeholder }));
  for (const [value, label] of options) select.append(el("option", { value, text: label }));
  if (keep && options.some(([v]) => v === keep)) select.value = keep;
}

function showService(ok, message = "") {
  $("svcWarn").hidden = ok;
  $("svcMsg").textContent = message;
}

let ufsLoaded = false;
async function loadUfs() {
  try {
    const ufs = await getJSON("/api/calc/dados-abertos/ufs");
    fillOptions($("ufSel"), ufs.map((u) => [u.sigla, `${u.sigla} · ${u.nome}`]), "Escolha o estado");
    showService(true);
    ufsLoaded = true;
    return true;
  } catch (e) {
    fillOptions($("ufSel"), [], "Indisponível");
    showService(false, e.message);
    return false;
  }
}
$("svcRetry").addEventListener("click", async () => {
  $("svcRetry").disabled = true;
  if (await loadUfs()) await loadSituacoes();
refreshStatus();
  $("svcRetry").disabled = false;
});

async function loadMunicipios(uf) {
  const sel = $("munSel");
  sel.disabled = true;
  if (!uf) return fillOptions(sel, [], "Escolha o estado");
  fillOptions(sel, [], "Carregando…");
  try {
    const list = await getJSON(`/api/calc/dados-abertos/ufs/municipios?siglaUf=${encodeURIComponent(uf)}`);
    fillOptions(sel, list.map((m) => [String(m.codigo), m.nome]), "Escolha o município");
    sel.disabled = false;
  } catch (e) {
    fillOptions(sel, [], "Indisponível");
    showService(false, e.message);
  }
}
$("ufSel").addEventListener("change", () => loadMunicipios($("ufSel").value));

async function loadSituacoes() {
  const data = $("fgData").value;
  $("ratesBox").hidden = !(year() >= 2027);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return;
  try {
    situacoes = await getJSON(`/api/calc/dados-abertos/situacoes-tributarias/cbs-ibs?data=${data}`);
  } catch (e) {
    situacoes = [];
    showService(false, e.message);
  }
  document.querySelectorAll(".item").forEach(refreshItemSelects);
}
$("fgData").addEventListener("change", loadSituacoes);

function refreshItemSelects(item) {
  const cst = item.querySelector(".cst");
  const cls = item.querySelector(".cls");
  fillOptions(cst, situacoes.map((s) => [s.codigo, `${s.codigo} · ${s.descricao}`]), "Escolha a situação", cst.value);
  fillClasses(item);
  cls.value = cls.dataset.keep && [...cls.options].some((o) => o.value === cls.dataset.keep) ? cls.dataset.keep : "";
}
function fillClasses(item) {
  const cst = item.querySelector(".cst").value;
  const cls = item.querySelector(".cls");
  const found = situacoes.find((s) => s.codigo === cst);
  const list = found ? found.classificacoesTributarias || [] : [];
  fillOptions(cls, list.map((c) => [c.codigo, `${c.codigo} · ${c.descricao}`]), cst ? "Escolha a classificação" : "Escolha a situação antes");
  cls.disabled = !cst;
}

function addItem() {
  itemCount += 1;
  const n = itemCount;
  const item = el("div", { class: "item", "data-n": n });
  const kind = el("select", { class: "kind", "aria-label": "Tipo do item" },
    el("option", { value: "ncm", text: "Produto (NCM)" }), el("option", { value: "nbs", text: "Serviço (NBS)" }));
  const code = el("input", { class: "code", type: "text", inputmode: "numeric", placeholder: "8 números", "aria-label": "Código" });
  const value = el("input", { class: "val", type: "text", inputmode: "decimal", placeholder: "0,00", "aria-label": "Valor em reais" });
  const cst = el("select", { class: "cst", "aria-label": "Situação tributária (CST)" });
  const cls = el("select", { class: "cls", "aria-label": "Classificação tributária (cClassTrib)" });
  const remove = el("button", { type: "button", class: "link", text: "Remover", onclick: () => { item.remove(); renumber(); } });

  kind.addEventListener("change", () => {
    code.placeholder = kind.value === "ncm" ? "8 números" : "9 números";
    code.maxLength = kind.value === "ncm" ? 8 : 9;
  });
  code.maxLength = 8;
  cst.addEventListener("change", () => { cls.dataset.keep = ""; fillClasses(item); });
  cls.addEventListener("change", () => { cls.dataset.keep = cls.value; });

  item.append(
    el("div", { class: "item-head" }, el("span", { class: "item-title", text: `Item ${n}` }), remove),
    el("div", { class: "item-grid" },
      el("label", { class: "field" }, "Tipo", kind),
      el("label", { class: "field" }, "Código", code),
      el("label", { class: "field" }, "Valor (R$)", value)),
    el("div", { class: "item-grid2" },
      el("label", { class: "field" }, "Situação tributária (CST)", cst),
      el("label", { class: "field" }, "Classificação (cClassTrib)", cls)),
    el("p", { class: "hint", text: "Não sabe o CST? Pergunte ao seu contador: ele define como o item é tributado." }),
  );
  $("items").append(item);
  refreshItemSelects(item);
  renumber();
  return item;
}
function renumber() {
  const items = [...document.querySelectorAll(".item")];
  items.forEach((it, i) => {
    it.querySelector(".item-title").textContent = `Item ${i + 1}`;
    it.querySelector(".link").hidden = items.length === 1;
  });
}
$("addItem").addEventListener("click", () => addItem().querySelector(".code").focus());

function mark(node, bad) { node.setAttribute("aria-invalid", bad ? "true" : "false"); return bad; }

function buildPayload() {
  let bad = false;
  const data = $("fgData").value;
  bad = mark($("fgData"), !/^\d{4}-\d{2}-\d{2}$/.test(data)) || bad;
  bad = mark($("ufSel"), !$("ufSel").value) || bad;
  bad = mark($("munSel"), !$("munSel").value) || bad;

  const needRates = year() >= 2027;
  const rates = {};
  if (needRates) {
    for (const [id, key] of [["rCbs", "cbs"], ["rUf", "ibsEstadual"], ["rMun", "ibsMunicipal"]]) {
      const v = parseBR($(id).value);
      bad = mark($(id), Number.isNaN(v) || v < 0 || v > 100) || bad;
      rates[key] = v;
    }
  }

  const itens = [...document.querySelectorAll(".item")].map((it, i) => {
    const kind = it.querySelector(".kind").value;
    const code = it.querySelector(".code");
    const val = it.querySelector(".val");
    const cst = it.querySelector(".cst");
    const cls = it.querySelector(".cls");
    const digits = code.value.replace(/\D/g, "");
    const wantLen = kind === "ncm" ? 8 : 9;
    const amount = parseBR(val.value);
    bad = mark(code, digits.length !== wantLen) || bad;
    bad = mark(val, Number.isNaN(amount) || amount <= 0) || bad;
    bad = mark(cst, !cst.value) || bad;
    bad = mark(cls, !cls.value) || bad;
    const obj = { numero: i + 1, [kind]: digits, cst: cst.value, cClassTrib: cls.value, baseCalculo: amount };
    if (needRates) obj.aliquotasNominais = { ...rates };
    return obj;
  });
  if (bad) return null;

  const id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)).replace(/-/g, "");
  return {
    id: id.padEnd(32, "0").slice(0, 32),
    versao: "1.0.0",
    dhFatoGerador: `${data}T12:00:00-03:00`,
    municipio: Number($("munSel").value),
    uf: $("ufSel").value,
    itens,
  };
}

const STATE_LABEL = {
  CALCULADO: ["Calculado", false],
  CALCULO_SIMULADO: ["Calculado (simulado)", false],
  INCONSISTENCIA_ENTRADA: ["Dados inconsistentes", true],
  NAO_IMPLEMENTADO: ["Ainda não calculável", true],
  FALHA_TECNICA: ["Falha técnica", true],
};

function row(label, rate, value) {
  return el("tr", {}, el("td", { text: label }), el("td", { class: "num", text: rate }), el("td", { class: "num", text: value }));
}

function renderObjeto(obj, input) {
  const [label, isBad] = STATE_LABEL[obj.estadoItem] || [obj.estadoItem || "—", true];
  const box = el("div", { class: "res-item" },
    el("div", { class: "res-head" }, el("span", { text: `Item ${obj.nObj}${input ? ` · ${input.ncm ? "NCM " + input.ncm : "NBS " + input.nbs}` : ""}` }),
      el("span", { class: isBad ? "badge bad" : "badge", text: label })));

  const g = obj.tribCalc && obj.tribCalc.IBSCBS && obj.tribCalc.IBSCBS.gIBSCBS;
  if (g) {
    const tbody = el("tbody");
    tbody.append(row("Base de cálculo", "", money(g.vBC)));
    if (g.gCBS) tbody.append(row("CBS", pct(g.gCBS.gRed ? g.gCBS.gRed.pAliqEfet : g.gCBS.pCBS), money(g.gCBS.vCBS)));
    if (g.gIBSUF) tbody.append(row("IBS estadual", pct(g.gIBSUF.gRed ? g.gIBSUF.gRed.pAliqEfet : g.gIBSUF.pIBSUF), money(g.gIBSUF.vIBSUF)));
    if (g.gIBSMun) tbody.append(row("IBS municipal", pct(g.gIBSMun.gRed ? g.gIBSMun.gRed.pAliqEfet : g.gIBSMun.pIBSMun), money(g.gIBSMun.vIBSMun)));
    const red = (g.gCBS && g.gCBS.gRed && g.gCBS.gRed.pRedAliq) || (g.gIBSUF && g.gIBSUF.gRed && g.gIBSUF.gRed.pRedAliq);
    box.append(el("table", {},
      el("thead", {}, el("tr", {}, el("th", { text: "Tributo" }), el("th", { class: "num", text: "Alíquota efetiva" }), el("th", { class: "num", text: "Valor" }))),
      tbody));
    if (red) box.append(el("p", { class: "hint", text: `Redução de alíquota aplicada: ${pct(red)}.` }));
  }
  const is = obj.tribCalc && obj.tribCalc.IS;
  if (is && is.vIS != null) box.append(el("p", { class: "hint", text: `Imposto Seletivo: ${money(is.vIS)}.` }));
  for (const e of obj.erros || []) {
    box.append(el("div", { class: "err" }, el("strong", { text: `${e.code || "Erro"}: ${e.title || ""}` }), el("div", { text: e.detail || "" })));
  }
  return box;
}

function renderResult(data, payload, simulated) {
  const out = $("result");
  out.replaceChildren(el("h2", { text: "Resultado" }));
  if (simulated) out.append(el("div", { class: "sim-note", text: "Cálculo feito com dados simulados: alíquotas informadas por você ou tabelas ainda sem vigência oficial." }));
  (data.objetos || []).forEach((o, i) => out.append(renderObjeto(o, payload.itens[(o.nObj || i + 1) - 1])));

  const t = (data.total && data.total.tribCalc) || {};
  const cbs = t.IBSCBSTot && t.IBSCBSTot.gCBS && t.IBSCBSTot.gCBS.vCBS;
  const ibs = t.IBSCBSTot && t.IBSCBSTot.gIBS && t.IBSCBSTot.gIBS.vIBS;
  const is = t.ISTot && t.ISTot.vIS;
  const totals = el("div", { class: "totals" });
  if (cbs != null || ibs != null) {
    totals.append(
      el("div", { class: "total big" }, el("b", { text: money(sumCents(cbs, ibs)) }), el("span", { text: "CBS + IBS" })),
      el("div", { class: "total" }, el("b", { text: money(cbs) }), el("span", { text: "CBS" })),
      el("div", { class: "total" }, el("b", { text: money(ibs) }), el("span", { text: "IBS" })));
  }
  if (is != null) totals.append(el("div", { class: "total" }, el("b", { text: money(is) }), el("span", { text: "Imposto Seletivo" })));
  if (totals.children.length) {
    out.append(totals, el("p", { class: "hint", text: "Os totais somam apenas os itens calculados." }));
  }
  out.hidden = false;
  out.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

$("simForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = buildPayload();
  if (!payload) return setStatus($("simStatus"), "Confira os campos marcados em vermelho.", true);
  const btn = $("calcBtn");
  btn.disabled = true;
  setStatus($("simStatus"), "Calculando…");
  try {
    const res = await api("/api/calc/observabilidade/regime-geral", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(await errorMessage(res));
    const data = await res.json();
    renderResult(data, payload, res.headers.has("x-warning-dados-simulados"));
    setStatus($("simStatus"), "");
  } catch (err) {
    setStatus($("simStatus"), err.message, true);
  } finally {
    btn.disabled = false;
  }
});

/* ---------- DANFSe ---------- */
const MAX_XML = 5 * 1024 * 1024;
let xmlFile = null;
let pdfUrl = null;

function pickFile(file) {
  const st = $("pdfStatus");
  xmlFile = null;
  $("pdfBtn").disabled = true;
  if (!file) return;
  if (!/\.xml$/i.test(file.name)) return setStatus(st, "Escolha um arquivo .xml.", true);
  if (file.size > MAX_XML) return setStatus(st, "O arquivo passa de 5 MB.", true);
  if (file.size === 0) return setStatus(st, "O arquivo está vazio.", true);
  xmlFile = file;
  $("dropTitle").textContent = file.name;
  $("dropHint").textContent = `${(file.size / 1024).toFixed(1)} KB`;
  $("pdfBtn").disabled = false;
  setStatus(st, "");
}
$("xmlFile").addEventListener("change", (e) => pickFile(e.target.files[0]));
const drop = $("drop");
for (const ev of ["dragenter", "dragover"]) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); });
for (const ev of ["dragleave", "drop"]) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); });
drop.addEventListener("drop", (e) => pickFile(e.dataTransfer.files[0]));

$("pdfBtn").addEventListener("click", async () => {
  if (!xmlFile) return;
  const btn = $("pdfBtn");
  btn.disabled = true;
  setStatus($("pdfStatus"), "Gerando PDF…");
  try {
    const res = await api("/api/danfse", { method: "POST", headers: { "Content-Type": "application/xml" }, body: xmlFile });
    if (!res.ok) throw new Error(await errorMessage(res));
    const blob = await res.blob();
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
    $("pdfLink").href = pdfUrl;
    $("pdfLink").download = xmlFile.name.replace(/\.xml$/i, "") + ".pdf";
    $("pdfFrame").src = pdfUrl;
    $("pdfOut").hidden = false;
    setStatus($("pdfStatus"), "PDF pronto.");
  } catch (err) {
    $("pdfOut").hidden = true;
    setStatus($("pdfStatus"), err.message, true);
  } finally {
    btn.disabled = !xmlFile;
  }
});


/* ---------- Exemplo pronto ---------- */
async function fillExample() {
  if (!ufsLoaded && !(await loadUfs())) return;
  $("fgData").value = "2027-03-10";
  await loadSituacoes();
refreshStatus();
  $("ufSel").value = "RS";
  await loadMunicipios("RS");
  $("munSel").value = "4314902";
  document.querySelectorAll(".item").forEach((it, i) => { if (i > 0) it.remove(); });
  const it = document.querySelector(".item");
  const kind = it.querySelector(".kind");
  kind.value = "nbs";
  kind.dispatchEvent(new Event("change"));
  it.querySelector(".code").value = "122011200";
  it.querySelector(".val").value = "1.200,00";
  const cst = it.querySelector(".cst");
  cst.value = "200";
  fillClasses(it);
  const cls = it.querySelector(".cls");
  cls.value = "200028";
  cls.dataset.keep = cls.value;
  $("rCbs").value = "8,8"; $("rUf").value = "0,05"; $("rMun").value = "0,05";
  document.querySelectorAll("[aria-invalid]").forEach((n) => n.setAttribute("aria-invalid", "false"));
  renumber();
  setStatus($("simStatus"), "Exemplo preenchido: serviço de educação. Clique em Calcular.");
}
$("fillExample").addEventListener("click", fillExample);

/* ---------- Situação dos serviços ---------- */
function setPill(id, on) {
  const pill = $(id);
  pill.dataset.on = String(on);
  pill.lastElementChild.textContent = `${pill.dataset.nome} ${on ? "ligada" : "desligada"}`.replace("Gerador de PDF ligada", "Gerador de PDF ligado").replace("Gerador de PDF desligada", "Gerador de PDF desligado");
}
async function refreshStatus() {
  try {
    const s = await getJSON("/api/status");
    setPill("pillCalc", s.calc);
    setPill("pillDanfse", s.danfse);
    $("pdfOffline").hidden = s.danfse;
    if (s.calc && !ufsLoaded) { if (await loadUfs()) await loadSituacoes(); }
    if (s.calc && ufsLoaded && !situacoes.length) await loadSituacoes();
    if (s.calc && ufsLoaded && situacoes.length) showService(true);
  } catch {
    setPill("pillCalc", false);
    setPill("pillDanfse", false);
  }
}
setInterval(refreshStatus, 10000);

/* ---------- Início ---------- */
addItem();
loadUfs();
loadSituacoes();
refreshStatus();
