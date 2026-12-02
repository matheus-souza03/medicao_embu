// Testes da lógica pura do relatório (Relatorio.gs): node --test apps_script/tests/
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Relatorio.gs usa CAMPOS, limparTexto etc. de Logica.gs. No Apps Script, todos os .gs dividem o mesmo
// escopo; aqui, Logica.gs roda no escopo global do Node antes do require de Relatorio.gs.
process.env.TZ = "America/Sao_Paulo";
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "..", "Logica.gs"), "utf8"), { filename: "Logica.gs" });
const R = require("../Relatorio.gs");
const L = require("../Logica.gs");

const CABECALHO_ENTRADAS = ["MATERIAL", "UNID.", "QUANTIDADE", "QUANTIDADE HISTÓRICA", "SALDO DO ÚLTIMO RELATÓRIO", "HISTÓRICA DO ÚLTIMO RELATÓRIO"];
const FORMULA = '=ARRAYFORMULA(IF((A2:A="")+((C2:C="")*(F2:F="")),"",F2:F+C2:C-E2:E))';

// A aba "Entradas" de verdade em 23/11/2026.
const ENTRADAS_REAIS = {
  cabecalho: ["MATERIAL", "QUANTIDADE", "QUANTIDADE HISTÓRICA"],
  linhas: [
    ["REATOR DE 70W (UNIDADE)", 104, ""],
    ["LAMPADA DE 70W (UNIDADE)", 120, ""],
    ["CONECTOR (UNIDADE)", 100, ""],
    ["CABO PP 2.5 (METROS)", 400, ""],
    ["RELÉ (UNIDADE)", 240, ""],
  ],
};

// Os materiais do catálogo que ainda não estão na aba real, na ordem de CAMPOS.
const OUTROS_DO_CATALOGO = [
  ["Lâmpada vapor de sódio 150W", "un"],
  ["Lâmpada vapor de sódio 250W", "un"],
  ["Lâmpada vapor metálico 250W/220V", "un"],
  ["Reator para lâmpada vapor metálico 250W", "un"],
  ["Reator para lâmpada vapor de sódio 150W/220V", "un"],
  ["Reator para lâmpada vapor de sódio 250W/220V", "un"],
  ["Cabo de alumínio isolado 25 mm² – duplex", "m"],
  ["Luminária LED 58W", "un"],
  ["Fita isolante", "rl"],
  ["Chave magnética de comando em grupo 2 x 100A", "un"],
  ["Base para relé fotocélula", "un"],
  ["Armação secundária pesada com um estribo e isolador roldana", "un"],
];

const RELE = "Relé fotoelétrico com capacidade de 1000W";
const vazio = (v) => v === "" || v === null || v === undefined;
const numero = (v) => (vazio(v) ? 0 : Number(v));

/** A aba como o Planilhas mostra depois de gravar a arrumação: a fórmula da linha 2 calcula a histórica. */
function comoNaPlanilha(tabela) {
  const c = R.colunasEntradas(tabela.cabecalho).indices;
  const linhas = tabela.linhas.map((linha) => {
    const nova = linha.slice();
    nova[c.historica] =
      vazio(linha[c.material]) || (vazio(linha[c.quantidade]) && vazio(linha[c.historica_ultimo]))
        ? ""
        : numero(linha[c.historica_ultimo]) + numero(linha[c.quantidade]) - numero(linha[c.saldo_ultimo]);
    return nova;
  });
  return { cabecalho: tabela.cabecalho, linhas: linhas, formulas: linhas.map((_, k) => (k === 0 ? R.formulaHistorica(R.colunasEntradas(tabela.cabecalho).indices) : "")) };
}

/** Arruma e devolve a aba como fica na planilha (com a fórmula calculada). */
function arrumarComoNaPlanilha(tabela) {
  const arrumada = R.arrumarEntradas(tabela.cabecalho, tabela.linhas, tabela.formulas || []);
  return comoNaPlanilha({ cabecalho: arrumada.cabecalho, linhas: arrumada.linhas });
}

const linhaDoMaterial = (aba, nome) => aba.linhas.find((linha) => linha[0] === nome);
const historicaDe = (aba, nome) => linhaDoMaterial(aba, nome)[3];

/** Grava as mudanças do fechamento (mudancasNasEntradas) na tabela, como o Menu.gs faz na planilha. */
function aplicar(aba, escritas) {
  const linhas = aba.linhas.map((linha) => linha.slice());
  escritas.forEach(({ linha, coluna, valor }) => {
    while (linhas.length < linha - 1) linhas.push(aba.cabecalho.map(() => ""));
    linhas[linha - 2][coluna - 1] = valor;
  });
  return comoNaPlanilha({ cabecalho: aba.cabecalho, linhas: linhas });
}

const servico = (linha, materiais) => ({ linha, endereco: `Rua ${linha}, 1`, data: "18/11/2026", fotos_antes: [], fotos_depois: [], materiais });
const usou = (nome, quantidade, unidade) => ({ nome, quantidade, unidade: unidade || "un" });

// ---------- Materiais ----------

test("catálogo de materiais: a ordem de CAMPOS, os tipos na ordem das opções e a unidade", () => {
  const catalogo = R.catalogoDeMateriais();
  assert.deepEqual(catalogo.map((item) => item.nome).slice(0, 5), [
    "Lâmpada vapor de sódio 70W", "Lâmpada vapor de sódio 150W", "Lâmpada vapor de sódio 250W",
    "Lâmpada vapor metálico 250W/220V", "Reator para lâmpada vapor metálico 250W",
  ]);
  assert.deepEqual(catalogo.slice(-6).map((item) => [item.nome, item.unidade]), [
    ["Conector Perfurante", "un"],
    ["Fita isolante", "rl"],
    ["Chave magnética de comando em grupo 2 x 100A", "un"],
    ["Base para relé fotocélula", "un"],
    [RELE, "un"],
    ["Armação secundária pesada com um estribo e isolador roldana", "un"],
  ]);
  assert.equal(catalogo.length, 17);
  assert.ok(catalogo.some((item) => item.nome === "Reator para lâmpada vapor de sódio 70W/220V")); // não é mais 75W
  assert.deepEqual(catalogo.filter((item) => item.unidade === "m").map((item) => item.nome), [
    "Cabo de cobre PP 2 x 2,5 mm²", "Cabo de alumínio isolado 25 mm² – duplex",
  ]);
});

test("catálogo sai de CAMPOS: um material novo entra sozinho, com ou sem tipos", () => {
  const campos = L.CAMPOS.concat([
    { chave: "poste", coluna: "Poste", nome: "o poste", opcoes: [{ valor: "Poste de concreto 9m", texto: "Concreto 9m" }, "Poste de aço"] },
    { chave: "poste_qtd", coluna: "Poste (QTD)", nome: "a quantidade de postes", tipo: "numero", material: "poste" },
    { chave: "parafuso_qtd", coluna: "Parafuso de 16 mm (pacote)", nome: "os pacotes de parafuso", tipo: "numero", unidade: "pct" },
  ]);
  assert.deepEqual(R.catalogoDeMateriais(campos).slice(-3), [
    { nome: "Poste de concreto 9m", unidade: "un" },
    { nome: "Poste de aço", unidade: "un" },
    { nome: "Parafuso de 16 mm", unidade: "pct" },
  ]);
});

test("nome do material: sem o parêntese do fim e comparado sem maiúsculas, espaços e traços", () => {
  assert.equal(R.nomeSemParentese("Conector Perfurante (QTD)"), "Conector Perfurante");
  assert.equal(R.nomeSemParentese("Fita isolante (quantidade)"), "Fita isolante");
  assert.equal(R.nomeSemParentese(RELE + " (QTD)"), RELE);
  assert.equal(R.nomeSemParentese("Cabo (metros)"), "Cabo");
  assert.equal(R.normalizarMaterial("  Cabo de alumínio isolado 25 mm² — DUPLEX "), "cabo de alumínio isolado 25 mm² - duplex");
  assert.equal(R.normalizarMaterial("Cabo de alumínio isolado 25 mm² – duplex"), R.normalizarMaterial("cabo de alumínio  isolado 25 mm² ‐ duplex"));
  assert.equal(R.normalizarMaterial("Rele\u0301"), R.normalizarMaterial("Relé")); // acento separado (NFD) ou junto
  assert.equal(R.normalizarMaterial(null), "");
});

test("apelidos: os nomes antigos da aba Entradas e o reator de 75W viram o nome do app", () => {
  const trocas = [
    ["REATOR DE 70W (UNIDADE)", "Reator para lâmpada vapor de sódio 70W/220V"],
    ["LAMPADA DE 70W (UNIDADE)", "Lâmpada vapor de sódio 70W"],
    ["CONECTOR (UNIDADE)", "Conector Perfurante"],
    ["CABO PP 2.5 (METROS)", "Cabo de cobre PP 2 x 2,5 mm²"],
    ["RELÉ (UNIDADE)", RELE],
    ["Reator para lâmpada vapor de sódio 75W/220V", "Reator para lâmpada vapor de sódio 70W/220V"],
    [" relé  (unidade) ", RELE], // maiúsculas e espaços não importam
  ];
  trocas.forEach(([antigo, novo]) => assert.equal(R.nomeDoMaterial(antigo), novo, antigo));
  assert.equal(R.nomeDoMaterial("  Lâmpada  LED 58W "), "Lâmpada LED 58W"); // sem apelido: só limpa os espaços
  assert.equal(R.APELIDOS_DE_MATERIAIS.length, 6);
});

// ---------- Aba "Entradas" ----------

test("arrumar a aba Entradas de hoje: nomes do app, UNID., colunas novas e os outros materiais no fim", () => {
  const arrumada = R.arrumarEntradas(ENTRADAS_REAIS.cabecalho, ENTRADAS_REAIS.linhas, ["", "", "", "", ""]);
  assert.equal(arrumada.mudou, true);
  assert.equal(arrumada.mudouEstrutura, true);
  assert.deepEqual(arrumada.cabecalho, CABECALHO_ENTRADAS);
  assert.deepEqual(arrumada.origem, [0, -1, 1, 2, -1, -1]); // MATERIAL, UNID. (nova), QUANTIDADE, HISTÓRICA e as duas ocultas (novas)
  assert.deepEqual(arrumada.linhas, [
    ["Reator para lâmpada vapor de sódio 70W/220V", "un", 104, "", "", ""],
    ["Lâmpada vapor de sódio 70W", "un", 120, "", "", ""],
    ["Conector Perfurante", "un", 100, "", "", ""],
    ["Cabo de cobre PP 2 x 2,5 mm²", "m", 400, "", "", ""],
    [RELE, "un", 240, "", "", ""],
  ].concat(OUTROS_DO_CATALOGO.map(([nome, unidade]) => [nome, unidade, "", "", "", ""])));
  assert.equal(arrumada.formula, FORMULA); // a mesma da especificação
  assert.equal(arrumada.gravarFormula, true);
  assert.deepEqual(arrumada.colunasMudadas, [0, 1]); // MATERIAL e UNID.; a QUANTIDADE fica como estava
  assert.deepEqual(arrumada.limparHistorica, []);
  assert.deepEqual(arrumada.avisos, []);

  // Na planilha, a histórica passa a mostrar a QUANTIDADE (o total recebido até hoje).
  const naPlanilha = comoNaPlanilha(arrumada);
  assert.deepEqual(naPlanilha.linhas.map((linha) => linha[3]), [104, 120, 100, 400, 240].concat(new Array(12).fill("")));
});

test("arrumar de novo não muda nada (abrir a janela outra vez não mexe na aba)", () => {
  const primeira = arrumarComoNaPlanilha(ENTRADAS_REAIS);
  const segunda = R.arrumarEntradas(primeira.cabecalho, primeira.linhas, primeira.formulas);
  assert.equal(segunda.mudou, false);
  assert.deepEqual(segunda.colunasMudadas, []);
  assert.equal(segunda.gravarFormula, false);
  // Mesmo com linhas vazias sobrando embaixo (o Planilhas pode devolver a aba até a linha 1000).
  const comSobra = primeira.linhas.concat([["", "", "", "", "", ""], ["", "", "", "", "", ""]]);
  assert.equal(R.arrumarEntradas(primeira.cabecalho, comSobra, primeira.formulas.concat(["", ""])).mudou, false);
});

test("arrumar: colunas fora de ordem, título em outro jeito e coluna do escritório ficam no lugar certo", () => {
  const cabecalho = ["Observação", "quantidade", "Material:", "HISTÓRICA DO ÚLTIMO RELATÓRIO", "Unidade", "Fornecedor"];
  const linhas = [["chegou dia 10", 50, "Lâmpada LED 58W", 10, "un", "Loja A"]];
  const arrumada = R.arrumarEntradas(cabecalho, linhas, []);
  assert.deepEqual(arrumada.cabecalho, [
    "Material:", "Unidade", "quantidade", "QUANTIDADE HISTÓRICA", "Observação", "Fornecedor", "SALDO DO ÚLTIMO RELATÓRIO", "HISTÓRICA DO ÚLTIMO RELATÓRIO",
  ]);
  assert.deepEqual(arrumada.origem, [2, 4, 1, -1, 0, 5, -1, 3]);
  assert.deepEqual(arrumada.colunas, { material: 0, unidade: 1, quantidade: 2, historica: 3, saldo_ultimo: 6, historica_ultimo: 7 });
  assert.deepEqual(arrumada.linhas[0], ["Lâmpada LED 58W", "un", 50, "", "chegou dia 10", "Loja A", "", 10]);
  assert.equal(arrumada.formula, '=ARRAYFORMULA(IF((A2:A="")+((C2:C="")*(H2:H="")),"",H2:H+C2:C-G2:G))');
});

test("arrumar: material com nome em outras maiúsculas vira o do app; fora do catálogo fica como está", () => {
  const cabecalho = CABECALHO_ENTRADAS;
  const linhas = [
    ["luminária led 58w", "UN", 3, "", "", ""],
    ["Poste de concreto", "", 2, "", "", ""],
    ["", "", "", "", "", ""],
    [RELE, "pç", 1, "", "", ""],
  ];
  const arrumada = R.arrumarEntradas(cabecalho, linhas, [FORMULA, "", "", ""]);
  assert.deepEqual(arrumada.linhas.slice(0, 4).map((linha) => linha.slice(0, 3)), [
    ["Luminária LED 58W", "un", 3],
    ["Poste de concreto", "", 2], // sem UNID. no catálogo: o escritório preenche
    ["", "", ""], // linha vazia no meio continua
    [RELE, "un", 1], // a unidade do catálogo vale
  ]);
  assert.equal(arrumada.linhas.length, 4 + 15); // os outros 15 materiais do catálogo no fim
});

test("histórica: o exemplo dos relés (recebe 20, usa 15, chegam mais 20, usa 10)", () => {
  // Chegaram 20 relés: o escritório põe 20 na QUANTIDADE.
  let aba = arrumarComoNaPlanilha({ cabecalho: CABECALHO_ENTRADAS, linhas: [[RELE, "un", 20, "", "", ""]] });
  assert.equal(historicaDe(aba, RELE), 20);

  // Relatório com 15 usados: ao fechar, sobram 5 e a histórica continua 20.
  let resumo = R.resumoDeSaldo(aba, [servico(2, [usou(RELE, 15)])]);
  assert.deepEqual(resumo.itens.find((item) => item.material === RELE).saldo, 5);
  aba = aplicar(aba, R.mudancasNasEntradas(aba, resumo));
  assert.deepEqual(linhaDoMaterial(aba, RELE), [RELE, "un", 5, 20, 5, 20]);
  assert.equal(R.arrumarEntradas(aba.cabecalho, aba.linhas, aba.formulas).mudou, false);

  // Chegam mais 20: o escritório põe 25 (os 5 que sobraram + 20) e a histórica mostra 40 na hora.
  linhaDoMaterial(aba, RELE)[2] = 25;
  aba = comoNaPlanilha(aba);
  assert.equal(historicaDe(aba, RELE), 40);

  // Próximo relatório com 10 usados: sobram 15 e a histórica continua 40.
  resumo = R.resumoDeSaldo(aba, [servico(2, [usou(RELE, 4)]), servico(3, [usou(RELE, 6)])]);
  aba = aplicar(aba, R.mudancasNasEntradas(aba, resumo));
  assert.deepEqual(linhaDoMaterial(aba, RELE), [RELE, "un", 15, 40, 15, 40]);
});

test("histórica digitada à mão (a fórmula dá #REF!): vira o valor que o escritório quer e a célula fica vazia", () => {
  const aba = arrumarComoNaPlanilha({ cabecalho: CABECALHO_ENTRADAS, linhas: [[RELE, "un", 25, "", 5, 20]] });
  const k = aba.linhas.findIndex((linha) => linha[0] === RELE);
  const linhaDoLed = aba.linhas.findIndex((linha) => linha[0] === "Luminária LED 58W");
  // Alguém digitou 45 na histórica do LED: a fórmula da linha 2 não se expande e a coluna só mostra o digitado.
  aba.linhas[linhaDoLed][2] = 8;
  const linhas = aba.linhas.map((linha, i) => {
    const nova = linha.slice();
    nova[3] = i === 0 ? "#REF!" : i === linhaDoLed ? 45 : "";
    return nova;
  });
  const arrumada = R.arrumarEntradas(aba.cabecalho, linhas, aba.formulas);
  assert.equal(arrumada.mudou, true);
  assert.deepEqual(arrumada.limparHistorica, [linhaDoLed + 2]);
  assert.equal(arrumada.gravarFormula, true);
  assert.equal(arrumada.linhas[linhaDoLed][5], 37); // 45 − 8 + 0: a fórmula volta a dar 45
  assert.equal(arrumada.linhas[k][5], 20); // as outras linhas não mudam
  assert.equal(historicaDe(comoNaPlanilha(arrumada), "Luminária LED 58W"), 45);
  assert.equal(historicaDe(comoNaPlanilha(arrumada), RELE), 40);
});

test("histórica digitada por cima da fórmula, na linha 2, ou antes de existir a fórmula", () => {
  // Por cima da fórmula: a linha 2 não tem mais fórmula; só ela tem valor.
  const aba = arrumarComoNaPlanilha({ cabecalho: CABECALHO_ENTRADAS, linhas: [[RELE, "un", 25, "", 5, 20]] });
  const linhas = aba.linhas.map((linha, i) => linha.slice(0, 3).concat([i === 0 ? 70 : ""], linha.slice(4)));
  const arrumada = R.arrumarEntradas(aba.cabecalho, linhas, aba.linhas.map(() => ""));
  assert.deepEqual(arrumada.limparHistorica, [2]);
  assert.equal(arrumada.gravarFormula, true);
  assert.equal(arrumada.linhas[0][5], 50); // 70 − 25 + 5
  assert.equal(comoNaPlanilha(arrumada).linhas[0][3], 70);

  // Aba de hoje com um total digitado na coluna QUANTIDADE HISTÓRICA (sem fórmula ainda): ele vale.
  const real = R.arrumarEntradas(ENTRADAS_REAIS.cabecalho, ENTRADAS_REAIS.linhas.map((linha, i) => (i === 0 ? ["REATOR DE 70W (UNIDADE)", 104, 150] : linha)), []);
  assert.deepEqual(real.linhas[0], ["Reator para lâmpada vapor de sódio 70W/220V", "un", 104, "", "", 46]);
  assert.deepEqual(real.limparHistorica, [2]);
  assert.equal(comoNaPlanilha(real).linhas[0][3], 150);
});

test("histórica com texto: aviso e a célula fica como está (nada é apagado)", () => {
  const aba = arrumarComoNaPlanilha({ cabecalho: CABECALHO_ENTRADAS, linhas: [[RELE, "un", 25, "", 5, 20]] });
  const linhas = aba.linhas.map((linha, i) => linha.slice(0, 3).concat([i === 0 ? "#REF!" : i === 3 ? "ver nota" : ""], linha.slice(4)));
  const arrumada = R.arrumarEntradas(aba.cabecalho, linhas, aba.formulas);
  assert.deepEqual(arrumada.avisos, [
    'Na aba "Entradas", linha 5: a QUANTIDADE HISTÓRICA "ver nota" não é um número. Apague esse texto: a coluna é calculada.',
  ]);
  assert.deepEqual(arrumada.limparHistorica, []);
  assert.equal(arrumada.mudou, false); // a fórmula já está certa: só falta apagar o texto
});

test("a fórmula fora da linha 2 (alguém inseriu uma linha em cima) volta para a linha 2", () => {
  const aba = arrumarComoNaPlanilha({ cabecalho: CABECALHO_ENTRADAS, linhas: [[RELE, "un", 25, "", 5, 20]] });
  const linhas = [["", "", "", "", "", ""]].concat(aba.linhas);
  const formulas = [""].concat(aba.formulas);
  const arrumada = R.arrumarEntradas(aba.cabecalho, linhas, formulas);
  assert.deepEqual(arrumada.limparHistorica[0], 3);
  assert.equal(arrumada.gravarFormula, true);
  assert.equal(arrumada.linhas[1][5], 20); // os valores calculados embaixo não mudam a histórica
  assert.equal(historicaDe(comoNaPlanilha(arrumada), RELE), 40);
});

// ---------- Saldo ----------

function abaComQuantidades(quantidades) {
  return arrumarComoNaPlanilha({
    cabecalho: CABECALHO_ENTRADAS,
    linhas: Object.keys(quantidades).map((nome) => [nome, "", quantidades[nome], "", "", ""]),
  });
}

test("saldo: disponibilizado (QUANTIDADE), utilizado (soma dos serviços) e saldo, na ordem da aba", () => {
  const aba = abaComQuantidades({ "LAMPADA DE 70W (UNIDADE)": 120, "CABO PP 2.5 (METROS)": 400, [RELE]: 240 });
  const servicos = [
    servico(2, [usou("Lâmpada vapor de sódio 70W", 1), usou("Cabo de cobre PP 2 x 2,5 mm²", 0.1, "m")]),
    servico(3, [usou("Cabo de cobre PP 2 x 2,5 mm²", 0.2, "m"), usou("Luminária LED 58W", 3)]),
    servico(4, [usou("Lâmpada vapor de sódio 70W", null)]), // "—": não soma
  ];
  const resumo = R.resumoDeSaldo(aba, servicos);
  assert.deepEqual(
    resumo.itens.map(({ material, unidade, disponibilizado, utilizado, saldo, linha }) => [material, unidade, disponibilizado, utilizado, saldo, linha]),
    [
      ["Lâmpada vapor de sódio 70W", "un", 120, 1, 119, 2],
      ["Cabo de cobre PP 2 x 2,5 mm²", "m", 400, 0.3, 399.7, 3], // sem 0,30000000000000004
      [RELE, "un", 240, 0, 240, 4],
      ["Luminária LED 58W", "un", 0, 3, -3, 13], // linha que a arrumação criou, com a QUANTIDADE em branco
    ]
  );
  assert.deepEqual(resumo.avisos, ['Sem entrada na aba "Entradas": Luminária LED 58W. O saldo fica negativo.']);
  assert.deepEqual(resumo.bloqueios, []);
});

test("saldo: só entram os materiais com algo disponibilizado ou usado; o que não está na aba vai no fim", () => {
  const aba = {
    cabecalho: CABECALHO_ENTRADAS,
    linhas: [
      ["Lâmpada LED 58W", "un", 0, "", "", ""],
      ["Fita isolante", "rl", 2, "", "", ""],
      ["Poste de concreto", "pç", 5, "", "", ""],
      ["Luminária LED 58W", "un", "", "", "", ""],
    ],
  };
  const servicos = [servico(2, [usou("Lâmpada XPTO 100W", 2), usou("Fita isolante", 3, "rl"), usou("Cabo", 1.5, "m")])];
  const resumo = R.resumoDeSaldo(aba, servicos);
  assert.deepEqual(
    resumo.itens.map(({ material, unidade, disponibilizado, utilizado, saldo, linha }) => [material, unidade, disponibilizado, utilizado, saldo, linha]),
    [
      ["Fita isolante", "rl", 2, 3, -1, 3],
      ["Poste de concreto", "pç", 5, 0, 5, 4], // fora do catálogo: a UNID. da aba
      ["Lâmpada XPTO 100W", "un", 0, 2, -2, 0],
      ["Cabo", "m", 0, 1.5, -1.5, 0], // a unidade do campo (metros)
    ]
  );
  assert.deepEqual(resumo.avisos, [
    "Saldo negativo: Fita isolante (−1 rl).",
    'Sem entrada na aba "Entradas": Lâmpada XPTO 100W. O saldo fica negativo.',
    'Sem entrada na aba "Entradas": Cabo. O saldo fica negativo.',
  ]);
});

test("saldo: o nome antigo do serviço (reator de 75W) soma no material do app", () => {
  const aba = abaComQuantidades({ "REATOR DE 70W (UNIDADE)": 104 });
  const resumo = R.resumoDeSaldo(aba, [
    servico(2, [usou("Reator para lâmpada vapor de sódio 75W/220V", 2)]),
    servico(3, [usou("reator para lâmpada vapor de sódio 70W/220V", 1)]),
  ]);
  assert.deepEqual(resumo.itens[0].material, "Reator para lâmpada vapor de sódio 70W/220V");
  assert.deepEqual([resumo.itens[0].utilizado, resumo.itens[0].saldo], [3, 101]);
  assert.equal(resumo.itens.length, 1);
});

test("bloqueios: material repetido (também pelo apelido) e QUANTIDADE que não é número", () => {
  const aba = {
    cabecalho: CABECALHO_ENTRADAS,
    linhas: [
      ["Lâmpada vapor de sódio 70W", "un", 10, "", "", ""],
      ["Fita isolante", "rl", "dois", "", "", ""],
      ["", "", "", "", "", ""],
      ["LAMPADA DE 70W (UNIDADE)", "", 5, "", "", ""],
      ["Conector Perfurante", "un", 7, "", "", ""],
      ["conector  perfurante", "un", 1, "", "", ""],
      ["Lâmpada vapor de sódio 70W", "un", 2, "", "", ""],
      ["Base para relé fotocélula", "un", new Date(2026, 0, 5), "", "", ""],
    ],
  };
  assert.deepEqual(R.resumoDeSaldo(aba, []).bloqueios, [
    'Material repetido na aba "Entradas": Lâmpada vapor de sódio 70W (linhas 2, 5 e 8). Deixe uma linha só.',
    'Material repetido na aba "Entradas": Conector Perfurante (linhas 6 e 7). Deixe uma linha só.',
    'Na aba "Entradas", linha 3: a QUANTIDADE "dois" não é um número.',
    'Na aba "Entradas", linha 9: a QUANTIDADE "05/01/2026" não é um número.',
  ]);
  // QUANTIDADE como texto que é número (célula formatada como texto) vale.
  const comTexto = { cabecalho: CABECALHO_ENTRADAS, linhas: [["Fita isolante", "rl", "2,5", "", "", ""], [RELE, "un", "−3", "", "", ""]] };
  const resumo = R.resumoDeSaldo(comTexto, []);
  assert.deepEqual(resumo.bloqueios, []);
  assert.deepEqual(resumo.itens.map((item) => item.disponibilizado), [2.5, -3]);
});

test("ao fechar: material do saldo sem linha na aba ganha uma linha no fim; linhas fora do saldo não mudam", () => {
  const aba = arrumarComoNaPlanilha({ cabecalho: CABECALHO_ENTRADAS, linhas: [[RELE, "un", 20, "", "", ""], ["Fita isolante", "rl", 3, "", "", ""]] });
  const resumo = R.resumoDeSaldo(aba, [servico(2, [usou(RELE, 2), usou("Lâmpada XPTO 100W", 1)])]);
  const escritas = R.mudancasNasEntradas(aba, resumo);
  const ultima = aba.linhas.length + 1; // linha da planilha da última linha da aba
  assert.deepEqual(escritas, [
    { linha: 2, coluna: 3, valor: 18 },
    { linha: 2, coluna: 5, valor: 18 },
    { linha: 2, coluna: 6, valor: 20 },
    { linha: 3, coluna: 3, valor: 3 }, // a fita não foi usada, mas tem QUANTIDADE: entra no saldo
    { linha: 3, coluna: 5, valor: 3 },
    { linha: 3, coluna: 6, valor: 3 },
    { linha: ultima + 1, coluna: 1, valor: "Lâmpada XPTO 100W" },
    { linha: ultima + 1, coluna: 2, valor: "un" },
    { linha: ultima + 1, coluna: 3, valor: -1 },
    { linha: ultima + 1, coluna: 5, valor: -1 },
    { linha: ultima + 1, coluna: 6, valor: 0 },
  ]);
  const depois = aplicar(aba, escritas);
  assert.equal(historicaDe(depois, "Lâmpada XPTO 100W"), 0);
  assert.equal(historicaDe(depois, "Fita isolante"), 3);
  assert.deepEqual(linhaDoMaterial(depois, "Luminária LED 58W"), ["Luminária LED 58W", "un", "", "", "", ""]);
});

// ---------- Serviços ----------

// Cabeçalho como o da planilha real: colunas fora da ordem do código ("Luminária" logo depois de
// "Lâmpada (QTD)", "Fita isolante (quantidade)" depois da "Armação...").
const CABECALHO_REAL = [
  "Carimbo de data/hora", "Logradouro", "Bairro", "Nº", "Data", "Fotos (antes e depois)",
  "Lâmpada", "Lâmpada (QTD)", "Luminária", "Luminária (QTD)", "Reator", "Reator (QTD)", "Cabo", "Cabo (metros)",
  "Conector Perfurante (QTD)", "Chave magnética de comando em grupo 2 x 100A (QTD)", "Base para relé fotocélula (QTD)",
  "Relé fotoelétrico com capacidade de 1000W (QTD)", "Armação secundária pesada com um estribo e isolador roldana (QTD)",
  "Fita isolante (quantidade)", "Observações", "Enviado por", "ID", "Recebido em",
];
const link = (id) => `https://drive.google.com/open?id=${id}`;
const ID_A = "1AbCdEfGhIjKlMnOp_antes";
const ID_D = "1XyZ-depois-0123456789";

function linhaReal(valores) {
  return CABECALHO_REAL.map((titulo) => (titulo in valores ? valores[titulo] : ""));
}

const opcoes = { primeiraLinha: 2, formatarData: (data) => [data.getDate(), data.getMonth() + 1].map((n) => String(n).padStart(2, "0")).join("/") + "/" + data.getFullYear() };

test("serviços: endereço, data, fotos e material de cada linha, pelo título das colunas", () => {
  assert.deepEqual(CABECALHO_REAL.slice().sort(), L.CABECALHO.slice().sort()); // as mesmas colunas, em outra ordem
  const linhas = [
    linhaReal({
      Logradouro: "Rua Barão de Vila Franca", Bairro: "Centro", "Nº": "120", Data: new Date(2026, 10, 18),
      "Fotos (antes e depois)": `Antes: ${link(ID_A)} | Depois: ${link(ID_D)}`,
      Lâmpada: "Lâmpada LED 58W", "Lâmpada (QTD)": 1, Cabo: "Cabo de cobre PP 2 x 2,5 mm²", "Cabo (metros)": 2.5,
      "Fita isolante (quantidade)": 1, "Relé fotoelétrico com capacidade de 1000W (QTD)": 2, Observações: "poste torto",
    }),
  ];
  const { servicos, ocorrencias, periodo } = R.servicosDasLinhas(CABECALHO_REAL, linhas, opcoes);
  assert.deepEqual(servicos, [
    {
      linha: 2,
      endereco: "Rua Barão de Vila Franca, 120 — Centro",
      data: "18/11/2026",
      fotos_antes: [ID_A],
      fotos_depois: [ID_D],
      materiais: [
        { nome: "Lâmpada LED 58W", quantidade: 1, unidade: "un" },
        { nome: "Cabo de cobre PP 2 x 2,5 mm²", quantidade: 2.5, unidade: "m" },
        { nome: "Fita isolante", quantidade: 1, unidade: "rl" },
        { nome: RELE, quantidade: 2, unidade: "un" },
      ],
    },
  ]);
  assert.ok(!JSON.stringify(servicos).includes("poste torto")); // sem as observações
  assert.deepEqual(ocorrencias, []);
  assert.deepEqual(periodo, { inicio: "18/11/2026", fim: "18/11/2026" });
});

test("serviços: endereço sem número (s/n) e sem bairro; textos limpos", () => {
  const linhas = [
    linhaReal({ Logradouro: "  Rua  A ", Bairro: "", "Nº": "", Data: new Date(2026, 10, 3) }),
    linhaReal({ Logradouro: "Av. B", Bairro: " Jardim  Novo ", "Nº": "s/n", Data: new Date(2026, 10, 4) }),
    linhaReal({ Logradouro: "Rua C", Bairro: "Centro", "Nº": 15, Data: new Date(2026, 10, 5) }),
  ];
  assert.deepEqual(R.servicosDasLinhas(CABECALHO_REAL, linhas, opcoes).servicos.map((s) => s.endereco), [
    "Rua A, s/n", "Av. B, s/n — Jardim Novo", "Rua C, 15 — Centro",
  ]);
});

test("serviços: fotos em /d/ID, id=ID ou faltando; link com defeito vira ocorrência", () => {
  // Linhas de antes de 24/11/2026: o formato do Forms, "<link do antes>, <link do depois>".
  const linhas = [
    linhaReal({ Logradouro: "Rua A", "Nº": "1", Data: new Date(2026, 10, 3), "Fotos (antes e depois)": `https://drive.google.com/file/d/${ID_A}/view,https://drive.google.com/uc?export=view&id=${ID_D}` }),
    linhaReal({ Logradouro: "Rua B", "Nº": "2", Data: new Date(2026, 10, 3), "Fotos (antes e depois)": link(ID_A) }),
    linhaReal({ Logradouro: "Rua C", "Nº": "3", Data: new Date(2026, 10, 3), "Fotos (antes e depois)": "" }),
    linhaReal({ Logradouro: "Rua D", "Nº": "4", Data: new Date(2026, 10, 3), "Fotos (antes e depois)": `${link("curto")}, ${link("../../x")}` }),
  ];
  const { servicos, ocorrencias } = R.servicosDasLinhas(CABECALHO_REAL, linhas, opcoes);
  assert.deepEqual(servicos.map((s) => [s.fotos_antes, s.fotos_depois]), [[[ID_A], [ID_D]], [[ID_A], []], [[], []], [[], []]]);
  assert.deepEqual(ocorrencias, ["Linha 5 (Rua D, 4): o link da foto de antes está com defeito."]);
  assert.deepEqual(R.idsDasFotos(`${link(ID_A)} ${link(ID_D)}`), { antes: [ID_A], depois: [ID_D], defeitos: [] });
});

test("serviços: até 3 fotos de cada lado (\"Antes: ... | Depois: ...\"), na ordem; o link com defeito é numerado", () => {
  const ID_A2 = "2AbCdEfGhIjKlMnOp_antes";
  const ID_A3 = "3AbCdEfGhIjKlMnOp_antes";
  const celula = `Antes: ${link(ID_A)}, ${link(ID_A2)}, ${link(ID_A3)} | Depois: ${link(ID_D)}`;
  assert.deepEqual(R.idsDasFotos(celula), { antes: [ID_A, ID_A2, ID_A3], depois: [ID_D], defeitos: [] });
  assert.deepEqual(R.idsDasFotos(`antes: ${link(ID_A)} |  DEPOIS:${link(ID_D)}, ${link(ID_A2)}`), {
    antes: [ID_A], depois: [ID_D, ID_A2], defeitos: [],
  });
  const comDefeito = `Antes: ${link(ID_A)}, ${link("curto")} | Depois: ${link("x1")}`; // IDs curtos demais
  assert.deepEqual(R.idsDasFotos(comDefeito), { antes: [ID_A], depois: [], defeitos: ["2ª foto de antes", "foto de depois"] });
  const linhas = [linhaReal({ Logradouro: "Rua E", "Nº": "5", Data: new Date(2026, 10, 3), "Fotos (antes e depois)": comDefeito })];
  assert.deepEqual(R.servicosDasLinhas(CABECALHO_REAL, linhas, opcoes).ocorrencias, [
    "Linha 2 (Rua E, 5): o link da 2ª foto de antes está com defeito.",
    "Linha 2 (Rua E, 5): o link da foto de depois está com defeito.",
  ]);
});

test("serviços: material sem quantidade, quantidade sem o tipo e quantidade que não é número viram ocorrências", () => {
  const linhas = [
    linhaReal({
      Logradouro: "Rua A", Bairro: "Centro", "Nº": "10", Data: new Date(2026, 10, 7),
      Lâmpada: "Lâmpada LED 58W", "Lâmpada (QTD)": "",
      "Reator (QTD)": 2,
      Cabo: "Cabo de cobre PP 2 x 2,5 mm²", "Cabo (metros)": "1,5",
      Luminária: "Luminária LED 58W", "Luminária (QTD)": "duas",
      "Conector Perfurante (QTD)": 0,
      "Base para relé fotocélula (QTD)": "1.5",
    }),
  ];
  const { servicos, ocorrencias } = R.servicosDasLinhas(CABECALHO_REAL, linhas, opcoes);
  assert.deepEqual(servicos[0].materiais, [
    { nome: "Lâmpada LED 58W", quantidade: null, unidade: "un" }, // o relatório mostra "—"
    { nome: "Reator", quantidade: 2, unidade: "un" }, // sem o tipo: o título da coluna do tipo
    { nome: "Cabo de cobre PP 2 x 2,5 mm²", quantidade: 1.5, unidade: "m" },
    { nome: "Luminária LED 58W", quantidade: null, unidade: "un" },
    { nome: "Base para relé fotocélula", quantidade: 1.5, unidade: "un" },
  ]);
  assert.deepEqual(ocorrencias, [
    "Linha 2 (Rua A, 10 — Centro): Lâmpada LED 58W sem quantidade.",
    'Linha 2 (Rua A, 10 — Centro): "Reator (QTD)" preenchida e "Reator" em branco.',
    'Linha 2 (Rua A, 10 — Centro): a quantidade "duas" de Luminária LED 58W não é um número.',
  ]);
});

test("serviços: o reator de 75W (nome antigo do app) já sai com o nome certo", () => {
  const linhas = [linhaReal({ Logradouro: "Rua A", "Nº": "1", Data: new Date(2026, 10, 3), Reator: "Reator para lâmpada vapor de sódio 75W/220V", "Reator (QTD)": 1 })];
  assert.deepEqual(R.servicosDasLinhas(CABECALHO_REAL, linhas, opcoes).servicos[0].materiais, [
    { nome: "Reator para lâmpada vapor de sódio 70W/220V", quantidade: 1, unidade: "un" },
  ]);
});

test("serviços: ordem pela data do serviço, depois o carimbo e a linha; linhas vazias são puladas", () => {
  const carimbo = (dia, hora) => new Date(2026, 10, dia, hora);
  const linhas = [
    linhaReal({ Logradouro: "Rua 2", Data: new Date(2026, 10, 20), "Carimbo de data/hora": carimbo(21, 9) }),
    linhaReal({ Logradouro: "Rua 3", Data: "ontem", "Carimbo de data/hora": carimbo(19, 9) }), // não é data: vai para o fim
    CABECALHO_REAL.map(() => ""),
    linhaReal({ Logradouro: "Rua 5", Data: new Date(2026, 10, 3), "Carimbo de data/hora": carimbo(4, 15) }),
    linhaReal({ Logradouro: "Rua 6", Data: new Date(2026, 10, 3), "Carimbo de data/hora": carimbo(4, 8) }),
    linhaReal({ Logradouro: "Rua 7", Data: new Date(2026, 10, 20) }), // sem carimbo: depois dos outros do dia
    linhaReal({ Logradouro: "Rua 8", Data: new Date(2026, 10, 20), "Carimbo de data/hora": carimbo(21, 9) }),
    CABECALHO_REAL.map(() => "   "),
  ];
  const lidos = R.servicosDasLinhas(CABECALHO_REAL, linhas, opcoes);
  assert.deepEqual(lidos.servicos.map((s) => [s.linha, s.data]), [
    [6, "03/11/2026"], [5, "03/11/2026"], [2, "20/11/2026"], [8, "20/11/2026"], [7, "20/11/2026"], [3, "ontem"],
  ]);
  assert.deepEqual(lidos.periodo, { inicio: "03/11/2026", fim: "20/11/2026" });
  assert.deepEqual(R.servicosDasLinhas(CABECALHO_REAL, [], opcoes), { servicos: [], ocorrencias: [], periodo: { inicio: "", fim: "" } });
});

// ---------- Pedido e resposta do gerador ----------

test("pedido ao gerador: o formato combinado, com a cidade, o período, os serviços e o saldo", () => {
  const lidos = {
    periodo: { inicio: "03/11/2026", fim: "22/11/2026" },
    servicos: [servico(5, [usou("Lâmpada LED 58W", 1), usou("Cabo de cobre PP 2 x 2,5 mm²", 2.5, "m"), usou("Reator", null)])],
  };
  const resumo = { itens: [{ material: "Lâmpada LED 58W", unidade: "un", disponibilizado: 0, utilizado: 3, saldo: -3, linha: 8, semEntrada: true }] };
  const pedido = R.montarPedido("Relatório fotográfico 03-11-2026 a 22-11-2026", lidos, resumo);
  assert.deepEqual(pedido, {
    nome_arquivo: "Relatório fotográfico 03-11-2026 a 22-11-2026",
    cidade: "Embu-Guaçu – SP",
    periodo: { inicio: "03/11/2026", fim: "22/11/2026" },
    servicos: [
      {
        linha: 5, endereco: "Rua 5, 1", data: "18/11/2026", fotos_antes: [], fotos_depois: [],
        materiais: [
          { nome: "Lâmpada LED 58W", quantidade: 1, unidade: "un" },
          { nome: "Cabo de cobre PP 2 x 2,5 mm²", quantidade: 2.5, unidade: "m" },
          { nome: "Reator", quantidade: null, unidade: "un" },
        ],
      },
    ],
    saldo: [{ material: "Lâmpada LED 58W", unidade: "un", disponibilizado: 0, utilizado: 3, saldo: -3 }],
  });
  // Textos longos são cortados no limite do gerador (senão ele recusa o relatório inteiro).
  const longo = R.montarPedido("x", { periodo: lidos.periodo, servicos: [Object.assign(servico(2, []), { endereco: "R".repeat(600) })] }, { itens: [] });
  assert.equal(longo.servicos[0].endereco.length, 500);
});

test("JSON do pedido só com ASCII: os acentos chegam iguais, seja qual for a codificação", () => {
  const texto = R.jsonAscii({ cidade: "Embu-Guaçu – SP", unidade: "mm²", nome: "Relé 😀" });
  assert.match(texto, /^[\x00-\x7f]*$/);
  assert.deepEqual(JSON.parse(texto), { cidade: "Embu-Guaçu – SP", unidade: "mm²", nome: "Relé 😀" });
});

test("resposta do gerador: os dois .docx prontos, código errado, fora do ar, erro com mensagem e resposta incompleta", () => {
  const pronto = {
    ok: true,
    nome_arquivo: "RF",
    docx_base64: "UEsDBBQAAAAIAA==", // "PK\x03\x04...": um .zip, como todo .docx
    saldo_docx_base64: "UEsDBBQAAAAIAB==",
    paginas: 3,
    servicos: 2,
    ocorrencias: ["Linha 7 (Rua A, 10): foto de antes não pôde ser usada: x."],
  };
  assert.deepEqual(R.interpretarResposta(200, JSON.stringify(pronto), 2), { ok: true, resultado: pronto });
  assert.deepEqual(R.interpretarResposta(403, '{"ok": false, "erro": "Acesso negado."}', 2), { ok: false, erro: R.MENSAGEM_CHAVE_ERRADA });
  assert.deepEqual(R.interpretarResposta(502, "<html>Bad Gateway</html>", 2), { ok: false, erro: R.MENSAGEM_GERADOR_FORA });
  const recusado = '{"ok": false, "erro": "Pedido inválido: \\"servicos[0].endereco\\" passa de 500 letras."}';
  assert.deepEqual(R.interpretarResposta(400, recusado, 2), { ok: false, erro: 'Pedido inválido: "servicos[0].endereco" passa de 500 letras.' });
  assert.equal(R.interpretarResposta(422, '{"ok": false, "erro": "O relatório ficou grande demais (40,2 MB). Avise quem mantém o programa."}', 2).erro, "O relatório ficou grande demais (40,2 MB). Avise quem mantém o programa.");
  assert.deepEqual(R.interpretarResposta(500, '{"ok": false}', 2), { ok: false, erro: R.MENSAGEM_GERADOR_FORA });
  const incompletos = [
    Object.assign({}, pronto, { docx_base64: "" }),
    Object.assign({}, pronto, { docx_base64: "JVBERi0xLjQK" }), // um PDF, não um .docx
    Object.assign({}, pronto, { saldo_docx_base64: undefined }), // sem o saldo
    Object.assign({}, pronto, { saldo_docx_base64: "PGh0bWw+" }), // "<html>"
    Object.assign({}, pronto, { servicos: 1 }), // faltou serviço no relatório
    Object.assign({}, pronto, { paginas: "4" }),
    Object.assign({}, pronto, { ocorrencias: null }),
  ];
  incompletos.forEach((corpo) => assert.deepEqual(R.interpretarResposta(200, JSON.stringify(corpo), 2), { ok: false, erro: R.MENSAGEM_GERADOR_FORA }));
  assert.equal(R.interpretarResposta(200, "null", 2).erro, R.MENSAGEM_GERADOR_FORA);
});

test("URL do gerador com ou sem a barra do fim", () => {
  assert.equal(R.urlGerador("https://x.lambda-url.us-east-1.on.aws/", "gerar"), "https://x.lambda-url.us-east-1.on.aws/gerar");
  assert.equal(R.urlGerador(" https://x// ", "gerar"), "https://x/gerar");
  assert.equal(R.urlGerador("https://x", ""), "https://x/");
});

// ---------- Hashes ----------

test("hash das linhas: datas em ISO e células vazias no fim não contam", () => {
  const data = new Date("2026-11-18T03:00:00Z");
  assert.equal(R.textoParaHash([["a", data, "", null]]), JSON.stringify([["a", "data:2026-11-18T03:00:00.000Z"]]));
  assert.equal(R.textoParaHash([["a", 1]]), R.textoParaHash([["a", 1, "", ""]]));
  assert.notEqual(R.textoParaHash([["a", 1]]), R.textoParaHash([["a", "1"]]));
});

test("hash da aba Entradas: só MATERIAL, QUANTIDADE e as duas ocultas, linha a linha", () => {
  const aba = arrumarComoNaPlanilha(ENTRADAS_REAIS);
  const texto = R.textoDasEntradas(aba);
  const mudar = (coluna, valor) => {
    const outra = { cabecalho: aba.cabecalho, linhas: aba.linhas.map((linha) => linha.slice()) };
    outra.linhas[1][coluna] = valor;
    return R.textoDasEntradas(outra);
  };
  assert.equal(mudar(1, "pç"), texto); // UNID. não conta
  assert.equal(mudar(3, 999), texto); // a histórica (calculada) não conta
  assert.notEqual(mudar(0, "Outro material"), texto);
  assert.notEqual(mudar(2, 121), texto);
  assert.notEqual(mudar(4, 1), texto);
  assert.notEqual(mudar(5, 1), texto);
  // Linhas vazias no fim não contam; uma linha a mais no meio, sim.
  assert.equal(R.textoDasEntradas({ cabecalho: aba.cabecalho, linhas: aba.linhas.concat([["", "", "", "", "", ""]]) }), texto);
  assert.notEqual(R.textoDasEntradas({ cabecalho: aba.cabecalho, linhas: [["", "", "", "", "", ""]].concat(aba.linhas) }), texto);
});

test("relatório gerado vale por 24 horas para o fechamento", () => {
  const pendente = { ate_linha: 52, hash_linhas: "a", hash_entradas: "b", nome: "RF", docx_id: "x", saldo_id: "y", quantidade: 51, gerado_em: 1000 };
  assert.equal(R.pendenteValido(pendente, 1000 + 24 * 3600 * 1000), true);
  assert.equal(R.pendenteValido(pendente, 1001 + 24 * 3600 * 1000), false);
  assert.equal(R.pendenteValido(null, 1000), false);
  assert.equal(R.pendenteValido(Object.assign({}, pendente, { ate_linha: 1 }), 1000), false);
});

test("recebimento: só procura em Lançamentos Antigos o que foi registrado até 24 h depois do último fechamento", () => {
  const fechamento = new Date("2026-11-23T18:00:00-03:00").getTime();
  const antes = new Date("2026-11-23T10:00:00-03:00");
  const quaseUmDia = new Date(fechamento + 24 * 3600 * 1000 - 1);
  const depois = new Date(fechamento + 24 * 3600 * 1000);
  assert.equal(R.podeEstarNosAntigos(antes, String(fechamento)), true);
  assert.equal(R.podeEstarNosAntigos(quaseUmDia, String(fechamento)), true);
  assert.equal(R.podeEstarNosAntigos(depois, String(fechamento)), false);
  assert.equal(R.podeEstarNosAntigos(antes, null), false); // nunca fechou
  assert.equal(R.podeEstarNosAntigos(antes, "abc"), false);
});

// ---------- Planilha "Lançamentos Antigos" ----------

test("colunas da planilha antiga pelo título; as novas e a coluna Relatório no fim", () => {
  const colunas = R.alinharColunas(["ID", "Logradouro", "Relatório", ""], ["Logradouro", "Nº", "", "ID", "Relatório"]);
  assert.deepEqual(colunas, { cabecalho: ["ID", "Logradouro", "Relatório", "Nº"], destino: [1, 3, -1, 0, 2] });
  assert.deepEqual(R.encaixarLinhas([["Rua 1", "01", "x", "id1", "RF.docx"]], colunas.destino, 4, ""), [["id1", "Rua 1", "RF.docx", "01"]]);
});

// ---------- Nome do arquivo, ocorrências e textos da janela ----------

test("nome do arquivo: limpo, sem / e \\, sem .docx no fim e até 120 letras", () => {
  assert.deepEqual(R.validarNomeArquivo("  Relatório  03/11 a 22\\11.DOCX "), { valor: "Relatório 03-11 a 22-11" });
  assert.deepEqual(R.validarNomeArquivo("   "), { erro: "Digite o nome do arquivo." });
  assert.deepEqual(R.validarNomeArquivo(undefined), { erro: "Digite o nome do arquivo." });
  assert.equal(R.validarNomeArquivo("x".repeat(120)).valor.length, 120);
  assert.deepEqual(R.validarNomeArquivo("x".repeat(121)), { erro: "O nome do arquivo passou de 120 letras (tem 121)." });
});

test("sugestão de nome: o período dos lançamentos, ou o jeito do último relatório fechado", () => {
  const periodo = { inicio: "03/11/2026", fim: "22/11/2026" };
  assert.equal(R.nomeSugerido(periodo, null), "Relatório fotográfico 03-11-2026 a 22-11-2026");
  assert.equal(R.nomeSugerido({ inicio: "03/11/2026", fim: "03/11/2026" }, null), "Relatório fotográfico 03-11-2026");
  assert.equal(R.nomeSugerido(periodo, "Relatório fotográfico 01-10-2026 a 02-11-2026"), "Relatório fotográfico 03-11-2026 a 22-11-2026");
  assert.equal(R.nomeSugerido(periodo, "Relatório fotográfico 01-10-2026 a 02-11-2026 (2)"), "Relatório fotográfico 03-11-2026 a 22-11-2026");
  assert.equal(R.nomeSugerido(periodo, "RF Embu 01-10-2026 a 02-11-2026 - medição 3"), "RF Embu 03-11-2026 a 22-11-2026 - medição 3");
  assert.equal(R.nomeSugerido(periodo, "RF09"), "RF10");
  assert.equal(R.nomeSugerido(periodo, "Relatório da prefeitura"), "Relatório fotográfico 03-11-2026 a 22-11-2026");
  assert.equal(R.nomeSugerido({ inicio: "", fim: "" }, null), "Relatório fotográfico");
  assert.equal(R.proximoNome("RF 9"), "RF 10");
});

test("nome livre na pasta Relatórios: cada relatório tem a sua pasta, que nunca é a de outro", () => {
  assert.equal(R.nomeLivre("RF", []), "RF");
  assert.equal(R.nomeLivre("RF", ["RF"]), "RF (2)"); // já existe a pasta "RF"
  assert.equal(R.nomeLivre("RF", ["RF", "RF (2)", "Outro"]), "RF (3)");
  assert.equal(R.nomeLivre("RF", ["RF.docx"]), "RF (2)");
  assert.equal(R.nomeLivre("RF", ["RF - saldo de materiais.docx"]), "RF (2)");
  assert.equal(R.nomeLivre("RF", ["RF.docx", "RF (2) - ocorrências.txt", "outro.docx"]), "RF (3)");
  assert.equal(R.nomeLivre("RF", ["RF.pdf"]), "RF"); // os PDFs de antes não atrapalham
  assert.equal(R.nomeOcorrencias("RF (3)"), "RF (3) - ocorrências.txt");
  assert.equal(R.nomeSaldo("RF (3)"), "RF (3) - saldo de materiais.docx");
});

test("ocorrências: as da planilha e as do gerador juntas, na ordem das linhas", () => {
  const juntas = R.juntarOcorrencias(
    ["Linha 7 (Rua A, 1): Lâmpada LED 58W sem quantidade.", "Linha 12 (Rua B, 2): x."],
    ["Linha 3 (Rua C, 3): foto de antes não pôde ser usada: y.", "Linha 7 (Rua A, 1): foto de depois não pôde ser usada: z.", "Aviso sem linha."]
  );
  assert.deepEqual(juntas, [
    "Linha 3 (Rua C, 3): foto de antes não pôde ser usada: y.",
    "Linha 7 (Rua A, 1): Lâmpada LED 58W sem quantidade.",
    "Linha 7 (Rua A, 1): foto de depois não pôde ser usada: z.",
    "Linha 12 (Rua B, 2): x.",
    "Aviso sem linha.",
  ]);
  const texto = R.textoOcorrencias("RF.docx", "Lançamentos", "23/11/2026 18:00", juntas.slice(0, 1));
  assert.equal(
    texto,
    "\uFEFFRelatório: RF.docx\nPlanilha: Lançamentos\nGerado em: 23/11/2026 18:00\n\n" +
      'As fotos que não puderam ser usadas aparecem no relatório como "Foto não disponível". No Word, procure por ' +
      '"Foto não disponível" para achar cada uma e, se tiver a foto, cole no lugar do aviso.\n\n' +
      "- Linha 3 (Rua C, 3): foto de antes não pôde ser usada: y.\n"
  );
});

test("números como no relatório: milhar com ponto, decimal com vírgula e o sinal de menos", () => {
  assert.deepEqual([4200, 2.5, 0.75, -3, 0, -0.001, 1234567.891, 0.1 + 0.2].map(R.formatarNumero), [
    "4.200", "2,5", "0,75", "−3", "0", "0", "1.234.567,89", "0,3",
  ]);
});

test("tela de início: lançamentos, sugestão, prévia do saldo, avisos, bloqueios e o botão", () => {
  const lidos = { servicos: new Array(51).fill(servico(2, [])), ocorrencias: [], periodo: { inicio: "03/11/2026", fim: "22/11/2026" } };
  const resumo = {
    itens: [
      { material: "Lâmpada LED 58W", unidade: "un", disponibilizado: 0, utilizado: 3, saldo: -3 },
      { material: "Cabo de cobre PP 2 x 2,5 mm²", unidade: "m", disponibilizado: 4200, utilizado: 2.5, saldo: 4197.5 },
    ],
    avisos: ["Saldo negativo: x."],
    bloqueios: [],
  };
  const tela = R.telaInicio(lidos, resumo, ["Aviso da arrumação."], "", null);
  assert.deepEqual(tela, {
    lembrete: 'Antes de gerar, confira se o celular de cada técnico mostra "Tudo enviado".',
    lancamentos: "Lançamentos: 51, de 03/11/2026 a 22/11/2026.",
    temLancamentos: true,
    sugestao: "Relatório fotográfico 03-11-2026 a 22-11-2026",
    saldo: [
      { material: "Lâmpada LED 58W", unidade: "un", disponibilizado: "0", utilizado: "3", saldo: "−3", negativo: true },
      { material: "Cabo de cobre PP 2 x 2,5 mm²", unidade: "m", disponibilizado: "4.200", utilizado: "2,5", saldo: "4.197,5", negativo: false },
    ],
    avisos: ["Aviso da arrumação.", "Saldo negativo: x."],
    bloqueios: [],
    faltaConfigurar: "",
    podeGerar: true,
  });
  assert.equal(R.telaInicio(lidos, Object.assign({}, resumo, { bloqueios: ["x"] }), [], "", null).podeGerar, false);
  assert.equal(R.telaInicio(lidos, resumo, [], "O gerador ainda não foi configurado...", null).podeGerar, false);
  const semLancamentos = R.telaInicio({ servicos: [], ocorrencias: [], periodo: { inicio: "", fim: "" } }, { itens: [], avisos: [], bloqueios: [] }, [], "", null);
  assert.equal(semLancamentos.lancamentos, 'A aba "Lançamentos" não tem lançamentos. Não há o que colocar no relatório.');
  assert.equal(semLancamentos.podeGerar, false);
  const umDia = R.telaInicio({ servicos: [servico(2, [])], ocorrencias: [], periodo: { inicio: "03/11/2026", fim: "03/11/2026" } }, resumo, [], "", null);
  assert.equal(umDia.lancamentos, "Lançamentos: 1, em 03/11/2026.");
  const muitos = R.telaInicio({ servicos: new Array(601).fill(servico(2, [])), ocorrencias: [], periodo: lidos.periodo }, resumo, [], "", null);
  assert.deepEqual(muitos.bloqueios, ['A aba "Lançamentos" tem 601 lançamentos; o relatório aceita até 600. Avise quem mantém o programa.']);
});

test("tela de início: aviso quando o relatório tem mais de 500 fotos (não impede gerar)", () => {
  const comFotos = (antes, depois) => Object.assign(servico(2, []), { fotos_antes: new Array(antes).fill("ID"), fotos_depois: new Array(depois).fill("ID") });
  const resumo = { itens: [], avisos: [], bloqueios: [] };
  const lidos = (servicos) => ({ servicos, ocorrencias: [], periodo: { inicio: "03/11/2026", fim: "22/11/2026" } });
  assert.deepEqual(R.telaInicio(lidos(new Array(250).fill(comFotos(1, 1))), resumo, [], "", null).avisos, []); // 500 fotos
  const tela = R.telaInicio(lidos(new Array(100).fill(comFotos(3, 3))), resumo, [], "", null);
  assert.deepEqual(tela.avisos, [
    'O relatório tem 600 fotos. Com mais de 500, o gerador pode não terminar no minuto que a planilha espera ("O gerador ' +
      'não respondeu"). Se acontecer, gere de novo: a segunda vez é mais rápida, porque as fotos já foram baixadas.',
  ]);
  assert.equal(tela.podeGerar, true);
});

test("tela do relatório pronto e conclusão do fechamento, no singular e no plural", () => {
  const ocorrencias = Array.from({ length: 17 }, (_, i) => `Linha ${i + 2} (Rua, 1): x.`);
  const tela = R.telaPronta({ servicos: 51, paginas: 52 }, "RF.docx", "RF", "RF - ocorrências.txt", ocorrencias);
  assert.equal(tela.titulo, "Relatório pronto: RF.docx (51 serviços, 52 páginas).");
  assert.equal(tela.pasta, 'Na pasta "RF", dentro de "Relatórios": o relatório, o saldo de materiais e as ocorrências.');
  assert.equal(tela.ocorrencias.length, 15);
  assert.equal(tela.maisOcorrencias, 'e mais 2 no arquivo "RF - ocorrências.txt".');
  assert.equal(
    tela.fechar,
    'Ao fechar o relatório, os 51 lançamentos vão para a planilha "Lançamentos Antigos" e saem da aba "Lançamentos". ' +
      'Na aba "Entradas", a QUANTIDADE de cada material passa a ser o saldo; a QUANTIDADE HISTÓRICA continua com o total ' +
      "recebido. Lançamentos que chegarem agora ficam para o próximo relatório."
  );
  const um = R.telaPronta({ servicos: 1, paginas: 1 }, "RF.docx", "RF", "RF - ocorrências.txt", []);
  assert.equal(um.titulo, "Relatório pronto: RF.docx (1 serviço, 1 página).");
  assert.equal(um.pasta, 'Na pasta "RF", dentro de "Relatórios": o relatório e o saldo de materiais.');
  assert.equal(um.maisOcorrencias, "");
  assert.match(um.fechar, /^Ao fechar o relatório, o lançamento vai para a planilha "Lançamentos Antigos" e sai da aba "Lançamentos"\./);
  assert.equal(
    R.textoConclusao(51, 2, 52),
    'Pronto. Os 51 lançamentos foram para a planilha "Lançamentos Antigos" (linhas 2 a 52). Na aba "Entradas", a QUANTIDADE agora é o saldo.'
  );
  assert.equal(
    R.textoConclusao(1, 9, 9),
    'Pronto. O lançamento foi para a planilha "Lançamentos Antigos" (linha 9). Na aba "Entradas", a QUANTIDADE agora é o saldo.'
  );
});

test("código da janela: a conferência do nome roda sozinha no navegador", () => {
  const contexto = {};
  vm.runInNewContext(R.scriptDaJanela() + "\nresultado = [validarNomeArquivo(' RF/1 '), validarNomeArquivo('')];", contexto);
  assert.deepEqual(JSON.parse(JSON.stringify(contexto.resultado)), [{ valor: "RF-1" }, { erro: "Digite o nome do arquivo." }]);
  assert.equal(R.jsonParaScript({ texto: "</script>" }), '{"texto":"\\u003c/script>"}');
});
