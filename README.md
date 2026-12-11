# Painel Fiscal

Painel web para duas tarefas do dia a dia fiscal, feito em cima das calculadoras oficiais de código aberto da Receita Federal:

- **Simulador CBS/IBS**: informe estado, município, data e os itens (produto por NCM ou serviço por NBS) e veja CBS, IBS e Imposto Seletivo item a item, com os totais.
- **XML da NFS-e para PDF**: envie o XML da nota de serviço e baixe o DANFSe em PDF.

> Os resultados são **simulações**. Confirme com seu contador antes de emitir notas ou pagar tributos. Projeto independente, sem vínculo oficial com a Receita Federal ou o Serpro.

Dentro do painel há um guia "Como usar este painel" com o significado de cada termo (NCM, NBS, CST...) e um botão **Preencher exemplo** para ver tudo funcionando.

---

## Começando (o jeito fácil)

Você só precisa de duas coisas instaladas:

1. **Node.js** (versão LTS): https://nodejs.org
   No Windows, também dá para instalar pelo PowerShell: `winget install OpenJS.NodeJS.LTS`
2. **Git** (opcional, mas recomendado): https://git-scm.com/download/win
   Sem o Git o projeto baixa as calculadoras como arquivo `.zip`, e funciona do mesmo jeito.

Depois:

- **Windows:** dê dois cliques em **`iniciar.bat`**.
- **Mac/Linux:** rode `./iniciar.sh`.
- Ou, em qualquer sistema, na pasta do projeto: `npm run iniciar`.

Na **primeira vez** ele faz tudo sozinho (leva alguns minutos e precisa de internet):

1. baixa as calculadoras oficiais do GitHub para a pasta `servicos/`;
2. baixa uma cópia portátil do **Java 25** (cerca de 200 MB), caso você não tenha; ela fica só dentro de `servicos/jdk` e não mexe no resto do computador;
3. cria o banco de dados da calculadora;
4. liga a calculadora e o gerador de PDF;
5. abre o painel no navegador, em `http://localhost:3000`.

Nas próximas vezes é bem mais rápido. Para desligar tudo, **feche a janela** ou aperte `Ctrl+C`.

No topo do painel, duas etiquetas mostram se a **calculadora** e o **gerador de PDF** estão ligados.

### E o PDF (DANFSe)?

O gerador de PDF precisa de **Go** (https://go.dev/dl) ou **Docker** (https://www.docker.com). Se você não tiver nenhum dos dois, o simulador funciona normalmente e só a aba de PDF fica desligada, com um aviso explicando.

### Comandos úteis

| Comando | O que faz |
| --- | --- |
| `npm run iniciar` | Prepara o que faltar e liga tudo |
| `npm run instalar` | Só baixa e prepara, sem ligar |
| `npm run status` | Mostra o que está baixado e ligado |
| `node scripts/cli.js start --sem-danfse` | Liga sem o gerador de PDF |
| `node scripts/cli.js start --sem-abrir` | Não abre o navegador sozinho |

---

## Se algo der errado

| Problema | O que fazer |
| --- | --- |
| "Node.js não foi encontrado" | Instale o Node (link acima), feche a janela e abra o `iniciar.bat` de novo. |
| O Windows pergunta sobre o firewall | Clique em **Permitir acesso**. É o Java e o Node falando entre si, só dentro do seu computador. |
| Demora muito na primeira vez | É normal: ele baixa o Java e as dependências da calculadora. Não feche a janela. |
| "Não consegui criar o banco de dados" | Confira a internet e rode de novo. Se persistir, apague a pasta `servicos` e recomece. |
| Aviso vermelho "A calculadora oficial não respondeu" | Ela ainda está ligando ou parou. Espere um pouco: o painel se atualiza sozinho quando ela voltar. Se não voltar, feche tudo e abra o `iniciar.bat` de novo. |
| Porta ocupada (3000, 8080 ou 8081) | Feche o programa que está usando a porta. Se for uma calculadora que você já deixou ligada, tudo bem: o iniciar usa a que já está rodando. |
| Quero atualizar as calculadoras | Apague a pasta `servicos/calculadora-rtc-...` correspondente e abra o `iniciar.bat` de novo. |

---

## Como funciona (para quem quer entender)

```
navegador --> painel (Node, porta 3000) --> calculadora regime regular (Java, 8080)
                                       \--> gerador de DANFSe (Go, 8081)
```

As APIs oficiais não liberam CORS, então o navegador não consegue chamá-las direto. O `server.js` serve a página e repassa **somente** as rotas que o painel usa; o resto das APIs oficiais fica fechado. O `scripts/cli.js` é quem baixa, prepara e liga os serviços.

### Configuração (opcional)

| Variável | Padrão | Para que serve |
| --- | --- | --- |
| `PORT` | `3000` | Porta do painel |
| `CALC_URL` | `http://localhost:8080` | Endereço da calculadora (ao usar `node server.js`) |
| `DANFSE_URL` | `http://localhost:8081` | Endereço do gerador de DANFSe (ao usar `node server.js`) |
| `MAX_BODY_BYTES` | `5242880` | Tamanho máximo do XML (5 MB) |
| `UPSTREAM_TIMEOUT_MS` | `30000` | Tempo máximo de espera pelos serviços |
| `RATE_LIMIT_PER_MIN` | `120` | Consultas por minuto por IP (HTTP 429 acima disso) |
| `TRUST_PROXY` | | `1` atrás de proxy, para ler o IP real |

Se as calculadoras já estiverem rodando em outro lugar, use só o painel: `node server.js` (com `CALC_URL` e `DANFSE_URL` apontando para elas).

### Com Docker (opcional)

Depois de `npm run instalar` (que baixa o código do gerador), `docker compose up --build` sobe o painel e o gerador de DANFSe. A calculadora Java continua fora do Docker, na porta 8080.

## Testes

```bash
npm test
```

Cobrem as rotas repassadas, o bloqueio das demais, o limite de tamanho e de consultas, path traversal, o aviso de serviço fora do ar, o download dos repositórios, a escolha do Java e o fluxo completo de ligar e desligar (com uma calculadora falsa). Os testes usam serviços falsos que imitam o formato documentado das APIs oficiais (`test/mock-upstreams.js`).

## Segurança

- Só as rotas necessárias são repassadas aos serviços oficiais.
- Limite de tamanho do XML e limite de consultas por IP.
- Content-Security-Policy, `nosniff` e proteção contra path traversal.
- O XML é usado só para gerar o PDF e não é guardado nem registrado.

## Estrutura

```
iniciar.bat        clique duplo no Windows: prepara e liga tudo
iniciar.sh         o mesmo para Mac/Linux
scripts/cli.js     baixa as calculadoras, prepara Java e banco, liga os serviços
server.js          servidor: página + repasse para os serviços oficiais
public/            front-end (HTML, CSS e JavaScript puro)
test/              testes e serviços falsos
servicos/          criada sozinha: calculadoras oficiais e Java portátil (não vai para o Git)
```

## Licenças e créditos

As calculadoras de CBS/IBS e o gerador de DANFSe são da Receita Federal do Brasil, sob licença MIT. Este painel não inclui o código deles: ele baixa os repositórios oficiais e chama os serviços. O Java portátil é o Eclipse Temurin (https://adoptium.net).

## Autor

Edmilson Pereira JR (SantzzDev)
