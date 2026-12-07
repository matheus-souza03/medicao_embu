const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { criarAmbiente, DOCX_FALSO } = require("./google_falso.js");

const RELE = "Relé fotoelétrico com capacidade de 1000W";
const CABO = "Cabo de cobre PP 2 x 2,5 mm²";
const LED = "Lâmpada LED 58W";
const CABECALHO = ["MATERIAL", "UNID.", "QUANTIDADE DISPONÍVEL", "QUANTIDADE HISTÓRICA DISPONIBILIZADA",
  "Outra coluna", "Mais uma coluna", "QUANTIDADE HISTÓRICA UTILIZADA"];
const simples = (valor) => JSON.parse(JSON.stringify(valor));
const chave = (a, nome) => a.global.lerHistoricoMateriais().itens.find((m) => m.material === nome).chave;
const pastaHistorico = (a) => a.relatorios().pastas.find((p) => p.nome === "Histórico de Materiais" && !p.isTrashed());
const arquivosAtivos = (pasta) => pasta.arquivos.filter((a) => !a.isTrashed());

function ambienteHistorico() {
  const a = criarAmbiente();
  // Os disponíveis e os lançamentos discordam de G: o relatório deve copiar somente A e G.
  a.entradas = a.criarAba("Entradas", [CABECALHO,
    [RELE, "un", 900, 1000, "", "", 5],
    [CABO, "m", 100, 200, "", "", 3.75],
    [LED, "un", 10, 20, "", "", 0],
  ]);
  a.criarAba("Lançamentos", [["Data", `${RELE} (QTD)`], ["01/11/2026", 99999]]);
  a.propriedades.PLANILHA_ANTIGOS_ID = "historico-sem-acesso";
  a.propriedadesDocumento.RELATORIO_PENDENTE = '{"nome":"Fotográfico pendente"}';
  a.propriedadesDocumento.ULTIMO_RELATORIO = '{"nome":"Fotográfico anterior"}';
  a.gerador = () => ({ status: 200, texto: JSON.stringify({ ok: true, docx_base64: DOCX_FALSO.toString("base64") }) });
  return a;
}

test("histórico usa somente os valores de MATERIAL e QUANTIDADE HISTÓRICA UTILIZADA de Entradas", () => {
  const a = ambienteHistorico();
  a.global.obterPlanilhaAntigos = () => assert.fail("Não deve consultar Lançamentos Antigos");
  a.planilha.getSpreadsheetTimeZone = () => assert.fail("Não deve procurar datas nos lançamentos");
  const pegarAba = a.planilha.getSheetByName.bind(a.planilha);
  a.planilha.getSheetByName = (nome) => {
    assert.equal(nome, "Entradas");
    return pegarAba(nome);
  };
  let leituras = 0;
  const ler = a.entradas.getDataRange.bind(a.entradas);
  a.entradas.getDataRange = () => { leituras++; return ler(); };
  const resumo = simples(a.global.lerHistoricoMateriais());
  assert.deepEqual(resumo.itens.map((m) => [m.material, m.quantidade, m.unidade]), [
    [RELE, 5, ""], [CABO, 3.75, ""], [LED, 0, ""],
  ]);
  assert.equal(leituras, 1);
  assert.equal(resumo.periodo, undefined);
});

test("identifica colunas pelo título, preserva nomes, ordem e linhas repetidas sem somar", () => {
  const a = criarAmbiente();
  const resumo = simples(a.global.materiaisHistoricosDeEntradas(
    ["Quantidade histórica utilizada", "Ignorada", "Material"],
    [[66, 999, "CABO PP 2.5 (METROS)"], ["2,5", 999, "Cabo antigo"],
      [3, 999, "Cabo antigo"], [0, 999, "Material fora do catálogo"], [8, 999, ""]],
  ));
  assert.deepEqual(resumo.itens.map((m) => [m.material, m.quantidade]), [
    ["CABO PP 2.5 (METROS)", 66], ["Cabo antigo", 2.5], ["Cabo antigo", 3], ["Material fora do catálogo", 0],
  ]);
  assert.equal(new Set(resumo.itens.map((m) => m.chave)).size, 4);
});

test("lê o resultado numérico da fórmula e preserva zero e valores negativos", () => {
  const a = ambienteHistorico();
  a.entradas.getRange(2, 7).setFormula("=D2-C2");
  // Resultados representa o valor que getValues recebe de uma fórmula calculada pelo Google.
  a.entradas.resultados["2:7"] = 36;
  a.entradas.dados[2][6] = -1.25;
  assert.deepEqual(simples(a.global.lerHistoricoMateriais()).itens.map((m) => m.quantidade), [36, -1.25, 0]);
});

test("abrir e gerar histórico não mudam abas, fechamento nem relatório pendente; só enviam os selecionados", () => {
  const a = ambienteHistorico();
  const retrato = () => JSON.stringify({
    abas: a.planilha.abas, propriedades: a.propriedades, documento: a.propriedadesDocumento,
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
  assert.deepEqual(pedido.materiais, [{ material: CABO, unidade: "", quantidade: 3.75 }]);
  assert.deepEqual(pedido.periodo, { inicio: "", fim: "" });
  assert.equal(pedido.servicos, undefined);
  assert.match(resultado.baixar, /^https:\/\/drive.google.com\//);
  assert.equal(resultado.nome, "Total histórico.docx");
  assert.equal(resultado.abrirPasta, pastaHistorico(a).getUrl());
  assert.deepEqual(a.relatorios().pastas.map((p) => p.nome), ["Histórico de Materiais"]);
  assert.deepEqual(arquivosAtivos(pastaHistorico(a)).map((f) => f.getName()), ["Total histórico.docx"]);
});

test("ao gerar relê Entradas e substitui o histórico anterior na mesma pasta, sem sufixo no nome", () => {
  const a = ambienteHistorico();
  const materiais = [a.global.dadosDoHistoricoMateriais().materiais[0].chave];
  a.entradas.dados[1][6] = 36;
  const pedido = { nome_arquivo: "Total", materiais };
  assert.equal(a.global.gerarHistoricoMateriais(pedido).ok, true);
  assert.equal(JSON.parse(a.pedidosGerador[0].params.payload).materiais[0].quantidade, 36);
  const pasta = pastaHistorico(a);
  const primeiro = arquivosAtivos(pasta)[0];
  const segundo = a.global.gerarHistoricoMateriais(pedido);
  assert.equal(segundo.ok, true);
  assert.equal(segundo.nome, "Total.docx");
  assert.equal(segundo.abrirPasta, pasta.getUrl());
  assert.equal(primeiro.isTrashed(), true);
  assert.deepEqual(arquivosAtivos(pasta).map((f) => f.getName()), ["Total.docx"]);
  assert.notEqual(arquivosAtivos(pasta)[0].getId(), primeiro.getId());
  a.entradas.dados[1][0] = "Material trocado";
  assert.match(a.global.gerarHistoricoMateriais(pedido).erro, /lista de materiais mudou/);
});

test("nome diferente substitui os DOCX anteriores somente na pasta Histórico de Materiais", () => {
  const a = ambienteHistorico();
  const relatorios = a.global.procurarPastaAoLado(a.planilha, "Relatórios", true);
  const foto = relatorios.createFolder("Relatório fotográfico 1");
  const docx = foto.createFile({ nome: "Relatório fotográfico 1.docx", tipo: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  const saldo = foto.createFile({ nome: "Relatório fotográfico 1 - saldo de materiais.docx", tipo: docx.tipo });
  const pasta = relatorios.createFolder("Histórico de Materiais");
  const antigo = pasta.createFile({ nome: "Histórico antigo.docx", tipo: docx.tipo });
  const outro = pasta.createFile({ nome: "Outro total.docx", tipo: docx.tipo });
  const nota = pasta.createFile({ nome: "Anotações.txt", tipo: "text/plain" });
  const pedido = { nome_arquivo: "Novo histórico", materiais: [chave(a, CABO)] };
  const r = a.global.gerarHistoricoMateriais(pedido);
  assert.equal(r.ok, true, r.erro);
  assert.equal(r.nome, "Novo histórico.docx");
  assert.equal(antigo.isTrashed(), true);
  assert.equal(outro.isTrashed(), true);
  assert.equal(nota.isTrashed(), false);
  assert.equal(docx.isTrashed(), false);
  assert.equal(saldo.isTrashed(), false);
  assert.deepEqual(arquivosAtivos(pasta).map((f) => f.getName()), ["Anotações.txt", "Novo histórico.docx"]);
  assert.deepEqual(relatorios.pastas.map((p) => p.nome), ["Relatório fotográfico 1", "Histórico de Materiais"]);
});

test("falha na geração ou gravação preserva o arquivo anterior", () => {
  for (const falha of ["gerador", "drive"]) {
    const a = ambienteHistorico();
    const pedido = { nome_arquivo: "Total", materiais: [chave(a, RELE)] };
    assert.equal(a.global.gerarHistoricoMateriais(pedido).ok, true);
    const pasta = pastaHistorico(a);
    const anterior = arquivosAtivos(pasta)[0];
    if (falha === "gerador") a.gerador = () => ({ status: 500, texto: "{}" });
    else pasta.createFile = () => { throw new Error("Falha ao salvar no Drive"); };
    const r = a.global.gerarHistoricoMateriais(pedido);
    assert.equal(r.ok, false);
    assert.equal(anterior.isTrashed(), false);
    assert.deepEqual(arquivosAtivos(pasta), [anterior]);
  }
});

test("outro salvamento em andamento impede a troca e mantém o histórico anterior", () => {
  const a = ambienteHistorico();
  const pedido = { nome_arquivo: "Total", materiais: [chave(a, RELE)] };
  assert.equal(a.global.gerarHistoricoMateriais(pedido).ok, true);
  const anterior = arquivosAtivos(pastaHistorico(a))[0];
  const gerador = a.gerador;
  a.gerador = (...args) => { a.travaLivre = false; return gerador(...args); };
  const r = a.global.gerarHistoricoMateriais(pedido);
  assert.equal(r.ok, false);
  assert.match(r.erro, /planilha está ocupada/);
  assert.equal(anterior.isTrashed(), false);
  assert.deepEqual(arquivosAtivos(pastaHistorico(a)), [anterior]);
});

test("não reutiliza uma pasta na lixeira e informa falha ao excluir o anterior", () => {
  const a = ambienteHistorico();
  const relatorios = a.global.procurarPastaAoLado(a.planilha, "Relatórios", true);
  const apagada = relatorios.createFolder("Histórico de Materiais");
  apagada.lixeira = true;
  const pedido = { nome_arquivo: "Total", materiais: [chave(a, RELE)] };
  assert.equal(a.global.gerarHistoricoMateriais(pedido).ok, true);
  const pasta = pastaHistorico(a);
  assert.notEqual(pasta, apagada);
  const anterior = arquivosAtivos(pasta)[0];
  anterior.setTrashed = () => { throw new Error("Sem permissão para excluir"); };
  const r = a.global.gerarHistoricoMateriais(pedido);
  assert.equal(r.ok, false);
  assert.match(r.erro, /novo histórico foi salvo.*não foi possível/);
  assert.equal(arquivosAtivos(pasta).length, 2);
});

test("células vazias e quantidades inválidas não viram zero", () => {
  for (const valor of ["", "#REF!", "#VALUE!", "texto", null]) {
    const a = ambienteHistorico();
    a.entradas.dados[1][6] = valor;
    const dados = a.global.dadosDoHistoricoMateriais();
    assert.equal(dados.materiais[0].quantidade, "a conferir");
    const r = a.global.gerarHistoricoMateriais({ nome_arquivo: "Total", materiais: [dados.materiais[0].chave] });
    assert.equal(r.ok, false);
    assert.match(r.erro, /Entradas, linha 2.*QUANTIDADE HISTÓRICA UTILIZADA/);
    assert.equal(a.pedidosGerador.length, 0);
    // Um erro em outra linha não impede gerar o material válido selecionado.
    assert.equal(a.global.gerarHistoricoMateriais({ nome_arquivo: "Total", materiais: [chave(a, CABO)] }).ok, true);
  }
});

test("colunas ausentes ou repetidas e aba ausente produzem erros claros", () => {
  const a = criarAmbiente();
  assert.match(a.global.dadosDoHistoricoMateriais().erro, /aba "Entradas" não foi encontrada/);
  for (const titulos of [["MATERIAL", "QUANTIDADE HISTÓRICA DISPONIBILIZADA"],
    ["QUANTIDADE HISTÓRICA UTILIZADA"], ["MATERIAL", "MATERIAL", "QUANTIDADE HISTÓRICA UTILIZADA"]]) {
    assert.throws(() => a.global.materiaisHistoricosDeEntradas(titulos, []), /coluna/);
  }
});

test("exige seleção válida e materiais na aba; com trava ocupada avisa sem esperar", () => {
  const a = ambienteHistorico();
  for (const materiais of [[], ["inexistente"], [null]]) {
    assert.equal(a.global.gerarHistoricoMateriais({ nome_arquivo: "Total", materiais }).ok, false);
  }
  const material = chave(a, RELE);
  a.entradas.dados = [CABECALHO];
  assert.match(a.global.gerarHistoricoMateriais({ nome_arquivo: "Total", materiais: [material] }).erro, /não tem materiais/);
  a.global.LockService.getScriptLock = () => ({
    tryLock(espera) { assert.equal(espera, 0); return false; },
    releaseLock() { assert.fail("Não adquiriu a trava"); },
  });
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
  assert.equal(elementos.lista.filhos.length, 3);
  const linha = elementos.lista.filhos.find((l) => l.filhos[0].value === chave(a, CABO));
  assert.equal(linha.filhos[1].textContent, `${CABO} — 3,75`);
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
