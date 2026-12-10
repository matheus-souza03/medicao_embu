// Ponta a ponta: o Apps Script (imitado) chama o gerador de verdade (relatorio/servidor.py) rodando aqui, com
// fotos falsas, salva o relatório e o saldo (.docx) numa pasta dentro de "Relatórios" e fecha o relatório. Opcional,
// porque precisa do Python com as dependências do gerador (a partir de Producao/):
//   PYTHON_GERADOR=.venv/bin/python node --test "apps_script/tests/*.test.js"
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const path = require("node:path");
const { criarAmbiente, CODIGO_TESTE } = require("./google_falso.js");
const L = require("../Logica.gs");

const PYTHON = process.env.PYTHON_GERADOR;
const CHAVE = "chave-ponta-a-ponta";
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");
const FOTO = { tipo: "image/jpeg", base64: JPEG };
const NOME = "Relatório ponta a ponta";

const RELE = "Relé fotoelétrico com capacidade de 1000W";
const CABO_COBRE = "Cabo de cobre PP 2 x 2,5 mm²";
const CABO_ALUMINIO = "Cabo de alumínio isolado 25 mm² – duplex";

// A aba "Entradas" de verdade em 23/11/2026 (nomes digitados pelo escritório).
const ENTRADAS_REAIS = [
  ["MATERIAL", "QUANTIDADE", "QUANTIDADE HISTÓRICA"],
  ["REATOR DE 70W (UNIDADE)", 104, ""],
  ["LAMPADA DE 70W (UNIDADE)", 120, ""],
  ["CONECTOR (UNIDADE)", 100, ""],
  ["CABO PP 2.5 (METROS)", 400, ""],
  ["RELÉ (UNIDADE)", 240, ""],
];

// Sete serviços: endereço, data e material de cada um (como o app manda).
const SERVICOS = [
  ["Rua A", "10", "Centro", "2026-11-03", { rele_qtd: "1", base_rele_qtd: "1", lampada: "Lâmpada vapor de sódio 70W", lampada_qtd: "1", reator: "Reator para lâmpada vapor de sódio 70W/220V", reator_qtd: "1" }],
  ["Rua B", "s/n", "Cipó", "2026-11-04", { lampada: "Lâmpada LED 58W", lampada_qtd: "1", cabo: CABO_COBRE, cabo_metros: "2,5" }],
  ["Estrada Municipal Engenheiro Marcílio Fernandes de Albuquerque Cavalcanti Neto", "2875", "Jardim Santa Tereza do Vale Verde", "2026-11-05", { conector_perfurante_qtd: "4", fita_isolante_qtd: "1" }],
  ["Rua D", "7", "Centro", "2026-11-06", { luminaria: "Luminária LED 58W", luminaria_qtd: "1", rele_qtd: "1", fotos_antes: [FOTO, FOTO] }],
  ["Rua E", "8", "Centro", "2026-11-06", {}],
  ["Rua F", "9", "Vila Louro", "2026-11-07", { cabo: CABO_ALUMINIO, cabo_metros: "10,5", armacao_qtd: "2" }],
  ["Rua G", "11", "Centro", "2026-11-07", { rele_qtd: "2", base_rele_qtd: "2", chave_magnetica_qtd: "1" }],
];

function envio(n, servico) {
  const [logradouro, numero, bairro, data, material] = servico;
  return Object.assign(
    {
      versao: L.VERSAO_CONTRATO, aparelho: CODIGO_TESTE, id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
      registrado_em: `${data}T14:0${n}:00-03:00`, logradouro, bairro, numero, data, observacoes: `nota ${n}`,
      fotos_antes: [FOTO], fotos_depois: [FOTO],
    },
    material
  );
}

function iniciarGerador() {
  const processo = spawn(PYTHON, [path.join(__dirname, "gerador_local.py")], {
    env: Object.assign({}, process.env, { CHAVE_GERADOR: CHAVE }),
    stdio: ["ignore", "pipe", "inherit"],
  });
  return new Promise((resolver, rejeitar) => {
    processo.on("error", rejeitar);
    processo.on("exit", (codigo) => rejeitar(new Error(`o gerador saiu com o código ${codigo}`)));
    processo.stdout.on("data", (dados) => {
      const porta = /PORTA (\d+)/.exec(String(dados));
      if (porta) resolver({ processo, url: `http://127.0.0.1:${porta[1]}` });
    });
  });
}

/** UrlFetchApp de verdade não existe no Node: o curl faz a chamada HTTP, síncrona como no Apps Script. */
function chamarComCurl(url, params) {
  const args = ["-s", "-o", "-", "-w", "\n%{http_code}", "--max-time", "60"];
  if (params && params.method) {
    args.push("-X", "POST", "-H", `Content-Type: ${params.contentType}`, "--data-binary", "@-");
    Object.keys(params.headers || {}).forEach((nome) => args.push("-H", `${nome}: ${params.headers[nome]}`));
  }
  const saida = execFileSync("curl", args.concat([url]), { input: (params && params.payload) || "", maxBuffer: 200 * 1024 * 1024 }).toString();
  const corte = saida.lastIndexOf("\n");
  return { status: Number(saida.slice(corte + 1)), texto: saida.slice(0, corte) };
}

const simples = (valor) => JSON.parse(JSON.stringify(valor));
const coluna = (aba, titulo) => aba.dados[0].indexOf(titulo);
const valoresDe = (aba) => aba.getDataRange().getValues(); // como o Planilhas mostra (com a fórmula calculada)
const linhaDe = (aba, material) => valoresDe(aba).find((linha) => linha[0] === material);
const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

test("diário de ponta a ponta soma a data, salva Word e preserva lançamentos e relatórios anteriores", { skip: PYTHON ? false : "defina PYTHON_GERADOR para rodar" }, async () => {
  const gerador = await iniciarGerador();
  try {
    const ambiente = criarAmbiente();
    ambiente.propriedades.URL_GERADOR = gerador.url;
    ambiente.propriedades.CHAVE_GERADOR = CHAVE;
    const atual = envio(1, ["Rua A", "1", "Centro", "2026-12-10", { rele_qtd: "2", cabo: CABO_COBRE, cabo_metros: "2,5" }]);
    assert.equal(ambiente.post(atual).ok, true);
    const antigos = ambiente.global.obterPlanilhaAntigos(ambiente.planilha, true);
    const abaAntiga = ambiente.global.obterAbaAntigos(antigos);
    abaAntiga.dados = [["ID", "Data", `${RELE} (QTD)`, "Cabo", "Cabo (metros)"],
      ["antigo", "10/12/2026", 3, "CABO PP 2.5 (METROS)", 1.25],
      [atual.id, "10/12/2026", 999, CABO_COBRE, 999],
      ["outra-data", "09/12/2026", 999, CABO_COBRE, 999]];
    ambiente.propriedades.PLANILHA_ANTIGOS_ID = antigos.getId();
    ambiente.criarAba("Entradas", [["MATERIAL", "QUANTIDADE HISTÓRICA UTILIZADA"], [RELE, 100000]]);
    ambiente.propriedadesDocumento.RELATORIO_PENDENTE = '{"nome":"Pendente"}';
    const retrato = () => JSON.stringify([ambiente.planilha.abas, antigos.abas, ambiente.propriedades, ambiente.propriedadesDocumento]);
    const antes = retrato();
    ambiente.gerador = chamarComCurl;
    const resposta = ambiente.global.gerarRelatorioDiario({ data: "2026-12-10" });
    assert.equal(resposta.ok, true, resposta.erro);
    const diarios = ambiente.pastaPlanilha.pastas.find((p) => p.nome === "Relatório Diário");
    assert.equal(diarios.pastas[0].nome, "2026-12-10__Relatório diário de materiais");
    const arquivo = diarios.pastas[0].arquivos[0];
    assert.equal(arquivo.tipo, WORD);
    const texto = textoDoDocx(arquivo.bytes);
    assert.ok(texto.includes("Relatório diário de materiais\nEmbu-Guaçu – SP · 10/12/2026"), texto);
    assert.ok(texto.includes(`Material\nQuantidade utilizada\n${CABO_COBRE}\n3,75 m\n${RELE}\n5 un`), texto);
    assert.ok(!texto.includes("Lâmpada") && !texto.includes("100000"), texto);
    assert.equal(retrato(), antes);
    assert.equal(ambiente.global.gerarRelatorioDiario({ data: "2026-12-10" }).ok, true);
    assert.equal(diarios.pastas.length, 2);
    assert.equal(arquivo.isTrashed(), false);
    assert.equal(retrato(), antes);
  } finally {
    gerador.processo.removeAllListeners("exit");
    gerador.processo.kill();
  }
});

test("histórico de materiais de ponta a ponta com o gerador de verdade", { skip: PYTHON ? false : "defina PYTHON_GERADOR para rodar" }, async () => {
  const gerador = await iniciarGerador();
  try {
    const ambiente = criarAmbiente();
    ambiente.propriedades.URL_GERADOR = gerador.url;
    ambiente.propriedades.CHAVE_GERADOR = CHAVE;
    const antigos = ambiente.global.obterPlanilhaAntigos(ambiente.planilha, true);
    const abaAntiga = ambiente.global.obterAbaAntigos(antigos);
    abaAntiga.getRange(1, 1, 2, 3).setValues([
      ["ID", `${RELE} (QTD)`, "Data"], ["antigo", 10, "01/11/2026"],
    ]);
    ambiente.propriedades.PLANILHA_ANTIGOS_ID = antigos.getId();
    assert.equal(ambiente.post(envio(1, SERVICOS[0])).ok, true);
    const entradas = ambiente.criarAba("Entradas", [
      ["MATERIAL", "QUANTIDADE HISTÓRICA UTILIZADA"],
      ["Conector Perfurante", 36], [CABO_COBRE, 66], [RELE, 0],
    ]);
    ambiente.gerador = chamarComCurl;
    const retrato = () => JSON.stringify([ambiente.aba().dados, abaAntiga.dados, entradas.dados, ambiente.propriedadesDocumento]);
    const antes = retrato();
    const resposta = simples(ambiente.global.gerarHistoricoMateriais({
      nome_arquivo: "Total histórico", materiais: ambiente.global.dadosDoHistoricoMateriais().materiais.map((m) => m.chave),
    }));
    assert.equal(resposta.ok, true, resposta.erro);
    assert.equal(retrato(), antes);
    const pasta = ambiente.relatorios().pastas[0];
    assert.equal(pasta.getName(), "Histórico de Materiais");
    const arquivo = pasta.arquivos[0];
    assert.equal(arquivo.tipo, WORD);
    const texto = textoDoDocx(arquivo.bytes);
    assert.ok(texto.includes(`Material\nQuantidade histórica utilizada\nConector Perfurante\n36\n${CABO_COBRE}\n66\n${RELE}\n0`), texto);
    assert.ok(!texto.includes("Lâmpada vapor de sódio") && !texto.includes("Disponibilizado"));
    assert.ok(!texto.includes("01/11/2026") && !texto.includes("66 m"), texto);
    entradas.dados[1][1] = 40;
    const novo = simples(ambiente.global.gerarHistoricoMateriais({
      nome_arquivo: "Total atualizado", materiais: ambiente.global.dadosDoHistoricoMateriais().materiais.map((m) => m.chave),
    }));
    assert.equal(novo.ok, true, novo.erro);
    assert.equal(novo.abrirPasta, pasta.getUrl());
    assert.equal(arquivo.isTrashed(), true);
    const ativos = pasta.arquivos.filter((f) => !f.isTrashed());
    assert.equal(ativos.length, 1);
    assert.equal(ativos[0].getName(), "Total atualizado.docx");
    assert.ok(textoDoDocx(ativos[0].bytes).includes("Conector Perfurante\n40"));
  } finally {
    gerador.processo.removeAllListeners("exit");
    gerador.processo.kill();
  }
});

/** Os textos de um .docx salvo na pasta, lidos pelo Python do gerador (o .docx é um .zip). */
function textoDoDocx(bytes) {
  const codigo =
    "import io, re, sys, zipfile; from xml.sax.saxutils import unescape; " +
    "xml = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())).read('word/document.xml').decode(); " +
    "sys.stdout.buffer.write('\\n'.join(unescape(t) for t in re.findall(r'<w:t[^>]*>([^<]*)</w:t>', xml)).encode())";
  return execFileSync(PYTHON, ["-c", codigo], { input: Buffer.from(bytes) }).toString("utf-8");
}

test("ponta a ponta com o gerador de verdade", { skip: PYTHON ? false : "defina PYTHON_GERADOR para rodar" }, async () => {
  const gerador = await iniciarGerador();
  try {
    const ambiente = criarAmbiente();
    ambiente.propriedades.URL_GERADOR = gerador.url + "/";
    ambiente.propriedades.CHAVE_GERADOR = CHAVE;
    ambiente.criarAba("Entradas", ENTRADAS_REAIS);
    SERVICOS.forEach((servico, i) => assert.equal(ambiente.post(envio(i + 1, servico)).ok, true));
    // A foto de antes do 3º serviço sumiu do Drive.
    const aba = ambiente.aba();
    const fotos = coluna(aba, "Fotos (antes e depois)");
    aba.dados[3][fotos] = aba.dados[3][fotos].replace(/id=[-\w]+/, "id=sumiu_000000000001");
    ambiente.gerador = (url, params) => chamarComCurl(url, params);

    ambiente.global.testarGerador(); // GET / no gerador de verdade: lança erro se não for o de Embu
    ambiente.global.abrirRelatorio(); // arruma a aba "Entradas"
    const resposta = simples(ambiente.global.gerarRelatorio({ nome_arquivo: NOME }));
    assert.equal(resposta.ok, true, resposta.erro);
    assert.equal(resposta.tela.titulo, `Relatório pronto: ${NOME}.docx (7 serviços, 9 páginas).`); // a Rua D tem 2 fotos de antes
    assert.equal(resposta.tela.pasta, `Na pasta "${NOME}", dentro de "Relatórios": o relatório, o saldo de materiais e as ocorrências.`);
    assert.deepEqual(resposta.tela.ocorrencias, [
      "Linha 4 (Estrada Municipal Engenheiro Marcílio Fernandes de Albuquerque Cavalcanti Neto, 2875 — Jardim Santa Tereza do Vale Verde): " +
        "foto de antes não pôde ser usada: foto não encontrada no Google Drive (apagada ou sem acesso).",
    ]);

    // O pedido levou os serviços na ordem das datas e o saldo com os nomes do app.
    const pedido = JSON.parse(ambiente.pedidosGerador.at(-1).params.payload);
    assert.equal(pedido.cidade, "Embu-Guaçu – SP");
    assert.deepEqual(pedido.periodo, { inicio: "03/11/2026", fim: "07/11/2026" });
    assert.deepEqual(pedido.servicos.map((s) => s.endereco.split(",")[0]), ["Rua A", "Rua B", "Estrada Municipal Engenheiro Marcílio Fernandes de Albuquerque Cavalcanti Neto", "Rua D", "Rua E", "Rua F", "Rua G"]);
    assert.equal(pedido.servicos[1].endereco, "Rua B, s/n — Cipó");
    assert.deepEqual(pedido.servicos.map((s) => [s.fotos_antes.length, s.fotos_depois.length]), [[1, 1], [1, 1], [1, 1], [2, 1], [1, 1], [1, 1], [1, 1]]);
    const saldo = Object.fromEntries(pedido.saldo.map((s) => [s.material, [s.disponibilizado, s.utilizado, s.saldo, s.unidade]]));
    assert.deepEqual(saldo[RELE], [240, 4, 236, "un"]);
    assert.deepEqual(saldo[CABO_COBRE], [400, 2.5, 397.5, "m"]);
    assert.deepEqual(saldo["Lâmpada LED 58W"], [0, 1, -1, "un"]);
    assert.deepEqual(saldo[CABO_ALUMINIO], [0, 10.5, -10.5, "m"]);
    assert.deepEqual(saldo["Fita isolante"], [0, 1, -1, "rl"]);
    assert.equal(pedido.saldo.length, 12);

    // Os dois .docx de verdade e a lista de ocorrências numa pasta com o nome do relatório, dentro de "Relatórios".
    const relatorios = ambiente.relatorios();
    assert.equal(relatorios.arquivos.length, 0);
    const [pasta] = relatorios.pastas;
    assert.equal(pasta.nome, NOME);
    assert.deepEqual(pasta.arquivos.map((a) => a.nome), [`${NOME}.docx`, `${NOME} - saldo de materiais.docx`, `${NOME} - ocorrências.txt`]);
    const [docx, saldoDocx] = pasta.arquivos;
    for (const arquivo of [docx, saldoDocx]) {
      assert.equal(Buffer.from(arquivo.bytes).subarray(0, 4).toString("latin1"), "PK\x03\x04");
      assert.equal(arquivo.tipo, WORD);
    }
    const textoRelatorio = textoDoDocx(docx.bytes);
    for (const [logradouro] of SERVICOS) assert.ok(textoRelatorio.includes(logradouro), logradouro);
    assert.ok(textoRelatorio.includes("Foto não disponível") && textoRelatorio.includes("Materiais utilizados"));
    assert.ok(textoRelatorio.includes("Antes 2") && !textoRelatorio.includes("Depois 2")); // a página das fotos a mais
    assert.ok(!textoRelatorio.includes("Saldo") && !textoRelatorio.includes("Disponibilizado")); // o saldo vai à parte
    const textoSaldo = textoDoDocx(saldoDocx.bytes);
    assert.ok(textoSaldo.startsWith("Saldo de materiais\nEmbu-Guaçu – SP · 03/11/2026 a 07/11/2026\n"), textoSaldo.slice(0, 80));
    assert.ok(textoSaldo.includes(`${RELE}\nun\n240\n4\n236`)); // disponibilizado, utilizado e saldo
    assert.ok(textoSaldo.includes("Lâmpada LED 58W\nun\n0\n1\n−1"));

    // Fechar: as linhas vão para "Lançamentos Antigos" com a coluna "Relatório" e a aba "Entradas" recebe o saldo.
    const fechou = simples(ambiente.global.confirmarFechamento());
    assert.equal(fechou.ok, true, fechou.erro);
    assert.deepEqual(ambiente.aba().dados.slice(1).filter((linha) => linha.some((v) => v !== "")), []);
    const antigos = ambiente.antigos().getSheetByName("Lançamentos");
    assert.equal(antigos.dados.length, 8);
    assert.deepEqual(antigos.dados.slice(1).map((linha) => linha[coluna(antigos, "Relatório")]), new Array(7).fill(`${NOME}.docx`));
    const entradas = ambiente.entradas();
    // MATERIAL, UNID., QUANTIDADE (o saldo) e QUANTIDADE HISTÓRICA (o total recebido, que não muda com o uso).
    assert.deepEqual(linhaDe(entradas, RELE).slice(0, 4), [RELE, "un", 236, 240]);
    assert.deepEqual(linhaDe(entradas, CABO_COBRE).slice(0, 4), [CABO_COBRE, "m", 397.5, 400]);
    assert.deepEqual(linhaDe(entradas, "Lâmpada LED 58W").slice(0, 4), ["Lâmpada LED 58W", "un", -1, 0]);

    // Código secreto errado: o gerador recusa e nada é salvo.
    assert.equal(ambiente.post(envio(8, ["Rua H", "12", "Centro", "2026-11-08", { rele_qtd: "1" }])).ok, true);
    const pastasAntes = relatorios.pastas.length;
    ambiente.propriedades.CHAVE_GERADOR = "errada";
    const recusada = simples(ambiente.global.gerarRelatorio({ nome_arquivo: "Outro" }));
    assert.equal(recusada.ok, false);
    assert.match(recusada.erro, /código secreto do gerador não confere/);
    assert.equal(relatorios.pastas.length, pastasAntes);
  } finally {
    gerador.processo.removeAllListeners("exit");
    gerador.processo.kill();
  }
});
