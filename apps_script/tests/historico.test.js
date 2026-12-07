const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { criarAmbiente, DOCX_FALSO } = require("./google_falso.js");

const RELE = "Relé fotoelétrico com capacidade de 1000W";
const CABO = "Cabo de cobre PP 2 x 2,5 mm²";
const LED = "Lâmpada LED 58W";
const CABECALHO = ["ID", "Data", `${RELE} (QTD)`, "Cabo", "Cabo (metros)", "Lâmpada", "Lâmpada (QTD)"];
const simples = (valor) => JSON.parse(JSON.stringify(valor));
const chave = (a, nome) => a.global.normalizarMaterial(nome);

function ambienteHistorico() {
  const a = criarAmbiente();
  a.criarAba("Lançamentos", [CABECALHO, ["novo", "07/12/2026", 2, CABO, "2,5", LED, 1]]);
  // Total recebido propositalmente diferente do usado: o histórico não pode somar Entradas.
  a.criarAba("Entradas", [["MATERIAL", "QUANTIDADE", "QUANTIDADE HISTÓRICA"], [RELE, 900, 1000]]);
  const antigos = a.global.obterPlanilhaAntigos(a.planilha, true);
  const aba = a.global.obterAbaAntigos(antigos);
  // Nome antigo do cabo e uma cópia remanescente da linha atual (mesmo ID).
  aba.dados = [CABECALHO, ["antigo", "01/11/2026", 3, "CABO PP 2.5 (METROS)", "1,25", "", ""],
    ["novo", "07/12/2026", 2, CABO, "2,5", LED, 1]];
  a.propriedades.PLANILHA_ANTIGOS_ID = antigos.getId();
  a.propriedadesDocumento.RELATORIO_PENDENTE = '{"nome":"Fotográfico pendente"}';
  a.propriedadesDocumento.ULTIMO_RELATORIO = '{"nome":"Fotográfico anterior"}';
  a.gerador = () => ({ status: 200, texto: JSON.stringify({ ok: true, docx_base64: DOCX_FALSO.toString("base64") }) });
  a.antigos = antigos;
  return a;
}

test("histórico soma antigos e atuais uma vez por ID, com nomes antigos e quantidades decimais", () => {
  const a = ambienteHistorico();
  const resumo = simples(a.global.lerHistoricoMateriais());
  assert.equal(resumo.lancamentos, 2);
  assert.equal(resumo.itens.find((m) => m.material === RELE).quantidade, 5);
  assert.equal(resumo.itens.find((m) => m.material === CABO).quantidade, 3.75);
  assert.equal(resumo.itens.find((m) => m.material === LED).quantidade, 1);
  assert.deepEqual(resumo.periodo, { inicio: "01/11/2026", fim: "07/12/2026" });
});

test("histórico interpreta as colunas pelo nome, preserva linhas sem ID e inclui materiais antigos fora do catálogo", () => {
  const a = criarAmbiente();
  const resumo = simples(a.global.resumirHistoricoMateriais([
    { nome: "Antigos", cabecalho: ["Cabo (metros)", "Data", "Cabo"], linhas: [[1.1, "01/11/2026", "Cabo antigo"], [2.2, "02/11/2026", "Cabo antigo"]] },
    { nome: "Atuais", cabecalho: ["Cabo", "Cabo (metros)"], linhas: [["Cabo antigo", "3,3"]] },
  ]));
  assert.equal(resumo.itens.find((m) => m.material === "Cabo antigo").quantidade, 6.6);
  assert.equal(resumo.lancamentos, 3);
});

test("abrir e gerar histórico não mudam abas, fechamento nem relatório pendente; só enviam os selecionados", () => {
  const a = ambienteHistorico();
  const retrato = () => JSON.stringify({
    abas: a.planilha.abas, antigos: a.antigos.abas, propriedades: a.propriedades, documento: a.propriedadesDocumento,
  });
  const antes = retrato();
  a.global.abrirHistoricoMateriais();
  assert.equal(a.telas.at(-1).titulo, "Total de materiais usados");
  assert.ok(a.telas.at(-1).texto.includes("Selecionar todos"));
  const resultado = simples(a.global.gerarHistoricoMateriais({ nome_arquivo: "Total histórico", materiais: [chave(a, CABO)] }));
  assert.equal(resultado.ok, true, resultado.erro);
  assert.equal(retrato(), antes);
  const chamada = a.pedidosGerador[0];
  assert.equal(chamada.url, "https://gerador.exemplo/gerar-historico");
  assert.equal(chamada.params.headers["X-Chave"], "chave-de-teste");
  const pedido = JSON.parse(chamada.params.payload);
  assert.deepEqual(pedido.materiais, [{ material: CABO, unidade: "m", quantidade: 3.75 }]);
  assert.equal(pedido.servicos, undefined);
  assert.match(resultado.baixar, /^https:\/\/drive.google.com\//);
  assert.equal(resultado.nome, "Total histórico.docx");
});

test("ao gerar relê os lançamentos e nomes repetidos não substituem documentos", () => {
  const a = ambienteHistorico();
  a.global.dadosDoHistoricoMateriais();
  a.aba().dados.push(["mais-um", "08/12/2026", 4, "", "", "", ""]);
  const pedido = { nome_arquivo: "Total", materiais: [chave(a, RELE)] };
  assert.equal(a.global.gerarHistoricoMateriais(pedido).ok, true);
  assert.equal(JSON.parse(a.pedidosGerador[0].params.payload).materiais[0].quantidade, 9);
  const segundo = a.global.gerarHistoricoMateriais(pedido);
  assert.equal(segundo.ok, true);
  assert.notEqual(segundo.nome, "Total.docx");
});

test("exige uma seleção válida e impede total incompleto de material com quantidade inválida", () => {
  const a = ambienteHistorico();
  a.aba().dados.push(["erro", "08/12/2026", "texto", "", "", "", ""]);
  for (const materiais of [[], ["inexistente"], [null]]) {
    assert.equal(a.global.gerarHistoricoMateriais({ nome_arquivo: "Total", materiais }).ok, false);
  }
  assert.match(a.global.gerarHistoricoMateriais({ nome_arquivo: "Total", materiais: [chave(a, RELE)] }).erro, /confira a quantidade/);
  assert.equal(a.pedidosGerador.length, 0);
  // Um erro de relé não impede gerar o total correto do cabo.
  assert.equal(a.global.gerarHistoricoMateriais({ nome_arquivo: "Total", materiais: [chave(a, CABO)] }).ok, true);
});

test("sem arquivo antigo, usa atuais; histórico inacessível ou planilha ocupada não produz total parcial", () => {
  const a = criarAmbiente();
  a.criarAba("Lançamentos", [CABECALHO, ["novo", "07/12/2026", 2, "", "", "", ""]]);
  assert.equal(a.global.lerHistoricoMateriais().lancamentos, 1);
  a.propriedades.PLANILHA_ANTIGOS_ID = "apagado";
  assert.match(a.global.dadosDoHistoricoMateriais().erro, /não está acessível/);
  delete a.propriedades.PLANILHA_ANTIGOS_ID;
  a.travaLivre = false;
  assert.match(a.global.dadosDoHistoricoMateriais().erro, /envio do celular/);
});

test("falha HTTP, resposta inválida ou chave errada não salvam relatório", () => {
  for (const resposta of [
    { status: 403, texto: "{}" }, { status: 200, texto: "{}" },
    { status: 400, texto: JSON.stringify({ ok: false, erro: "Pedido inválido" }) },
  ]) {
    const a = ambienteHistorico();
    a.gerador = () => resposta;
    const r = a.global.gerarHistoricoMateriais({ nome_arquivo: "Total", materiais: [chave(a, CABO)] });
    assert.equal(r.ok, false);
    assert.equal(a.pastaPlanilha.pastas.some((p) => p.nome === "Relatórios"), false);
  }
});

test("janela envia somente a seleção, permite marcar todos e mostra o resultado ou a falha", () => {
  const a = ambienteHistorico();
  a.global.abrirHistoricoMateriais();
  const html = a.telas.at(-1).texto;
  const elementos = {};
  const criar = () => ({ value: "", checked: false, hidden: false, filhos: [], eventos: {},
    addEventListener(nome, f) { this.eventos[nome] = f; }, appendChild(filho) { this.filhos.push(filho); } });
  for (const [, id] of html.matchAll(/id="([^"]+)"/g)) elementos[id] = criar();
  let chamada, sucesso, falha;
  const run = {
    withSuccessHandler(f) { sucesso = f; return run; }, withFailureHandler(f) { falha = f; return run; },
    gerarHistoricoMateriais(pedido) { chamada = simples(pedido); },
  };
  vm.runInNewContext(/<script>([\s\S]*)<\/script>/.exec(html)[1], {
    document: { getElementById: (id) => elementos[id], createElement: criar }, google: { script: { run } },
  });
  assert.equal(elementos.gerar.disabled, true);
  const caixa = elementos.lista.filhos.find((l) => l.filhos[0].value === chave(a, CABO)).filhos[0];
  caixa.checked = true;
  caixa.eventos.change();
  assert.equal(elementos.todos.indeterminate, true);
  elementos.formulario.eventos.submit({ preventDefault() {} });
  assert.deepEqual(chamada.materiais, [chave(a, CABO)]);
  assert.equal(elementos.formulario.inert, true);
  falha();
  assert.equal(elementos.formulario.inert, false);
  assert.match(elementos.erro.textContent, /comunicação/);
  elementos.todos.checked = true;
  elementos.todos.eventos.change();
  elementos.formulario.eventos.submit({ preventDefault() {} });
  assert.equal(chamada.materiais.length, elementos.lista.filhos.length);
  sucesso({ ok: true, nome: "Total.docx", baixar: "https://drive.google.com/arquivo", abrirPasta: "https://drive.google.com/pasta" });
  assert.equal(elementos.formulario.hidden, true);
  assert.equal(elementos.pronto.hidden, false);
  assert.equal(elementos.arquivo.textContent, "Total.docx");
});
