// A janela do "Gerar relatório" (Janela.html) com um navegador mínimo imitado: roda o JavaScript da página,
// ligado ao script imitado (tests/google_falso.js) pelo google.script.run.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { criarAmbiente, geradorFalso, CODIGO_TESTE } = require("./google_falso.js");
const L = require("../Logica.gs");

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");
const TELAS = ["inicio", "gerando", "pronto", "erro", "fechado"];

function ambienteCom(linhas) {
  const ambiente = criarAmbiente();
  ambiente.criarAba("Entradas", [["MATERIAL", "QUANTIDADE"], ["RELÉ (UNIDADE)", 240], ["Fita isolante", 2]]);
  for (let n = 1; n <= linhas; n++) {
    ambiente.post({
      versao: L.VERSAO_CONTRATO, aparelho: CODIGO_TESTE, id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
      registrado_em: "2026-11-18T14:05:00-03:00", logradouro: `Rua ${n}`, bairro: "Centro", numero: String(n), data: `2026-11-${10 + n}`,
      rele_qtd: "1", fita_isolante_qtd: "1", lampada: n === 2 ? "Lâmpada LED 58W" : "", lampada_qtd: n === 2 ? "" : "",
      foto_antes: { tipo: "image/jpeg", base64: JPEG }, foto_depois: { tipo: "image/jpeg", base64: JPEG },
    });
  }
  geradorFalso(ambiente);
  return ambiente;
}

/** Abre a janela e roda a página num "navegador" com só o que ela usa. */
function abrirJanela(ambiente) {
  ambiente.global.abrirRelatorio();
  const html = ambiente.telas.at(-1).texto;
  const pagina = { elementos: {}, chamadas: [], fechada: false, foco: null };
  const criarElemento = (tag, atributos) => {
    const elemento = {
      tag, value: "", href: "", className: "", disabled: false, hidden: /\shidden(\s|>|$)/.test((atributos || "") + ">"),
      atributos: {}, ouvintes: {}, filhos: [],
      setAttribute(nome, valor) { this.atributos[nome] = valor; },
      addEventListener(evento, funcao) { this.ouvintes[evento] = funcao; },
      focus() { pagina.foco = this.id; },
      appendChild(filho) { this.filhos.push(filho); },
    };
    // textContent = "" também limpa os filhos (como no navegador).
    let texto = "";
    Object.defineProperty(elemento, "textContent", { get: () => texto, set: (valor) => { texto = String(valor); elemento.filhos = []; } });
    return elemento;
  };
  for (const [, tag, atributos] of html.matchAll(/<(\w+)([^>]*\sid="[^"]+"[^>]*)>/g)) {
    const id = /\sid="([^"]+)"/.exec(atributos)[1];
    pagina.elementos[id] = Object.assign(criarElemento(tag, atributos), { id });
  }
  const botoesFechar = [...html.matchAll(/<button[^>]*data-fechar[^>]*>/g)].map(() => criarElemento("button"));
  const runner = () => {
    const chamada = {};
    const proxy = new Proxy({}, {
      get(_, nome) {
        if (nome === "withSuccessHandler") return (f) => ((chamada.sucesso = f), proxy);
        if (nome === "withFailureHandler") return (f) => ((chamada.falha = f), proxy);
        return (...args) => { chamada.funcao = nome; chamada.args = args; pagina.chamadas.push(chamada); };
      },
    });
    return proxy;
  };
  const contexto = {
    document: {
      getElementById: (id) => pagina.elementos[id],
      createElement: (tag) => criarElemento(tag),
      querySelectorAll: () => botoesFechar,
    },
    google: { script: { get run() { return runner(); }, host: { close: () => (pagina.fechada = true) } } },
    setInterval: () => 1, clearInterval: () => {}, Date, JSON, String, Math, Array, Boolean, Object,
  };
  vm.runInNewContext(/<script>([\s\S]*)<\/script>/.exec(html)[1], contexto);
  /** Roda no script imitado a função que a página chamou e devolve a resposta à página. */
  pagina.responder = () => {
    const chamada = pagina.chamadas.at(-1);
    chamada.sucesso(JSON.parse(JSON.stringify(ambiente.global[chamada.funcao](...chamada.args))));
  };
  pagina.falhar = (mensagem) => pagina.chamadas.at(-1).falha(new Error(mensagem));
  pagina.telaVisivel = () => TELAS.filter((tela) => !pagina.elementos[`tela-${tela}`].hidden);
  pagina.enviar = () => pagina.elementos.formulario.ouvintes.submit({ preventDefault() {} });
  pagina.clicarFechar = () => botoesFechar.forEach((botao) => botao.ouvintes.click && botao.ouvintes.click());
  pagina.textos = (id) => pagina.elementos[id].filhos.map((filho) => filho.textContent);
  pagina.tabela = () => pagina.elementos.saldo.filhos.map((linha) => linha.filhos.map((celula) => celula.textContent + (/negativo/.test(celula.className) ? " (vermelho)" : "")));
  return pagina;
}

test("janela: início com o lembrete, os lançamentos, a sugestão, a prévia do saldo e os avisos", () => {
  const ambiente = ambienteCom(3);
  const pagina = abrirJanela(ambiente);
  const { elementos } = pagina;
  assert.deepEqual(pagina.telaVisivel(), ["inicio"]);
  assert.equal(elementos.lembrete.textContent, 'Antes de gerar, confira se o celular de cada técnico mostra "Tudo enviado".');
  assert.equal(elementos.lancamentos.textContent, "Lançamentos: 3, de 11/11/2026 a 13/11/2026.");
  assert.equal(elementos.nome_arquivo.value, "Relatório fotográfico 11-11-2026 a 13-11-2026");
  assert.deepEqual(pagina.tabela(), [
    ["Relé fotoelétrico com capacidade de 1000W", "un", "240", "3", "237"],
    ["Fita isolante", "rl", "2", "3", "−1 (vermelho)"],
  ]);
  assert.equal(elementos["tabela-saldo"].hidden, false);
  assert.equal(elementos["saldo-vazio"].hidden, true);
  assert.deepEqual(pagina.textos("avisos"), ["Saldo negativo: Fita isolante (−1 rl)."]);
  assert.equal(elementos["caixa-avisos"].hidden, false);
  assert.equal(elementos["caixa-bloqueios"].hidden, true);
  assert.equal(elementos["falta-configurar"].textContent, "");
  assert.equal(elementos.gerar.disabled, false);
  assert.equal(pagina.foco, "gerar");
  // O HTML final não tem marcador sobrando e o código da página é JavaScript válido.
  const html = ambiente.telas.at(-1).texto;
  assert.doesNotMatch(html, /<\?/);
  assert.doesNotThrow(() => new vm.Script(/<script>([\s\S]*)<\/script>/.exec(html)[1]));
});

test("janela: nome vazio mostra o erro no campo sem chamar o script", () => {
  const pagina = abrirJanela(ambienteCom(1));
  pagina.elementos.nome_arquivo.value = "   ";
  pagina.enviar();
  assert.equal(pagina.elementos["erro-nome_arquivo"].textContent, "Digite o nome do arquivo.");
  assert.equal(pagina.elementos.nome_arquivo.atributos["aria-invalid"], "true");
  assert.equal(pagina.foco, "nome_arquivo");
  assert.equal(pagina.chamadas.length, 0);
  assert.deepEqual(pagina.telaVisivel(), ["inicio"]);
});

test("janela: gerar, ver o relatório pronto e fechar o relatório", () => {
  const ambiente = ambienteCom(3);
  const pagina = abrirJanela(ambiente);
  const { elementos } = pagina;
  pagina.enviar();
  assert.deepEqual(pagina.telaVisivel(), ["gerando"]);
  assert.equal(pagina.chamadas.at(-1).funcao, "gerarRelatorio");
  assert.deepEqual(JSON.parse(JSON.stringify(pagina.chamadas.at(-1).args)), [{ nome_arquivo: "Relatório fotográfico 11-11-2026 a 13-11-2026" }]);

  pagina.responder();
  assert.deepEqual(pagina.telaVisivel(), ["pronto"]);
  assert.equal(elementos["titulo-pronto"].textContent, "Relatório pronto: Relatório fotográfico 11-11-2026 a 13-11-2026.docx (3 serviços, 4 páginas).");
  const [pasta] = ambiente.relatorios().pastas;
  const [docx, saldo] = pasta.arquivos;
  assert.equal(
    elementos["texto-pasta"].textContent,
    'Na pasta "Relatório fotográfico 11-11-2026 a 13-11-2026", dentro de "Relatórios": o relatório, o saldo de materiais e as ocorrências.'
  );
  assert.equal(elementos.baixar.href, `https://drive.google.com/uc?export=download&id=${docx.id}`);
  assert.equal(elementos["baixar-saldo"].href, `https://drive.google.com/uc?export=download&id=${saldo.id}`);
  assert.equal(elementos["abrir-pasta"].href, pasta.getUrl());
  assert.deepEqual(pagina.textos("ocorrencias"), ["Linha 3 (Rua 2, 2 — Centro): Lâmpada LED 58W sem quantidade."]);
  assert.equal(elementos["mais-ocorrencias"].textContent, "");
  assert.match(elementos["texto-fechar"].textContent, /^Ao fechar o relatório, os 3 lançamentos vão para a planilha "Lançamentos Antigos"/);
  assert.equal(ambiente.aba().getLastRow(), 4); // nada saiu ainda

  elementos["fechar-relatorio"].ouvintes.click();
  assert.equal(elementos["fechar-relatorio"].disabled, true); // não fecha duas vezes
  assert.equal(elementos["agora-nao"].disabled, true);
  assert.equal(pagina.chamadas.at(-1).funcao, "confirmarFechamento");
  pagina.responder();
  assert.deepEqual(pagina.telaVisivel(), ["fechado"]);
  assert.equal(
    elementos["texto-conclusao"].textContent,
    'Pronto. Os 3 lançamentos foram para a planilha "Lançamentos Antigos" (linhas 2 a 4). Na aba "Entradas", a QUANTIDADE agora é o saldo.'
  );
  assert.equal(elementos["abrir-antigos"].textContent, 'Abrir a planilha "Lançamentos Antigos"');
  assert.equal(elementos["abrir-antigos"].href, ambiente.antigos().getUrl());
  assert.equal(ambiente.aba().getLastRow(), 1);
  pagina.clicarFechar();
  assert.equal(pagina.fechada, true);
});

test("janela: Agora não fecha sem mudar nada; a planilha mudou volta com a mensagem para gerar de novo", () => {
  const ambiente = ambienteCom(2);
  const pagina = abrirJanela(ambiente);
  pagina.enviar();
  pagina.responder();
  pagina.elementos["agora-nao"].ouvintes.click();
  assert.equal(pagina.fechada, true);
  assert.equal(ambiente.aba().getLastRow(), 3);
  assert.equal(ambiente.antigos(), null);

  ambiente.aba().dados[1][1] = "Rua 1 corrigida";
  pagina.elementos["fechar-relatorio"].ouvintes.click();
  pagina.responder();
  assert.deepEqual(pagina.telaVisivel(), ["erro"]);
  assert.equal(pagina.elementos["mensagem-erro"].textContent, "A planilha mudou desde que o relatório foi gerado. Gere de novo.");
  assert.equal(pagina.elementos.voltar.hidden, true); // fecha e abre a janela de novo (os números mudaram)
});

test("janela: erro ao fechar aparece logo acima dos botões, e dá para tentar de novo", () => {
  const ambiente = ambienteCom(2);
  const pagina = abrirJanela(ambiente);
  pagina.enviar();
  pagina.responder();
  ambiente.travaLivre = false;
  pagina.elementos["fechar-relatorio"].ouvintes.click();
  pagina.responder();
  assert.deepEqual(pagina.telaVisivel(), ["pronto"]);
  assert.match(pagina.elementos["erro-fechar"].textContent, /^Um envio do celular está sendo gravado agora\. Nada foi alterado\./);
  assert.equal(pagina.elementos["fechar-relatorio"].disabled, false);
  ambiente.travaLivre = true;
  pagina.elementos["fechar-relatorio"].ouvintes.click();
  pagina.responder();
  assert.deepEqual(pagina.telaVisivel(), ["fechado"]);
});

test("janela: erro do gerador e falha de conexão mostram a mensagem; Voltar leva ao início", () => {
  const ambiente = ambienteCom(2);
  ambiente.gerador = () => ({ status: 403, texto: '{"ok": false, "erro": "Acesso negado."}' });
  const pagina = abrirJanela(ambiente);
  pagina.enviar();
  pagina.responder();
  assert.deepEqual(pagina.telaVisivel(), ["erro"]);
  assert.equal(pagina.elementos["mensagem-erro"].textContent, "O código secreto do gerador não confere. Confira CHAVE_GERADOR nas Propriedades do script.");
  pagina.elementos.voltar.ouvintes.click();
  assert.deepEqual(pagina.telaVisivel(), ["inicio"]);
  assert.equal(pagina.elementos.gerar.disabled, false);

  pagina.enviar();
  pagina.falhar("Tempo esgotado.");
  assert.equal(pagina.elementos["mensagem-erro"].textContent, "Não foi possível falar com a planilha: Tempo esgotado. Tente de novo.");
});

test("janela: gerador não configurado, bloqueio na aba Entradas ou aba Lançamentos vazia desativam o botão", () => {
  const semGerador = ambienteCom(2);
  semGerador.propriedades.CHAVE_GERADOR = "";
  const pagina = abrirJanela(semGerador);
  assert.equal(pagina.elementos.gerar.disabled, true);
  assert.match(pagina.elementos["falta-configurar"].textContent, /falta preencher CHAVE_GERADOR nas Propriedades do script/);
  pagina.enviar();
  assert.equal(pagina.chamadas.length, 0);

  const bloqueada = ambienteCom(2);
  bloqueada.entradas().dados[2][1] = "duas"; // QUANTIDADE da fita
  const comBloqueio = abrirJanela(bloqueada);
  assert.equal(comBloqueio.elementos.gerar.disabled, true);
  assert.equal(comBloqueio.elementos["caixa-bloqueios"].hidden, false);
  assert.deepEqual(comBloqueio.textos("bloqueios"), ['Na aba "Entradas", linha 3: a QUANTIDADE "duas" não é um número.']);

  const vazia = abrirJanela(criarAmbiente());
  assert.equal(vazia.elementos.lancamentos.textContent, 'A aba "Lançamentos" não tem lançamentos. Não há o que colocar no relatório.');
  assert.equal(vazia.elementos.gerar.disabled, true);
  assert.equal(vazia.elementos["tabela-saldo"].hidden, true);
  assert.equal(vazia.elementos["saldo-vazio"].hidden, false);
});

test("janela: se a planilha não puder ser lida, abre já na tela de erro", () => {
  const ambiente = ambienteCom(1);
  ambiente.entradas().falharAoGravar = "Sem permissão para editar";
  const pagina = abrirJanela(ambiente);
  assert.deepEqual(pagina.telaVisivel(), ["erro"]);
  assert.match(pagina.elementos["mensagem-erro"].textContent, /^Não foi possível ler a planilha: Sem permissão para editar\./);
  assert.equal(pagina.elementos.voltar.hidden, true);
});
