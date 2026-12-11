// Testa o fluxo completo de "start" com uma calculadora falsa (sem Java de verdade).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn, spawnSync } = require("node:child_process");

const livre = (porta) => new Promise((res) => { const s = net.connect(porta, "127.0.0.1"); s.on("connect", () => { s.destroy(); res(false); }); s.on("error", () => res(true)); });
const esperar = async (fn, ms = 20000) => { const fim = Date.now() + ms; while (Date.now() < fim) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };

test("start: cria o banco, liga os serviços, serve o painel e desliga tudo", { skip: process.platform === "win32", timeout: 60000 }, async (t) => {
  if (!(await livre(8080))) return t.skip("porta 8080 ocupada");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "painel-start-"));
  const origem = path.join(tmp, "origem");
  fs.mkdirSync(path.join(origem, "flyway"), { recursive: true });
  fs.writeFileSync(path.join(origem, "pom.xml"), "<project/>");
  fs.writeFileSync(path.join(origem, "flyway", "flyway-pro.conf"), "x");
  // mvnw falso: "flyway:migrate" cria o banco; "spring-boot:run" liga um servidor na 8080.
  fs.writeFileSync(path.join(origem, "mvnw"), `#!/bin/sh
case "$1" in
  flyway:migrate) mkdir -p calculadora/db && echo db > calculadora/db/calculadora-pro.db ;;
  spring-boot:run) exec node -e 'require("http").createServer((q,r)=>{r.writeHead(200,{"Content-Type":"application/json"});r.end("[{\\"sigla\\":\\"RS\\",\\"nome\\":\\"Rio Grande do Sul\\",\\"codigo\\":43}]")}).listen(8080)' ;;
esac
`);
  const g = (a) => spawnSync("git", ["-c", "user.email=a@b.c", "-c", "user.name=t", ...a], { cwd: origem });
  g(["init", "-q", "-b", "main"]); g(["add", "."]); g(["commit", "-qm", "x"]);
  // java falso (versão 25) para o script não tentar baixar nada
  const bin = path.join(tmp, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "java"), '#!/bin/sh\necho \'openjdk version "25.0.5"\' >&2\n');
  fs.chmodSync(path.join(bin, "java"), 0o755);

  const porta = 3987;
  const filho = spawn(process.execPath, [path.join(__dirname, "..", "scripts", "cli.js"), "start", "--sem-danfse", "--sem-abrir"], {
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, SERVICOS_DIR: path.join(tmp, "servicos"), REPO_REGULAR: "file://" + origem, PORT: String(porta) },
    stdio: "pipe",
  });
  let saida = "";
  filho.stdout.on("data", (d) => (saida += d));
  filho.stderr.on("data", (d) => (saida += d));
  t.after(async () => {
    // desliga com Ctrl+C (assim os serviços filhos também caem); só mata à força se não obedecer
    try { filho.kill("SIGINT"); } catch {}
    if (!(await esperar(() => livre(8080), 5000))) { try { filho.kill("SIGKILL"); } catch {} spawnSync("pkill", ["-f", "listen\\(8080\\)"]); }
    filho.stdout.destroy(); filho.stderr.destroy();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const subiu = await esperar(async () => { try { return (await fetch(`http://127.0.0.1:${porta}/health`)).ok; } catch { return false; } });
  assert.ok(subiu, "o painel não subiu:\n" + saida);
  assert.ok(fs.existsSync(path.join(tmp, "servicos", "calculadora-rtc-regime-regular", "calculadora", "db", "calculadora-pro.db")), "banco não foi criado");
  const ufs = await (await fetch(`http://127.0.0.1:${porta}/api/calc/dados-abertos/ufs`)).json().catch(() => null);
  assert.equal(ufs && ufs[0].sigla, "RS", "painel não conseguiu falar com a calculadora");
  assert.match(saida, /TUDO PRONTO/);

  filho.kill("SIGINT");
  assert.ok(await esperar(() => livre(8080), 8000), "a calculadora continuou ligada depois do Ctrl+C");
  assert.ok(await esperar(() => livre(porta), 8000), "o painel continuou ligado depois do Ctrl+C");
});
