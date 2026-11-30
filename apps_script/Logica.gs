// Lógica pura do recebimento dos lançamentos, sem chamadas ao Google.
// No Apps Script todos os arquivos dividem o mesmo escopo; nos testes (Node) é carregado com require.

// 5: até 3 fotos de antes e 3 de depois, em listas (24/11/2026). 4: código do celular e aba "Acessos"
// (17/11/2026). 3: materiais da planilha de consumo (16/11/2026). 2: data do serviço e material usado
// (30/10/2026, no app de Quissamã). Com números diferentes, o app de um projeto não grava na planilha do outro.
const VERSAO_CONTRATO = 5;
// O app que ainda não atualizou (versão 4, uma foto de cada lado) continua gravando.
const VERSOES_ACEITAS = [4, 5];
const MAXIMO_FOTOS_POR_LADO = 3;
const NOME_ABA = "Lançamentos";
const PRIMEIRA_LINHA_DADOS = 2; // linha 1 = cabeçalho

// Campos do formulário. Para acrescentar um campo novo, basta uma linha aqui
// (e o mesmo campo no app de campo, em campos.js). Veja "Acrescentar um campo" no LEIA-ME.
//   chave: nome do campo no envio do app | coluna: título na planilha
//   nome: como aparece nas mensagens de erro | obrigatorio: true = não pode vir vazio
//   tipo: "texto" (padrão), "numero" (vira número na planilha, dá para somar) ou "data"
//   seVazio: valor gravado quando o campo chega vazio (o app já faz o mesmo)
// Para o relatório (Relatorio.gs), que soma o material usado e monta a aba "Entradas":
//   opcoes: os tipos de um material com mais de um tipo, com o mesmo texto (valor) de campos.js
//   material: na quantidade, a chave do campo do tipo (como em campos.js); sem ela, o material é o
//     título da coluna sem o "(QTD)" ou "(quantidade)" do fim
//   unidade: unidade da quantidade no relatório e na aba "Entradas" (padrão "un")

// Tipos de cada material, iguais aos de campos.js. O reator de 70W era "75W" no app até 23/11/2026.
const TIPOS_LAMPADA = [
  "Lâmpada vapor de sódio 70W",
  "Lâmpada vapor de sódio 150W",
  "Lâmpada vapor de sódio 250W",
  "Lâmpada vapor metálico 250W/220V",
];
const TIPOS_REATOR = [
  "Reator para lâmpada vapor metálico 250W",
  "Reator para lâmpada vapor de sódio 70W/220V",
  "Reator para lâmpada vapor de sódio 150W/220V",
  "Reator para lâmpada vapor de sódio 250W/220V",
];
const TIPOS_CABO = [
  "Cabo de cobre PP 2 x 2,5 mm²",
  "Cabo de alumínio isolado 25 mm² – duplex",
];
const TIPOS_LUMINARIA = ["Luminária LED 58W"];

const CAMPOS = [
  {
    chave: "logradouro",
    coluna: "Logradouro",
    nome: "o logradouro",
    obrigatorio: true,
  },
  { chave: "bairro", coluna: "Bairro", nome: "o bairro", obrigatorio: true },
  {
    chave: "numero",
    coluna: "Nº",
    nome: "o número",
    obrigatorio: true,
    seVazio: "s/n",
  },
  {
    chave: "data",
    coluna: "Data",
    nome: "a data do serviço",
    obrigatorio: true,
    tipo: "data",
  },
  // Material usado (pode vir vazio)
  {
    chave: "lampada",
    coluna: "Lâmpada",
    nome: "a lâmpada",
    opcoes: TIPOS_LAMPADA,
  },
  {
    chave: "lampada_qtd",
    coluna: "Lâmpada (QTD)",
    nome: "a quantidade de lâmpadas",
    tipo: "numero",
    material: "lampada",
  },
  { chave: "reator", coluna: "Reator", nome: "o reator", opcoes: TIPOS_REATOR },
  {
    chave: "reator_qtd",
    coluna: "Reator (QTD)",
    nome: "a quantidade de reatores",
    tipo: "numero",
    material: "reator",
  },
  { chave: "cabo", coluna: "Cabo", nome: "o cabo", opcoes: TIPOS_CABO },
  {
    chave: "cabo_metros",
    coluna: "Cabo (metros)",
    nome: "os metros de cabo",
    tipo: "numero",
    material: "cabo",
    unidade: "m",
  },
  {
    chave: "luminaria",
    coluna: "Luminária",
    nome: "a luminária",
    opcoes: TIPOS_LUMINARIA,
  },
  {
    chave: "luminaria_qtd",
    coluna: "Luminária (QTD)",
    nome: "a quantidade de luminárias",
    tipo: "numero",
    material: "luminaria",
  },
  {
    chave: "conector_perfurante_qtd",
    coluna: "Conector Perfurante (QTD)",
    nome: "a quantidade de conectors perfurantes",
    tipo: "numero",
  },
  {
    chave: "fita_isolante_qtd",
    coluna: "Fita isolante (quantidade)",
    nome: "a quantidade de fitas isolantes",
    tipo: "numero",
    unidade: "rl", // rolo, como no design do relatório
  },
  {
    chave: "chave_magnetica_qtd",
    coluna: "Chave magnética de comando em grupo 2 x 100A (QTD)",
    nome: "a quantidade de chaves magnéticas",
    tipo: "numero",
  },
  {
    chave: "base_rele_qtd",
    coluna: "Base para relé fotocélula (QTD)",
    nome: "a quantidade de bases para relé fotocélula",
    tipo: "numero",
  },
  {
    chave: "rele_qtd",
    coluna: "Relé fotoelétrico com capacidade de 1000W (QTD)",
    nome: "a quantidade de relés fotoelétricos",
    tipo: "numero",
  },
  {
    chave: "armacao_qtd",
    coluna: "Armação secundária pesada com um estribo e isolador roldana (QTD)",
    nome: "a quantidade de armações secundárias",
    tipo: "numero",
  },
  { chave: "observacoes", coluna: "Observações", nome: "as observações" },
];

const FORMATO_DATA_HORA = "dd/MM/yyyy HH:mm:ss";
const FORMATO_DATA = "dd/MM/yyyy";
const FORMATO_TEXTO = "@"; // texto puro: preserva "s/n", "03" e não vira fórmula
// Número fica no formato automático (null = não mexe), para dar para somar na planilha.
const FORMATO_POR_TIPO = {
  texto: FORMATO_TEXTO,
  numero: null,
  data: FORMATO_DATA,
};

// Colunas da aba, na ordem do cabeçalho: carimbo, campos obrigatórios, fotos, campos opcionais (o
// material), quem enviou (o nome do celular na aba "Acessos"), ID e recebido. Quem for ler a planilha
// (por exemplo, os gráficos de material) acha as colunas pelo título.
const COLUNAS = {};
const FORMATOS = {};
const colunaDoCampo = (campo) => [
  campo.chave,
  campo.coluna,
  FORMATO_POR_TIPO[campo.tipo || "texto"],
];
[["carimbo", "Carimbo de data/hora", FORMATO_DATA_HORA]]
  .concat(CAMPOS.filter((campo) => campo.obrigatorio).map(colunaDoCampo))
  .concat([["fotos", "Fotos (antes e depois)", FORMATO_TEXTO]])
  .concat(CAMPOS.filter((campo) => !campo.obrigatorio).map(colunaDoCampo))
  .concat([
    ["enviado_por", "Enviado por", FORMATO_TEXTO],
    ["id", "ID", FORMATO_TEXTO],
    ["recebido", "Recebido em", FORMATO_DATA_HORA],
  ])
  .forEach(([chave, coluna, formato]) => {
    COLUNAS[chave] = coluna;
    FORMATOS[chave] = formato;
  });
const CABECALHO = Object.keys(COLUNAS).map((chave) => COLUNAS[chave]);

// Aba "Acessos": uma linha por celular liberado, preenchida pelo escritório. O app mostra o código do
// celular; o escritório cola em "Código" e põe "sim" em "Ativo". O script preenche "Último uso".
const NOME_ABA_ACESSOS = "Acessos";
const COLUNAS_ACESSOS = {
  codigo: "Código",
  nome: "Nome",
  ativo: "Ativo",
  ultimo_uso: "Último uso",
};
const CABECALHO_ACESSOS = Object.keys(COLUNAS_ACESSOS).map(
  (chave) => COLUNAS_ACESSOS[chave],
);

const TAMANHO_MAXIMO_TEXTO = 300;
const TAMANHO_MAXIMO_FOTO_BYTES = 10 * 1024 * 1024;

const RE_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RE_DATA_ISO =
  /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;
const RE_BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const RE_PREFIXO_DATA_URL = /^data:[^,]*;base64,/;
const PREFIXO_JPEG_BASE64 = "/9j/"; // bytes FF D8 FF
const RE_DATA_SERVICO = /^(\d{4})-(\d{2})-(\d{2})$/; // como o app envia: "2026-10-30"
const RE_NUMERO = /^\d+([.,]\d+)?$/; // "6", "06", "1,5" ou "1.5"
const RE_CODIGO = /^[0-9A-HJKMNP-TV-Z]{20}$/; // código do celular: 20 letras e números, sem I, L, O e U

// ---------- Recebimento ----------

/** Confere o corpo do envio. Retorna {erros: [...]} ou {erros: [], envio: {...}} já limpo. */
function validarEnvio(dados) {
  if (!dados || typeof dados !== "object" || Array.isArray(dados)) {
    return { erros: ["O envio chegou vazio ou com defeito."] };
  }
  const erros = [];
  if (!versaoAceita(dados.versao)) erros.push(mensagemVersao(dados.versao));

  const id = typeof dados.id === "string" ? dados.id.trim().toLowerCase() : "";
  if (!RE_UUID.test(id)) {
    erros.push(
      "O lançamento está sem identificação válida. Apague e lance de novo.",
    );
  }

  const registradoEm =
    typeof dados.registrado_em === "string" ? dados.registrado_em.trim() : "";
  const dataRegistro = lerDataIso(registradoEm);
  if (!dataRegistro) {
    erros.push(
      "A data e hora do registro estão com defeito. Apague e lance de novo.",
    );
  }

  const valores = {};
  CAMPOS.forEach((campo) => {
    const lido = lerCampo(campo, dados[campo.chave]);
    if (lido.erro) erros.push(lido.erro);
    else valores[campo.chave] = lido.valor;
  });

  const antes = lerFotos(dados, "antes");
  const depois = lerFotos(dados, "depois");
  [antes, depois].forEach((lado) => lado.erros.forEach((erro) => erros.push(erro)));

  if (erros.length > 0) return { erros: erros };
  return {
    erros: [],
    envio: {
      id: id,
      registradoEm: registradoEm,
      dataRegistro: dataRegistro,
      valores: valores,
      fotosAntes: antes.fotos, // base64 de cada foto, na ordem do app (a 1ª é a principal)
      fotosDepois: depois.fotos,
    },
  };
}

function versaoAceita(versao) {
  return VERSOES_ACEITAS.indexOf(versao) >= 0;
}

function mensagemVersao(versaoDoApp) {
  return (
    `O app e a planilha estão em versões diferentes (app: ${versaoDoApp}, planilha: ${VERSAO_CONTRATO}). ` +
    "Abra o app com internet para atualizar ou avise o escritório."
  );
}

/** Valor de um campo já no formato da planilha ({valor}) ou {erro}. Campo vazio vira "". */
function lerCampo(campo, bruto) {
  const texto = limparTexto(bruto) || campo.seVazio || "";
  if (!texto)
    return campo.obrigatorio ? { erro: `Falta ${campo.nome}.` } : { valor: "" };
  if (texto.length > TAMANHO_MAXIMO_TEXTO) {
    return {
      erro: `${maiuscula(campo.nome)} passou de ${TAMANHO_MAXIMO_TEXTO} letras.`,
    };
  }
  if (campo.tipo === "numero") {
    if (!RE_NUMERO.test(texto))
      return {
        erro: `${maiuscula(campo.nome)} precisa ser um número (veio "${texto}").`,
      };
    return { valor: Number(texto.replace(",", ".")) };
  }
  if (campo.tipo === "data") {
    const data = lerDataServico(texto);
    return data
      ? { valor: data }
      : {
          erro: `${maiuscula(campo.nome)} está com defeito (veio "${texto}"). Corrija a data.`,
        };
  }
  return { valor: texto };
}

/** "2026-10-30" vira a data 30/10/2026 (meia-noite no fuso do script). */
function lerDataServico(texto) {
  const partes = RE_DATA_SERVICO.exec(texto);
  if (!partes) return null;
  const ano = Number(partes[1]);
  const mes = Number(partes[2]);
  const dia = Number(partes[3]);
  const data = new Date(ano, mes - 1, dia);
  if (
    data.getFullYear() !== ano ||
    data.getMonth() !== mes - 1 ||
    data.getDate() !== dia
  )
    return null;
  return data;
}

/** Lê "2026-10-30T14:05:00-03:00". Exige o fuso, para a hora não depender do servidor. */
function lerDataIso(texto) {
  if (!RE_DATA_ISO.test(texto)) return null;
  const data = new Date(texto);
  return isNaN(data.getTime()) ? null : data;
}

/**
 * As fotos de um lado ("antes" ou "depois"): {fotos: [base64, ...], erros: []} ou {fotos: [], erros: [...]}.
 * Versão 5: a lista em fotos_antes (de 1 a MAXIMO_FOTOS_POR_LADO); versão 4: uma foto só, em foto_antes.
 */
function lerFotos(dados, lado) {
  const lista = Array.isArray(dados[`fotos_${lado}`])
    ? dados[`fotos_${lado}`]
    : dados[`foto_${lado}`]
      ? [dados[`foto_${lado}`]]
      : [];
  if (lista.length === 0) return { fotos: [], erros: [`Falta a foto do ${lado}.`] };
  if (lista.length > MAXIMO_FOTOS_POR_LADO) {
    return { fotos: [], erros: [`Mande no máximo ${MAXIMO_FOTOS_POR_LADO} fotos do ${lado}.`] };
  }
  const lidas = lista.map((foto, i) => lerFoto(foto, lista.length > 1 ? `a ${i + 1}ª foto do ${lado}` : `a foto do ${lado}`));
  const erros = lidas.filter((lida) => lida.erro).map((lida) => lida.erro);
  return erros.length ? { fotos: [], erros: erros } : { fotos: lidas.map((lida) => lida.base64), erros: [] };
}

/** Retorna {base64} ou {erro}. Aceita também o formato "data:image/jpeg;base64,...". */
function lerFoto(foto, nome) {
  if (
    !foto ||
    typeof foto !== "object" ||
    typeof foto.base64 !== "string" ||
    !foto.base64
  ) {
    return { erro: `Falta ${nome}.` };
  }
  if (foto.tipo !== "image/jpeg") {
    return {
      erro: `${maiuscula(nome)} não está em JPEG. Escolha a foto de novo.`,
    };
  }
  const base64 = foto.base64
    .replace(RE_PREFIXO_DATA_URL, "")
    .replace(/\s+/g, "");
  if (
    base64.length % 4 !== 0 ||
    !RE_BASE64.test(base64) ||
    !base64.startsWith(PREFIXO_JPEG_BASE64)
  ) {
    return {
      erro: `${maiuscula(nome)} está com defeito. Escolha a foto de novo.`,
    };
  }
  const bytes = (base64.length * 3) / 4;
  if (bytes > TAMANHO_MAXIMO_FOTO_BYTES) {
    const mb = (bytes / 1024 / 1024).toFixed(1).replace(".", ",");
    return {
      erro: `${maiuscula(nome)} é grande demais (${mb} MB; o máximo é 10 MB).`,
    };
  }
  return { base64: base64 };
}

/** Data do registro como aparece no celular: "2026-10-30". */
function dataLocal(registradoEm) {
  const partes = RE_DATA_ISO.exec(registradoEm);
  return `${partes[1]}-${partes[2]}-${partes[3]}`;
}

/** Subpasta do mês do registro: "2026-10". */
function nomeSubpasta(registradoEm) {
  return dataLocal(registradoEm).slice(0, 7);
}

/** "2026-10-30_<id>_antes.jpg"; da 2ª foto em diante, "2026-10-30_<id>_antes_2.jpg". */
function nomeArquivoFoto(registradoEm, id, lado, numero) {
  const sufixo = numero > 1 ? `_${numero}` : "";
  return `${dataLocal(registradoEm)}_${id}_${lado}${sufixo}.jpg`;
}

function linkDrive(idArquivo) {
  return `https://drive.google.com/open?id=${idArquivo}`;
}

/**
 * "Antes: <link>, <link> | Depois: <link>". As linhas de antes de 24/11/2026 têm o formato do Forms
 * ("<link do antes>, <link do depois>"); o relatório lê os dois (idsDasFotos, em Relatorio.gs).
 */
function textoFotos(idsAntes, idsDepois) {
  return `Antes: ${idsAntes.map(linkDrive).join(", ")} | Depois: ${idsDepois.map(linkDrive).join(", ")}`;
}

/**
 * Posição (base 0) de cada coluna conhecida no cabeçalho e as que faltam.
 * Aceita diferenças de maiúsculas, espaços e ":" no fim, como os títulos do Forms ("Logradouro:").
 */
function posicoesColunas(cabecalho) {
  const nomes = cabecalho.map(normalizarColuna);
  const indices = {};
  const faltando = [];
  Object.keys(COLUNAS).forEach((chave) => {
    const indice = nomes.indexOf(normalizarColuna(COLUNAS[chave]));
    if (indice < 0) faltando.push(COLUNAS[chave]);
    else indices[chave] = indice;
  });
  return { indices: indices, faltando: faltando };
}

/**
 * Cabeçalho na ordem do código, para uma aba que ainda não tem lançamentos.
 * Colunas que alguém acrescentou à mão (e que o código não conhece) continuam, no fim.
 */
function cabecalhoArrumado(cabecalho) {
  const conhecidas = CABECALHO.map(normalizarColuna);
  const extras = cabecalho.filter((nome) => {
    const normal = normalizarColuna(nome);
    return normal && conhecidas.indexOf(normal) < 0;
  });
  return CABECALHO.concat(extras);
}

/** Valores da nova linha na ordem do cabeçalho da aba (colunas extras ficam vazias). */
function montarLinha(
  cabecalho,
  envio,
  idsAntes,
  idsDepois,
  recebidoEm,
  enviadoPor,
) {
  const valores = Object.assign({}, envio.valores, {
    carimbo: envio.dataRegistro,
    fotos: textoFotos(idsAntes, idsDepois),
    enviado_por: enviadoPor || "",
    id: envio.id,
    recebido: recebidoEm,
  });
  const indices = posicoesColunas(cabecalho).indices;
  const linha = cabecalho.map(() => "");
  Object.keys(indices).forEach((chave) => {
    linha[indices[chave]] = valores[chave];
  });
  return linha;
}

/** Aceita o código da pasta ou o link inteiro (drive.google.com/drive/folders/<código>). */
function extrairIdDrive(texto) {
  const valor = String(texto || "").trim();
  const noLink =
    /\/folders\/([-\w]+)/.exec(valor) ||
    /[?&]id=([-\w]+)/.exec(valor) ||
    /\/d\/([-\w]+)/.exec(valor);
  if (noLink) return noLink[1];
  return /^[-\w]{10,}$/.test(valor) ? valor : "";
}

function respostaErro(mensagem, temporario) {
  return { ok: false, erro: mensagem, temporario: Boolean(temporario) };
}

/** Celular que o escritório não liberou: o app guarda o lançamento e pergunta de novo depois. */
function respostaNaoLiberado() {
  const mensagem =
    "Este celular não está liberado para enviar. Fale com o escritório.";
  return { ok: false, erro: mensagem, temporario: true, liberado: false };
}

// ---------- Acessos (código do celular) ----------

/**
 * Código do celular como o escritório colou ou digitou (ou como o app mandou): maiúsculas, sem
 * espaços nem "-", e O, I e L trocados por 0, 1 e 1 (o app não usa essas letras).
 */
function normalizarCodigo(texto) {
  return String(texto == null ? "" : texto)
    .toUpperCase()
    .replace(/[\s-]+/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
}

/** Código já normalizado com as 20 letras e números que o app usa. */
function codigoValido(normalizado) {
  return typeof normalizado === "string" && RE_CODIGO.test(normalizado);
}

/** "7KQM2X9PH4RTW8ZDB3NC" vira "7KQM-2X9P-H4RT-W8ZD-B3NC", como o app mostra. */
function formatarCodigo(normalizado) {
  return normalizado.replace(/(.{4})(?=.)/g, "$1-");
}

/** "Ativo" marcado: caixa de seleção marcada ou "sim", "s" ou "x" (maiúsculas e espaços não importam). */
function estaAtivo(valor) {
  return (
    valor === true ||
    ["sim", "s", "x"].indexOf(String(valor).trim().toLowerCase()) >= 0
  );
}

/** Posição (base 0, ou -1 se falta) de cada coluna da aba "Acessos", pelo título, como em posicoesColunas. */
function posicoesAcessos(cabecalho) {
  const nomes = (cabecalho || []).map(normalizarColuna);
  const indices = {};
  Object.keys(COLUNAS_ACESSOS).forEach((chave) => {
    indices[chave] = nomes.indexOf(normalizarColuna(COLUNAS_ACESSOS[chave]));
  });
  return indices;
}

/**
 * Linha da aba "Acessos" com esse código (já normalizado e válido), ou null.
 * valores = a aba inteira (linha 0 = cabeçalho). Se o código está em mais de uma linha, vale a
 * primeira com Ativo = sim; se nenhuma está ativa, a primeira, com ativo: false.
 */
function procurarAcesso(valores, codigo) {
  const colunas = posicoesAcessos(valores[0]);
  if (!codigoValido(codigo) || colunas.codigo < 0 || colunas.ativo < 0)
    return null;
  let bloqueado = null;
  for (let i = 1; i < valores.length; i++) {
    const linha = valores[i];
    // A célula tem de ser o código inteiro: texto a mais em volta não libera um pedaço dela.
    if (normalizarCodigo(linha[colunas.codigo]) !== codigo) continue;
    const acesso = {
      linha: i + 1,
      nome: colunas.nome < 0 ? "" : limparTexto(linha[colunas.nome]),
      ativo: estaAtivo(linha[colunas.ativo]),
      colunaUltimoUso: colunas.ultimo_uso + 1, // 0 = a aba não tem a coluna
    };
    if (acesso.ativo) return acesso;
    bloqueado = bloqueado || acesso;
  }
  return bloqueado;
}

/** Para o testarConfiguracao: códigos liberados, bloqueados e as linhas com código fora do formato. */
function resumoAcessos(valores) {
  const colunas = posicoesAcessos(valores[0]);
  const resumo = { liberados: 0, bloqueados: 0, invalidos: [] };
  if (colunas.codigo < 0) return resumo;
  for (let i = 1; i < valores.length; i++) {
    const codigo = normalizarCodigo(valores[i][colunas.codigo]);
    if (!codigo) continue; // linha sem código
    if (!codigoValido(codigo)) resumo.invalidos.push(i + 1);
    else if (estaAtivo(valores[i][colunas.ativo])) resumo.liberados++;
    else resumo.bloqueados++;
  }
  return resumo;
}

// ---------- Auxiliares ----------

function normalizarColuna(valor) {
  const texto = valor === null || valor === undefined ? "" : String(valor);
  return texto
    .split(/\s+/)
    .filter(Boolean)
    .join(" ")
    .replace(/\s*:$/, "")
    .toLowerCase();
}

function limparTexto(valor) {
  if (typeof valor === "number") valor = String(valor);
  return typeof valor === "string"
    ? valor.split(/\s+/).filter(Boolean).join(" ")
    : "";
}

function maiuscula(texto) {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

if (typeof module !== "undefined") {
  module.exports = {
    VERSAO_CONTRATO,
    VERSOES_ACEITAS,
    MAXIMO_FOTOS_POR_LADO,
    versaoAceita,
    NOME_ABA,
    COLUNAS,
    CABECALHO,
    NOME_ABA_ACESSOS,
    COLUNAS_ACESSOS,
    CABECALHO_ACESSOS,
    CAMPOS,
    FORMATOS,
    TAMANHO_MAXIMO_TEXTO,
    validarEnvio,
    lerCampo,
    lerDataServico,
    lerDataIso,
    lerFoto,
    lerFotos,
    nomeSubpasta,
    nomeArquivoFoto,
    textoFotos,
    posicoesColunas,
    cabecalhoArrumado,
    montarLinha,
    extrairIdDrive,
    respostaErro,
    respostaNaoLiberado,
    normalizarCodigo,
    codigoValido,
    formatarCodigo,
    estaAtivo,
    procurarAcesso,
    resumoAcessos,
  };
}
