// Fluxo do menu "Relatório > Gerar relatório" com os serviços do Google imitados (tests/google_falso.js):
// abrir a janela (arruma a aba "Entradas"), gerar (chama o gerador e salva o relatório e o saldo) e fechar o relatório.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { criarAmbiente, geradorFalso, CODIGO_TESTE, DOCX_FALSO, SALDO_FALSO } = require("./google_falso.js");
const L = require("../Logica.gs");

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");
const NOME = "Relatório fotográfico 03-11-2026 a 22-11-2026";
const RELE = "Relé fotoelétrico com capacidade de 1000W";
const LED = "Lâmpada LED 58W";
const REATOR = "Reator para lâmpada vapor de sódio 70W/220V";
const CABO = "Cabo de cobre PP 2 x 2,5 mm²";

// A aba "Entradas" de verdade em 23/11/2026.
const ENTRADAS_REAIS = [
  ["MATERIAL", "QUANTIDADE", "QUANTIDADE HISTÓRICA"],
  ["REATOR DE 70W (UNIDADE)", 104, ""],
  ["LAMPADA DE 70W (UNIDADE)", 120, ""],
  ["CONECTOR (UNIDADE)", 100, ""],
  ["CABO PP 2.5 (METROS)", 400, ""],
  ["RELÉ (UNIDADE)", 240, ""],
];
const CABECALHO_ENTRADAS = ["MATERIAL", "UNID.", "QUANTIDADE", "QUANTIDADE HISTÓRICA", "SALDO DO ÚLTIMO RELATÓRIO", "HISTÓRICA DO ÚLTIMO RELATÓRIO"];

// Cabeçalho da aba "Lançamentos" como o da planilha real: colunas fora da ordem do código.
const CABECALHO_REAL = [
  "Carimbo de data/hora", "Logradouro", "Bairro", "Nº", "Data", "Fotos (antes e depois)",
  "Lâmpada", "Lâmpada (QTD)", "Luminária", "Luminária (QTD)", "Reator", "Reator (QTD)", "Cabo", "Cabo (metros)",
  "Conector Perfurante (QTD)", "Chave magnética de comando em grupo 2 x 100A (QTD)", "Base para relé fotocélula (QTD)",
  "Relé fotoelétrico com capacidade de 1000W (QTD)", "Armação secundária pesada com um estribo e isolador roldana (QTD)",
  "Fita isolante (quantidade)", "Observações", "Enviado por", "ID", "Recebido em",
];

function uuid(n) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

/** Material do lançamento n: um relé em todos, um LED nos pares, cabo a cada 3 e reator a cada 5. */
function materiaisDe(n) {
  const material = { rele_qtd: "1" };
  if (n % 2 === 0) Object.assign(material, { lampada: LED, lampada_qtd: "1" });
  if (n % 3 === 0) Object.assign(material, { cabo: CABO, cabo_metros: "2,5" });
  if (n % 5 === 0) Object.assign(material, { reator: REATOR, reator_qtd: "1" });
  return material;
}

/** Lançamento n: serviço de 03/11 a 22/11/2026 (o dia vai de 3 a 22 e recomeça). */
function envio(n, mudancas) {
  const dia = String(3 + ((n - 1) % 20)).padStart(2, "0");
  return Object.assign(
    {
      versao: L.VERSAO_CONTRATO, aparelho: CODIGO_TESTE, id: uuid(n), registrado_em: `2026-11-${dia}T14:05:00-03:00`,
      logradouro: `Rua ${n}`, bairro: "Centro", numero: String(n), data: `2026-11-${dia}`, observacoes: `nota ${n}`,
      foto_antes: { tipo: "image/jpeg", base64: JPEG }, foto_depois: { tipo: "image/jpeg", base64: JPEG },
    },
    materiaisDe(n),
    mudancas
  );
}

/** Põe as colunas da aba na ordem desses títulos (com tudo o que há nelas), como na planilha real. */
function embaralharColunas(aba, titulos) {
  const atual = aba.dados[0];
  aba.permutarColunas(titulos.map((titulo) => atual.indexOf(titulo) + 1));
}

/** A planilha como está hoje: a aba "Entradas" real e `quantos` lançamentos, com as colunas fora de ordem. */
function planilhaReal(quantos, opcoes) {
  const ambiente = criarAmbiente(opcoes);
  ambiente.criarAba("Entradas", ENTRADAS_REAIS);
  ambiente.post(envio(1));
  embaralharColunas(ambiente.aba(), CABECALHO_REAL);
  for (let n = 2; n <= quantos; n++) ambiente.post(envio(n));
  geradorFalso(ambiente);
  return ambiente;
}

/** Abre a janela pelo menu e devolve os dados que ela recebeu. */
function abrirJanela(ambiente) {
  ambiente.global.abrirRelatorio();
  return JSON.parse(ambiente.telas.at(-1).modelo.dados);
}

// Objetos criados dentro do script (outro contexto do Node): compara pelo conteúdo.
const simples = (valor) => JSON.parse(JSON.stringify(valor));
const pendente = (ambiente) => JSON.parse(ambiente.propriedadesDocumento.RELATORIO_PENDENTE || "null");
const logradouros = (aba) => aba.dados.slice(1).map((linha) => linha[aba.dados[0].indexOf("Logradouro")]);
const valoresDe = (aba) => aba.getDataRange().getValues(); // como o Planilhas mostra (com a fórmula calculada)
const linhaDe = (aba, material) => valoresDe(aba).find((linha) => linha[0] === material);
const ehData = (valor) => Object.prototype.toString.call(valor) === "[object Date]";

function gerar(ambiente, nome) {
  const resposta = simples(ambiente.global.gerarRelatorio({ nome_arquivo: nome || NOME }));
  assert.equal(resposta.ok, true, resposta.erro);
  return resposta;
}

function fechar(ambiente) {
  const resposta = simples(ambiente.global.confirmarFechamento());
  assert.equal(resposta.ok, true, resposta.erro);
  return resposta;
}

/** Tudo o que a imitação guarda da aba, para conferir que nada mudou. */
function retrato(aba) {
  return JSON.stringify([aba.dados, aba.formulas, aba.notas, [...aba.ocultas], aba.protecoes.map((p) => [p.descricao, p.intervalo.coluna]), aba.maxColunas]);
}

// ---------- Menu e janela ----------

test("menu Relatório com o item Gerar relatório", () => {
  const ambiente = criarAmbiente();
  ambiente.global.onOpen();
  assert.deepEqual(simples(ambiente.menus), [{ nome: "Relatório", itens: [
    ["Gerar relatório", "abrirRelatorio"], ["Total de materiais usados", "abrirHistoricoMateriais"],
    ["Relatório diário de materiais", "abrirRelatorioDiario"],
  ] }]);
});

test("abrir a janela arruma a aba Entradas de hoje: nomes do app, colunas, fórmula, ocultas e proteções", () => {
  const ambiente = planilhaReal(51);
  const dados = abrirJanela(ambiente);
  const janela = ambiente.telas.at(-1);
  assert.deepEqual([janela.titulo, janela.largura, janela.altura], ["Relatório fotográfico", 640, 760]);

  const entradas = ambiente.entradas();
  const valores = valoresDe(entradas);
  assert.deepEqual(valores[0], CABECALHO_ENTRADAS);
  assert.deepEqual(valores.slice(1, 6), [
    [REATOR, "un", 104, 104, "", ""],
    ["Lâmpada vapor de sódio 70W", "un", 120, 120, "", ""],
    ["Conector Perfurante", "un", 100, 100, "", ""],
    [CABO, "m", 400, 400, "", ""],
    [RELE, "un", 240, 240, "", ""], // a histórica mostra a QUANTIDADE: o total recebido até hoje
  ]);
  assert.equal(valores.length, 1 + 17); // os outros 12 materiais do catálogo no fim, com a QUANTIDADE em branco
  assert.deepEqual(valores.at(-1), ["Armação secundária pesada com um estribo e isolador roldana", "un", "", "", "", ""]);
  assert.deepEqual(simples(entradas.formulas), { "2:4": '=ARRAYFORMULA(IF((A2:A="")+((C2:C="")*(F2:F="")),"",F2:F+C2:C-E2:E))' });
  assert.deepEqual([...entradas.ocultas], [5, 6]);
  assert.equal(entradas.notas["1:4"], "Total já recebido na obra. Muda sozinha quando você muda a QUANTIDADE.");
  assert.deepEqual(
    entradas.protecoes.map((p) => [p.descricao, p.soAviso, p.intervalo.linha, p.intervalo.coluna, p.intervalo.colunas, p.intervalo.getLastRow()]),
    [
      ["Calculada pelo relatório. Para corrigir, digite o valor certo: o script ajusta na próxima vez.", true, 2, 4, 1, 1000],
      ["Preenchida pelo relatório.", true, 1, 5, 2, 1000],
    ]
  );

  assert.equal(dados.lancamentos, "Lançamentos: 51, de 03/11/2026 a 22/11/2026.");
  assert.equal(dados.sugestao, NOME);
  assert.deepEqual(dados.saldo.map((linha) => [linha.material, linha.disponibilizado, linha.utilizado, linha.saldo, linha.negativo]), [
    [REATOR, "104", "10", "94", false],
    ["Lâmpada vapor de sódio 70W", "120", "0", "120", false],
    ["Conector Perfurante", "100", "0", "100", false],
    [CABO, "400", "42,5", "357,5", false],
    [RELE, "240", "51", "189", false],
    [LED, "0", "25", "−25", true],
  ]);
  assert.deepEqual(dados.avisos, ['Sem entrada na aba "Entradas": Lâmpada LED 58W. O saldo fica negativo.']);
  assert.deepEqual(dados.bloqueios, []);
  assert.equal(dados.podeGerar, true);
  assert.equal(ambiente.aba().getLastRow(), 52); // a aba "Lançamentos" não muda
  assert.equal(ambiente.antigos(), null);

  // Abrir de novo não grava nada na aba.
  const escritas = entradas.escritas;
  const antes = retrato(entradas);
  abrirJanela(ambiente);
  abrirJanela(ambiente);
  assert.equal(entradas.escritas, escritas);
  assert.equal(retrato(entradas), antes);
});

test("sem a aba Entradas, abrir a janela cria a aba com o catálogo; a aba \"entrada\" (outro jeito) também vale", () => {
  const ambiente = criarAmbiente();
  const dados = abrirJanela(ambiente);
  const entradas = ambiente.entradas();
  assert.deepEqual(entradas.dados[0], CABECALHO_ENTRADAS);
  assert.equal(entradas.getLastRow(), 18);
  assert.equal(entradas.congeladas, 1);
  assert.equal(dados.lancamentos, 'A aba "Lançamentos" não tem lançamentos. Não há o que colocar no relatório.');
  assert.equal(dados.podeGerar, false);
  assert.deepEqual(dados.saldo, []);

  const outra = criarAmbiente();
  outra.criarAba(" entrada ", [["Material", "Quantidade"], ["Fita isolante", 3]]);
  abrirJanela(outra);
  assert.equal(outra.entradas(), null); // não criou outra aba
  assert.deepEqual(outra.planilha.getSheetByName(" entrada ").dados[0].slice(0, 4), ["Material", "UNID.", "Quantidade", "QUANTIDADE HISTÓRICA"]);
});

test("aba Entradas com colunas fora de ordem e uma do escritório: as colunas mudam de lugar com o que há nelas", () => {
  const ambiente = criarAmbiente();
  const LUMINARIA = "Luminária LED 58W"; // material do catálogo: a UNID. vem dele
  const aba = ambiente.criarAba("Entradas", [["Obs", "QUANTIDADE", "MATERIAL"], ["chegou dia 10", 50, LUMINARIA]]);
  aba.notas["1:1"] = "coluna do escritório";
  aba.formatos["2:2"] = "#,##0";
  abrirJanela(ambiente);
  assert.deepEqual(aba.dados[0], ["MATERIAL", "UNID.", "QUANTIDADE", "QUANTIDADE HISTÓRICA", "Obs", "SALDO DO ÚLTIMO RELATÓRIO", "HISTÓRICA DO ÚLTIMO RELATÓRIO"]);
  assert.deepEqual(valoresDe(aba)[1], [LUMINARIA, "un", 50, 50, "chegou dia 10", "", ""]);
  assert.equal(aba.notas["1:5"], "coluna do escritório"); // a nota foi junto com a coluna
  assert.equal(aba.formatos["2:3"], "#,##0"); // e o formato da QUANTIDADE também
  assert.deepEqual([...aba.ocultas].sort(), [6, 7]);
  assert.equal(aba.formulas["2:4"], '=ARRAYFORMULA(IF((A2:A="")+((C2:C="")*(G2:G="")),"",G2:G+C2:C-F2:F))');
});

test("histórica digitada por cima (a fórmula dá #REF!): ao abrir a janela, ela vira o valor certo", () => {
  const ambiente = planilhaReal(2);
  abrirJanela(ambiente);
  const entradas = ambiente.entradas();
  entradas.dados[5][3] = 260; // o escritório corrigiu a histórica dos relés (linha 6)
  assert.equal(valoresDe(entradas)[1][3], "#REF!");
  abrirJanela(ambiente);
  assert.deepEqual(linhaDe(entradas, RELE), [RELE, "un", 240, 260, "", 20]);
  assert.equal(valoresDe(entradas)[1][3], 104); // a fórmula voltou a funcionar
});

// ---------- Gerar ----------

test("gerar: o pedido ao gerador, o relatório e o saldo na pasta Relatórios e o relatório pendente; nada muda nas abas", () => {
  const ambiente = planilhaReal(51);
  const ocorrenciaDoGerador = "Linha 4 (Rua 3, 3 — Centro): foto de antes não pôde ser usada: foto não encontrada no Google Drive.";
  geradorFalso(ambiente, { ocorrencias: [ocorrenciaDoGerador] });
  ambiente.aba().dados[8][CABECALHO_REAL.indexOf("Lâmpada (QTD)")] = ""; // linha 9 (lançamento 8): LED sem quantidade
  const resposta = gerar(ambiente);

  const { url, params } = ambiente.pedidosGerador.at(-1);
  assert.equal(url, "https://gerador.exemplo/gerar");
  assert.deepEqual([params.method, params.contentType, params.headers["X-Chave"], params.muteHttpExceptions], ["post", "application/json", "chave-de-teste", true]);
  assert.match(params.payload, /^[\x00-\x7f]*$/); // só ASCII: os acentos vão como ç
  const pedido = ambiente.pedidos.at(-1);
  assert.deepEqual(Object.keys(pedido), ["nome_arquivo", "cidade", "periodo", "servicos", "saldo"]);
  assert.equal(pedido.nome_arquivo, NOME);
  assert.equal(pedido.cidade, "Embu-Guaçu – SP");
  assert.deepEqual(pedido.periodo, { inicio: "03/11/2026", fim: "22/11/2026" });
  assert.equal(pedido.servicos.length, 51);
  assert.deepEqual(pedido.servicos.slice(0, 3).map((s) => [s.linha, s.data]), [[2, "03/11/2026"], [22, "03/11/2026"], [42, "03/11/2026"]]);
  const primeiro = pedido.servicos[0];
  const fotos = ambiente.pastaFotos.pastas[0].arquivos;
  assert.deepEqual(primeiro, {
    linha: 2, endereco: "Rua 1, 1 — Centro", data: "03/11/2026", fotos_antes: [fotos[0].id], fotos_depois: [fotos[1].id],
    materiais: [{ nome: RELE, quantidade: 1, unidade: "un" }],
  });
  assert.ok(!params.payload.includes("nota 1")); // sem as observações
  assert.deepEqual(pedido.servicos.find((s) => s.linha === 31).materiais, [
    { nome: LED, quantidade: 1, unidade: "un" },
    { nome: REATOR, quantidade: 1, unidade: "un" },
    { nome: CABO, quantidade: 2.5, unidade: "m" },
    { nome: RELE, quantidade: 1, unidade: "un" },
  ]);
  assert.deepEqual(pedido.saldo, [
    { material: REATOR, unidade: "un", disponibilizado: 104, utilizado: 10, saldo: 94 },
    { material: "Lâmpada vapor de sódio 70W", unidade: "un", disponibilizado: 120, utilizado: 0, saldo: 120 },
    { material: "Conector Perfurante", unidade: "un", disponibilizado: 100, utilizado: 0, saldo: 100 },
    { material: CABO, unidade: "m", disponibilizado: 400, utilizado: 42.5, saldo: 357.5 },
    { material: RELE, unidade: "un", disponibilizado: 240, utilizado: 51, saldo: 189 },
    { material: LED, unidade: "un", disponibilizado: 0, utilizado: 24, saldo: -24 },
  ]);

  // O relatório, o saldo (documento à parte) e as ocorrências numa pasta com o nome do relatório, dentro da
  // pasta "Relatórios", ao lado da planilha
  const relatorios = ambiente.relatorios();
  assert.equal(relatorios.arquivos.length, 0);
  const [pasta] = relatorios.pastas;
  assert.equal(pasta.nome, NOME);
  const [docx, saldoDocx, txt] = pasta.arquivos;
  const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  assert.deepEqual([docx.nome, docx.tipo], [`${NOME}.docx`, WORD]);
  assert.deepEqual(docx.bytes, DOCX_FALSO);
  assert.deepEqual([saldoDocx.nome, saldoDocx.tipo], [`${NOME} - saldo de materiais.docx`, WORD]);
  assert.deepEqual(saldoDocx.bytes, SALDO_FALSO);
  assert.equal(txt.nome, `${NOME} - ocorrências.txt`);
  assert.match(txt.bytes, /^﻿Relatório: Relatório fotográfico 03-11-2026 a 22-11-2026\.docx\nPlanilha: Lançamentos \(teste\)\nGerado em: \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}\n/);
  assert.ok(txt.bytes.includes(`- ${ocorrenciaDoGerador}\n- Linha 9 (Rua 8, 8 — Centro): Lâmpada LED 58W sem quantidade.\n`)); // na ordem das linhas

  // O que a janela mostra
  assert.equal(resposta.tela.titulo, `Relatório pronto: ${NOME}.docx (51 serviços, 52 páginas).`);
  assert.equal(resposta.tela.pasta, `Na pasta "${NOME}", dentro de "Relatórios": o relatório, o saldo de materiais e as ocorrências.`);
  assert.equal(resposta.baixar, `https://drive.google.com/uc?export=download&id=${docx.id}`);
  assert.equal(resposta.baixarSaldo, `https://drive.google.com/uc?export=download&id=${saldoDocx.id}`);
  assert.equal(resposta.abrirPasta, pasta.getUrl());
  assert.equal(resposta.tela.ocorrencias.length, 2);
  assert.match(resposta.tela.fechar, /^Ao fechar o relatório, os 51 lançamentos vão para a planilha "Lançamentos Antigos"/);

  // O relatório fica pendente, à espera do "Fechar o relatório"; nada mudou nas abas.
  const guardado = pendente(ambiente);
  assert.deepEqual(Object.keys(guardado), ["ate_linha", "hash_linhas", "hash_entradas", "nome", "pasta_id", "docx_id", "saldo_id", "quantidade", "gerado_em"]);
  assert.equal(guardado.pasta_id, pasta.id);
  assert.deepEqual([guardado.ate_linha, guardado.nome, guardado.docx_id, guardado.saldo_id, guardado.quantidade], [52, NOME, docx.id, saldoDocx.id, 51]);
  assert.ok(Date.now() - guardado.gerado_em < 5000);
  assert.equal(ambiente.aba().getLastRow(), 52);
  assert.equal(ambiente.antigos(), null);
  assert.equal(linhaDe(ambiente.entradas(), RELE)[2], 240);
});

test("gerar: nome repetido não substitui o relatório anterior; o pendente é o do último", () => {
  const ambiente = planilhaReal(3);
  gerar(ambiente, "RF Embu");
  const segunda = gerar(ambiente, " RF Embu.docx ");
  assert.equal(segunda.tela.titulo, "Relatório pronto: RF Embu (2).docx (3 serviços, 4 páginas).");
  const pastas = ambiente.relatorios().pastas;
  assert.deepEqual(pastas.map((p) => [p.nome, p.arquivos.map((a) => a.nome)]), [
    ["RF Embu", ["RF Embu.docx", "RF Embu - saldo de materiais.docx"]],
    ["RF Embu (2)", ["RF Embu (2).docx", "RF Embu (2) - saldo de materiais.docx"]],
  ]);
  assert.equal(pendente(ambiente).nome, "RF Embu (2)");
  assert.equal(pendente(ambiente).pasta_id, pastas[1].id);
  assert.equal(pendente(ambiente).docx_id, pastas[1].arquivos[0].id);
  assert.equal(pendente(ambiente).saldo_id, pastas[1].arquivos[1].id);
});

test("gerar: antes de chamar o gerador, confere o nome, a configuração, a aba Lançamentos e a aba Entradas", () => {
  const ambiente = planilhaReal(2);
  assert.deepEqual(simples(ambiente.global.gerarRelatorio({ nome_arquivo: "  " })), { ok: false, erro: "Digite o nome do arquivo.", campo: "nome_arquivo" });

  ambiente.propriedades.URL_GERADOR = "http://gerador.exemplo/"; // sem https
  ambiente.propriedades.CHAVE_GERADOR = "";
  assert.match(ambiente.global.gerarRelatorio({ nome_arquivo: NOME }).erro, /falta preencher URL_GERADOR e CHAVE_GERADOR nas Propriedades do script/);
  assert.match(abrirJanela(ambiente).faltaConfigurar, /^O gerador ainda não foi configurado/);
  ambiente.propriedades.URL_GERADOR = "https://gerador.exemplo/";
  ambiente.propriedades.CHAVE_GERADOR = "chave-de-teste";

  ambiente.entradas().dados[3][2] = "cem"; // linha 4: QUANTIDADE que não é número
  ambiente.entradas().dados.push(["CONECTOR (UNIDADE)", "un", 5]); // linha 19: repetido pelo apelido
  const bloqueado = simples(ambiente.global.gerarRelatorio({ nome_arquivo: NOME }));
  assert.equal(
    bloqueado.erro,
    'Corrija a aba "Entradas" e gere de novo. Material repetido na aba "Entradas": Conector Perfurante (linhas 4 e 19). Deixe uma linha só. ' +
      'Na aba "Entradas", linha 4: a QUANTIDADE "cem" não é um número.'
  );
  const dados = abrirJanela(ambiente);
  assert.equal(dados.bloqueios.length, 2);
  assert.equal(dados.podeGerar, false);

  const vazia = criarAmbiente();
  vazia.criarAba("Lançamentos", [L.CABECALHO]);
  assert.equal(vazia.global.gerarRelatorio({ nome_arquivo: NOME }).erro, 'A aba "Lançamentos" não tem lançamentos. Não há o que colocar no relatório.');

  for (const outro of [ambiente, vazia]) assert.equal(outro.pedidosGerador.filter((p) => p.params && p.params.method).length, 0);
  assert.equal(ambiente.relatorios(), null);
});

test("gerar: código errado, gerador fora do ar, erro com mensagem ou resposta inválida: nada é salvo", () => {
  const casos = [
    [() => ({ status: 403, texto: '{"ok": false, "erro": "Acesso negado."}' }), "O código secreto do gerador não confere. Confira CHAVE_GERADOR nas Propriedades do script."],
    [() => { throw new Error("Tempo limite excedido"); }, /^O gerador não respondeu/],
    [() => ({ status: 502, texto: "Bad Gateway" }), /^O gerador não respondeu/],
    [() => ({ status: 400, texto: '{"ok": false, "erro": "Pedido inválido: \\"periodo\\" deve ser um objeto."}' }), 'Pedido inválido: "periodo" deve ser um objeto.'],
    [() => ({ status: 422, texto: '{"ok": false, "erro": "O relatório ficou grande demais (40,2 MB). Avise quem mantém o programa."}' }), /grande demais/],
    [() => ({ status: 200, texto: '{"ok": true, "docx_base64": "", "saldo_docx_base64": "", "paginas": 3, "servicos": 2, "ocorrencias": []}' }), /^O gerador não respondeu/],
  ];
  for (const [responder, mensagem] of casos) {
    const ambiente = planilhaReal(2);
    ambiente.gerador = responder;
    const resposta = simples(ambiente.global.gerarRelatorio({ nome_arquivo: NOME }));
    assert.equal(resposta.ok, false);
    if (typeof mensagem === "string") assert.equal(resposta.erro, mensagem);
    else assert.match(resposta.erro, mensagem);
    assert.equal(ambiente.relatorios(), null);
    assert.equal(pendente(ambiente), null);
  }
});

// ---------- Fechar ----------

test("fechar: as linhas vão para Lançamentos Antigos com a coluna Relatório e a aba Entradas recebe o saldo", () => {
  const ambiente = planilhaReal(51);
  // Dois lançamentos chegam durante a geração: ficam para o próximo relatório.
  geradorFalso(ambiente, { durante: () => [52, 53].forEach((n) => ambiente.post(envio(n))) });
  abrirJanela(ambiente);
  const entradas = ambiente.entradas();
  const historicas = valoresDe(entradas).slice(1).map((linha) => linha[3]);
  gerar(ambiente);
  assert.equal(ambiente.aba().getLastRow(), 54);
  const { conclusao } = fechar(ambiente);

  // Planilha "Lançamentos Antigos" criada na mesma pasta, com as colunas da aba e mais "Relatório"
  const antigos = ambiente.antigos();
  assert.ok(antigos, "criou a planilha ao lado da principal");
  assert.equal(ambiente.raiz.arquivos.length, 0); // saiu da raiz do Drive
  assert.equal(antigos.getSpreadsheetTimeZone(), "America/Sao_Paulo");
  const arquivo = antigos.getSheetByName("Lançamentos");
  assert.deepEqual(antigos.getSheets().map((a) => a.nome), ["Lançamentos"]);
  assert.deepEqual(arquivo.dados[0], CABECALHO_REAL.concat(["Relatório"]));
  assert.equal(arquivo.congeladas, 1);
  assert.deepEqual(logradouros(arquivo), Array.from({ length: 51 }, (_, i) => `Rua ${i + 1}`)); // na ordem da aba
  assert.ok(arquivo.dados.slice(1).every((linha) => linha[24] === `${NOME}.docx`));
  const coluna = (titulo) => CABECALHO_REAL.indexOf(titulo);
  assert.equal(arquivo.dados[1][coluna("Nº")], "1");
  assert.equal(arquivo.formatos[`2:${coluna("Nº") + 1}`], "@"); // continua texto
  assert.ok(ehData(arquivo.dados[1][coluna("Data")]));
  assert.equal(arquivo.dados[1][coluna("Observações")], "nota 1"); // a planilha antiga guarda tudo
  assert.equal(arquivo.dados[1][coluna("ID")], uuid(1));

  // Na aba, só os que chegaram depois
  assert.deepEqual(logradouros(ambiente.aba()), ["Rua 52", "Rua 53"]);
  assert.deepEqual(conclusao, {
    planilha: "Lançamentos Antigos",
    url: antigos.getUrl(),
    de: 2,
    ate: 52,
    texto: 'Pronto. Os 51 lançamentos foram para a planilha "Lançamentos Antigos" (linhas 2 a 52). Na aba "Entradas", a QUANTIDADE agora é o saldo.',
  });

  // Aba "Entradas": QUANTIDADE = saldo; a QUANTIDADE HISTÓRICA não muda com o uso
  assert.deepEqual(valoresDe(entradas).slice(1, 6), [
    [REATOR, "un", 94, 104, 94, 104],
    ["Lâmpada vapor de sódio 70W", "un", 120, 120, 120, 120],
    ["Conector Perfurante", "un", 100, 100, 100, 100],
    [CABO, "m", 357.5, 400, 357.5, 400],
    [RELE, "un", 189, 240, 189, 240],
  ]);
  assert.deepEqual(linhaDe(entradas, LED), [LED, "un", -25, 0, -25, 0]);
  assert.deepEqual(linhaDe(entradas, "Fita isolante"), ["Fita isolante", "rl", "", "", "", ""]); // fora do saldo: não muda
  assert.deepEqual(valoresDe(entradas).slice(1).map((linha) => linha[3]).filter((h, i) => h !== historicas[i]), [0]); // só a do LED (era vazia)

  // Propriedades: o recebimento passa a olhar "Lançamentos Antigos"; o nome fica para a próxima sugestão.
  assert.equal(ambiente.propriedades.PLANILHA_ANTIGOS_ID, antigos.getId());
  assert.ok(Date.now() - Number(ambiente.propriedades.ULTIMO_FECHAMENTO) < 5000);
  assert.equal(JSON.parse(ambiente.propriedadesDocumento.ULTIMO_RELATORIO).nome, NOME);
  assert.equal(pendente(ambiente), null);
  assert.deepEqual(simples(ambiente.global.confirmarFechamento()), { ok: false, erro: "Gere o relatório de novo.", gerarDeNovo: true }); // não fecha duas vezes

  // A próxima janela sugere o nome com as datas dos lançamentos que ficaram e não mexe na aba "Entradas".
  const escritas = entradas.escritas;
  const dados = abrirJanela(ambiente);
  assert.equal(dados.sugestao, "Relatório fotográfico 14-11-2026 a 15-11-2026");
  assert.equal(dados.lancamentos, "Lançamentos: 2, de 14/11/2026 a 15/11/2026.");
  assert.equal(entradas.escritas, escritas);
  assert.deepEqual(dados.saldo.find((linha) => linha.material === RELE), { material: RELE, unidade: "un", disponibilizado: "189", utilizado: "2", saldo: "187", negativo: false });
});

test("fechamentos seguintes acrescentam no fim da mesma planilha; uma que já existia é usada pelo título", () => {
  const ambiente = planilhaReal(3);
  // Criada antes à mão, com outra ordem de colunas e outra aba na frente.
  const antiga = ambiente.global.SpreadsheetApp.create("Lançamentos Antigos");
  ambiente.global.DriveApp.getFileById(antiga.getId()).moveTo(ambiente.pastaPlanilha);
  antiga.getSheets()[0].setName("Resumo").dados.push(["nota"]);
  const aba = antiga.insertSheet("Lançamentos");
  aba.dados.push(["ID", "Logradouro", "Relatório"], ["antigo", "Rua 0", "RFM 1.pdf"]);

  gerar(ambiente, "RF 1");
  fechar(ambiente);
  ambiente.post(envio(7));
  gerar(ambiente, "RF 2");
  const { conclusao } = fechar(ambiente);
  assert.equal(ambiente.antigos(), antiga);
  assert.deepEqual(aba.dados[0].slice(0, 4), ["ID", "Logradouro", "Relatório", "Carimbo de data/hora"]);
  assert.equal(aba.dados[0].length, 3 + 22); // as outras colunas da aba entram no fim
  assert.deepEqual(aba.dados.map((linha) => linha[1]), ["Logradouro", "Rua 0", "Rua 1", "Rua 2", "Rua 3", "Rua 7"]);
  assert.deepEqual(aba.dados.map((linha) => linha[2]), ["Relatório", "RFM 1.pdf", "RF 1.docx", "RF 1.docx", "RF 1.docx", "RF 2.docx"]);
  assert.deepEqual([conclusao.de, conclusao.ate], [6, 6]);
  assert.match(conclusao.texto, /^Pronto\. O lançamento foi para a planilha "Lançamentos Antigos" \(linha 6\)\./);
  assert.deepEqual(antiga.getSheetByName("Resumo").dados, [["nota"]]);
  assert.equal(ambiente.aba().getLastRow(), 1);
  assert.equal(linhaDe(ambiente.entradas(), RELE)[2], 236); // 240 − 3 − 1
  assert.equal(linhaDe(ambiente.entradas(), RELE)[3], 240);
});

test("planilha Lançamentos Antigos apagada depois do fechamento: o próximo cria outra", () => {
  const ambiente = planilhaReal(2);
  gerar(ambiente);
  fechar(ambiente);
  const primeira = ambiente.antigos();
  primeira.arquivo.setTrashed(true);
  ambiente.post(envio(5));
  gerar(ambiente, "RF 2");
  fechar(ambiente);
  assert.notEqual(ambiente.antigos(), primeira);
  assert.equal(ambiente.propriedades.PLANILHA_ANTIGOS_ID, ambiente.antigos().getId());
  assert.deepEqual(logradouros(ambiente.antigos().getSheetByName("Lançamentos")), ["Rua 5"]);
});

test("planilha mudou entre gerar e fechar (linha editada, apagada ou inserida, cabeçalho): recusa e não mexe em nada", () => {
  const mudancas = [
    (aba) => (aba.dados[2][1] = "Rua 2 corrigida"),
    (aba) => aba.dados.splice(2, 1),
    (aba) => aba.dados.splice(1, 0, aba.dados[3].slice()),
    (aba) => (aba.dados[0][1] = "Rua"),
  ];
  for (const mudar of mudancas) {
    const ambiente = planilhaReal(4);
    gerar(ambiente);
    mudar(ambiente.aba());
    const antes = [retrato(ambiente.aba()), retrato(ambiente.entradas())];
    assert.deepEqual(simples(ambiente.global.confirmarFechamento()), {
      ok: false, erro: "A planilha mudou desde que o relatório foi gerado. Gere de novo.", gerarDeNovo: true,
    });
    assert.deepEqual([retrato(ambiente.aba()), retrato(ambiente.entradas())], antes);
    assert.equal(ambiente.antigos(), null);
    assert.ok(pendente(ambiente)); // dá para gerar de novo
  }
});

test("aba Entradas mudou entre gerar e fechar: QUANTIDADE ou material recusa; UNID. ou coluna do escritório, não", () => {
  for (const [mudar, recusa] of [
    [(linhas) => (linhas[5][2] = 250), true], // chegaram mais relés
    [(linhas) => (linhas[1][0] = "Outro reator"), true],
    [(linhas) => linhas.push(["Poste de concreto", "un", 3]), true],
    [(linhas) => (linhas[5][1] = "pç"), false],
    [(linhas) => (linhas[5][3] = 500), false], // histórica digitada: ajusta na próxima vez que abrir a janela
  ]) {
    const ambiente = planilhaReal(3);
    gerar(ambiente);
    mudar(ambiente.entradas().dados);
    const resposta = simples(ambiente.global.confirmarFechamento());
    assert.equal(resposta.ok, !recusa, resposta.erro);
    if (recusa) {
      assert.equal(resposta.erro, "A planilha mudou desde que o relatório foi gerado. Gere de novo.");
      assert.equal(ambiente.aba().getLastRow(), 4);
    }
  }
});

test("fechar com um envio do celular sendo gravado: nada muda", () => {
  const ambiente = planilhaReal(2);
  gerar(ambiente);
  ambiente.travaLivre = false;
  assert.deepEqual(simples(ambiente.global.confirmarFechamento()), {
    ok: false, erro: "Um envio do celular está sendo gravado agora. Nada foi alterado. Tente de novo em um minuto.",
  });
  assert.equal(ambiente.aba().getLastRow(), 3);
  assert.equal(ambiente.antigos(), null);
  ambiente.travaLivre = true;
  fechar(ambiente); // depois, fecha normalmente
});

test("Agora não: o relatório fica salvo e nada muda; depois de 24 horas, pede para gerar de novo", () => {
  const ambiente = planilhaReal(2);
  gerar(ambiente);
  assert.equal(ambiente.relatorios().pastas[0].arquivos.length, 2); // o relatório e o saldo; sem ocorrências, sem o .txt
  assert.equal(ambiente.aba().getLastRow(), 3);
  const guardado = pendente(ambiente);
  guardado.gerado_em -= 25 * 60 * 60 * 1000;
  ambiente.propriedadesDocumento.RELATORIO_PENDENTE = JSON.stringify(guardado);
  assert.deepEqual(simples(ambiente.global.confirmarFechamento()), { ok: false, erro: "Gere o relatório de novo.", gerarDeNovo: true });
  assert.equal(ambiente.aba().getLastRow(), 3);
});

// ---------- Desfazer no meio do fechamento ----------

/** Confere que nada mudou: a aba "Lançamentos", a aba "Entradas" e a planilha antiga (só o cabeçalho). */
function confereNadaMudou(ambiente, antes) {
  assert.equal(retrato(ambiente.aba()), antes.lancamentos);
  assert.deepEqual(valoresDe(ambiente.entradas()), antes.entradas);
  const antigos = ambiente.antigos();
  if (antigos) assert.equal(antigos.getSheetByName("Lançamentos").getLastRow(), 1);
  assert.ok(pendente(ambiente));
}

function prontoParaFechar(quantos) {
  const ambiente = planilhaReal(quantos);
  gerar(ambiente);
  return { ambiente, antes: { lancamentos: retrato(ambiente.aba()), entradas: valoresDe(ambiente.entradas()) } };
}

test("se apagar as linhas da aba falhar: a aba Entradas volta ao que era e as cópias saem; o segundo clique fecha", () => {
  const { ambiente, antes } = prontoParaFechar(3);
  ambiente.aba().falharAoApagar = "Serviço indisponível";
  assert.deepEqual(simples(ambiente.global.confirmarFechamento()), {
    ok: false, erro: "Não foi possível fechar o relatório: Serviço indisponível. Nada foi apagado.",
  });
  confereNadaMudou(ambiente, antes);
  delete ambiente.aba().falharAoApagar;
  fechar(ambiente);
  assert.equal(ambiente.aba().getLastRow(), 1);
  assert.equal(ambiente.antigos().getSheetByName("Lançamentos").getLastRow(), 4);
  assert.equal(linhaDe(ambiente.entradas(), RELE)[2], 237); // atualizada uma vez só
});

test("se gravar na aba Entradas falhar no meio: o que já foi gravado volta e as cópias saem", () => {
  const { ambiente, antes } = prontoParaFechar(3);
  let gravadas = 0;
  ambiente.entradas().falharAoGravar = () => (++gravadas === 5 ? "Serviço indisponível" : "");
  const resposta = simples(ambiente.global.confirmarFechamento());
  assert.equal(resposta.erro, "Não foi possível fechar o relatório: Serviço indisponível. Nada foi apagado.");
  confereNadaMudou(ambiente, antes);
});

test("se o Planilhas só acusar a falha no flush depois de copiar: a cópia também é desfeita", () => {
  const { ambiente, antes } = prontoParaFechar(3);
  let falhas = 1;
  ambiente.falharNoFlush = () => (ambiente.antigos() && ambiente.antigos().getSheetByName("Lançamentos").getLastRow() > 1 && falhas-- > 0 ? "Serviço indisponível" : "");
  assert.match(simples(ambiente.global.confirmarFechamento()).erro, /Nada foi apagado\.$/);
  confereNadaMudou(ambiente, antes);
  fechar(ambiente);
});

test("se o erro vier depois que as linhas saíram da aba: o relatório fica fechado (não desfaz)", () => {
  const ambiente = planilhaReal(3);
  gerar(ambiente);
  ambiente.falharNoFlush = () => (ambiente.aba().getLastRow() === 1 ? "Serviço indisponível" : "");
  const resposta = fechar(ambiente);
  assert.equal(resposta.conclusao.de, 2);
  delete ambiente.falharNoFlush;
  assert.equal(ambiente.aba().getLastRow(), 1);
  assert.equal(ambiente.antigos().getSheetByName("Lançamentos").getLastRow(), 4);
  assert.equal(linhaDe(ambiente.entradas(), RELE)[2], 237);
  assert.equal(pendente(ambiente), null);
  assert.ok(ambiente.erros.some((erro) => /Relatório fechado, mas o Planilhas acusou um erro no fim/.test(erro)));
});

test("fechar esvazia a aba mesmo sem linhas livres abaixo", () => {
  const ambiente = planilhaReal(3);
  ambiente.aba().maxLinhas = 4; // nenhuma linha vazia sobrando
  gerar(ambiente);
  fechar(ambiente);
  assert.equal(ambiente.aba().getLastRow(), 1);
  assert.equal(ambiente.aba().getMaxRows(), 2);
});

// ---------- Material novo e configuração ----------

test("material novo em Logica.gs: entra na aba Entradas e no relatório sem mudar o resto do código", () => {
  const extra = '{ chave: "poste_qtd", coluna: "Poste de concreto (QTD)", nome: "a quantidade de postes", tipo: "numero" }';
  const ambiente = criarAmbiente({ campoExtra: extra });
  ambiente.criarAba("Entradas", ENTRADAS_REAIS);
  ambiente.post(envio(1, { poste_qtd: "2" }));
  geradorFalso(ambiente);
  const dados = abrirJanela(ambiente);
  assert.deepEqual(linhaDe(ambiente.entradas(), "Poste de concreto"), ["Poste de concreto", "un", "", "", "", ""]);
  assert.deepEqual(dados.saldo.at(-1), { material: "Poste de concreto", unidade: "un", disponibilizado: "0", utilizado: "2", saldo: "−2", negativo: true });
  gerar(ambiente);
  assert.deepEqual(ambiente.pedidos.at(-1).servicos[0].materiais.at(-1), { nome: "Poste de concreto", quantidade: 2, unidade: "un" });
});

test("testarGerador confere o endereço do gerador", () => {
  const ambiente = criarAmbiente();
  const registro = [];
  ambiente.global.console.log = (texto) => registro.push(texto);
  ambiente.global.testarGerador();
  assert.deepEqual(registro, ["Tudo certo. Gerador respondendo."]);
  assert.deepEqual(ambiente.pedidosGerador.map((p) => p.url), ["https://gerador.exemplo/"]);
  ambiente.gerador = () => ({ status: 200, texto: '{"ok": true, "servico": "relatorio"}' }); // o de Quissamã
  assert.throws(() => ambiente.global.testarGerador(), /não é o do gerador de Embu \(respondeu 200\)/);
  ambiente.gerador = () => { throw new Error("DNS"); };
  assert.throws(() => ambiente.global.testarGerador(), /não respondeu: DNS\./);
  ambiente.propriedades.CHAVE_GERADOR = "";
  assert.throws(() => ambiente.global.testarGerador(), /falta preencher CHAVE_GERADOR/);
});

test("janela não abre a planilha: mostra o erro em vez de travar", () => {
  const ambiente = planilhaReal(1);
  ambiente.entradas().falharAoGravar = "Sem permissão para editar"; // a aba precisa ser arrumada e não dá
  const dados = abrirJanela(ambiente);
  assert.deepEqual(dados, { erroAoAbrir: "Não foi possível ler a planilha: Sem permissão para editar. Feche a janela e tente de novo." });
});
