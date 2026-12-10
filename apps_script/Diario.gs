// Relatório diário independente: consulta os lançamentos pela Data do serviço e salva um Word.
// Não prepara Entradas, não fecha relatórios e não escreve nas planilhas ou propriedades.

const NOME_PASTA_RELATORIO_DIARIO = "Relatório Diário";

function abrirRelatorioDiario() {
  // A primeira tela só pede a data: nenhuma leitura de lançamentos antes de abrir a janela.
  const modelo = HtmlService.createTemplateFromFile("JanelaDiario");
  SpreadsheetApp.getUi().showModalDialog(modelo.evaluate().setWidth(560).setHeight(420), "Relatório diário de materiais");
}

function validarDataRelatorioDiario(valor) {
  if (typeof valor !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    return { erro: "Informe a data do relatório." };
  }
  const dia = new Date(`${valor}T12:00:00Z`);
  if (isNaN(dia.getTime()) || dia.getUTCFullYear() < 1 || dia.toISOString().slice(0, 10) !== valor) {
    return { erro: "Informe uma data válida." };
  }
  if (dia.getUTCDay() === 0 || dia.getUTCDay() === 6) {
    return { erro: "Escolha um dia de segunda a sexta-feira." };
  }
  const [ano, mes, data] = valor.split("-");
  return { iso: valor, texto: `${data}/${mes}/${ano}`, arquivo: `Relatório diário de materiais - ${data}-${mes}-${ano}` };
}

/** Converte Data do serviço para a mesma chave do seletor, com o fuso da planilha. */
function diaDoLancamentoDiario(valor, formatarData) {
  if (ehData(valor)) return isNaN(valor.getTime()) ? "" : formatarData(valor);
  const texto = textoDaCelula(valor);
  const partes = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto);
  return partes ? `${partes[3]}-${partes[2]}-${partes[1]}` : texto;
}

/** Soma apenas quantidades positivas da data escolhida; as fontes atuais têm prioridade por ID. */
function resumirMateriaisDoDia(fontes, dataISO, formatarData) {
  const data = validarDataRelatorioDiario(dataISO);
  if (data.erro) throw new Error(data.erro);
  const quantidades = camposDeQuantidade();
  const catalogo = catalogoDeMateriais();
  const conhecidos = new Map(catalogo.map((m) => [normalizarMaterial(m.nome), m]));
  const usados = new Map();
  const vistos = new Set();
  const erros = [];
  let lancamentos = 0;
  fontes.forEach((fonte) => {
    if (!fonte.linhas.some((linha) => !linhaVazia(linha))) return;
    const indices = posicoesColunas(fonte.cabecalho).indices;
    if (indices.data === undefined) throw new Error(`A coluna "Data" não foi encontrada em ${fonte.nome}.`);
    fonte.linhas.forEach((linha, i) => {
      if (linhaVazia(linha)) return;
      const valor = (chave) => indices[chave] === undefined ? "" : linha[indices[chave]];
      const id = textoDaCelula(valor("id"));
      // O ID também prevalece quando uma cópia antiga tem outra data do serviço.
      if (id && vistos.has(id)) return;
      if (id) vistos.add(id);
      if (diaDoLancamentoDiario(valor("data"), formatarData) !== data.iso) return;
      lancamentos++;
      quantidades.forEach((campo) => {
        const numero = numeroDaCelula(valor(campo.campo.chave));
        if (numero === null || numero === 0) return;
        const tipo = campo.tipo ? textoDaCelula(valor(campo.tipo.chave)) : "";
        const nome = campo.tipo ? tipo : nomeSemParentese(campo.campo.coluna);
        const referencia = `${fonte.nome}, linha ${i + PRIMEIRA_LINHA_DADOS}`;
        if (Number.isNaN(numero) || numero < 0) {
          erros.push(`${referencia}: confira a quantidade de ${nome || campo.campo.coluna}.`);
          return;
        }
        if (campo.tipo && !tipo) {
          erros.push(`${referencia}: informe o tipo de ${campo.tipo.coluna}.`);
          return;
        }
        const material = nomeDoMaterial(nome);
        const chave = normalizarMaterial(material);
        const conhecido = conhecidos.get(chave);
        if (!usados.has(chave)) usados.set(chave, {
          material: conhecido ? conhecido.nome : material,
          unidade: conhecido ? conhecido.unidade : campo.unidade,
          quantidade: 0,
        });
        usados.get(chave).quantidade += numero;
      });
    });
  });
  // Catálogo na ordem dos outros relatórios, seguido dos materiais antigos fora do catálogo.
  const ordem = [...catalogo.map((m) => normalizarMaterial(m.nome)), ...usados.keys()];
  const materiais = [];
  new Set(ordem).forEach((chave) => {
    const item = usados.get(chave);
    if (item && arredondar(item.quantidade) > 0) materiais.push({ ...item, quantidade: arredondar(item.quantidade) });
  });
  return { data: data, lancamentos: lancamentos, materiais: materiais, erros: erros };
}

function lerMateriaisDoDia(dataISO) {
  const trava = LockService.getScriptLock();
  if (!trava.tryLock(0)) throw new Error(MENSAGEM_ENVIO_GRAVANDO);
  try {
    const planilha = SpreadsheetApp.getActiveSpreadsheet();
    const fuso = planilha.getSpreadsheetTimeZone();
    const antigos = obterPlanilhaAntigos(planilha, false);
    if (!antigos && PropertiesService.getScriptProperties().getProperty(PROPRIEDADE_PLANILHA_ANTIGOS)) {
      throw new Error('A planilha "Lançamentos Antigos" não está acessível. Confira o acesso para gerar o diário completo.');
    }
    const fontes = [];
    const arquivos = new Set();
    [planilha, antigos].filter(Boolean).forEach((origem) => {
      if (arquivos.has(origem.getId())) return;
      arquivos.add(origem.getId());
      const aba = origem.getSheetByName(NOME_ABA);
      if (!aba) {
        if (origem === antigos) throw new Error('A aba "Lançamentos" não foi encontrada em "Lançamentos Antigos".');
        return;
      }
      const tabela = aba.getDataRange().getValues();
      fontes.push({ nome: origem === planilha ? NOME_ABA : NOME_PLANILHA_ANTIGOS,
        cabecalho: tabela[0], linhas: tabela.slice(1) });
    });
    return resumirMateriaisDoDia(fontes, dataISO, (dia) => Utilities.formatDate(dia, fuso, "yyyy-MM-dd"));
  } finally {
    trava.releaseLock();
  }
}

function gerarRelatorioDiario(dados) {
  try {
    const data = validarDataRelatorioDiario(dados && dados.data);
    if (data.erro) return { ok: false, erro: data.erro };
    const gerador = lerConfiguracaoGerador();
    if (gerador.erro) return { ok: false, erro: gerador.erro };
    const resumo = lerMateriaisDoDia(data.iso);
    if (resumo.erros.length) return { ok: false, erro: resumo.erros.slice(0, 10).join(" ") };
    if (!resumo.materiais.length) return { ok: false, erro: `Não há materiais utilizados em ${data.texto}.` };
    const pedido = { nome_arquivo: data.arquivo, cidade: CIDADE_DO_RELATORIO,
      data: data.iso, materiais: resumo.materiais };
    let resposta;
    try {
      resposta = UrlFetchApp.fetch(urlGerador(gerador.url, "gerar-diario"), {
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
      return { ok: false, erro: (corpo && typeof corpo.erro === "string" && corpo.erro) || "O gerador não devolveu o relatório diário. Confira se a nova versão foi publicada." };
    }
    const salvo = salvarRelatorioDiario(SpreadsheetApp.getActiveSpreadsheet(), data, corpo.docx_base64);
    return { ...salvo, data: data.texto };
  } catch (erro) {
    console.error(erro && erro.stack ? erro.stack : erro);
    return { ok: false, erro: `Não foi possível gerar o relatório diário: ${mensagemDe(erro)}` };
  }
}

function salvarRelatorioDiario(planilha, data, docxBase64) {
  const trava = LockService.getScriptLock();
  if (!trava.tryLock(0)) throw new Error("A planilha está ocupada. Tente gerar o diário novamente em um minuto.");
  try {
    const diarios = procurarPastaAoLado(planilha, NOME_PASTA_RELATORIO_DIARIO, true);
    const nome = nomeLivre(`${data.iso}__Relatório diário de materiais`, nomesNaPasta(diarios));
    const pasta = diarios.createFolder(nome);
    const arquivo = pasta.createFile(Utilities.newBlob(Utilities.base64Decode(docxBase64), MIME_DOCX, `${data.arquivo}.docx`));
    return { ok: true, nome: arquivo.getName(), abrirPasta: pasta.getUrl(),
      baixar: `https://drive.google.com/uc?export=download&id=${arquivo.getId()}` };
  } finally {
    trava.releaseLock();
  }
}
