const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "painel-cli-"));
const fake = path.join(tmp, "origem");
fs.mkdirSync(fake);
fs.writeFileSync(path.join(fake, "pom.xml"), "<project/>");
const git = (args, cwd) => spawnSync("git", args, { cwd, encoding: "utf8" });
git(["init", "-q", "-b", "main"], fake);
git(["-c", "user.email=a@b.c", "-c", "user.name=t", "add", "."], fake);
git(["-c", "user.email=a@b.c", "-c", "user.name=t", "commit", "-qm", "x"], fake);

process.env.SERVICOS_DIR = path.join(tmp, "servicos");
process.env.REPO_REGULAR = "file://" + fake;
const { parseJavaMajor, jdkAsset, zipUrl, baixarRepo, REPOS } = require("../scripts/cli");

test("lê a versão do Java", () => {
  assert.equal(parseJavaMajor('openjdk version "25.0.5.1" 2026-11-17 LTS'), 25);
  assert.equal(parseJavaMajor('openjdk version "21.0.13.1" 2026-11-17'), 21);
  assert.equal(parseJavaMajor('java version "1.8.0_302"'), 8);
  assert.equal(parseJavaMajor("comando não encontrado"), 0);
  assert.equal(parseJavaMajor(""), 0);
});

test("escolhe o JDK portátil certo para cada sistema", () => {
  assert.equal(jdkAsset("win32", "x64").file, "OpenJDK25U-jdk_x64_windows_hotspot_25.0.5_8.zip");
  assert.equal(jdkAsset("linux", "x64").file, "OpenJDK25U-jdk_x64_linux_hotspot_25.0.5_8.tar.gz");
  assert.equal(jdkAsset("darwin", "arm64").file, "OpenJDK25U-jdk_aarch64_mac_hotspot_25.0.5_8.tar.gz");
  assert.match(jdkAsset("win32", "x64").url, /^https:\/\/github\.com\/adoptium\/temurin25-binaries\/releases\/download\/jdk-25\.0\.5%2B8\//);
  assert.equal(jdkAsset("win32", "arm64"), null);
  assert.equal(jdkAsset("freebsd", "x64"), null);
});

test("monta o endereço do zip de reserva", () => {
  assert.equal(zipUrl("https://github.com/ReceitaFederal/x.git"), "https://github.com/ReceitaFederal/x/archive/refs/heads/main.zip");
});

test("baixa o repositório e não baixa de novo", async () => {
  const alvo = await baixarRepo(REPOS.regular);
  assert.ok(fs.existsSync(path.join(alvo, "pom.xml")));
  fs.writeFileSync(path.join(alvo, "marca.txt"), "meu");
  await baixarRepo(REPOS.regular);
  assert.ok(fs.existsSync(path.join(alvo, "marca.txt")), "não pode apagar nem refazer a pasta");
});

test("falha com mensagem clara se o repositório não existe", async () => {
  REPOS.danfse.url = "file://" + path.join(tmp, "nao-existe");
  await assert.rejects(() => baixarRepo(REPOS.danfse), /Não consegui baixar/);
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
