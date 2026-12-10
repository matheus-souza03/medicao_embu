// Menu "Relatório > Gerar relatório" (abre Janela.html): monta o relatório fotográfico com os lançamentos da
// aba "Lançamentos", chama o gerador na nuvem e salva os dois documentos do Word (.docx), o relatório
// fotográfico e, à parte, o saldo de materiais do período, numa pasta com o nome do relatório dentro da
// pasta "Relatórios", ao lado da planilha.
// Se a pessoa confirmar ("Fechar o relatório"), as linhas do relatório vão para o fim da planilha
// "Lançamentos Antigos" (ao lado desta, criada no primeiro fechamento) e saem da aba; na aba "Entradas", a
// QUANTIDADE de cada material passa a ser o saldo. Sem essa confirmação nada muda, a não ser a arrumação da
// aba "Entradas" ao abrir a janela (colunas, nomes do app, a fórmula da histórica e os materiais que faltam).
// Configuração (Propriedades do script): URL_GERADOR e CHAVE_GERADOR. A lógica pura fica em Relatorio.gs.

const PROPRIEDADE_URL_GERADOR = "URL_GERADOR";
const PROPRIEDADE_CHAVE_GERADOR = "CHAVE_GERADOR";
// Propriedades do documento: o relatório gerado, à espera do "Fechar o relatório", e o nome do último
// relatório fechado (base da sugestão de nome).
const PROPRIEDADE_PENDENTE = "RELATORIO_PENDENTE";
const PROPRIEDADE_ULTIMO_RELATORIO = "ULTIMO_RELATORIO";
const MIME_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MENSAGEM_ENVIO_GRAVANDO = "Um envio do celular está sendo gravado agora. Nada foi alterado. Tente de novo em um minuto.";

function onOpen() {
  SpreadsheetApp.getUi().createMenu("Relatório")
    .addItem("Gerar relatório", "abrirRelatorio")
    .addItem("Total de materiais usados", "abrirHistoricoMateriais")
    .addItem("Relatório diário de materiais", "abrirRelatorioDiario")
    .addToUi();
}

function abrirRelatorio() {
  const modelo = HtmlService.createTemplateFromFile("Janela");
  modelo.dados = jsonParaScript(dadosDaJanela());
  modelo.codigo = scriptDaJanela().replace(/<\/script/gi, "<\\/script");
  SpreadsheetApp.getUi().showModalDialog(modelo.evaluate().setWidth(640).setHeight(760), "Relatório fotográfico");
}

/** O que a janela mostra ao abrir (telaInicio). Antes, arruma a aba "Entradas" (só grava se precisar). */
function dadosDaJanela() {
  try {
    const planilha = SpreadsheetApp.getActiveSpreadsheet();
    const entradas = prepararEntradas(planilha);
    const lidos = lerLancamentos(planilha).lidos;
    const resumo = resumoDeSaldo(entradas.tabela, lidos.servicos);
    const ultimo = lerPropriedadeJson(PROPRIEDADE_ULTIMO_RELATORIO);
    return telaInicio(lidos, resumo, entradas.avisos, lerConfiguracaoGerador().erro, ultimo && ultimo.nome);
  } catch (erro) {
    console.error(erro && erro.stack ? erro.stack : erro);
    return { erroAoAbrir: `Não foi possível ler a planilha: ${mensagemDe(erro)} Feche a janela e tente de novo.` };
  }
}

// ---------- Gerar ----------

/** Chamada pela janela (google.script.run). Sempre devolve {ok: true, ...} ou {ok: false, erro}. */
function gerarRelatorio(dados) {
  try {
    return gerarRelatorioOuErro(dados);
  } catch (erro) {
    console.error(erro && erro.stack ? erro.stack : erro);
    return { ok: false, erro: `Não foi possível gerar o relatório: ${mensagemDe(erro)}` };
  }
}

function gerarRelatorioOuErro(dados) {
  const nome = validarNomeArquivo(dados && dados.nome_arquivo);
  if (nome.erro) return { ok: false, erro: nome.erro, campo: "nome_arquivo" };
  const gerador = lerConfiguracaoGerador();
  if (gerador.erro) return { ok: false, erro: gerador.erro };

  const planilha = SpreadsheetApp.getActiveSpreadsheet();
  // Fotografia da aba antes de gerar: as linhas 2 até a última agora, as mesmas que o hash protege.
  // O que chegar durante a geração fica para o próximo relatório.
  const lancamentos = lerLancamentos(planilha);
  const servicos = lancamentos.lidos.servicos;
  if (!servicos.length) return { ok: false, erro: textoDosLancamentos(lancamentos.lidos) };
  if (servicos.length > MAXIMO_SERVICOS_NO_RELATORIO) return { ok: false, erro: textoDeMuitosLancamentos(servicos.length) };
  const entradas = prepararEntradas(planilha);
  if (!entradas.gravada) return { ok: false, erro: MENSAGEM_ENVIO_GRAVANDO };
  const resumo = resumoDeSaldo(entradas.tabela, servicos);
  if (resumo.bloqueios.length) {
    return { ok: false, erro: `Corrija a aba "${NOME_ABA_ENTRADAS}" e gere de novo. ${resumo.bloqueios.join(" ")}` };
  }

  const pedido = montarPedido(nome.valor, lancamentos.lidos, resumo);
  const resposta = chamarGerador(gerador, pedido);
  if (!resposta.ok) return resposta;
  const resultado = resposta.resultado;

  const relatorios = procurarPastaAoLado(planilha, NOME_PASTA_RELATORIOS, true);
  const base = nomeLivre(nome.valor, nomesNaPasta(relatorios));
  const pasta = relatorios.createFolder(base); // a pasta deste relatório
  const docx = pasta.createFile(Utilities.newBlob(Utilities.base64Decode(resultado.docx_base64), MIME_DOCX, `${base}.docx`));
  const saldo = pasta.createFile(Utilities.newBlob(Utilities.base64Decode(resultado.saldo_docx_base64), MIME_DOCX, nomeSaldo(base)));
  const ocorrencias = juntarOcorrencias(lancamentos.lidos.ocorrencias, resultado.ocorrencias);
  const nomeTxt = nomeOcorrencias(base);
  if (ocorrencias.length > 0) {
    const geradoEm = Utilities.formatDate(new Date(), planilha.getSpreadsheetTimeZone(), "dd/MM/yyyy HH:mm");
    const texto = textoOcorrencias(docx.getName(), planilha.getName(), geradoEm, ocorrencias);
    pasta.createFile(Utilities.newBlob(texto, "text/plain", nomeTxt));
  }

  salvarPropriedadeJson(PROPRIEDADE_PENDENTE, {
    ate_linha: lancamentos.ateLinha,
    hash_linhas: calcularHash(textoParaHash([lancamentos.cabecalho].concat(lancamentos.linhas))),
    hash_entradas: calcularHash(textoDasEntradas(entradas.tabela)),
    nome: base,
    pasta_id: pasta.getId(),
    docx_id: docx.getId(),
    saldo_id: saldo.getId(),
    quantidade: servicos.length,
    gerado_em: Date.now(),
  });
  return {
    ok: true,
    tela: telaPronta(resultado, docx.getName(), pasta.getName(), nomeTxt, ocorrencias),
    baixar: `https://drive.google.com/uc?export=download&id=${docx.getId()}`,
    baixarSaldo: `https://drive.google.com/uc?export=download&id=${saldo.getId()}`,
    abrirPasta: pasta.getUrl(),
  };
}

/** POST ao gerador. Sem resposta (fora do ar, ou passou do limite de ~60 s do UrlFetchApp): mensagem pronta. */
function chamarGerador(gerador, pedido) {
  const inicio = Date.now();
  let resposta;
  try {
    resposta = UrlFetchApp.fetch(urlGerador(gerador.url, "gerar"), {
      method: "post",
      contentType: "application/json",
      headers: { "X-Chave": gerador.chave },
      payload: jsonAscii(pedido),
      muteHttpExceptions: true,
    });
  } catch (erro) {
    console.error(`Gerador sem resposta depois de ${Math.round((Date.now() - inicio) / 1000)} s: ${mensagemDe(erro)}`);
    return { ok: false, erro: MENSAGEM_GERADOR_FORA };
  }
  const interpretada = interpretarResposta(resposta.getResponseCode(), resposta.getContentText("UTF-8"), pedido.servicos.length);
  if (!interpretada.ok) console.error(`Gerador respondeu ${resposta.getResponseCode()}: ${interpretada.erro}`);
  return interpretada;
}

// ---------- Fechar ----------

/** Chamada pela janela no botão "Fechar o relatório". Sempre devolve {ok: true, conclusao} ou {ok: false, erro}. */
function confirmarFechamento() {
  try {
    return confirmarFechamentoOuErro();
  } catch (erro) {
    console.error(erro && erro.stack ? erro.stack : erro);
    return { ok: false, erro: `Não foi possível fechar o relatório: ${mensagemDe(erro)} Nada foi apagado.` };
  }
}

function confirmarFechamentoOuErro() {
  const pendente = lerPropriedadeJson(PROPRIEDADE_PENDENTE);
  if (!pendenteValido(pendente, Date.now())) return { ok: false, erro: "Gere o relatório de novo.", gerarDeNovo: true };
  const planilha = SpreadsheetApp.getActiveSpreadsheet();

  // A mesma trava do recebimento: nenhum envio do celular é gravado enquanto as linhas mudam de lugar.
  const trava = LockService.getScriptLock();
  if (!trava.tryLock(ESPERA_TRAVA_MS)) return { ok: false, erro: MENSAGEM_ENVIO_GRAVANDO };
  let copia;
  try {
    // Confere que as linhas e a aba "Entradas" são as mesmas da geração (as do relatório e do saldo).
    const aba = planilha.getSheetByName(NOME_ABA);
    const abaEntradas = procurarAbaEntradas(planilha);
    if (!aba || !abaEntradas || aba.getLastRow() < pendente.ate_linha) return mudouDesdeAGeracao();
    const cabecalho = lerLinhaDoCabecalho(aba);
    const linhas = lerLinhas(aba, pendente.ate_linha);
    if (calcularHash(textoParaHash([cabecalho].concat(linhas))) !== pendente.hash_linhas) return mudouDesdeAGeracao();
    const lida = lerAbaEntradas(abaEntradas);
    const entradas = { cabecalho: lida.cabecalho, linhas: lida.linhas };
    if (!entradasCompletas(entradas) || calcularHash(textoDasEntradas(entradas)) !== pendente.hash_entradas) {
      return mudouDesdeAGeracao();
    }
    const resumo = resumoDeSaldo(entradas, lerServicos(planilha, cabecalho, linhas).servicos);
    copia = fecharRelatorio(planilha, aba, cabecalho, linhas, abaEntradas, entradas, resumo, pendente);
  } finally {
    trava.releaseLock();
  }

  // O relatório já foi fechado: daqui em diante, um erro não pode virar "Nada foi apagado".
  try {
    salvarPropriedadeJson(PROPRIEDADE_ULTIMO_RELATORIO, { nome: pendente.nome, fechado_em: Date.now() });
    PropertiesService.getDocumentProperties().deleteProperty(PROPRIEDADE_PENDENTE);
  } catch (erro) {
    console.error(`Relatório fechado, mas não deu para guardar o nome para a próxima sugestão: ${mensagemDe(erro)}`);
  }
  return {
    ok: true,
    conclusao: {
      planilha: NOME_PLANILHA_ANTIGOS,
      url: copia.url,
      de: copia.de,
      ate: copia.ate,
      texto: textoConclusao(copia.quantas, copia.de, copia.ate),
    },
  };
}

function mudouDesdeAGeracao() {
  return { ok: false, erro: "A planilha mudou desde que o relatório foi gerado. Gere de novo.", gerarDeNovo: true };
}

/**
 * Fecha o relatório (quem chama já pegou a trava): copia as linhas para "Lançamentos Antigos", atualiza a
 * aba "Entradas" e só então apaga as linhas 2 até ate_linha da aba. Cada linha fica num lugar só: se algo
 * falhar antes de as linhas saírem da aba, a aba "Entradas" volta ao que era, as cópias são apagadas e o
 * erro segue ("Nada foi apagado"). Devolve {url, de, ate, quantas}: onde as linhas estão na planilha antiga.
 */
function fecharRelatorio(planilha, aba, cabecalho, linhas, abaEntradas, entradas, resumo, pendente) {
  SpreadsheetApp.flush();
  const progresso = { copia: null, abaEntradas: abaEntradas, entradas: [], apagando: false };
  let copia;
  try {
    copia = copiarParaAntigos(planilha, aba, cabecalho, linhas, `${pendente.nome}.docx`, progresso);
    atualizarEntradas(abaEntradas, entradas, resumo, progresso);
    // Antes de as linhas saírem: daqui em diante, o recebimento procura os envios repetidos também em
    // "Lançamentos Antigos" (e abre a planilha direto, pelo ID).
    const propriedades = PropertiesService.getScriptProperties();
    propriedades.setProperty(PROPRIEDADE_PLANILHA_ANTIGOS, copia.planilha.getId());
    propriedades.setProperty(PROPRIEDADE_ULTIMO_FECHAMENTO, String(Date.now()));
    progresso.apagando = true;
    apagarLinhas(aba, PRIMEIRA_LINHA_DADOS, pendente.ate_linha - PRIMEIRA_LINHA_DADOS + 1);
    SpreadsheetApp.flush();
  } catch (erro) {
    if (!progresso.apagando || linhasContinuamNaAba(aba, pendente)) {
      desfazerFechamento(progresso);
      throw erro;
    }
    // As linhas já saíram da aba (o Planilhas só acusou o erro depois): o relatório está fechado.
    console.error(`Relatório fechado, mas o Planilhas acusou um erro no fim: ${mensagemDe(erro)}`);
  }
  return copia;
}

/** Ao desfazer, confere se as linhas do relatório ainda estão na aba, iguais às da geração. */
function linhasContinuamNaAba(aba, pendente) {
  try {
    if (aba.getLastRow() < pendente.ate_linha) return false;
    const texto = textoParaHash([lerLinhaDoCabecalho(aba)].concat(lerLinhas(aba, pendente.ate_linha)));
    return calcularHash(texto) === pendente.hash_linhas;
  } catch (erro) {
    // Sem conseguir ler, não desfaz: apagar as cópias poderia apagar a única cópia das linhas.
    console.error(`Não foi possível conferir a aba depois do erro: ${mensagemDe(erro)}`);
    return false;
  }
}

/**
 * Passa os lançamentos (as linhas com algum valor) para o fim da aba "Lançamentos" da planilha antiga, com
 * as colunas alinhadas pelo título e uma coluna a mais, "Relatório", com o nome do relatório (.docx).
 */
function copiarParaAntigos(planilha, aba, cabecalho, linhas, nomeRelatorio, progresso) {
  const antigos = obterPlanilhaAntigos(planilha, true);
  const abaAntigos = obterAbaAntigos(antigos);
  const largura = Math.max(1, cabecalho.length);
  const formatos = aba.getRange(PRIMEIRA_LINHA_DADOS, 1, linhas.length, largura).getNumberFormats(); // "01" e "s/n" continuam texto
  const copiar = linhas.map((_, i) => i).filter((i) => !linhaVazia(linhas[i]));

  const atual = abaAntigos.getLastColumn() > 0 ? abaAntigos.getRange(1, 1, 1, abaAntigos.getLastColumn()).getValues()[0] : [];
  const colunas = alinharColunas(atual, cabecalho.concat([COLUNA_RELATORIO]));
  const larguraAntigos = colunas.cabecalho.length;
  if (colunas.cabecalho.join("\n") !== atual.slice(0, larguraAntigos).join("\n") || abaAntigos.getLastRow() === 0) {
    garantirTamanho(abaAntigos, 1, larguraAntigos);
    abaAntigos.getRange(1, 1, 1, larguraAntigos).setValues([colunas.cabecalho]).setFontWeight("bold");
    abaAntigos.setFrozenRows(1);
  }
  const de = Math.max(abaAntigos.getLastRow(), 1) + 1;
  garantirTamanho(abaAntigos, de + copiar.length - 1, larguraAntigos);
  progresso.copia = { aba: abaAntigos, de: de, quantas: copiar.length }; // o que desfazer se algo falhar
  abaAntigos
    .getRange(de, 1, copiar.length, larguraAntigos)
    .setNumberFormats(encaixarLinhas(copiar.map((i) => formatos[i].concat([FORMATO_TEXTO])), colunas.destino, larguraAntigos, FORMATO_TEXTO))
    .setValues(encaixarLinhas(copiar.map((i) => linhas[i].concat([nomeRelatorio])), colunas.destino, larguraAntigos, ""));
  SpreadsheetApp.flush();
  return { planilha: antigos, url: antigos.getUrl(), de: de, ate: de + copiar.length - 1, quantas: copiar.length };
}

/** Atualiza a aba "Entradas" (mudancasNasEntradas), guardando antes o valor de cada célula para desfazer. */
function atualizarEntradas(aba, entradas, resumo, progresso) {
  const escritas = mudancasNasEntradas(entradas, resumo);
  if (!escritas.length) return;
  garantirTamanho(aba, Math.max(...escritas.map((escrita) => escrita.linha)), entradas.cabecalho.length);
  escritas.forEach((escrita) => {
    const linha = entradas.linhas[escrita.linha - PRIMEIRA_LINHA_DADOS];
    const antes = linha && linha[escrita.coluna - 1] !== undefined ? linha[escrita.coluna - 1] : "";
    progresso.entradas.push({ linha: escrita.linha, coluna: escrita.coluna, valor: antes });
    aba.getRange(escrita.linha, escrita.coluna).setValue(escrita.valor);
  });
  SpreadsheetApp.flush();
}

/** Volta a aba "Entradas" ao que era e apaga as cópias em "Lançamentos Antigos". Não para no primeiro erro. */
function desfazerFechamento(progresso) {
  progresso.entradas
    .slice()
    .reverse()
    .forEach((antes) => {
      try {
        progresso.abaEntradas.getRange(antes.linha, antes.coluna).setValue(antes.valor);
      } catch (erro) {
        console.error(`Não foi possível desfazer a linha ${antes.linha} da aba "${NOME_ABA_ENTRADAS}": ${mensagemDe(erro)}`);
      }
    });
  if (progresso.copia && progresso.copia.quantas > 0) {
    try {
      apagarLinhas(progresso.copia.aba, progresso.copia.de, progresso.copia.quantas); // não deixa a mesma linha nas duas planilhas
    } catch (erro) {
      console.error(`Não foi possível tirar as cópias de "${NOME_PLANILHA_ANTIGOS}": ${mensagemDe(erro)}`);
    }
  }
  try {
    SpreadsheetApp.flush();
  } catch (erro) {
    console.error(`Erro ao desfazer o fechamento: ${mensagemDe(erro)}`);
  }
}

// ---------- Aba "Entradas" ----------

/**
 * Arruma a aba "Entradas" (arrumarEntradas, em Relatorio.gs) e devolve {aba, tabela, avisos, gravada}.
 * tabela: {cabecalho, linhas} como a aba está agora (ou, se não deu para gravar, como vai ficar).
 * gravada: false se a aba precisava mudar e não deu (um envio do celular estava sendo gravado).
 * Só grava o que muda: com a aba já arrumada, abrir a janela não mexe em nada.
 */
function prepararEntradas(planilha) {
  const trava = LockService.getScriptLock();
  const travou = trava.tryLock(ESPERA_TRAVA_MS);
  try {
    let aba = procurarAbaEntradas(planilha);
    if (!aba && travou) aba = planilha.insertSheet(NOME_ABA_ENTRADAS);
    const lida = aba ? lerAbaEntradas(aba) : { cabecalho: [], linhas: [], formulas: [] };
    const arrumada = arrumarEntradas(lida.cabecalho, lida.linhas, lida.formulas);
    if (!travou) {
      const tabela = arrumada.mudou ? { cabecalho: arrumada.cabecalho, linhas: arrumada.linhas } : lida;
      return { aba: aba, tabela: tabela, avisos: arrumada.avisos, gravada: Boolean(aba) && !arrumada.mudou };
    }
    if (arrumada.mudou) gravarEntradas(aba, arrumada);
    acabamentoEntradas(aba, arrumada.colunas);
    if (!arrumada.mudou) return { aba: aba, tabela: lida, avisos: arrumada.avisos, gravada: true };
    SpreadsheetApp.flush();
    return { aba: aba, tabela: lerAbaEntradas(aba), avisos: arrumada.avisos, gravada: true }; // como o Planilhas guardou
  } finally {
    if (travou) trava.releaseLock();
  }
}

/** A aba "Entradas" (ou "Entrada"; maiúsculas e espaços não importam), ou null. */
function procurarAbaEntradas(planilha) {
  const abas = planilha.getSheets();
  for (let i = 0; i < NOMES_ABA_ENTRADAS.length; i++) {
    const nome = normalizarColuna(NOMES_ABA_ENTRADAS[i]);
    const aba = abas.find((outra) => normalizarColuna(outra.getName()) === nome);
    if (aba) return aba;
  }
  return null;
}

/** Cabeçalho, linhas 2 em diante e as fórmulas da coluna da histórica nessas linhas. */
function lerAbaEntradas(aba) {
  const largura = Math.max(1, aba.getLastColumn());
  const ultima = aba.getLastRow();
  const cabecalho = aba.getRange(1, 1, 1, largura).getValues()[0];
  if (ultima < PRIMEIRA_LINHA_DADOS) return { cabecalho: cabecalho, linhas: [], formulas: [] };
  const quantas = ultima - PRIMEIRA_LINHA_DADOS + 1;
  const linhas = aba.getRange(PRIMEIRA_LINHA_DADOS, 1, quantas, largura).getValues();
  const historica = colunasEntradas(cabecalho).indices.historica;
  const formulas =
    historica < 0 ? [] : aba.getRange(PRIMEIRA_LINHA_DADOS, historica + 1, quantas, 1).getFormulas().map((linha) => linha[0]);
  return { cabecalho: cabecalho, linhas: linhas, formulas: formulas };
}

/** Grava a arrumação: as colunas no lugar, os títulos novos, os valores que mudaram e a fórmula da histórica. */
function gravarEntradas(aba, arrumada) {
  if (arrumada.mudouEstrutura) reordenarColunas(aba, arrumada.origem);
  const quantas = arrumada.linhas.length;
  garantirTamanho(aba, PRIMEIRA_LINHA_DADOS + quantas, arrumada.cabecalho.length);
  arrumada.origem.forEach((de, coluna) => {
    if (de < 0) aba.getRange(1, coluna + 1).setValue(arrumada.cabecalho[coluna]).setFontWeight("bold");
  });
  if (arrumada.origem.every((de) => de < 0)) aba.setFrozenRows(1); // aba nova
  if (quantas > 0) {
    arrumada.colunasMudadas.forEach((coluna) => {
      aba.getRange(PRIMEIRA_LINHA_DADOS, coluna + 1, quantas, 1).setValues(arrumada.linhas.map((linha) => [linha[coluna]]));
    });
  }
  const historica = arrumada.colunas.historica + 1;
  arrumada.limparHistorica.forEach((linha) => aba.getRange(linha, historica).clearContent());
  if (arrumada.gravarFormula) aba.getRange(PRIMEIRA_LINHA_DADOS, historica).setFormula(arrumada.formula);
}

/**
 * Põe as colunas na ordem da tabela arrumada: move as que existem (junto vão os formatos, as notas e as
 * fórmulas de outras abas que apontam para elas) e insere as que faltam. origem: de arrumarEntradas.
 */
function reordenarColunas(aba, origem) {
  const onde = {}; // coluna lida (base 0) → onde ela está agora (base 0)
  origem.forEach((de) => de >= 0 && (onde[de] = de));
  const empurrar = (de, ate) => Object.keys(onde).forEach((k) => onde[k] >= de && onde[k] < ate && onde[k]++);
  origem.forEach((de, para) => {
    if (de < 0) {
      // Coluna nova: só precisa abrir espaço se houver coluna da tabela dali para a direita.
      if (Object.keys(onde).some((k) => onde[k] >= para)) {
        if (para === 0) aba.insertColumnBefore(1);
        else aba.insertColumnAfter(para);
        empurrar(para, Infinity);
      }
      return;
    }
    if (onde[de] === para) return;
    aba.moveColumns(aba.getRange(1, onde[de] + 1), para + 1);
    empurrar(para, onde[de]);
    onde[de] = para;
  });
}

/** Esconde as duas colunas do fim, protege a histórica e as ocultas (só aviso) e põe a nota. Só grava o que falta. */
function acabamentoEntradas(aba, colunas) {
  const oculta = colunas.saldo_ultimo + 1; // a HISTÓRICA DO ÚLTIMO RELATÓRIO vem logo depois
  if (!aba.isColumnHiddenByUser(oculta) || !aba.isColumnHiddenByUser(oculta + 1)) aba.hideColumns(oculta, 2);
  const titulo = aba.getRange(1, colunas.historica + 1);
  if (titulo.getNote() !== NOTA_HISTORICA) titulo.setNote(NOTA_HISTORICA);
  const protecoes = aba.getProtections(SpreadsheetApp.ProtectionType.RANGE);
  protegerColunas(aba, protecoes, PRIMEIRA_LINHA_DADOS, colunas.historica + 1, 1, TEXTO_PROTECAO_HISTORICA);
  protegerColunas(aba, protecoes, 1, oculta, 2, TEXTO_PROTECAO_OCULTAS);
}

/** Proteção só de aviso: quem edita vê um alerta e pode continuar. Refaz a nossa se ela saiu do lugar. */
function protegerColunas(aba, protecoes, linha, coluna, quantas, descricao) {
  const nossas = protecoes.filter((protecao) => protecao.getDescription() === descricao);
  const certa = nossas.find((protecao) => {
    const faixa = protecao.getRange();
    return (
      protecao.isWarningOnly() &&
      faixa.getRow() === linha &&
      faixa.getColumn() === coluna &&
      faixa.getNumColumns() === quantas &&
      faixa.getLastRow() >= aba.getMaxRows()
    );
  });
  nossas.forEach((protecao) => protecao !== certa && protecao.remove());
  if (certa) return;
  aba.getRange(linha, coluna, aba.getMaxRows() - linha + 1, quantas).protect().setDescription(descricao).setWarningOnly(true);
}

// ---------- Aba "Lançamentos" e planilha "Lançamentos Antigos" ----------

/** As linhas 2 até a última agora da aba "Lançamentos" e os serviços do relatório. */
function lerLancamentos(planilha) {
  const aba = planilha.getSheetByName(NOME_ABA);
  const ateLinha = aba ? aba.getLastRow() : 0;
  const cabecalho = aba ? lerLinhaDoCabecalho(aba) : [];
  const linhas = aba ? lerLinhas(aba, ateLinha) : [];
  return { aba: aba, ateLinha: ateLinha, cabecalho: cabecalho, linhas: linhas, lidos: lerServicos(planilha, cabecalho, linhas) };
}

/** servicosDasLinhas, com as datas no fuso da planilha. */
function lerServicos(planilha, cabecalho, linhas) {
  const fuso = planilha.getSpreadsheetTimeZone();
  return servicosDasLinhas(cabecalho, linhas, {
    primeiraLinha: PRIMEIRA_LINHA_DADOS,
    formatarData: (data) => Utilities.formatDate(data, fuso, "dd/MM/yyyy"),
  });
}

/** Cabeçalho da aba (linha 1), com todas as colunas. */
function lerLinhaDoCabecalho(aba) {
  return aba.getRange(1, 1, 1, Math.max(1, aba.getLastColumn())).getValues()[0];
}

/** Linhas 2 até a última pedida, com todas as colunas da aba. */
function lerLinhas(aba, ultima) {
  if (ultima < PRIMEIRA_LINHA_DADOS) return [];
  return aba.getRange(PRIMEIRA_LINHA_DADOS, 1, ultima - PRIMEIRA_LINHA_DADOS + 1, Math.max(1, aba.getLastColumn())).getValues();
}

/** O Planilhas não deixa apagar todas as linhas abaixo do cabeçalho: deixa uma vazia sobrando. */
function apagarLinhas(aba, inicio, quantas) {
  if (aba.getMaxRows() - quantas < PRIMEIRA_LINHA_DADOS) aba.insertRowsAfter(aba.getMaxRows(), 1);
  aba.deleteRows(inicio, quantas);
}

/**
 * A planilha "Lançamentos Antigos": pelo ID que o fechamento guarda (PLANILHA_ANTIGOS_ID) ou, sem ele,
 * pelo nome, na pasta desta planilha. Com criar = false, devolve null se não existir. O recebimento
 * (Codigo.gs) também usa, para achar os envios repetidos.
 */
function obterPlanilhaAntigos(planilha, criar) {
  const id = PropertiesService.getScriptProperties().getProperty(PROPRIEDADE_PLANILHA_ANTIGOS);
  if (id) {
    try {
      if (!DriveApp.getFileById(id).isTrashed()) return SpreadsheetApp.openById(id);
    } catch (erro) {
      console.error(`A planilha de ${PROPRIEDADE_PLANILHA_ANTIGOS} não abriu (apagada ou sem acesso): ${mensagemDe(erro)}`);
    }
  }
  const pasta = pastaDaPlanilha(planilha);
  const encontrados = pasta.getFilesByName(NOME_PLANILHA_ANTIGOS);
  while (encontrados.hasNext()) {
    const arquivo = encontrados.next();
    if (!arquivo.isTrashed() && arquivo.getMimeType() === MimeType.GOOGLE_SHEETS) return SpreadsheetApp.openById(arquivo.getId());
  }
  if (!criar) return null;
  const nova = SpreadsheetApp.create(NOME_PLANILHA_ANTIGOS);
  nova.setSpreadsheetTimeZone(planilha.getSpreadsheetTimeZone());
  DriveApp.getFileById(nova.getId()).moveTo(pasta);
  return nova;
}

/** Aba "Lançamentos" da planilha antiga. Numa planilha recém-criada, é a aba vazia que já vem nela. */
function obterAbaAntigos(antigos) {
  const existente = antigos.getSheetByName(NOME_ABA);
  if (existente) return existente;
  const abas = antigos.getSheets();
  if (abas.length === 1 && abas[0].getLastRow() === 0) return abas[0].setName(NOME_ABA);
  return antigos.insertSheet(NOME_ABA);
}

function pastaDaPlanilha(planilha) {
  const pais = DriveApp.getFileById(planilha.getId()).getParents();
  return pais.hasNext() ? pais.next() : DriveApp.getRootFolder();
}

/** Pasta com esse nome ao lado da planilha. Com criar = false, devolve null se não existir. */
function procurarPastaAoLado(planilha, nome, criar) {
  const pai = pastaDaPlanilha(planilha);
  const encontradas = pai.getFoldersByName(nome);
  while (encontradas.hasNext()) {
    const pasta = encontradas.next();
    if (!pasta.isTrashed()) return pasta;
  }
  return criar ? pai.createFolder(nome) : null;
}

/** Nomes das pastas e dos arquivos dentro da pasta (os da lixeira não contam). */
function nomesNaPasta(pasta) {
  const nomes = [];
  [pasta.getFolders(), pasta.getFiles()].forEach((itens) => {
    while (itens.hasNext()) {
      const item = itens.next();
      if (!item.isTrashed()) nomes.push(item.getName());
    }
  });
  return nomes;
}

// ---------- Configuração ----------

/** Resumo SHA-256 do texto (textoParaHash), para saber se alguém mexeu entre gerar e fechar. */
function calcularHash(texto) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texto, Utilities.Charset.UTF_8);
  return Utilities.base64Encode(bytes);
}

/** {url, chave} das Propriedades do script, ou {erro} dizendo o que preencher. */
function lerConfiguracaoGerador() {
  const propriedades = PropertiesService.getScriptProperties();
  const url = String(propriedades.getProperty(PROPRIEDADE_URL_GERADOR) || "").trim();
  const chave = String(propriedades.getProperty(PROPRIEDADE_CHAVE_GERADOR) || "").trim();
  const faltando = [];
  // https: o código secreto vai no cabeçalho. http só no próprio computador (testes).
  if (!/^(https:\/\/\S+|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/\S*)?)$/.test(url)) faltando.push(PROPRIEDADE_URL_GERADOR);
  if (!chave) faltando.push(PROPRIEDADE_CHAVE_GERADOR);
  if (faltando.length > 0) {
    return {
      erro:
        `O gerador ainda não foi configurado: falta preencher ${faltando.join(" e ")} nas Propriedades do script ` +
        "(Extensões > Apps Script > Configurações do projeto). Peça a quem mantém o programa.",
    };
  }
  return { url: url, chave: chave };
}

/**
 * Rode pelo editor (Executar > testarGerador) depois de preencher URL_GERADOR e CHAVE_GERADOR: confere
 * que o endereço é o do gerador de Embu. O resultado aparece no "Registro de execução".
 */
function testarGerador() {
  const gerador = lerConfiguracaoGerador();
  if (gerador.erro) throw new Error(gerador.erro);
  let resposta;
  try {
    resposta = UrlFetchApp.fetch(urlGerador(gerador.url, ""), { muteHttpExceptions: true });
  } catch (erro) {
    throw new Error(`o gerador (${PROPRIEDADE_URL_GERADOR}) não respondeu: ${mensagemDe(erro)}`);
  }
  let corpo = null;
  try {
    corpo = JSON.parse(resposta.getContentText("UTF-8"));
  } catch (erro) {
    corpo = null;
  }
  if (resposta.getResponseCode() !== 200 || !corpo || corpo.servico !== "relatorio-embu") {
    throw new Error(
      `o endereço em ${PROPRIEDADE_URL_GERADOR} não é o do gerador de Embu (respondeu ${resposta.getResponseCode()}). ` +
        "Confira a URL em docs/lancamento_offline/servidor_gerador.md."
    );
  }
  console.log("Tudo certo. Gerador respondendo.");
}

function lerPropriedadeJson(nome) {
  const texto = PropertiesService.getDocumentProperties().getProperty(nome);
  if (!texto) return null;
  try {
    return JSON.parse(texto);
  } catch (erro) {
    return null;
  }
}

function salvarPropriedadeJson(nome, valor) {
  PropertiesService.getDocumentProperties().setProperty(nome, JSON.stringify(valor));
}
