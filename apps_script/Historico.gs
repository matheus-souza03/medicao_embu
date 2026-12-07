// Relatório independente do consumo histórico. Só lê os lançamentos e salva um novo .docx;
// não prepara Entradas, não fecha relatórios e não altera as propriedades de fechamento.

function abrirHistoricoMateriais() {
  const modelo = HtmlService.createTemplateFromFile("JanelaHistorico");
  modelo.dados = jsonParaScript(dadosDoHistoricoMateriais());
  SpreadsheetApp.getUi().showModalDialog(modelo.evaluate().setWidth(640).setHeight(760), "Total de materiais usados");
}

function dadosDoHistoricoMateriais() {
  try {
    const resumo = lerHistoricoMateriais();
    return {
      materiais: resumo.itens.map((item) => ({
        chave: item.chave, material: item.material, unidade: item.unidade,
        quantidade: formatarNumero(item.quantidade), erro: item.erros.slice(0, 10).join(" "),
      })),
      nome: "Total de materiais usados",
      erro: lerConfiguracaoGerador().erro || "",
    };
  } catch (erro) {
    return { erro: `Não foi possível ler o histórico: ${mensagemDe(erro)}`, materiais: [] };
  }
}

/** A mesma trava do fechamento evita ler uma linha enquanto ela muda de planilha. */
function lerHistoricoMateriais() {
  const trava = LockService.getScriptLock();
  if (!trava.tryLock(ESPERA_TRAVA_MS)) throw new Error(MENSAGEM_ENVIO_GRAVANDO);
  try {
    const planilha = SpreadsheetApp.getActiveSpreadsheet();
    const antigos = obterPlanilhaAntigos(planilha, false);
    if (!antigos && PropertiesService.getScriptProperties().getProperty(PROPRIEDADE_PLANILHA_ANTIGOS)) {
      throw new Error('A planilha "Lançamentos Antigos" não está acessível. Confira o acesso antes de gerar o total.');
    }
    const fontes = [];
    [antigos, planilha].filter(Boolean).forEach((origem) => {
      const aba = origem.getSheetByName(NOME_ABA);
      if (!aba) {
        if (origem === antigos) throw new Error('A aba "Lançamentos" não foi encontrada em "Lançamentos Antigos".');
        return;
      }
      fontes.push({ nome: origem === antigos ? NOME_PLANILHA_ANTIGOS : NOME_ABA,
        cabecalho: lerLinhaDoCabecalho(aba), linhas: lerLinhas(aba, aba.getLastRow()) });
    });
    return resumirHistoricoMateriais(fontes, (data) => Utilities.formatDate(data, planilha.getSpreadsheetTimeZone(), "dd/MM/yyyy"));
  } finally {
    trava.releaseLock();
  }
}

/** Soma só consumo registrado, nunca a QUANTIDADE HISTÓRICA de Entradas (que é recebimento). */
function resumirHistoricoMateriais(fontes, formatarData) {
  formatarData = formatarData || textoDaCelula;
  const itens = new Map();
  const catalogo = new Map(catalogoDeMateriais().map((m) => [normalizarMaterial(m.nome), m]));
  const adicionar = (nome, unidade) => {
    const material = nomeDoMaterial(nome);
    const chave = normalizarMaterial(material);
    const conhecido = catalogo.get(chave);
    if (!itens.has(chave)) itens.set(chave, {
      chave: chave, material: conhecido ? conhecido.nome : material,
      unidade: (conhecido && conhecido.unidade) || unidade || "un", quantidade: 0, erros: [],
    });
    return itens.get(chave);
  };
  catalogo.forEach((m) => adicionar(m.nome, m.unidade));
  const vistos = new Set();
  const datas = [];
  let lancamentos = 0;
  fontes.forEach((fonte) => {
    const indices = posicoesColunas(fonte.cabecalho).indices;
    fonte.linhas.forEach((linha, k) => {
      if (linhaVazia(linha)) return;
      const valor = (chave) => indices[chave] === undefined ? "" : linha[indices[chave]];
      // No caso de uma cópia remanescente nas duas planilhas, o ID garante contagem única.
      const id = textoDaCelula(valor("id"));
      if (id && vistos.has(id)) return;
      if (id) vistos.add(id);
      lancamentos++;
      const data = valor("data");
      const texto = ehData(data) && !isNaN(data.getTime()) ? formatarData(data) : textoDaCelula(data);
      const dia = chaveDoDia(texto);
      if (dia) datas.push({ dia: dia, texto: texto });
      camposDeQuantidade().forEach((campo) => {
        const quantidade = numeroDaCelula(valor(campo.campo.chave));
        const tipo = campo.tipo ? textoDaCelula(valor(campo.tipo.chave)) : "";
        if (quantidade === null && !tipo) return;
        if (campo.tipo && !tipo) {
          if (quantidade === 0) return;
          throw new Error(`${fonte.nome}, linha ${k + PRIMEIRA_LINHA_DADOS}: informe o tipo de ${campo.tipo.coluna}.`);
        }
        const nome = campo.tipo ? tipo : nomeSemParentese(campo.campo.coluna);
        const item = adicionar(nome, campo.unidade);
        if (quantidade === null || Number.isNaN(quantidade)) {
          item.erros.push(`${fonte.nome}, linha ${k + PRIMEIRA_LINHA_DADOS}: confira a quantidade de ${item.material}.`);
        } else {
          item.quantidade += quantidade;
        }
      });
    });
  });
  datas.sort((a, b) => a.dia.localeCompare(b.dia));
  const lista = Array.from(itens.values());
  lista.forEach((item) => { item.quantidade = arredondar(item.quantidade); });
  return { itens: lista, lancamentos: lancamentos,
    periodo: { inicio: datas.length ? datas[0].texto : "", fim: datas.length ? datas[datas.length - 1].texto : "" } };
}

function gerarHistoricoMateriais(dados) {
  try {
    const nome = validarNomeArquivo(dados && dados.nome_arquivo);
    if (nome.erro) return { ok: false, erro: nome.erro };
    const selecionados = dados && dados.materiais;
    if (!Array.isArray(selecionados) || !selecionados.length || selecionados.some((m) => typeof m !== "string")) {
      return { ok: false, erro: "Escolha pelo menos um material." };
    }
    const gerador = lerConfiguracaoGerador();
    if (gerador.erro) return { ok: false, erro: gerador.erro };
    // Releitura ao gerar: a janela pode ter ficado aberta enquanto chegaram lançamentos.
    const resumo = lerHistoricoMateriais();
    if (!resumo.lancamentos) return { ok: false, erro: "Ainda não há lançamentos para gerar o histórico." };
    const chaves = new Set(selecionados);
    const materiais = resumo.itens.filter((item) => chaves.has(item.chave));
    if (materiais.length !== chaves.size) return { ok: false, erro: "A lista de materiais mudou. Feche a janela e abra de novo." };
    const erros = materiais.flatMap((item) => item.erros);
    if (erros.length) return { ok: false, erro: erros.slice(0, 10).join(" ") };
    const pedido = { nome_arquivo: nome.valor, cidade: CIDADE_DO_RELATORIO, periodo: resumo.periodo,
      materiais: materiais.map((item) => ({ material: item.material, unidade: item.unidade, quantidade: item.quantidade })) };
    let resposta;
    try {
      resposta = UrlFetchApp.fetch(urlGerador(gerador.url, "gerar-historico"), {
        method: "post", contentType: "application/json", headers: { "X-Chave": gerador.chave },
        payload: jsonAscii(pedido), muteHttpExceptions: true,
      });
    } catch (erro) {
      return { ok: false, erro: MENSAGEM_GERADOR_FORA };
    }
    let corpo;
    try { corpo = JSON.parse(resposta.getContentText("UTF-8")); } catch (erro) { corpo = null; }
    if (resposta.getResponseCode() === 403) return { ok: false, erro: MENSAGEM_CHAVE_ERRADA };
    if (resposta.getResponseCode() !== 200 || !corpo || corpo.ok !== true || !ehDocx(corpo.docx_base64)) {
      return { ok: false, erro: (corpo && typeof corpo.erro === "string" && corpo.erro) || "O gerador não devolveu o histórico. Confira se a nova versão foi publicada." };
    }
    const planilha = SpreadsheetApp.getActiveSpreadsheet();
    const relatorios = procurarPastaAoLado(planilha, NOME_PASTA_RELATORIOS, true);
    const base = nomeLivre(nome.valor, nomesNaPasta(relatorios));
    const pasta = relatorios.createFolder(base);
    const arquivo = pasta.createFile(Utilities.newBlob(Utilities.base64Decode(corpo.docx_base64), MIME_DOCX, `${base}.docx`));
    return { ok: true, nome: arquivo.getName(), abrirPasta: pasta.getUrl(),
      baixar: `https://drive.google.com/uc?export=download&id=${arquivo.getId()}` };
  } catch (erro) {
    console.error(erro && erro.stack ? erro.stack : erro);
    return { ok: false, erro: `Não foi possível gerar o histórico: ${mensagemDe(erro)}` };
  }
}
