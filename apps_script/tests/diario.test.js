const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { criarAmbiente, DOCX_FALSO } = require("./google_falso.js");

const RELE = "Relé fotoelétrico com capacidade de 1000W";
const CABO = "Cabo de cobre PP 2 x 2,5 mm²";
const LED = "Lâmpada LED 58W";
const CABECALHO = ["ID", "Data", "Carimbo de data/hora", `${RELE} (QTD)`, "Cabo", "Cabo (metros)", "Lâmpada", "Lâmpada (QTD)"];
const simples = (valor) => JSON.parse(JSON.stringify(valor));

function ambienteDiario() {
  const a = criarAmbiente();
  a.criarAba("Lançamentos", [CABECALHO,
    ["atual", "10/12/2026", "11/12/2026", 2, CABO, "2,5", LED, 0],
    ["outro-dia", "09/12/2026", "10/12/2026", 900, CABO, 700, LED, 500],
  ]);
  a.entradas = a.criarAba("Entradas", [["MATERIAL", "QUANTIDADE HISTÓRICA UTILIZADA"], [RELE, 999999]]);
  a.antigos = a.global.obterPlanilhaAntigos(a.planilha, true);
  const aba = a.global.obterAbaAntigos(a.antigos);
  // Cabeçalho antigo em outra ordem, uma cópia atual e uma linha sem ID.
  aba.dados = [["Data", "Cabo (metros)", "Cabo", `${RELE} (QTD)`, "ID"],
    ["10/12/2026", "1,25", "CABO PP 2.5 (METROS)", 3, "antigo"],
    ["10/12/2026", 99, CABO, 99, "atual"],
    ["10/12/2026", "0,25", CABO, "", ""],
    ["09/12/2026", 99, CABO, 99, "outro-antigo"],
  ];
  a.propriedades.PLANILHA_ANTIGOS_ID = a.antigos.getId();
  a.propriedadesDocumento.RELATORIO_PENDENTE = '{"nome":"Pendente"}';
  a.propriedadesDocumento.ULTIMO_RELATORIO = '{"nome":"Fechado"}';
  a.gerador = () => ({ status: 200, texto: JSON.stringify({ ok: true, docx_base64: DOCX_FALSO.toString("base64") }) });
  return a;
}

const retrato = (a) => JSON.stringify({
  atuais: a.planilha.abas, antigos: a.antigos.abas, propriedades: a.propriedades, documento: a.propriedadesDocumento,
});

test("janela diária abre sem ler planilhas, configurações ou o histórico", () => {
  const a = criarAmbiente();
  a.global.SpreadsheetApp.getActiveSpreadsheet = () => assert.fail("A primeira tela só deve pedir a data");
  a.global.lerConfiguracaoGerador = () => assert.fail("Não deve carregar dados antes da data");
  a.global.abrirRelatorioDiario();
  assert.equal(a.telas.at(-1).titulo, "Relatório diário de materiais");
  assert.ok(a.telas.at(-1).texto.includes('type="date"'));
});

test("valida datas e permite todos os dias de segunda a sexta", () => {
  const a = criarAmbiente();
  for (const dia of ["07", "08", "09", "10", "11"]) {
    assert.equal(a.global.validarDataRelatorioDiario(`2026-12-${dia}`).iso, `2026-12-${dia}`);
  }
  for (const valor of ["2026-12-12", "2026-12-13", "2026-02-30", "2026-13-01", "0000-01-01", "10/12/2026", "", null, true]) {
    assert.ok(a.global.validarDataRelatorioDiario(valor).erro, String(valor));
    assert.equal(a.global.gerarRelatorioDiario({ data: valor }).ok, false);
  }
  assert.equal(a.pedidosGerador.length, 0);
});

test("soma atuais e arquivados pela Data do serviço, sem duplicar IDs e sem incluir zeros", () => {
  const a = ambienteDiario();
  const antes = retrato(a);
  const resumo = simples(a.global.lerMateriaisDoDia("2026-12-10"));
  assert.equal(resumo.lancamentos, 3);
  assert.deepEqual(resumo.materiais, [
    { material: CABO, unidade: "m", quantidade: 4 },
    { material: RELE, unidade: "un", quantidade: 5 },
  ]);
  assert.deepEqual(resumo.erros, []);
  assert.equal(retrato(a), antes);
});

test("datas nativas respeitam o fuso da planilha; consulta o fuso uma vez", () => {
  const a = ambienteDiario();
  a.aba().dados = [CABECALHO,
    ["quinta", new Date("2026-12-11T02:30:00Z"), "", 7],
    ["sexta", new Date("2026-12-11T03:30:00Z"), "", 8],
  ];
  a.antigos.getSheetByName("Lançamentos").dados = [CABECALHO];
  let leituras = 0;
  a.planilha.getSpreadsheetTimeZone = () => { leituras++; return "America/Sao_Paulo"; };
  const resumo = a.global.lerMateriaisDoDia("2026-12-10");
  assert.equal(resumo.materiais[0].quantidade, 7);
  assert.equal(leituras, 1);
});

test("IDs atuais prevalecem mesmo se a cópia arquivada tiver outra data; sem ID conta cada linha", () => {
  const a = ambienteDiario();
  a.aba().dados = [CABECALHO, ["duplicado", "09/12/2026", "", 100]];
  a.antigos.getSheetByName("Lançamentos").dados = [CABECALHO,
    ["duplicado", "10/12/2026", "", 100], ["", "10/12/2026", "", 2], ["", "10/12/2026", "", 3]];
  const resumo = a.global.lerMateriaisDoDia("2026-12-10");
  assert.equal(resumo.materiais[0].quantidade, 5);
});

test("falha em dados da data selecionada impede total parcial, mas erros de outros dias não bloqueiam", () => {
  for (const linha of [
    ["erro", "10/12/2026", "", "texto"],
    ["erro", "10/12/2026", "", -1],
    ["erro", "10/12/2026", "", "", "", 3],
  ]) {
    const a = ambienteDiario();
    a.aba().dados.push(linha);
    const r = a.global.gerarRelatorioDiario({ data: "2026-12-10" });
    assert.equal(r.ok, false);
    assert.match(r.erro, /Lançamentos, linha 4/);
    assert.equal(a.pedidosGerador.length, 0);
    a.aba().dados.at(-1)[1] = "09/12/2026";
    assert.equal(a.global.gerarRelatorioDiario({ data: "2026-12-10" }).ok, true);
  }
});

test("sem arquivo antigo funciona; arquivo configurado inacessível e cabeçalho sem Data são recusados", () => {
  const a = criarAmbiente();
  a.criarAba("Lançamentos", [CABECALHO, ["novo", "10/12/2026", "", 2]]);
  assert.equal(a.global.lerMateriaisDoDia("2026-12-10").materiais[0].quantidade, 2);
  a.propriedades.PLANILHA_ANTIGOS_ID = "inacessivel";
  assert.match(a.global.gerarRelatorioDiario({ data: "2026-12-10" }).erro, /não está acessível/);
  delete a.propriedades.PLANILHA_ANTIGOS_ID;
  a.aba().dados = [["Material"], ["Cabo"]];
  assert.match(a.global.gerarRelatorioDiario({ data: "2026-12-10" }).erro, /coluna "Data"/);
});

test("dia sem consumo não chama o gerador nem cria pasta; planilha ocupada avisa sem esperar", () => {
  const a = ambienteDiario();
  assert.match(a.global.gerarRelatorioDiario({ data: "2026-12-11" }).erro, /Não há materiais utilizados em 11\/12\/2026/);
  a.aba().dados = [CABECALHO, ["zero", "11/12/2026", "", 0, CABO, "", LED, 0]];
  assert.match(a.global.gerarRelatorioDiario({ data: "2026-12-11" }).erro, /Não há materiais/);
  assert.equal(a.pedidosGerador.length, 0);
  assert.equal(a.pastaPlanilha.pastas.some((p) => p.nome === "Relatório Diário"), false);
  a.global.LockService.getScriptLock = () => ({
    tryLock(ms) { assert.equal(ms, 0); return false; },
    releaseLock() { assert.fail("Trava não adquirida"); },
  });
  assert.match(a.global.gerarRelatorioDiario({ data: "2026-12-10" }).erro, /envio do celular/);
});

test("gera e salva nova pasta por execução, preservando planilhas, fechamento e arquivos anteriores", () => {
  const a = ambienteDiario();
  a.global.prepararEntradas = () => assert.fail("Não deve preparar Entradas");
  a.global.confirmarFechamento = () => assert.fail("Não deve fechar o relatório");
  a.planilha.abas.forEach((aba) => { aba.falharAoGravar = "Escrita proibida"; });
  a.antigos.abas.forEach((aba) => { aba.falharAoGravar = "Escrita proibida"; });
  const antes = retrato(a);
  const resultado = a.global.gerarRelatorioDiario({ data: "2026-12-10" });
  assert.equal(resultado.ok, true, resultado.erro);
  assert.equal(retrato(a), antes);
  const chamada = a.pedidosGerador[0];
  assert.equal(chamada.url, "https://gerador.exemplo/gerar-diario");
  assert.equal(chamada.params.headers["X-Chave"], "chave-de-teste");
  const pedido = JSON.parse(chamada.params.payload);
  assert.equal(pedido.data, "2026-12-10");
  assert.equal(pedido.nome_arquivo, "Relatório diário de materiais - 10-12-2026");
  assert.equal(pedido.servicos, undefined);
  assert.equal(pedido.materiais.length, 2);
  const diarios = a.pastaPlanilha.pastas.find((p) => p.nome === "Relatório Diário");
  const pasta = diarios.pastas[0];
  assert.equal(pasta.nome, "2026-12-10__Relatório diário de materiais");
  assert.equal(resultado.abrirPasta, pasta.getUrl());
  assert.equal(pasta.arquivos[0].getName(), "Relatório diário de materiais - 10-12-2026.docx");
  assert.match(resultado.baixar, /^https:\/\/drive.google.com\/uc\?export=download&id=/);
  const segundo = a.global.gerarRelatorioDiario({ data: "2026-12-10" });
  assert.equal(segundo.ok, true, segundo.erro);
  assert.equal(diarios.pastas.length, 2);
  assert.notEqual(diarios.pastas[1].nome, pasta.nome);
  assert.equal(pasta.arquivos[0].isTrashed(), false);
  assert.equal(retrato(a), antes);
});

test("falhas de configuração, HTTP, conexão e conteúdo não geram documentos", () => {
  for (const resposta of [{ status: 403, texto: "{}" }, { status: 200, texto: "{}" },
    { status: 400, texto: JSON.stringify({ ok: false, erro: "Pedido inválido" }) }, null]) {
    const a = ambienteDiario();
    a.gerador = () => { if (!resposta) throw new Error("Conexão perdida"); return resposta; };
    assert.equal(a.global.gerarRelatorioDiario({ data: "2026-12-10" }).ok, false);
    assert.equal(a.pastaPlanilha.pastas.some((p) => p.nome === "Relatório Diário"), false);
  }
  const a = ambienteDiario();
  delete a.propriedades.CHAVE_GERADOR;
  assert.equal(a.global.gerarRelatorioDiario({ data: "2026-12-10" }).ok, false);
  assert.equal(a.pedidosGerador.length, 0);
});

test("janela valida o dia, evita envio duplo, recupera falhas e exibe links para baixar e abrir pasta", () => {
  const a = criarAmbiente();
  a.global.abrirRelatorioDiario();
  const html = a.telas.at(-1).texto;
  const elementos = {};
  for (const [, id] of html.matchAll(/id="([^"]+)"/g)) elementos[id] = {
    value: "", hidden: false, disabled: false, eventos: {},
    addEventListener(nome, f) { this.eventos[nome] = f; },
  };
  let sucesso, falha;
  const chamadas = [];
  const run = { withSuccessHandler(f) { sucesso = f; return run; }, withFailureHandler(f) { falha = f; return run; },
    gerarRelatorioDiario(pedido) { chamadas.push(simples(pedido)); } };
  vm.runInNewContext(/<script>([\s\S]*)<\/script>/.exec(html)[1], {
    document: { getElementById: (id) => elementos[id] }, google: { script: { run } },
  });
  const enviar = () => elementos.formulario.eventos.submit({ preventDefault() {} });
  enviar();
  assert.match(elementos.erro.textContent, /Informe a data/);
  elementos.data.value = "2026-12-12";
  enviar();
  assert.match(elementos.erro.textContent, /segunda a sexta/);
  assert.equal(chamadas.length, 0);
  elementos.data.value = "2026-12-10";
  enviar(); enviar();
  assert.deepEqual(chamadas, [{ data: "2026-12-10" }]);
  assert.equal(elementos.formulario.inert, true);
  falha();
  assert.equal(elementos.formulario.inert, false);
  assert.equal(elementos.gerar.disabled, false);
  assert.match(elementos.erro.textContent, /comunicação/);
  enviar();
  sucesso({ ok: false, erro: "Sem materiais" });
  assert.equal(elementos.erro.textContent, "Sem materiais");
  enviar();
  sucesso({ ok: true, data: "10/12/2026", nome: "Diário.docx", baixar: "https://drive.google.com/arquivo", abrirPasta: "https://drive.google.com/pasta" });
  assert.equal(elementos.formulario.hidden, true);
  assert.equal(elementos.pronto.hidden, false);
  assert.equal(elementos.baixar.href, "https://drive.google.com/arquivo");
  assert.equal(elementos.pasta.href, "https://drive.google.com/pasta");
  elementos.outro.eventos.click();
  assert.equal(elementos.formulario.hidden, false);
  assert.equal(elementos.formulario.inert, false);
  assert.equal(elementos.pronto.hidden, true);
});
