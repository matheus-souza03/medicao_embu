// Recebe os lançamentos do app de campo: grava as fotos no Drive e uma linha na aba "Lançamentos".
// Só aceita celular liberado pelo escritório na aba "Acessos" (o código que o app mostra, Ativo = sim).
// Configuração (Propriedades do script): PASTA_FOTOS_ID = código ou link da pasta das fotos.
// A lógica sem chamadas ao Google fica em Logica.gs. O relatório (menu "Relatório") fica em Menu.gs e
// Relatorio.gs; daqui ele só pede que um envio repetido seja procurado também em "Lançamentos Antigos".

const PROPRIEDADE_PASTA_FOTOS = "PASTA_FOTOS_ID";
const ESPERA_TRAVA_MS = 30 * 1000;

/** Teste de vida: abrir a URL do app da Web no navegador mostra {"ok": true, ...}. */
function doGet() {
  return responderJson({ ok: true, servico: "lancamentos" });
}

function doPost(e) {
  return responderJson(receberLancamento(e));
}

/**
 * Erros de dados (campo vazio, foto com defeito) voltam com temporario: false: o técnico corrige.
 * Falhas do Google ou da configuração voltam com temporario: true: o app tenta de novo sozinho.
 * Celular que não está liberado na aba "Acessos" volta com liberado: false: o lançamento espera
 * no celular até o escritório liberar.
 */
function receberLancamento(e) {
  const trava = LockService.getScriptLock();
  if (!trava.tryLock(ESPERA_TRAVA_MS)) {
    return respostaErro("A planilha está ocupada com outro envio. O app vai tentar de novo sozinho.", true);
  }
  try {
    const dados = lerCorpo(e);
    if (dados === null) {
      return respostaErro("O envio chegou incompleto. O app vai tentar de novo sozinho.", true);
    }
    if (dados && typeof dados === "object" && !versaoAceita(dados.versao)) {
      // Resolve-se atualizando o app ou o script, não corrigindo o lançamento: o app tenta de novo sozinho.
      // Vem antes do código do celular: o app antigo não manda código e precisa ver esta mensagem.
      return respostaErro(mensagemVersao(dados.versao), true);
    }
    const acesso = autorizado(dados); // antes de conferir ou gravar qualquer coisa
    if (!acesso) return respostaNaoLiberado();
    if (dados.consulta === "acesso") return { ok: true, liberado: true }; // o app pergunta antes de mandar fotos
    const validacao = validarEnvio(dados);
    if (validacao.erros.length > 0) {
      return respostaErro(validacao.erros.join(" "), false);
    }
    return gravarLancamento(validacao.envio, acesso);
  } catch (erro) {
    console.error(erro && erro.stack ? erro.stack : erro);
    return respostaErro(`Não foi possível gravar agora: ${mensagemDe(erro)} O app vai tentar de novo sozinho.`, true);
  } finally {
    trava.releaseLock();
  }
}

/**
 * Confere o código do celular (dados.aparelho) na aba "Acessos". Devolve {nome} de quem envia ou
 * null se o celular não está liberado. Código fora do formato nem chega a abrir a planilha.
 */
function autorizado(dados) {
  if (!dados || typeof dados !== "object" || Array.isArray(dados)) return null;
  const codigo = normalizarCodigo(dados.aparelho);
  if (!codigoValido(codigo)) return null;
  const aba = obterAbaAcessos();
  const acesso = procurarAcesso(aba.getDataRange().getValues(), codigo);
  if (!acesso || !acesso.ativo) return null;
  if (acesso.colunaUltimoUso) {
    aba.getRange(acesso.linha, acesso.colunaUltimoUso).setValue(new Date()).setNumberFormat(FORMATO_DATA_HORA);
  }
  return { nome: acesso.nome || formatarCodigo(codigo) };
}

function gravarLancamento(envio, acesso) {
  const aba = obterAbaLancamentos();
  const cabecalho = lerCabecalho(aba);
  const posicoes = posicoesColunas(cabecalho);

  const existente = procurarId(aba, posicoes.indices.id + 1, envio.id);
  if (existente) {
    return { ok: true, id: envio.id, linha: existente, duplicado: true };
  }
  // Envio repetido depois de um "Fechar o relatório" (o celular não recebeu a resposta e mandou de novo):
  // a linha pode já estar na planilha "Lançamentos Antigos".
  const arquivada = procurarIdNosAntigos(envio);
  if (arquivada) {
    return { ok: true, id: envio.id, linha: arquivada, duplicado: true, planilha: NOME_PLANILHA_ANTIGOS };
  }

  const subpasta = obterSubpasta(obterPastaFotos(), nomeSubpasta(envio.registradoEm));
  const gravar = (lado) => (base64, i) => gravarFoto(subpasta, nomeArquivoFoto(envio.registradoEm, envio.id, lado, i + 1), base64);
  const idsAntes = envio.fotosAntes.map(gravar("antes"));
  const idsDepois = envio.fotosDepois.map(gravar("depois"));

  const numeroLinha = aba.getLastRow() + 1;
  garantirTamanho(aba, numeroLinha, cabecalho.length);
  Object.keys(posicoes.indices).forEach((chave) => {
    if (FORMATOS[chave]) aba.getRange(numeroLinha, posicoes.indices[chave] + 1).setNumberFormat(FORMATOS[chave]);
  });
  const linha = montarLinha(cabecalho, envio, idsAntes, idsDepois, new Date(), acesso.nome);
  aba.getRange(numeroLinha, 1, 1, linha.length).setValues([linha]);
  SpreadsheetApp.flush();
  return { ok: true, id: envio.id, linha: numeroLinha, duplicado: false };
}

/** Devolve a aba "Lançamentos", criando-a com o cabeçalho se ainda não existir. */
function obterAbaLancamentos() {
  const planilha = SpreadsheetApp.getActiveSpreadsheet();
  const aba = planilha.getSheetByName(NOME_ABA) || planilha.insertSheet(NOME_ABA);
  if (aba.getLastRow() === 0) {
    garantirTamanho(aba, 1, CABECALHO.length);
    aba.getRange(1, 1, 1, CABECALHO.length).setValues([CABECALHO]).setFontWeight("bold");
    aba.setFrozenRows(1);
  }
  return aba;
}

/** Devolve a aba "Acessos", criando-a com o cabeçalho se ainda não existir. O escritório preenche as linhas. */
function obterAbaAcessos() {
  const planilha = SpreadsheetApp.getActiveSpreadsheet();
  const aba = planilha.getSheetByName(NOME_ABA_ACESSOS) || planilha.insertSheet(NOME_ABA_ACESSOS);
  if (aba.getLastRow() === 0) {
    garantirTamanho(aba, 1, CABECALHO_ACESSOS.length);
    aba.getRange(1, 1, 1, CABECALHO_ACESSOS.length).setValues([CABECALHO_ACESSOS]).setFontWeight("bold");
    aba.setFrozenRows(1);
  }
  return aba;
}

/**
 * Cabeçalho da aba. Enquanto a aba não tem lançamentos, ele é refeito na ordem do código.
 * Depois, colunas que faltam (por exemplo, um campo novo) são criadas no fim.
 */
function lerCabecalho(aba) {
  const cabecalho = aba.getRange(1, 1, 1, Math.max(1, aba.getLastColumn())).getValues()[0]; // aba vazia: 0 colunas
  if (aba.getLastRow() < PRIMEIRA_LINHA_DADOS) {
    const arrumado = cabecalhoArrumado(cabecalho);
    if (arrumado.join("\n") === cabecalho.join("\n")) return cabecalho;
    const largura = Math.max(arrumado.length, cabecalho.length);
    const linha = arrumado.concat(new Array(largura - arrumado.length).fill(""));
    garantirTamanho(aba, 1, largura);
    aba.getRange(1, 1, 1, largura).setValues([linha]).setFontWeight("bold");
    aba.setFrozenRows(1);
    return arrumado;
  }
  const faltando = posicoesColunas(cabecalho).faltando;
  if (faltando.length === 0) return cabecalho;
  garantirTamanho(aba, 1, cabecalho.length + faltando.length);
  aba.getRange(1, cabecalho.length + 1, 1, faltando.length).setValues([faltando]).setFontWeight("bold");
  return cabecalho.concat(faltando);
}

/**
 * O Planilhas não deixa escrever fora da grade (aba nova: 1000 linhas, colunas A a Z).
 * Acrescenta as colunas do cabeçalho e as linhas que faltarem.
 */
function garantirTamanho(aba, linhas, colunas) {
  if (aba.getMaxRows() < linhas) aba.insertRowsAfter(aba.getMaxRows(), linhas - aba.getMaxRows());
  if (aba.getMaxColumns() < colunas) aba.insertColumnsAfter(aba.getMaxColumns(), colunas - aba.getMaxColumns());
}

/**
 * Linha do envio na aba "Lançamentos" da planilha "Lançamentos Antigos", ou 0. Só procura lá o que foi
 * registrado antes do último "Fechar o relatório" (com folga de 24 h, em Relatorio.gs): o resto não pode
 * estar lá, e os envios do dia a dia nem abrem a outra planilha. Se ela não abrir, o envio é gravado: uma
 * linha repetida o escritório apaga; um lançamento recusado ficaria parado no celular.
 */
function procurarIdNosAntigos(envio) {
  const ultimoFechamento = PropertiesService.getScriptProperties().getProperty(PROPRIEDADE_ULTIMO_FECHAMENTO);
  if (!podeEstarNosAntigos(envio.dataRegistro, ultimoFechamento)) return 0;
  try {
    const antigos = obterPlanilhaAntigos(SpreadsheetApp.getActiveSpreadsheet(), false); // em Menu.gs
    const aba = antigos && antigos.getSheetByName(NOME_ABA);
    if (!aba || aba.getLastColumn() === 0) return 0;
    const coluna = posicoesColunas(aba.getRange(1, 1, 1, aba.getLastColumn()).getValues()[0]).indices.id;
    return coluna === undefined ? 0 : procurarId(aba, coluna + 1, envio.id);
  } catch (erro) {
    console.error(`Não foi possível procurar o envio ${envio.id} em "${NOME_PLANILHA_ANTIGOS}": ${mensagemDe(erro)}`);
    return 0;
  }
}

/** Número da linha que já tem esse ID, ou 0. */
function procurarId(aba, coluna, id) {
  const ultima = aba.getLastRow();
  if (ultima < PRIMEIRA_LINHA_DADOS) return 0;
  const achado = aba
    .getRange(PRIMEIRA_LINHA_DADOS, coluna, ultima - PRIMEIRA_LINHA_DADOS + 1, 1)
    .createTextFinder(id)
    .matchEntireCell(true)
    .findNext();
  return achado ? achado.getRow() : 0;
}

function obterPastaFotos() {
  const configurado = PropertiesService.getScriptProperties().getProperty(PROPRIEDADE_PASTA_FOTOS);
  const id = extrairIdDrive(configurado);
  if (!id) {
    throw new Error(`falta configurar a pasta das fotos (${PROPRIEDADE_PASTA_FOTOS} nas Propriedades do script). Avise o escritório.`);
  }
  let pasta;
  try {
    pasta = DriveApp.getFolderById(id);
    pasta.getName(); // confirma o acesso
  } catch (erro) {
    throw new Error(`a pasta das fotos (${PROPRIEDADE_PASTA_FOTOS}) não foi encontrada ou o dono do script não tem acesso a ela. Avise o escritório.`);
  }
  if (pasta.isTrashed()) {
    throw new Error("a pasta das fotos está na lixeira do Drive. Avise o escritório.");
  }
  return pasta;
}

function obterSubpasta(pai, nome) {
  const encontradas = pai.getFoldersByName(nome);
  while (encontradas.hasNext()) {
    const pasta = encontradas.next();
    if (!pasta.isTrashed()) return pasta;
  }
  return pai.createFolder(nome);
}

/** Grava a foto e devolve o ID do arquivo. Se um envio anterior já gravou, reaproveita. */
function gravarFoto(pasta, nome, base64) {
  const encontrados = pasta.getFilesByName(nome);
  while (encontrados.hasNext()) {
    const arquivo = encontrados.next();
    if (!arquivo.isTrashed()) return arquivo.getId();
  }
  const blob = Utilities.newBlob(Utilities.base64Decode(base64), "image/jpeg", nome);
  return pasta.createFile(blob).getId();
}

function lerCorpo(e) {
  if (!e || !e.postData || typeof e.postData.contents !== "string") return null;
  try {
    return JSON.parse(e.postData.contents);
  } catch (erro) {
    return null;
  }
}

function responderJson(objeto) {
  return ContentService.createTextOutput(JSON.stringify(objeto)).setMimeType(ContentService.MimeType.JSON);
}

function mensagemDe(erro) {
  const texto = erro && erro.message ? erro.message : String(erro);
  return /[.!?]$/.test(texto) ? texto : texto + ".";
}

/**
 * Rode pelo editor (Executar > testarConfiguracao) depois de colar o código: pede as permissões
 * do Google e confere a pasta das fotos e as abas. O resultado aparece no "Registro de execução".
 */
function testarConfiguracao() {
  const pasta = obterPastaFotos();
  const aba = obterAbaLancamentos();
  lerCabecalho(aba); // também confere o cabeçalho
  const acessos = resumoAcessos(obterAbaAcessos().getDataRange().getValues()); // cria a aba, se faltar
  console.log(
    `Tudo certo. Pasta das fotos: "${pasta.getName()}". Aba "${NOME_ABA}" com ${aba.getLastRow() - 1} lançamento(s).` +
      ` Aba "${NOME_ABA_ACESSOS}": ${acessos.liberados} celular(es) liberado(s).`
  );
  acessos.invalidos.forEach((linha) => {
    console.log(`Linha ${linha} da aba "${NOME_ABA_ACESSOS}": o código não está no formato do app.`);
  });
}
