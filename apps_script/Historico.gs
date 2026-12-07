// Relatório independente dos valores de MATERIAL e QUANTIDADE HISTÓRICA UTILIZADA de Entradas.
// Lê os resultados das células e salva um novo .docx, sem recalcular o consumo nem alterar a planilha.

const NOME_PASTA_HISTORICO_MATERIAIS = "Histórico de Materiais";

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
        quantidade: item.erros.length ? "a conferir" : formatarNumero(item.quantidade),
        erro: item.erros.slice(0, 10).join(" "),
      })),
      nome: "Total de materiais usados",
      erro: lerConfiguracaoGerador().erro || "",
    };
  } catch (erro) {
    return { erro: `Não foi possível ler o histórico: ${mensagemDe(erro)}`, materiais: [] };
  }
}

/** Uma leitura em lote de Entradas; a trava evita ler durante uma atualização do saldo. */
function lerHistoricoMateriais() {
  const trava = LockService.getScriptLock();
  // A janela deve avisar se a planilha está ocupada, sem esperar até 30 segundos para abrir.
  if (!trava.tryLock(0)) throw new Error(MENSAGEM_ENVIO_GRAVANDO);
  try {
    const planilha = SpreadsheetApp.getActiveSpreadsheet();
    const aba = planilha.getSheetByName("Entradas");
    if (!aba) throw new Error('A aba "Entradas" não foi encontrada.');
    // getValues devolve os resultados calculados das fórmulas, inclusive zero.
    const tabela = aba.getDataRange().getValues();
    return materiaisHistoricosDeEntradas(tabela[0], tabela.slice(1));
  } finally {
    trava.releaseLock();
  }
}

/** Copia as duas colunas pelo título, preservando a ordem e os nomes das linhas de Entradas. */
function materiaisHistoricosDeEntradas(cabecalho, linhas) {
  const titulos = (cabecalho || []).map(tituloEntradas);
  const coluna = (titulo) => {
    const posicao = titulos.indexOf(tituloEntradas(titulo));
    if (posicao < 0) throw new Error(`A coluna "${titulo}" não foi encontrada na aba "Entradas".`);
    if (titulos.lastIndexOf(tituloEntradas(titulo)) !== posicao) {
      throw new Error(`A coluna "${titulo}" está repetida na aba "Entradas".`);
    }
    return posicao;
  };
  const material = coluna("MATERIAL");
  const utilizada = coluna("QUANTIDADE HISTÓRICA UTILIZADA");
  const itens = [];
  (linhas || []).forEach((linha, i) => {
    const nome = textoDaCelula(linha[material]);
    if (!nome) return;
    const quantidade = numeroDaCelula(linha[utilizada]);
    const erros = [];
    if (quantidade === null || Number.isNaN(quantidade)) {
      erros.push(`Entradas, linha ${i + PRIMEIRA_LINHA_DADOS}: confira a QUANTIDADE HISTÓRICA UTILIZADA de ${nome}.`);
    }
    itens.push({
      // Linhas repetidas permanecem separadas; o relatório não soma nem troca os nomes da aba.
      chave: `${i + PRIMEIRA_LINHA_DADOS}:${normalizarMaterial(nome)}`,
      material: nome, unidade: "", quantidade: quantidade, erros: erros,
    });
  });
  return { itens: itens };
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
    // Releitura ao gerar: usa os valores atuais de Entradas, mesmo com a janela aberta há algum tempo.
    const resumo = lerHistoricoMateriais();
    if (!resumo.itens.length) return { ok: false, erro: 'A aba "Entradas" não tem materiais para gerar o relatório.' };
    const chaves = new Set(selecionados);
    const materiais = resumo.itens.filter((item) => chaves.has(item.chave));
    if (materiais.length !== chaves.size) return { ok: false, erro: "A lista de materiais mudou. Feche a janela e abra de novo." };
    const erros = materiais.flatMap((item) => item.erros);
    if (erros.length) return { ok: false, erro: erros.slice(0, 10).join(" ") };
    const pedido = { nome_arquivo: nome.valor, cidade: CIDADE_DO_RELATORIO, periodo: { inicio: "", fim: "" },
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
    return salvarHistoricoMateriais(planilha, nome.valor, corpo.docx_base64);
  } catch (erro) {
    console.error(erro && erro.stack ? erro.stack : erro);
    return { ok: false, erro: `Não foi possível gerar o histórico: ${mensagemDe(erro)}` };
  }
}

/** Pasta fixa com o último histórico. O anterior só vai para a lixeira depois de salvar o novo. */
function salvarHistoricoMateriais(planilha, nome, docxBase64) {
  const trava = LockService.getScriptLock();
  // Serializa a gravação para duas gerações simultâneas não deixarem dois históricos ativos.
  if (!trava.tryLock(0)) throw new Error("A planilha está ocupada. Tente gerar o histórico novamente em um minuto.");
  try {
    const relatorios = procurarPastaAoLado(planilha, NOME_PASTA_RELATORIOS, true);
    const encontradas = relatorios.getFoldersByName(NOME_PASTA_HISTORICO_MATERIAIS);
    let pasta = null;
    while (encontradas.hasNext() && !pasta) {
      const candidata = encontradas.next();
      if (!candidata.isTrashed()) pasta = candidata;
    }
    if (!pasta) pasta = relatorios.createFolder(NOME_PASTA_HISTORICO_MATERIAIS);
    const anteriores = [];
    const arquivos = pasta.getFiles();
    while (arquivos.hasNext()) {
      const arquivo = arquivos.next();
      if (!arquivo.isTrashed() && arquivo.getMimeType() === MIME_DOCX) anteriores.push(arquivo);
    }
    const arquivo = pasta.createFile(Utilities.newBlob(Utilities.base64Decode(docxBase64), MIME_DOCX, `${nome}.docx`));
    try {
      anteriores.forEach((anterior) => anterior.setTrashed(true));
    } catch (erro) {
      throw new Error("O novo histórico foi salvo, mas não foi possível enviar o anterior para a lixeira. Confira a pasta Histórico de Materiais.");
    }
    return { ok: true, nome: arquivo.getName(), abrirPasta: pasta.getUrl(),
      baixar: `https://drive.google.com/uc?export=download&id=${arquivo.getId()}` };
  } finally {
    trava.releaseLock();
  }
}
