#!/usr/bin/env node
// Instala e liga tudo: baixa as calculadoras oficiais do GitHub, prepara o Java e o banco,
// sobe os serviços e abre o painel. Sem dependências externas (só Node e Git).
//
//   node scripts/cli.js setup     baixa e prepara tudo
//   node scripts/cli.js start     prepara (se faltar) e liga tudo
//   node scripts/cli.js status    mostra o que está instalado e ligado
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const SERVICOS = process.env.SERVICOS_DIR || path.join(ROOT, "servicos");
const IS_WIN = process.platform === "win32";

const REPOS = {
  regular: {
    nome: "Calculadora do regime regular",
    dir: "calculadora-rtc-regime-regular",
    url: process.env.REPO_REGULAR || "https://github.com/ReceitaFederal/calculadora-rtc-regime-regular.git",
    porta: 8080,
    pronto: "http://localhost:8080/api/calculadora/dados-abertos/ufs",
  },
  danfse: {
    nome: "Gerador de DANFSe",
    dir: "calculadora-rtc-gerador-danfse",
    url: process.env.REPO_DANFSE || "https://github.com/ReceitaFederal/calculadora-rtc-gerador-danfse.git",
    porta: 8081,
    pronto: "http://localhost:8081/health/ready",
  },
};

const JDK_MIN = 25;
const JDK_TAG = "jdk-25.0.5+8";
const JDK_FILE = "25.0.5_8";

/* ---------- Funções puras (testadas) ---------- */

// "openjdk version \"25.0.5.1\" 2026-11-17 LTS" -> 25 ; "1.8.0_302" -> 8 ; sem versão -> 0
function parseJavaMajor(text) {
  const m = String(text).match(/version "(\d+)(?:\.(\d+))?/);
  if (!m) return 0;
  return m[1] === "1" ? Number(m[2] || 0) : Number(m[1]);
}

// Nome do JDK portátil (Eclipse Temurin) para este sistema, ou null se não houver.
function jdkAsset(platform = process.platform, arch = process.arch) {
  const os = { win32: "windows", linux: "linux", darwin: "mac" }[platform];
  const cpu = { x64: "x64", arm64: "aarch64" }[arch];
  if (!os || !cpu) return null;
  if (os === "windows" && cpu !== "x64") return null;
  const ext = os === "windows" ? "zip" : "tar.gz";
  const file = `OpenJDK25U-jdk_${cpu}_${os}_hotspot_${JDK_FILE}.${ext}`;
  return { file, ext, url: `https://github.com/adoptium/temurin25-binaries/releases/download/${encodeURIComponent(JDK_TAG)}/${file}` };
}

const zipUrl = (repoUrl) => repoUrl.replace(/\.git$/, "") + "/archive/refs/heads/main.zip";

/* ---------- Utilidades ---------- */
const log = (msg = "") => console.log(msg);
const passo = (msg) => console.log(`\n== ${msg}`);
const ok = (msg) => console.log(`  [OK] ${msg}`);
const aviso = (msg) => console.log(`  [ATENCAO] ${msg}`);

function cmdExists(cmd, args = ["--version"]) {
  try {
    const r = spawnSync(cmd, args, { encoding: "utf8", shell: IS_WIN });
    return r.status === 0 ? `${r.stdout}${r.stderr}` : null;
  } catch {
    return null;
  }
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: "inherit", shell: IS_WIN, ...opts });
    child.on("error", () => resolve(1));
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

async function responde(url, ms = 2000) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
    return r.ok;
  } catch {
    return false;
  }
}

async function esperar(url, nome, maxSeg) {
  const fim = Date.now() + maxSeg * 1000;
  process.stdout.write(`  Aguardando ${nome} ficar pronto`);
  while (Date.now() < fim) {
    if (await responde(url)) { process.stdout.write("\n"); return true; }
    process.stdout.write(".");
    await new Promise((r) => setTimeout(r, 3000));
  }
  process.stdout.write("\n");
  return false;
}

/* ---------- Download dos repositórios ---------- */
async function baixarArquivo(url, destino) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Falha ao baixar (${res.status}): ${url}`);
  const total = Number(res.headers.get("content-length")) || 0;
  let lido = 0, ultimo = -1;
  const out = fs.createWriteStream(destino);
  for await (const chunk of res.body) {
    lido += chunk.length;
    out.write(chunk);
    if (total) {
      const p = Math.floor((lido / total) * 10) * 10;
      if (p !== ultimo) { ultimo = p; process.stdout.write(`\r  Baixando… ${p}%`); }
    }
  }
  await new Promise((r) => out.end(r));
  process.stdout.write("\n");
}

function extrair(arquivo, destino) {
  fs.mkdirSync(destino, { recursive: true });
  let r = spawnSync("tar", ["-xf", arquivo, "-C", destino], { stdio: "inherit", shell: IS_WIN });
  if (r.status !== 0 && !IS_WIN && arquivo.endsWith(".zip")) {
    r = spawnSync("unzip", ["-q", "-o", arquivo, "-d", destino], { stdio: "inherit" });
  }
  if (r.status !== 0) throw new Error("Não consegui extrair o arquivo baixado.");
}

async function baixarRepo(repo) {
  const alvo = path.join(SERVICOS, repo.dir);
  if (fs.existsSync(path.join(alvo, "pom.xml")) || fs.existsSync(path.join(alvo, "go.mod"))) {
    ok(`${repo.nome}: já baixado`);
    return alvo;
  }
  fs.mkdirSync(SERVICOS, { recursive: true });
  if (cmdExists("git")) {
    log(`  Baixando ${repo.nome} do GitHub (Git)…`);
    const code = await run("git", ["clone", "--depth", "1", repo.url, alvo]);
    if (code !== 0) throw new Error(`Não consegui baixar ${repo.url}. Verifique sua internet.`);
  } else {
    aviso("Git não encontrado; baixando como arquivo .zip.");
    const zip = path.join(SERVICOS, `${repo.dir}.zip`);
    await baixarArquivo(zipUrl(repo.url), zip);
    extrair(zip, SERVICOS);
    fs.renameSync(path.join(SERVICOS, `${repo.dir}-main`), alvo);
    fs.rmSync(zip, { force: true });
  }
  ok(`${repo.nome}: baixado`);
  return alvo;
}

/* ---------- Java ---------- */
function javaHomeLocal() {
  const base = path.join(SERVICOS, "jdk");
  if (!fs.existsSync(base)) return null;
  const achar = (dir) => {
    if (fs.existsSync(path.join(dir, "bin", IS_WIN ? "java.exe" : "java"))) return dir;
    for (const nome of fs.readdirSync(dir)) {
      const sub = path.join(dir, nome);
      if (fs.statSync(sub).isDirectory()) {
        const r = achar(sub);
        if (r) return r;
      }
    }
    return null;
  };
  return achar(base);
}

async function prepararJava() {
  const local = javaHomeLocal();
  if (local) {
    ok(`Java ${JDK_MIN} portátil já instalado em servicos/jdk`);
    return local;
  }
  const sistema = parseJavaMajor(cmdExists("java", ["-version"]) || "");
  if (sistema >= JDK_MIN) {
    ok(`Java ${sistema} encontrado no computador`);
    return null; // usa o do sistema
  }
  const asset = jdkAsset();
  if (!asset) throw new Error(`Instale o Java ${JDK_MIN} (https://adoptium.net) e rode de novo.`);
  log(`  Java ${JDK_MIN} não encontrado. Baixando uma cópia portátil (cerca de 200 MB, só na primeira vez)…`);
  fs.mkdirSync(SERVICOS, { recursive: true });
  const arq = path.join(SERVICOS, asset.file);
  await baixarArquivo(asset.url, arq);
  extrair(arq, path.join(SERVICOS, "jdk"));
  fs.rmSync(arq, { force: true });
  const home = javaHomeLocal();
  if (!home) throw new Error("Java baixado, mas não encontrei o programa dentro dele.");
  ok("Java instalado em servicos/jdk (não mexe no resto do seu computador)");
  return home;
}

function envJava(javaHome) {
  const env = { ...process.env };
  if (javaHome) {
    env.JAVA_HOME = javaHome;
    env.PATH = `${path.join(javaHome, "bin")}${path.delimiter}${env.PATH || ""}`;
  }
  return env;
}

/* ---------- Preparação ---------- */
const mvnw = () => (IS_WIN ? "mvnw.cmd" : "./mvnw");

async function prepararBanco(dirRegular, env) {
  const db = path.join(dirRegular, "calculadora", "db", "calculadora-pro.db");
  if (fs.existsSync(db)) { ok("Banco de dados da calculadora: já criado"); return; }
  log("  Criando o banco de dados da calculadora (baixa dependências na primeira vez; pode levar alguns minutos)…");
  fs.mkdirSync(path.dirname(db), { recursive: true });
  if (!IS_WIN) { try { fs.chmodSync(path.join(dirRegular, "mvnw"), 0o755); } catch {} }
  const code = await run(mvnw(), ["flyway:migrate", "-Dflyway.configFiles=flyway/flyway-pro.conf", "--batch-mode", "--errors"], { cwd: dirRegular, env });
  if (code !== 0 || !fs.existsSync(db)) throw new Error("Não consegui criar o banco de dados. Veja a mensagem de erro acima.");
  ok("Banco de dados criado");
}

function metodoDanfse() {
  if (cmdExists("go", ["version"])) return "go";
  if (cmdExists("docker")) return "docker";
  return null;
}

async function setup({ semDanfse = false } = {}) {
  passo("1/4 Baixando as calculadoras oficiais da Receita Federal");
  const dirRegular = await baixarRepo(REPOS.regular);
  if (!semDanfse) await baixarRepo(REPOS.danfse);

  passo("2/4 Preparando o Java");
  const javaHome = await prepararJava();
  const env = envJava(javaHome);

  passo("3/4 Preparando o banco de dados");
  await prepararBanco(dirRegular, env);

  passo("4/4 Conferindo o gerador de DANFSe");
  if (semDanfse) aviso("Pulado (--sem-danfse).");
  else {
    const m = metodoDanfse();
    if (m === "go") ok("Go encontrado: o gerador roda com Go");
    else if (m === "docker") ok("Docker encontrado: o gerador roda no Docker");
    else aviso("Nem Go nem Docker foram encontrados. A aba de PDF não vai funcionar até você instalar um deles (o simulador funciona normalmente).");
  }
  return { javaHome, env, dirRegular };
}

/* ---------- Ligar ---------- */
const filhos = [];
function iniciarProcesso(nome, cmd, args, opts) {
  log(`  Ligando ${nome}…`);
  const child = spawn(cmd, args, { stdio: ["ignore", "inherit", "inherit"], shell: IS_WIN, detached: !IS_WIN, ...opts });
  child.on("exit", (code) => { if (!encerrando) aviso(`${nome} parou (código ${code}).`); });
  filhos.push(child);
  return child;
}
let encerrando = false;
function encerrar() {
  if (encerrando) return;
  encerrando = true;
  log("\nDesligando tudo…");
  for (const c of filhos) {
    try {
      if (IS_WIN) spawnSync("taskkill", ["/pid", String(c.pid), "/T", "/F"], { stdio: "ignore" });
      else process.kill(-c.pid, "SIGTERM");
    } catch {}
  }
  spawnSync("docker", ["rm", "-f", "painel-danfse"], { stdio: "ignore", shell: IS_WIN });
  setTimeout(() => process.exit(0), 500).unref();
}

function abrirNavegador(url) {
  try {
    if (IS_WIN) spawn("cmd", ["/c", "start", "", url], { stdio: "ignore", detached: true }).unref();
    else spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], { stdio: "ignore", detached: true }).unref();
  } catch {}
}

async function start(flags) {
  const { env, dirRegular } = await setup({ semDanfse: flags.has("--sem-danfse") });

  passo("Ligando os serviços");
  process.on("SIGINT", encerrar);
  process.on("SIGTERM", encerrar);

  if (await responde(REPOS.regular.pronto)) ok("Calculadora do regime regular: já estava ligada");
  else {
    iniciarProcesso("a calculadora do regime regular", mvnw(), ["spring-boot:run", "-Dspring-boot.run.profiles=offline"], { cwd: dirRegular, env });
  }

  let danfseOk = false;
  if (!flags.has("--sem-danfse")) {
    if (await responde(REPOS.danfse.pronto)) { ok("Gerador de DANFSe: já estava ligado"); danfseOk = true; }
    else {
      const dir = path.join(SERVICOS, REPOS.danfse.dir);
      const m = metodoDanfse();
      if (m === "go") {
        iniciarProcesso("o gerador de DANFSe", "go", ["run", "./cmd/danfse"], { cwd: dir, env: { ...process.env, SERVER_PORT: String(REPOS.danfse.porta) } });
        danfseOk = true;
      } else if (m === "docker") {
        log("  Preparando o gerador de DANFSe no Docker (demora na primeira vez)…");
        const b = await run("docker", ["build", "-t", "danfse-go", "."], { cwd: dir });
        if (b === 0) {
          iniciarProcesso("o gerador de DANFSe", "docker", ["run", "--rm", "--name", "painel-danfse", "-p", `${REPOS.danfse.porta}:8080`, "danfse-go:latest"], {});
          danfseOk = true;
        } else aviso("Não consegui montar o gerador no Docker. A aba de PDF fica desligada.");
      } else aviso("Sem Go e sem Docker: a aba de PDF fica desligada.");
    }
  }

  passo("Esperando ficar pronto");
  const calcPronto = await esperar(REPOS.regular.pronto, "a calculadora", 600);
  if (!calcPronto) { aviso("A calculadora não respondeu a tempo. Veja as mensagens acima."); encerrar(); return; }
  if (danfseOk) await esperar(REPOS.danfse.pronto, "o gerador de DANFSe", 240) || aviso("O gerador de DANFSe não respondeu; o PDF pode não funcionar.");

  const { createServer, config } = require("../server");
  const cfg = config({ ...process.env, CALC_URL: "http://localhost:8080", DANFSE_URL: "http://localhost:8081" });
  const porta = cfg.port;
  createServer(cfg).listen(porta, () => {
    const url = `http://localhost:${porta}`;
    log(`\n*** TUDO PRONTO! Painel em ${url} ***`);
    log("   Para desligar tudo, feche esta janela ou aperte Ctrl+C.");
    if (!flags.has("--sem-abrir")) abrirNavegador(url);
  });
}

async function status() {
  log("Situação do Painel Fiscal\n");
  for (const r of Object.values(REPOS)) {
    const baixado = fs.existsSync(path.join(SERVICOS, r.dir));
    const ligado = await responde(r.pronto, 1500);
    log(`${r.nome}: ${baixado ? "baixado" : "NÃO baixado"} | ${ligado ? "ligado" : "desligado"}`);
  }
  const local = javaHomeLocal();
  const sistema = parseJavaMajor(cmdExists("java", ["-version"]) || "");
  log(`Java ${JDK_MIN}+: ${local ? "portátil instalado" : sistema >= JDK_MIN ? `do sistema (${sistema})` : "NÃO encontrado"}`);
  log(`Gerador de DANFSe roda com: ${metodoDanfse() || "nada encontrado (precisa de Go ou Docker)"}`);
}

module.exports = { parseJavaMajor, jdkAsset, zipUrl, baixarRepo, REPOS };

if (require.main === module) {
  const [cmd = "start", ...rest] = process.argv.slice(2);
  const flags = new Set(rest);
  const tarefa = { setup: () => setup({ semDanfse: flags.has("--sem-danfse") }), start: () => start(flags), status };
  if (!tarefa[cmd]) {
    log("Uso: node scripts/cli.js [setup|start|status] [--sem-danfse] [--sem-abrir]");
    process.exit(1);
  }
  tarefa[cmd]().catch((e) => { console.error(`\n[ERRO] ${e.message}`); process.exit(1); });
}
