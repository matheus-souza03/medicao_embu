// Relatório fotográfico (menu "Relatório > Gerar relatório"): a lógica pura, sem chamadas ao Google.
// - lê os serviços da aba "Lançamentos" (endereço, data, fotos e material usado);
// - arruma a aba "Entradas" e calcula o saldo de materiais (a última página do relatório);
// - monta o pedido ao gerador (o servidor que faz os documentos do Word) e entende a resposta;
// - os textos da janela (Janela.html) e o que muda na aba "Entradas" ao fechar o relatório.
// As chamadas ao Google ficam em Menu.gs. No Apps Script todos os .gs dividem o mesmo escopo: este arquivo
// usa CAMPOS, NOME_ABA, PRIMEIRA_LINHA_DADOS, posicoesColunas, normalizarColuna, limparTexto e
// extrairIdDrive de Logica.gs. Nos testes (Node), Logica.gs é carregado antes (tests/relatorio.test.js).

// Planilha ao lado desta que recebe, numa aba "Lançamentos", as linhas dos relatórios já fechados.
const NOME_PLANILHA_ANTIGOS = "Lançamentos Antigos";
const COLUNA_RELATORIO = "Relatório"; // coluna a mais em "Lançamentos Antigos": o relatório (.docx) em que a linha entrou
// Ao lado da planilha. Cada relatório ganha nela uma pasta com o nome dele, com o relatório, o saldo e as ocorrências.
const NOME_PASTA_RELATORIOS = "Relatórios";
const PREFIXO_DOCX_BASE64 = "UEsDB"; // "PK\x03\x04", o começo de todo .docx (um .zip), em base64
const NOME_ABA_ENTRADAS = "Entradas";
const NOMES_ABA_ENTRADAS = ["Entradas", "Entrada"]; // como a aba pode estar escrita (maiúsculas e espaços não importam)
const CIDADE_DO_RELATORIO = "Embu-Guaçu – SP";

// Propriedades do script que o recebimento (Codigo.gs) também lê. O "Fechar o relatório" grava as duas
// antes de tirar as linhas da aba: um envio repetido (o celular não recebeu a resposta) que chegar depois
// é procurado também em "Lançamentos Antigos" e não é gravado duas vezes.
const PROPRIEDADE_ULTIMO_FECHAMENTO = "ULTIMO_FECHAMENTO"; // data e hora (ms) do último fechamento
const PROPRIEDADE_PLANILHA_ANTIGOS = "PLANILHA_ANTIGOS_ID"; // para abrir a planilha direto, sem procurar
// Só o que foi registrado antes do último fechamento pode estar lá; a folga cobre o relógio do celular.
const FOLGA_DO_FECHAMENTO_MS = 24 * 60 * 60 * 1000;

const VALIDADE_GERACAO_MS = 24 * 60 * 60 * 1000; // depois disso, o "Fechar o relatório" pede para gerar de novo
const MAXIMO_OCORRENCIAS_NA_TELA = 15;
const MAXIMO_SERVICOS_NO_RELATORIO = 600; // o mesmo limite do gerador (relatorio/pedido.py)
// Acima disso o gerador pode passar de 1 minuto, o tempo que a planilha espera (cada foto é baixada do Drive).
const FOTOS_SEM_AVISO = 500;
const TAMANHO_MAXIMO_NOME_ARQUIVO = 120;
// Tamanho máximo de cada texto no pedido, os mesmos do gerador (relatorio/pedido.py): passar disso
// faria o gerador recusar o relatório inteiro.
const LIMITES_DO_GERADOR = { endereco: 500, data: 40, material: 300, unidade: 20 };
const RE_ID_DA_FOTO = /^[A-Za-z0-9_-]{10,200}$/; // ID de arquivo do Drive que o gerador aceita

const MENSAGEM_GERADOR_FORA =
  "O gerador não respondeu. Tente de novo em alguns minutos. Se continuar, avise quem mantém o programa.";
const MENSAGEM_CHAVE_ERRADA = "O código secreto do gerador não confere. Confira CHAVE_GERADOR nas Propriedades do script.";
const LEMBRETE_TUDO_ENVIADO = 'Antes de gerar, confira se o celular de cada técnico mostra "Tudo enviado".';

// Nomes antigos de material e o nome do app. Os 5 primeiros são os nomes que a aba "Entradas" tinha em
// 23/11/2026; o último é o reator que o app chamava de 75W até 23/11/2026.
const APELIDOS_DE_MATERIAIS = [
  ["REATOR DE 70W (UNIDADE)", "Reator para lâmpada vapor de sódio 70W/220V"],
  ["LAMPADA DE 70W (UNIDADE)", "Lâmpada vapor de sódio 70W"],
  ["CONECTOR (UNIDADE)", "Conector Perfurante"],
  ["CABO PP 2.5 (METROS)", "Cabo de cobre PP 2 x 2,5 mm²"],
  ["RELÉ (UNIDADE)", "Relé fotoelétrico com capacidade de 1000W"],
  ["Reator para lâmpada vapor de sódio 75W/220V", "Reator para lâmpada vapor de sódio 70W/220V"],
];

// Colunas da aba "Entradas", achadas pelo título, na ordem em que ficam depois de arrumar. As colunas que o
// escritório criar ficam entre a histórica e as duas do fim, que ficam ocultas.
//   QUANTIDADE: quanto há disponível na obra (o escritório digita; ao fechar o relatório, vira o saldo).
//   QUANTIDADE HISTÓRICA: total já recebido na obra, numa fórmula só, na linha 2 (formulaHistorica).
//   SALDO e HISTÓRICA DO ÚLTIMO RELATÓRIO: gravadas no fechamento, para a fórmula da histórica.
const COLUNAS_ENTRADAS = {
  material: "MATERIAL",
  unidade: "UNID.",
  quantidade: "QUANTIDADE",
  historica: "QUANTIDADE HISTÓRICA",
  saldo_ultimo: "SALDO DO ÚLTIMO RELATÓRIO",
  historica_ultimo: "HISTÓRICA DO ÚLTIMO RELATÓRIO",
};
const OUTROS_TITULOS_ENTRADAS = { unidade: ["UNID", "UNIDADE"] };
const ENTRADAS_ANTES_DAS_EXTRAS = ["material", "unidade", "quantidade", "historica"];
const ENTRADAS_OCULTAS = ["saldo_ultimo", "historica_ultimo"];
const TEXTO_PROTECAO_HISTORICA = "Calculada pelo relatório. Para corrigir, digite o valor certo: o script ajusta na próxima vez.";
const TEXTO_PROTECAO_OCULTAS = "Preenchida pelo relatório.";
const NOTA_HISTORICA = "Total já recebido na obra. Muda sozinha quando você muda a QUANTIDADE.";

const RE_NUMERO_NA_CELULA = /^-?\d+([.,]\d+)?$/; // "6", "1,5", "1.5" ou "-3"
const RE_ERRO_DA_PLANILHA = /^#(REF!|N\/A|VALUE!|ERROR!|NAME\?|DIV\/0!|NUM!|NULL!)$/;
const RE_DATAS_NO_NOME = /\d{2}-\d{2}-\d{4}( a \d{2}-\d{2}-\d{4})?/; // "03-11-2026 a 22-11-2026"

// ---------- Materiais ----------

/** Nome para comparar materiais: sem diferença de maiúsculas, espaços e traços ("–", "—" e "‐" viram "-"). */
function normalizarMaterial(nome) {
  return String(nome === null || nome === undefined ? "" : nome)
    .normalize("NFC")
    .replace(/[–—‐]/g, "-")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/** Nome do material como no app: troca os apelidos (nomes antigos) e limpa os espaços. */
function nomeDoMaterial(valor) {
  const texto = textoDaCelula(valor);
  const chave = normalizarMaterial(texto);
  const apelido = APELIDOS_DE_MATERIAIS.find((par) => normalizarMaterial(par[0]) === chave);
  return apelido ? apelido[1] : texto;
}

/** Título da coluna sem o parêntese do fim: "Conector Perfurante (QTD)" vira "Conector Perfurante". */
function nomeSemParentese(titulo) {
  return limparTexto(titulo).replace(/\s*\([^()]*\)\s*$/, "");
}

/**
 * Campos de quantidade de CAMPOS (tipo "numero"), na ordem: [{campo, tipo, unidade}]. tipo é o campo do
 * tipo do material ("material" na quantidade), para material com mais de um tipo; senão, null.
 */
function camposDeQuantidade(campos) {
  campos = campos || CAMPOS;
  return campos
    .filter((campo) => campo.tipo === "numero")
    .map((campo) => ({
      campo: campo,
      tipo: campo.material ? campos.find((outro) => outro.chave === campo.material) || null : null,
      unidade: campo.unidade || "un",
    }));
}

/** Os tipos conhecidos de um material (as "opcoes" do campo), como texto. */
function tiposDoCampo(campo) {
  return ((campo && campo.opcoes) || [])
    .map((opcao) => limparTexto(opcao && typeof opcao === "object" ? opcao.valor : opcao))
    .filter(Boolean);
}

/**
 * Catálogo de materiais: [{nome, unidade}], na ordem de CAMPOS; num material com tipos, os tipos na
 * ordem das opções. Sai de CAMPOS: um material novo em Logica.gs entra sozinho na aba "Entradas".
 */
function catalogoDeMateriais(campos) {
  const catalogo = [];
  const vistos = {};
  camposDeQuantidade(campos).forEach((quantidade) => {
    const nomes = quantidade.tipo ? tiposDoCampo(quantidade.tipo) : [nomeSemParentese(quantidade.campo.coluna)];
    nomes.forEach((nome) => {
      const chave = normalizarMaterial(nome);
      if (!chave || vistos[chave]) return;
      vistos[chave] = true;
      catalogo.push({ nome: nome, unidade: quantidade.unidade });
    });
  });
  return catalogo;
}

/** O catálogo indexado pelo nome normalizado. */
function catalogoPorNome(campos) {
  const porNome = {};
  catalogoDeMateriais(campos).forEach((item) => (porNome[normalizarMaterial(item.nome)] = item));
  return porNome;
}

// ---------- Aba "Entradas" ----------

function tituloEntradas(valor) {
  return normalizarColuna(String(valor === null || valor === undefined ? "" : valor).normalize("NFC"));
}

/**
 * Posição (base 0, ou -1 se falta) de cada coluna da aba "Entradas", pelo título, e as colunas extras (as
 * do escritório), na ordem. Título repetido: vale o primeiro; o outro conta como extra.
 */
function colunasEntradas(cabecalho) {
  const titulos = (cabecalho || []).map(tituloEntradas);
  const indices = {};
  const usadas = [];
  Object.keys(COLUNAS_ENTRADAS).forEach((chave) => {
    const aceitos = [COLUNAS_ENTRADAS[chave]].concat(OUTROS_TITULOS_ENTRADAS[chave] || []).map(tituloEntradas);
    indices[chave] = titulos.findIndex((titulo, i) => aceitos.indexOf(titulo) >= 0 && usadas.indexOf(i) < 0);
    if (indices[chave] >= 0) usadas.push(indices[chave]);
  });
  return { indices: indices, extras: titulos.map((_, i) => i).filter((i) => usadas.indexOf(i) < 0) };
}

/** A aba tem as seis colunas do relatório (já foi arrumada). */
function entradasCompletas(entradas) {
  const indices = colunasEntradas(entradas.cabecalho).indices;
  return Object.keys(COLUNAS_ENTRADAS).every((chave) => indices[chave] >= 0);
}

/**
 * Arruma a aba "Entradas". Recebe o cabeçalho (linha 1), as linhas 2 em diante (valores) e as fórmulas da
 * coluna da histórica nessas linhas ([] se a coluna ainda não existe). Devolve a tabela como deve ficar:
 *   mudou: false = a aba já está arrumada; não grave nada.
 *   cabecalho e linhas: a tabela arrumada (linhas 2 em diante). A coluna da histórica vem vazia: quem
 *     a preenche é a fórmula da linha 2.
 *   mudouEstrutura e origem: de que coluna lida (base 0) vem cada coluna da tabela, ou -1 se é nova.
 *   colunas: posição (base 0) de cada coluna do relatório na tabela.
 *   colunasMudadas: colunas (base 0) com valores a gravar, das linhas 2 em diante.
 *   limparHistorica: linhas da planilha em que a coluna da histórica tem um valor a apagar (o valor
 *     digitado já foi guardado na HISTÓRICA DO ÚLTIMO RELATÓRIO).
 *   formula e gravarFormula: a fórmula da histórica, para a linha 2, e se ela precisa ser gravada.
 *   avisos: o que a pessoa precisa corrigir à mão.
 */
function arrumarEntradas(cabecalho, linhas, formulas) {
  cabecalho = cabecalho || [];
  linhas = linhas || [];
  formulas = formulas || [];
  const primeira = PRIMEIRA_LINHA_DADOS;

  // 1. Cabeçalho na ordem certa. Colunas vazias no fim (sem título nem valor) não fazem parte da tabela.
  let largura = Math.max(cabecalho.length, ...linhas.map((linha) => linha.length));
  const colunaVazia = (c) => celulaVazia(cabecalho[c]) && linhas.every((linha) => celulaVazia(linha[c]));
  while (largura > 0 && colunaVazia(largura - 1)) largura--;
  const titulos = Array.from({ length: largura }, (_, c) => (cabecalho[c] === undefined ? "" : cabecalho[c]));
  const lidas = colunasEntradas(titulos);
  const ordem = ENTRADAS_ANTES_DAS_EXTRAS.map((chave) => ({ chave: chave, origem: lidas.indices[chave] }))
    .concat(lidas.extras.map((origem) => ({ chave: "", origem: origem })))
    .concat(ENTRADAS_OCULTAS.map((chave) => ({ chave: chave, origem: lidas.indices[chave] })));
  const origem = ordem.map((coluna) => coluna.origem);
  const colunas = {};
  ordem.forEach((coluna, i) => coluna.chave && (colunas[coluna.chave] = i));
  const mudouEstrutura = origem.some((de, para) => de !== para);
  const avisos = [];

  // 3. Valores digitados na coluna da histórica. Com a fórmula funcionando na linha 2, as outras linhas
  // mostram o que ela calcula: nada foi digitado. Sem ela (ou com #REF!, quando alguém digita embaixo e
  // ela não consegue se expandir), toda célula com valor é o que o escritório quer ver.
  const historicaLida = lidas.indices.historica;
  const formulaLida = String(formulas[0] || "");
  const funcionando = /^=\s*ARRAYFORMULA\s*\(/i.test(formulaLida) && !ehErroDaPlanilha(linhas.length ? linhas[0][historicaLida] : "");
  const digitados = [];
  const limparHistorica = [];
  if (historicaLida >= 0 && !funcionando) {
    linhas.forEach((linha, k) => {
      if (/ARRAYFORMULA/i.test(String(formulas[k] || ""))) {
        if (k > 0) limparHistorica.push(primeira + k); // a fórmula fora da linha 2 (alguém inseriu uma linha em cima)
        return;
      }
      if (!celulaVazia(linha[historicaLida])) digitados.push({ k: k, valor: linha[historicaLida] });
    });
  }

  // A tabela vai até a última linha com algum valor (a coluna da histórica só conta se foi digitada).
  const comValor = (linha, k) =>
    linha.some((v, c) => c !== historicaLida && c < largura && !celulaVazia(v)) || digitados.some((d) => d.k === k);
  let ultima = linhas.length;
  while (ultima > 0 && !comValor(linhas[ultima - 1], ultima - 1)) ultima--;
  const tabela = linhas.slice(0, ultima).map((linha) =>
    ordem.map((coluna) => (coluna.origem < 0 || coluna.origem === historicaLida ? "" : valorDaCelula(linha[coluna.origem])))
  );
  const mudadas = {};
  const trocar = (linha, chave, valor) => {
    linha[colunas[chave]] = valor;
    mudadas[colunas[chave]] = true;
  };

  // O valor digitado vai para a HISTÓRICA DO ÚLTIMO RELATÓRIO, para a fórmula dar esse valor; a célula fica vazia.
  let linha2Ocupada = false;
  digitados.forEach((digitado) => {
    const linha = tabela[digitado.k];
    const numero = primeira + digitado.k;
    const valor = numeroDaCelula(digitado.valor);
    if (valor === null || Number.isNaN(valor)) {
      avisos.push(
        `Na aba "${NOME_ABA_ENTRADAS}", linha ${numero}: a QUANTIDADE HISTÓRICA "${textoDaCelula(digitado.valor)}" ` +
          "não é um número. Apague esse texto: a coluna é calculada."
      );
      linha[colunas.historica] = digitado.valor; // fica como está
      if (digitado.k === 0) linha2Ocupada = true;
      return;
    }
    const quantidade = numeroDaCelula(linha[colunas.quantidade]);
    if (Number.isNaN(quantidade)) {
      linha[colunas.historica] = digitado.valor; // ajusta quando a QUANTIDADE for um número (a janela avisa)
      if (digitado.k === 0) linha2Ocupada = true;
      return;
    }
    trocar(linha, "historica_ultimo", arredondar(valor - (quantidade || 0) + numeroOuZero(linha[colunas.saldo_ultimo])));
    limparHistorica.push(numero);
  });

  // 2. Nomes do app (apelidos trocados) e a UNID. dos materiais do catálogo.
  const catalogo = catalogoPorNome();
  const naAba = {};
  tabela.forEach((linha) => {
    const texto = textoDaCelula(linha[colunas.material]);
    if (!texto) return;
    const nome = nomeDoMaterial(texto);
    const chave = normalizarMaterial(nome);
    naAba[chave] = true;
    const doCatalogo = catalogo[chave];
    const certo = doCatalogo ? doCatalogo.nome : nome;
    if (certo !== texto) trocar(linha, "material", certo);
    if (doCatalogo && textoDaCelula(linha[colunas.unidade]) !== doCatalogo.unidade) trocar(linha, "unidade", doCatalogo.unidade);
  });

  // 4. Materiais do catálogo que faltam na aba: linhas novas no fim, com a QUANTIDADE em branco.
  catalogoDeMateriais().forEach((item) => {
    if (naAba[normalizarMaterial(item.nome)]) return;
    const nova = ordem.map(() => "");
    trocar(nova, "material", item.nome);
    trocar(nova, "unidade", item.unidade);
    tabela.push(nova);
  });

  // 5. MATERIAL repetido não é corrigido aqui: vira bloqueio na janela (resumoDeSaldo).
  const formula = formulaHistorica(colunas);
  const gravarFormula =
    !linha2Ocupada &&
    (mudouEstrutura || limparHistorica.length > 0 || normalizarFormula(formulaLida) !== normalizarFormula(formula));
  const colunasMudadas = Object.keys(mudadas)
    .map(Number)
    .sort((a, b) => a - b);
  return {
    // 6. Nada mudou: não grava nada (abrir a janela de novo não mexe na aba).
    mudou: mudouEstrutura || colunasMudadas.length > 0 || limparHistorica.length > 0 || gravarFormula,
    mudouEstrutura: mudouEstrutura,
    cabecalho: ordem.map((coluna) => (coluna.origem >= 0 ? titulos[coluna.origem] : COLUNAS_ENTRADAS[coluna.chave])),
    linhas: tabela,
    origem: origem,
    colunas: colunas,
    colunasMudadas: colunasMudadas,
    limparHistorica: limparHistorica.sort((a, b) => a - b),
    formula: formula,
    gravarFormula: gravarFormula,
    avisos: avisos,
  };
}

/**
 * Fórmula da QUANTIDADE HISTÓRICA, na linha 2, para a coluna inteira:
 * HISTÓRICA DO ÚLTIMO RELATÓRIO + QUANTIDADE − SALDO DO ÚLTIMO RELATÓRIO (células em branco valem 0).
 * Fica vazia sem MATERIAL ou sem QUANTIDADE e sem histórica. Em inglês, com vírgulas, como o setFormula pede.
 */
function formulaHistorica(colunas) {
  const faixa = (chave) => {
    const letra = letraDaColuna(colunas[chave] + 1);
    return `${letra}${PRIMEIRA_LINHA_DADOS}:${letra}`;
  };
  const material = faixa("material");
  const quantidade = faixa("quantidade");
  const saldo = faixa("saldo_ultimo");
  const historica = faixa("historica_ultimo");
  return (
    `=ARRAYFORMULA(IF((${material}="")+((${quantidade}="")*(${historica}="")),"",` +
    `${historica}+${quantidade}-${saldo}))`
  );
}

/** 1 = "A", 26 = "Z", 27 = "AA". */
function letraDaColuna(numero) {
  let letras = "";
  for (let n = numero; n > 0; n = Math.floor((n - 1) / 26)) letras = String.fromCharCode(65 + ((n - 1) % 26)) + letras;
  return letras;
}

function normalizarFormula(formula) {
  return String(formula || "").replace(/\s+/g, "").toUpperCase();
}

/** "#REF!", "#N/A", "#VALUE!"...: o que a planilha mostra quando a fórmula dá erro. */
function ehErroDaPlanilha(valor) {
  return typeof valor === "string" && RE_ERRO_DA_PLANILHA.test(valor.trim());
}

/** Última linha da tabela (base 0, -1 se nenhuma) com algum valor fora da coluna da histórica. */
function ultimaComValor(entradas) {
  const historica = colunasEntradas(entradas.cabecalho).indices.historica;
  const linhas = entradas.linhas || [];
  for (let k = linhas.length - 1; k >= 0; k--) {
    if (linhas[k].some((v, c) => c !== historica && !celulaVazia(v))) return k;
  }
  return -1;
}

// ---------- Saldo de materiais ----------

/**
 * Saldo de materiais: a última página do relatório e a prévia da janela.
 * entradas: {cabecalho, linhas} da aba "Entradas" (linhas 2 em diante), já arrumada.
 * servicos: os serviços de servicosDasLinhas.
 * Devolve {itens, avisos, bloqueios}. itens: [{material, unidade, disponibilizado, utilizado, saldo,
 * linha, semEntrada}], na ordem da aba e, no fim, o material usado que não está nela. linha = a linha
 * na aba (0 se não está). Bloqueios impedem gerar; avisos não.
 */
function resumoDeSaldo(entradas, servicos) {
  const catalogo = catalogoPorNome();
  // Utilizado: a soma das quantidades dos serviços, por material.
  const usados = {};
  const ordemDeUso = [];
  (servicos || []).forEach((servico) =>
    servico.materiais.forEach((material) => {
      if (typeof material.quantidade !== "number") return; // "—" no relatório: não soma
      const chave = normalizarMaterial(nomeDoMaterial(material.nome));
      if (!usados[chave]) {
        usados[chave] = { nome: material.nome, unidade: material.unidade, total: 0, naAba: false };
        ordemDeUso.push(chave);
      }
      usados[chave].total += material.quantidade;
    })
  );

  const colunas = colunasEntradas(entradas.cabecalho).indices;
  const celula = (linha, chave) => (colunas[chave] < 0 ? "" : linha[colunas[chave]]);
  const itens = [];
  const bloqueios = [];
  const linhasDoMaterial = {};
  const repetidos = [];
  const quantidadesErradas = [];
  (entradas.linhas || []).forEach((linha, k) => {
    const numero = PRIMEIRA_LINHA_DADOS + k;
    const texto = textoDaCelula(celula(linha, "material"));
    if (!texto) return;
    const nome = nomeDoMaterial(texto);
    const chave = normalizarMaterial(nome);
    if (linhasDoMaterial[chave]) {
      linhasDoMaterial[chave].push(numero);
      if (linhasDoMaterial[chave].length === 2) repetidos.push({ chave: chave, nome: nome });
      return;
    }
    linhasDoMaterial[chave] = [numero];
    const bruto = celula(linha, "quantidade");
    const quantidade = numeroDaCelula(bruto);
    if (Number.isNaN(quantidade)) {
      quantidadesErradas.push(`Na aba "${NOME_ABA_ENTRADAS}", linha ${numero}: a QUANTIDADE "${textoDaCelula(bruto)}" não é um número.`);
    }
    const disponibilizado = quantidade === null || Number.isNaN(quantidade) ? 0 : quantidade;
    const usado = usados[chave];
    if (usado) usado.naAba = true;
    const utilizado = usado ? usado.total : 0;
    if (disponibilizado === 0 && utilizado === 0) return;
    const doCatalogo = catalogo[chave];
    itens.push(
      itemDoSaldo(
        doCatalogo ? doCatalogo.nome : nome,
        (doCatalogo && doCatalogo.unidade) || textoDaCelula(celula(linha, "unidade")) || (usado && usado.unidade) || "un",
        disponibilizado,
        utilizado,
        numero,
        quantidade === null
      )
    );
  });
  repetidos.forEach((repetido) => {
    const nome = catalogo[repetido.chave] ? catalogo[repetido.chave].nome : repetido.nome;
    bloqueios.push(
      `Material repetido na aba "${NOME_ABA_ENTRADAS}": ${nome} (linhas ${descreverNumeros(linhasDoMaterial[repetido.chave])}). ` +
        "Deixe uma linha só."
    );
  });

  // Material usado que não está na aba: no fim, sem nada disponibilizado.
  ordemDeUso.forEach((chave) => {
    const usado = usados[chave];
    if (usado.naAba || arredondar(usado.total) === 0) return;
    const doCatalogo = catalogo[chave];
    itens.push(
      itemDoSaldo(doCatalogo ? doCatalogo.nome : usado.nome, (doCatalogo && doCatalogo.unidade) || usado.unidade || "un", 0, usado.total, 0, true)
    );
  });

  const avisos = [];
  itens.forEach((item) => {
    if (item.semEntrada && item.utilizado > 0) {
      avisos.push(`Sem entrada na aba "${NOME_ABA_ENTRADAS}": ${item.material}. O saldo fica negativo.`);
    } else if (item.saldo < 0) {
      avisos.push(`Saldo negativo: ${item.material} (${formatarNumero(item.saldo)} ${item.unidade}).`);
    }
  });
  return { itens: itens, avisos: avisos, bloqueios: bloqueios.concat(quantidadesErradas) };
}

/** semEntrada: o material não está na aba ou está com a QUANTIDADE em branco. */
function itemDoSaldo(material, unidade, disponibilizado, utilizado, linha, semEntrada) {
  return {
    material: material,
    unidade: unidade,
    disponibilizado: arredondar(disponibilizado),
    utilizado: arredondar(utilizado),
    saldo: arredondar(disponibilizado - utilizado),
    linha: linha,
    semEntrada: Boolean(semEntrada),
  };
}

/**
 * O que muda na aba "Entradas" ao fechar o relatório. Para cada material do saldo: a histórica de agora
 * (HISTÓRICA DO ÚLTIMO + QUANTIDADE − SALDO DO ÚLTIMO) vai para a HISTÓRICA DO ÚLTIMO RELATÓRIO, e o saldo
 * vira a QUANTIDADE e o SALDO DO ÚLTIMO RELATÓRIO. Assim a QUANTIDADE HISTÓRICA não muda com o uso.
 * Material do saldo sem linha na aba ganha uma linha no fim. As linhas fora do saldo não mudam.
 * entradas: a aba já arrumada (entradasCompletas). Devolve [{linha, coluna, valor}], a partir de 1.
 */
function mudancasNasEntradas(entradas, resumo) {
  const colunas = colunasEntradas(entradas.cabecalho).indices;
  const escritas = [];
  const escrever = (linha, chave, valor) => escritas.push({ linha: linha, coluna: colunas[chave] + 1, valor: valor });
  let proxima = PRIMEIRA_LINHA_DADOS + ultimaComValor(entradas) + 1;
  resumo.itens.forEach((item) => {
    if (item.linha) {
      const valores = entradas.linhas[item.linha - PRIMEIRA_LINHA_DADOS];
      const historica =
        numeroOuZero(valores[colunas.historica_ultimo]) + numeroOuZero(valores[colunas.quantidade]) - numeroOuZero(valores[colunas.saldo_ultimo]);
      escrever(item.linha, "quantidade", item.saldo);
      escrever(item.linha, "saldo_ultimo", item.saldo);
      escrever(item.linha, "historica_ultimo", arredondar(historica));
      return;
    }
    const linha = proxima++;
    escrever(linha, "material", item.material);
    escrever(linha, "unidade", item.unidade);
    escrever(linha, "quantidade", item.saldo);
    escrever(linha, "saldo_ultimo", item.saldo);
    escrever(linha, "historica_ultimo", 0);
  });
  return escritas;
}

// ---------- Serviços (aba "Lançamentos") ----------

/**
 * Os serviços do relatório, um por linha da aba "Lançamentos" (pula as vazias), já na ordem do relatório:
 * data do serviço (as que não são data vão para o fim), "Carimbo de data/hora" e a linha.
 * opcoes: {primeiraLinha (2), formatarData(data) → "dd/MM/yyyy"}. Colunas pelo título (posicoesColunas).
 * Devolve {servicos: [{linha, endereco, data, fotos_antes: [IDs], fotos_depois: [IDs], materiais: [{nome,
 * quantidade, unidade}]}], ocorrencias: o que a planilha tem de estranho, periodo: {inicio, fim}}.
 */
function servicosDasLinhas(cabecalho, linhas, opcoes) {
  opcoes = opcoes || {};
  const primeira = opcoes.primeiraLinha || PRIMEIRA_LINHA_DADOS;
  const formatarData = opcoes.formatarData || textoDaCelula;
  const indices = posicoesColunas(cabecalho || []).indices;
  const quantidades = camposDeQuantidade();
  const lidos = [];
  const ocorrencias = [];
  (linhas || []).forEach((linha, k) => {
    if (linhaVazia(linha)) return;
    const numero = primeira + k;
    const valor = (chave) => (indices[chave] === undefined ? "" : linha[indices[chave]]);
    const endereco = enderecoDaLinha(valor("logradouro"), valor("numero"), valor("bairro"));
    const anotar = (texto) => ocorrencias.push(`Linha ${numero} (${endereco}): ${texto}.`);

    const data = valor("data");
    const ehDia = ehData(data) && !isNaN(data.getTime());
    const dataTexto = ehDia ? formatarData(data) : textoDaCelula(data);
    const carimbo = valor("carimbo");
    const fotos = idsDasFotos(valor("fotos"));
    fotos.defeitos.forEach((foto) => anotar(`o link da ${foto} está com defeito`));

    const materiais = [];
    quantidades.forEach((quantidade) => {
      const bruto = valor(quantidade.campo.chave);
      const lido = numeroDaCelula(bruto);
      const semQuantidade = lido === null || lido === 0;
      let nome;
      if (quantidade.tipo) {
        const tipo = textoDaCelula(valor(quantidade.tipo.chave));
        if (!tipo && semQuantidade) return;
        nome = tipo ? nomeDoMaterial(tipo) : quantidade.tipo.coluna;
        if (!tipo) anotar(`"${quantidade.campo.coluna}" preenchida e "${quantidade.tipo.coluna}" em branco`);
        else if (semQuantidade) anotar(`${nome} sem quantidade`);
      } else {
        if (semQuantidade) return;
        nome = nomeSemParentese(quantidade.campo.coluna);
      }
      if (Number.isNaN(lido)) anotar(`a quantidade "${textoDaCelula(bruto)}" de ${nome} não é um número`);
      materiais.push({ nome: nome, quantidade: semQuantidade || Number.isNaN(lido) ? null : lido, unidade: quantidade.unidade });
    });

    lidos.push({
      dia: ehDia ? chaveDoDia(dataTexto) : "",
      carimbo: ehData(carimbo) && !isNaN(carimbo.getTime()) ? carimbo.getTime() : Infinity,
      servico: {
        linha: numero,
        endereco: endereco,
        data: dataTexto,
        fotos_antes: fotos.antes,
        fotos_depois: fotos.depois,
        materiais: materiais,
      },
    });
  });

  const comparar = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  lidos.sort(
    (a, b) =>
      comparar(a.dia ? 0 : 1, b.dia ? 0 : 1) ||
      comparar(a.dia, b.dia) ||
      comparar(a.carimbo, b.carimbo) ||
      comparar(a.servico.linha, b.servico.linha)
  );
  const comDia = lidos.filter((lido) => lido.dia);
  return {
    servicos: lidos.map((lido) => lido.servico),
    ocorrencias: ocorrencias,
    periodo: {
      inicio: comDia.length ? comDia[0].servico.data : "",
      fim: comDia.length ? comDia[comDia.length - 1].servico.data : "",
    },
  };
}

/** "Rua A, 10 — Centro"; sem número, "s/n"; sem bairro, "Rua A, 10". */
function enderecoDaLinha(logradouro, numero, bairro) {
  const rua = textoDaCelula(logradouro) || "Sem logradouro";
  const casa = textoDaCelula(numero) || "s/n";
  const lugar = textoDaCelula(bairro);
  return `${rua}, ${casa}` + (lugar ? ` — ${lugar}` : "");
}

/**
 * IDs das fotos na célula "Fotos (antes e depois)". Desde 24/11/2026: "Antes: <link>, <link> | Depois:
 * <link>" (até 3 de cada lado, a 1ª é a principal). Antes disso, como no Forms: "<link do antes>, <link do
 * depois>". Aceita "open?id=ID", "/d/ID" e o ID sozinho. Um ID que o gerador não aceitaria fica de fora e
 * entra em defeitos ("2ª foto de antes"), para não recusar o relatório inteiro.
 * Devolve {antes: [IDs], depois: [IDs], defeitos: [textos]}.
 */
function idsDasFotos(valor) {
  const texto = limparTexto(valor);
  const ids = (trecho) =>
    trecho
      .split(/[\s,;]+/)
      .map((pedaco) => extrairIdDrive(pedaco))
      .filter(Boolean);
  const lados = /^\s*antes\s*:(.*?)\|\s*depois\s*:(.*)$/i.exec(texto);
  const brutos = lados ? { antes: ids(lados[1]), depois: ids(lados[2]) } : { antes: ids(texto).slice(0, 1), depois: ids(texto).slice(1, 2) };
  const defeitos = [];
  const validos = (lado) =>
    brutos[lado].filter((id, i) => {
      if (RE_ID_DA_FOTO.test(id)) return true;
      defeitos.push(nomeDaFoto(lado, i + 1, brutos[lado].length));
      return false;
    });
  const resultado = { antes: validos("antes"), depois: validos("depois") };
  resultado.defeitos = defeitos;
  return resultado;
}

/** "foto de antes"; com mais de uma foto do lado, "2ª foto de antes" (como nas ocorrências do gerador). */
function nomeDaFoto(lado, numero, total) {
  return total > 1 ? `${numero}ª foto de ${lado}` : `foto de ${lado}`;
}

/** "18/11/2026" vira "20261118", para ordenar. */
function chaveDoDia(texto) {
  const partes = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(texto));
  return partes ? partes[3] + partes[2] + partes[1] : "";
}

// ---------- Pedido ao gerador ----------

/** Corpo do pedido ao gerador (POST /gerar; formato em docs/lancamento_offline/servidor_gerador.md). */
function montarPedido(nome, lidos, resumo) {
  const limite = LIMITES_DO_GERADOR;
  return {
    nome_arquivo: nome,
    cidade: CIDADE_DO_RELATORIO,
    periodo: { inicio: lidos.periodo.inicio, fim: lidos.periodo.fim },
    servicos: lidos.servicos.map((servico) => ({
      linha: servico.linha,
      endereco: cortarTexto(servico.endereco, limite.endereco),
      data: cortarTexto(servico.data, limite.data),
      fotos_antes: servico.fotos_antes,
      fotos_depois: servico.fotos_depois,
      materiais: servico.materiais.map((material) => ({
        nome: cortarTexto(material.nome, limite.material),
        quantidade: material.quantidade,
        unidade: cortarTexto(material.unidade, limite.unidade),
      })),
    })),
    saldo: resumo.itens.map((item) => ({
      material: cortarTexto(item.material, limite.material),
      unidade: cortarTexto(item.unidade, limite.unidade),
      disponibilizado: item.disponibilizado,
      utilizado: item.utilizado,
      saldo: item.saldo,
    })),
  };
}

function cortarTexto(texto, maximo) {
  const limpo = String(texto);
  return limpo.length > maximo ? limpo.slice(0, maximo - 1) + "…" : limpo;
}

/** JSON só com letras ASCII (os acentos viram ç...): chega igual ao gerador, seja qual for a codificação. */
function jsonAscii(valor) {
  return JSON.stringify(valor).replace(/[\u007f-￿]/g, (letra) => "\\u" + letra.charCodeAt(0).toString(16).padStart(4, "0"));
}

/** Endereço do gerador com ou sem "/" no fim: urlGerador("https://x/", "gerar") = "https://x/gerar". */
function urlGerador(base, caminho) {
  return `${String(base || "").trim().replace(/\/+$/, "")}/${caminho || ""}`;
}

/**
 * Transforma a resposta do gerador em {ok: true, resultado} ou {ok: false, erro} pronto para mostrar.
 * servicosEnviados: quantos serviços foram no pedido (o relatório tem de ter todos).
 */
function interpretarResposta(status, texto, servicosEnviados) {
  if (status === 403) return { ok: false, erro: MENSAGEM_CHAVE_ERRADA };
  let corpo;
  try {
    corpo = JSON.parse(texto);
  } catch (erro) {
    return { ok: false, erro: MENSAGEM_GERADOR_FORA };
  }
  if (!corpo || typeof corpo !== "object") return { ok: false, erro: MENSAGEM_GERADOR_FORA };
  if (corpo.ok === false) {
    return { ok: false, erro: typeof corpo.erro === "string" && corpo.erro ? corpo.erro : MENSAGEM_GERADOR_FORA };
  }
  const completo =
    status === 200 &&
    corpo.ok === true &&
    ehDocx(corpo.docx_base64) && // o relatório fotográfico
    ehDocx(corpo.saldo_docx_base64) && // o saldo de materiais
    typeof corpo.nome_arquivo === "string" &&
    Number.isInteger(corpo.paginas) &&
    corpo.paginas > 0 &&
    Number.isInteger(corpo.servicos) &&
    (servicosEnviados === undefined || corpo.servicos === servicosEnviados) &&
    Array.isArray(corpo.ocorrencias) &&
    corpo.ocorrencias.every((ocorrencia) => typeof ocorrencia === "string");
  return completo ? { ok: true, resultado: corpo } : { ok: false, erro: MENSAGEM_GERADOR_FORA };
}

function ehDocx(base64) {
  return typeof base64 === "string" && base64.indexOf(PREFIXO_DOCX_BASE64) === 0;
}

// ---------- Gerar e fechar ----------

/**
 * Texto estável das linhas, para o resumo (hash) que o "Fechar o relatório" confere antes de mexer em
 * qualquer coisa. Datas entram em ISO; células vazias no fim da linha não contam.
 */
function textoParaHash(linhas) {
  return JSON.stringify(
    linhas.map((linha) => {
      const valores = linha.map((v) => (ehData(v) ? `data:${isNaN(v.getTime()) ? "" : v.toISOString()}` : v === undefined ? "" : v));
      while (valores.length && (valores[valores.length - 1] === "" || valores[valores.length - 1] === null)) valores.pop();
      return valores;
    })
  );
}

/** Texto da aba "Entradas" para o hash: MATERIAL, QUANTIDADE e as duas ocultas, linha a linha. */
function textoDasEntradas(entradas) {
  const colunas = colunasEntradas(entradas.cabecalho).indices;
  const chaves = ["material", "quantidade", "saldo_ultimo", "historica_ultimo"];
  const linhas = (entradas.linhas || []).map((linha) => chaves.map((chave) => (colunas[chave] < 0 ? "" : linha[colunas[chave]])));
  while (linhas.length && linhas[linhas.length - 1].every(celulaVazia)) linhas.pop();
  return textoParaHash(linhas);
}

/** Relatório gerado há menos de 24 h e ainda não fechado. */
function pendenteValido(pendente, agora) {
  return (
    Boolean(pendente) &&
    typeof pendente === "object" &&
    typeof pendente.gerado_em === "number" &&
    agora - pendente.gerado_em <= VALIDADE_GERACAO_MS &&
    Number.isInteger(pendente.ate_linha) &&
    pendente.ate_linha >= PRIMEIRA_LINHA_DADOS &&
    typeof pendente.hash_linhas === "string" &&
    typeof pendente.hash_entradas === "string" &&
    typeof pendente.nome === "string"
  );
}

/**
 * Para o recebimento (Codigo.gs): um envio registrado antes do último fechamento (com folga) pode ter ido
 * para "Lançamentos Antigos". ultimoFechamento: a propriedade ULTIMO_FECHAMENTO (texto com os ms) ou null.
 */
function podeEstarNosAntigos(dataRegistro, ultimoFechamento) {
  const fechamento = Number(ultimoFechamento);
  if (!ultimoFechamento || !Number.isFinite(fechamento) || !ehData(dataRegistro)) return false;
  return dataRegistro.getTime() < fechamento + FOLGA_DO_FECHAMENTO_MS;
}

/**
 * Encaixa as colunas da aba "Lançamentos" nas da planilha "Lançamentos Antigos", pelo título (como em
 * posicoesColunas). Colunas que a planilha antiga ainda não tem (um campo novo, por exemplo) entram no
 * fim do cabeçalho dela. Colunas sem título ficam de fora.
 * Retorna {cabecalho: cabeçalho final da planilha antiga, destino: coluna (base 0) de cada coluna da principal ou -1}.
 */
function alinharColunas(cabecalhoAntigos, cabecalhoPrincipal) {
  const cabecalho = cabecalhoAntigos.slice();
  while (cabecalho.length && !normalizarColuna(cabecalho[cabecalho.length - 1])) cabecalho.pop();
  const nomes = cabecalho.map(normalizarColuna);
  const destino = cabecalhoPrincipal.map((titulo) => {
    const nome = normalizarColuna(titulo);
    if (!nome) return -1;
    let indice = nomes.indexOf(nome);
    if (indice < 0) {
      cabecalho.push(titulo);
      nomes.push(nome);
      indice = cabecalho.length - 1;
    }
    return indice;
  });
  return { cabecalho: cabecalho, destino: destino };
}

/** Reorganiza as linhas na ordem das colunas da planilha antiga; o resto fica com `vazio`. */
function encaixarLinhas(linhas, destino, largura, vazio) {
  return linhas.map((linha) => {
    const nova = new Array(largura).fill(vazio);
    destino.forEach((coluna, i) => {
      if (coluna >= 0 && i < linha.length) nova[coluna] = linha[i];
    });
    return nova;
  });
}

// ---------- Nome do arquivo e ocorrências ----------

/**
 * Confere o nome do arquivo (a mesma função roda na janela e no Apps Script). "/" e "\" viram "-";
 * o ".docx" do fim sai (o script põe). Retorna {valor} ou {erro}.
 */
function validarNomeArquivo(texto) {
  const nome = limparTexto(texto).replace(/[\\/]/g, "-").replace(/\.docx$/i, "").trim();
  if (!nome) return { erro: "Digite o nome do arquivo." };
  if (nome.length > TAMANHO_MAXIMO_NOME_ARQUIVO) {
    return { erro: `O nome do arquivo passou de ${TAMANHO_MAXIMO_NOME_ARQUIVO} letras (tem ${nome.length}).` };
  }
  return { valor: nome };
}

/**
 * Sugestão de nome: "Relatório fotográfico 03-11-2026 a 22-11-2026", com o período dos lançamentos.
 * Se o último relatório fechado teve outro nome, segue o jeito dele: as datas trocadas pelas novas
 * ("RF Embu 03-11-2026 a 22-11-2026") ou o número do fim somado ("RF57" vira "RF58").
 */
function nomeSugerido(periodo, ultimoNome) {
  const datas = periodo && periodo.inicio ? datasNoNome(periodo) : "";
  const ultimo = limparTexto(ultimoNome).replace(/\s*\(\d+\)$/, ""); // sem o " (2)" de um nome repetido
  if (ultimo && datas && RE_DATAS_NO_NOME.test(ultimo)) return ultimo.replace(RE_DATAS_NO_NOME, datas);
  if (ultimo && !RE_DATAS_NO_NOME.test(ultimo) && /\d$/.test(ultimo)) return proximoNome(ultimo);
  return datas ? `Relatório fotográfico ${datas}` : "Relatório fotográfico";
}

/** {inicio: "03/11/2026", fim: "22/11/2026"} vira "03-11-2026 a 22-11-2026" (um dia só: "03-11-2026"). */
function datasNoNome(periodo) {
  const inicio = periodo.inicio.replace(/\//g, "-");
  const fim = (periodo.fim || periodo.inicio).replace(/\//g, "-");
  return inicio === fim ? inicio : `${inicio} a ${fim}`;
}

/** "RF57" vira "RF58"; "RF 9" vira "RF 10"; "RF09" vira "RF10". */
function proximoNome(nome) {
  const partes = /^(.*?)(\d+)$/.exec(String(nome).trim());
  if (!partes) return String(nome).trim();
  return partes[1] + String(Number(partes[2]) + 1).padStart(partes[2].length, "0");
}

/**
 * Nome que ainda não existe na pasta "Relatórios" (existentes: os nomes das pastas e arquivos que ela tem).
 * Cada relatório ganha uma pasta com esse nome; ela guarda o relatório, o saldo e as ocorrências.
 */
function nomeLivre(nome, existentes) {
  const ocupado = (base) => [base, `${base}.docx`, nomeSaldo(base), nomeOcorrencias(base)].some((item) => existentes.indexOf(item) >= 0);
  let base = nome;
  for (let numero = 2; ocupado(base); numero++) base = `${nome} (${numero})`;
  return base;
}

function nomeOcorrencias(base) {
  return `${base} - ocorrências.txt`;
}

/** O saldo de materiais vai num documento à parte, ao lado do relatório. */
function nomeSaldo(base) {
  return `${base} - saldo de materiais.docx`;
}

/** As ocorrências da planilha e as do gerador (fotos) juntas, na ordem das linhas ("Linha 7 (...)..."). */
function juntarOcorrencias(daPlanilha, doGerador) {
  const linhaDe = (texto) => {
    const partes = /^Linha (\d+)\b/.exec(texto);
    return partes ? Number(partes[1]) : Infinity;
  };
  return daPlanilha
    .concat(doGerador)
    .map((texto, i) => ({ texto: texto, i: i, linha: linhaDe(texto) }))
    .sort((a, b) => (a.linha === b.linha ? a.i - b.i : a.linha < b.linha ? -1 : 1))
    .map((ocorrencia) => ocorrencia.texto);
}

/** Arquivo de ocorrências salvo ao lado do relatório. */
function textoOcorrencias(nomeRelatorio, nomePlanilha, geradoEm, ocorrencias) {
  const linhas = [
    `Relatório: ${nomeRelatorio}`,
    `Planilha: ${nomePlanilha}`,
    `Gerado em: ${geradoEm}`,
    "",
    'As fotos que não puderam ser usadas aparecem no relatório como "Foto não disponível". No Word, procure ' +
      'por "Foto não disponível" para achar cada uma e, se tiver a foto, cole no lugar do aviso.',
    "",
  ].concat(ocorrencias.map((linha) => `- ${linha}`));
  return "﻿" + linhas.join("\n") + "\n"; // com BOM: o Bloco de Notas abre com os acentos certos
}

// ---------- Textos da janela ----------

function textoDosLancamentos(lidos) {
  const quantos = lidos.servicos.length;
  if (!quantos) return `A aba "${NOME_ABA}" não tem lançamentos. Não há o que colocar no relatório.`;
  const periodo = lidos.periodo;
  if (!periodo.inicio) return `Lançamentos: ${quantos}.`;
  return periodo.inicio === periodo.fim
    ? `Lançamentos: ${quantos}, em ${periodo.inicio}.`
    : `Lançamentos: ${quantos}, de ${periodo.inicio} a ${periodo.fim}.`;
}

/** Aviso (não impede gerar) quando o relatório tem fotos demais para o gerador terminar a tempo. */
function avisoDeMuitasFotos(servicos) {
  const fotos = servicos.reduce((soma, servico) => soma + servico.fotos_antes.length + servico.fotos_depois.length, 0);
  if (fotos <= FOTOS_SEM_AVISO) return [];
  return [
    `O relatório tem ${fotos} fotos. Com mais de ${FOTOS_SEM_AVISO}, o gerador pode não terminar no minuto que a ` +
      'planilha espera ("O gerador não respondeu"). Se acontecer, gere de novo: a segunda vez é mais rápida, ' +
      "porque as fotos já foram baixadas.",
  ];
}

function textoDeMuitosLancamentos(quantos) {
  return (
    `A aba "${NOME_ABA}" tem ${quantos} lançamentos; o relatório aceita até ${MAXIMO_SERVICOS_NO_RELATORIO}. ` +
    "Avise quem mantém o programa."
  );
}

/**
 * O que a janela mostra ao abrir. lidos: servicosDasLinhas; resumo: resumoDeSaldo; avisosDaAba: os de
 * arrumarEntradas; faltaConfigurar: a mensagem de lerConfiguracaoGerador ("" se está configurado);
 * ultimoNome: o nome do último relatório fechado (para a sugestão).
 */
function telaInicio(lidos, resumo, avisosDaAba, faltaConfigurar, ultimoNome) {
  const quantos = lidos.servicos.length;
  const bloqueios = resumo.bloqueios.slice();
  if (quantos > MAXIMO_SERVICOS_NO_RELATORIO) bloqueios.unshift(textoDeMuitosLancamentos(quantos));
  return {
    lembrete: LEMBRETE_TUDO_ENVIADO,
    lancamentos: textoDosLancamentos(lidos),
    temLancamentos: quantos > 0,
    sugestao: nomeSugerido(lidos.periodo, ultimoNome),
    saldo: resumo.itens.map((item) => ({
      material: item.material,
      unidade: item.unidade,
      disponibilizado: formatarNumero(item.disponibilizado),
      utilizado: formatarNumero(item.utilizado),
      saldo: formatarNumero(item.saldo),
      negativo: item.saldo < 0,
    })),
    avisos: (avisosDaAba || []).concat(resumo.avisos, avisoDeMuitasFotos(lidos.servicos)),
    bloqueios: bloqueios,
    faltaConfigurar: faltaConfigurar || "",
    podeGerar: quantos > 0 && bloqueios.length === 0 && !faltaConfigurar,
  };
}

/**
 * O que a janela mostra quando o relatório fica pronto. nomePasta: a pasta do relatório, dentro de
 * "Relatórios". ocorrencias: as da planilha e as do gerador (com elas, a pasta tem o arquivo de ocorrências).
 */
function telaPronta(resultado, nomeRelatorio, nomePasta, nomeTxt, ocorrencias) {
  const mais = ocorrencias.length - MAXIMO_OCORRENCIAS_NA_TELA;
  const arquivos = ocorrencias.length ? "o relatório, o saldo de materiais e as ocorrências" : "o relatório e o saldo de materiais";
  return {
    titulo:
      `Relatório pronto: ${nomeRelatorio} (${contar(resultado.servicos, "serviço", "serviços")}, ` +
      `${contar(resultado.paginas, "página", "páginas")}).`,
    pasta: `Na pasta "${nomePasta}", dentro de "${NOME_PASTA_RELATORIOS}": ${arquivos}.`,
    ocorrencias: ocorrencias.slice(0, MAXIMO_OCORRENCIAS_NA_TELA),
    maisOcorrencias: mais > 0 ? `e mais ${mais} no arquivo "${nomeTxt}".` : "",
    fechar: textoAntesDeFechar(resultado.servicos),
  };
}

function textoAntesDeFechar(quantos) {
  const um = quantos === 1;
  return (
    `Ao fechar o relatório, ${um ? "o lançamento vai" : `os ${quantos} lançamentos vão`} para a planilha ` +
    `"${NOME_PLANILHA_ANTIGOS}" e ${um ? "sai" : "saem"} da aba "${NOME_ABA}". Na aba "${NOME_ABA_ENTRADAS}", a ` +
    "QUANTIDADE de cada material passa a ser o saldo; a QUANTIDADE HISTÓRICA continua com o total recebido. " +
    "Lançamentos que chegarem agora ficam para o próximo relatório."
  );
}

/** "Pronto. Os 51 lançamentos foram para a planilha "Lançamentos Antigos" (linhas 2 a 52). ..." */
function textoConclusao(quantos, de, ate) {
  const onde = de === ate ? `linha ${de}` : `linhas ${de} a ${ate}`;
  const inicio = quantos === 1 ? "Pronto. O lançamento foi" : `Pronto. Os ${quantos} lançamentos foram`;
  return `${inicio} para a planilha "${NOME_PLANILHA_ANTIGOS}" (${onde}). Na aba "${NOME_ABA_ENTRADAS}", a QUANTIDADE agora é o saldo.`;
}

/** Código das funções que a janela usa no navegador: a mesma conferência do nome do Apps Script. */
function scriptDaJanela() {
  const constantes = { TAMANHO_MAXIMO_NOME_ARQUIVO };
  const funcoes = [validarNomeArquivo, limparTexto];
  return Object.keys(constantes)
    .map((nome) => `var ${nome} = ${JSON.stringify(constantes[nome])};`)
    .concat(funcoes.map((funcao) => funcao.toString()))
    .join("\n");
}

/** JSON que pode ir dentro de um <script> sem fechá-lo antes da hora. */
function jsonParaScript(valor) {
  return JSON.stringify(valor).replace(/</g, "\\u003c");
}

// ---------- Auxiliares ----------

function ehData(valor) {
  return Object.prototype.toString.call(valor) === "[object Date]";
}

function celulaVazia(valor) {
  return valor === "" || valor === null || valor === undefined || (typeof valor === "string" && valor.trim() === "");
}

function linhaVazia(linha) {
  return !linha || linha.every(celulaVazia);
}

function valorDaCelula(valor) {
  return valor === undefined || valor === null ? "" : valor;
}

/** Texto da célula, limpo. Data vira "dd/mm/aaaa"; caixa de seleção, VERDADEIRO ou FALSO. */
function textoDaCelula(valor) {
  if (ehData(valor)) {
    if (isNaN(valor.getTime())) return "";
    const dois = (numero) => String(numero).padStart(2, "0");
    return `${dois(valor.getDate())}/${dois(valor.getMonth() + 1)}/${valor.getFullYear()}`;
  }
  if (typeof valor === "boolean") return valor ? "VERDADEIRO" : "FALSO";
  return limparTexto(valor);
}

/** Número da célula: número ou texto como "1,5", "1.5" e "-3". Vazia: null. Outra coisa: NaN. */
function numeroDaCelula(valor) {
  if (celulaVazia(valor)) return null;
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : NaN;
  if (typeof valor !== "string") return NaN;
  const texto = valor.trim().replace(/^−/, "-");
  return RE_NUMERO_NA_CELULA.test(texto) ? Number(texto.replace(",", ".")) : NaN;
}

/** Para as colunas preenchidas pelo script: vazia ou estranha vale 0. */
function numeroOuZero(valor) {
  const numero = numeroDaCelula(valor);
  return numero === null || Number.isNaN(numero) ? 0 : numero;
}

/** Duas casas, para não aparecer 0,30000000000000004. */
function arredondar(numero) {
  const valor = Math.round(numero * 100) / 100;
  return valor === 0 ? 0 : valor; // sem o -0
}

/** Número como no relatório: "4.200", "2,5", "−3" (com o sinal de menos de verdade). */
function formatarNumero(numero) {
  const valor = arredondar(numero);
  const partes = Math.abs(valor).toFixed(2).split(".");
  const casas = partes[1].replace(/0+$/, "");
  return (valor < 0 ? "−" : "") + partes[0].replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (casas ? "," + casas : "");
}

function contar(quantidade, singular, plural) {
  return `${quantidade} ${quantidade === 1 ? singular : plural}`;
}

/** [3, 9] vira "3 e 9"; [3, 9, 12] vira "3, 9 e 12". */
function descreverNumeros(numeros) {
  return numeros.length > 1 ? `${numeros.slice(0, -1).join(", ")} e ${numeros[numeros.length - 1]}` : String(numeros[0]);
}

if (typeof module !== "undefined") {
  module.exports = {
    NOME_PLANILHA_ANTIGOS,
    COLUNA_RELATORIO,
    NOME_PASTA_RELATORIOS,
    NOME_ABA_ENTRADAS,
    NOMES_ABA_ENTRADAS,
    CIDADE_DO_RELATORIO,
    PROPRIEDADE_ULTIMO_FECHAMENTO,
    PROPRIEDADE_PLANILHA_ANTIGOS,
    FOLGA_DO_FECHAMENTO_MS,
    VALIDADE_GERACAO_MS,
    MAXIMO_OCORRENCIAS_NA_TELA,
    MAXIMO_SERVICOS_NO_RELATORIO,
    TAMANHO_MAXIMO_NOME_ARQUIVO,
    MENSAGEM_GERADOR_FORA,
    MENSAGEM_CHAVE_ERRADA,
    LEMBRETE_TUDO_ENVIADO,
    APELIDOS_DE_MATERIAIS,
    COLUNAS_ENTRADAS,
    TEXTO_PROTECAO_HISTORICA,
    TEXTO_PROTECAO_OCULTAS,
    NOTA_HISTORICA,
    normalizarMaterial,
    nomeDoMaterial,
    nomeSemParentese,
    camposDeQuantidade,
    catalogoDeMateriais,
    colunasEntradas,
    entradasCompletas,
    arrumarEntradas,
    formulaHistorica,
    letraDaColuna,
    resumoDeSaldo,
    mudancasNasEntradas,
    servicosDasLinhas,
    enderecoDaLinha,
    idsDasFotos,
    nomeDaFoto,
    montarPedido,
    jsonAscii,
    urlGerador,
    interpretarResposta,
    ehDocx,
    textoParaHash,
    textoDasEntradas,
    pendenteValido,
    podeEstarNosAntigos,
    alinharColunas,
    encaixarLinhas,
    validarNomeArquivo,
    nomeSugerido,
    proximoNome,
    nomeLivre,
    nomeOcorrencias,
    nomeSaldo,
    juntarOcorrencias,
    textoOcorrencias,
    textoDosLancamentos,
    telaInicio,
    avisoDeMuitasFotos,
    FOTOS_SEM_AVISO,
    telaPronta,
    textoConclusao,
    scriptDaJanela,
    jsonParaScript,
    numeroDaCelula,
    formatarNumero,
    arredondar,
  };
}
