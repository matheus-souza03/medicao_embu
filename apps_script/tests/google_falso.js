// Imitação mínima dos serviços do Google usados pelo script, para testar o fluxo no Node.
// Carrega os .gs num contexto isolado, como o Apps Script faz (todos no mesmo escopo global).
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// O fuso do script e da planilha (appsscript.json): as datas dos testes não dependem do computador.
process.env.TZ = "America/Sao_Paulo";

const PASTA_SCRIPT = path.join(__dirname, "..");
const ARQUIVOS_GS = ["Codigo.gs", "Logica.gs", "Relatorio.gs", "Menu.gs", "Historico.gs", "Diario.gs"];
const { CABECALHO_ACESSOS } = require("../Logica.gs");

// Celular de teste que já vem liberado na aba "Acessos" (no formato que o app mostra).
const CODIGO_TESTE = "7KQM-2X9P-H4RT-W8ZD-B3NC";

// ".docx" que o gerador falso devolve: só o começo de um .zip ("PK\x03\x04"), o bastante para o script.
const DOCX_FALSO = Buffer.from("PK\x03\x04 relatório de teste");
const SALDO_FALSO = Buffer.from("PK\x03\x04 saldo de materiais de teste");

function iterador(itens) {
  let i = 0;
  return { hasNext: () => i < itens.length, next: () => itens[i++] };
}

let proximoId = 1;
const novoId = (prefixo) => `${prefixo}_${String(proximoId++).padStart(12, "0")}`; // tamanho de um código real

const MIME_PLANILHA = "application/vnd.google-apps.spreadsheet";
const vazio = (valor) => valor === "" || valor === undefined || valor === null;
const faixa = (de, ate) => Array.from({ length: Math.max(0, ate - de + 1) }, (_, i) => de + i);

class Arquivo {
  constructor(nome, bytes, pasta, tipo) {
    this.id = novoId("arq");
    this.nome = nome;
    this.bytes = bytes;
    this.pastas = [pasta];
    this.lixeira = false;
    this.tipo = tipo || "application/octet-stream";
  }
  getId() { return this.id; }
  getName() { return this.nome; }
  getUrl() {
    return this.tipo === MIME_PLANILHA
      ? `https://docs.google.com/spreadsheets/d/${this.id}/edit`
      : `https://drive.google.com/file/d/${this.id}/view`;
  }
  getMimeType() { return this.tipo; }
  isTrashed() { return this.lixeira; }
  setTrashed(valor) { this.lixeira = valor; return this; }
  getParents() { return iterador(this.pastas); }
  moveTo(destino) {
    this.pastas.forEach((pasta) => pasta.arquivos.splice(pasta.arquivos.indexOf(this), 1));
    destino.arquivos.push(this);
    this.pastas = [destino];
    return this;
  }
}

/** Uma planilha do Google: o arquivo no Drive e as abas. */
class Planilha {
  constructor(arquivo) {
    this.arquivo = arquivo;
    this.abas = [];
    this.fuso = "America/Sao_Paulo";
    arquivo.planilha = this;
  }
  getId() { return this.arquivo.id; }
  getName() { return this.arquivo.nome; }
  getUrl() { return this.arquivo.getUrl(); }
  getSpreadsheetTimeZone() { return this.fuso; }
  setSpreadsheetTimeZone(fuso) { this.fuso = fuso; }
  getSheets() { return this.abas.slice(); }
  getSheetByName(nome) { return this.abas.find((a) => a.nome === nome) || null; }
  insertSheet(nome) {
    // Como no Planilhas: duas abas não podem ter o mesmo nome.
    if (this.getSheetByName(nome)) throw new Error(`Já existe uma página com o nome "${nome}".`);
    const aba = new Aba(nome);
    this.abas.push(aba);
    return aba;
  }
}

class Pasta {
  constructor(nome) {
    this.id = novoId("pasta");
    this.nome = nome;
    this.pastas = [];
    this.arquivos = [];
    this.lixeira = false;
  }
  getId() { return this.id; }
  getName() { return this.nome; }
  isTrashed() { return this.lixeira; }
  getUrl() { return `https://drive.google.com/drive/folders/${this.id}`; }
  getFolders() { return iterador(this.pastas.slice()); }
  getFoldersByName(nome) { return iterador(this.pastas.filter((p) => p.nome === nome)); }
  getFilesByName(nome) { return iterador(this.arquivos.filter((a) => a.nome === nome)); }
  getFiles() { return iterador(this.arquivos.slice()); }
  createFolder(nome) {
    const pasta = new Pasta(nome);
    this.pastas.push(pasta);
    return pasta;
  }
  createFile(blob) {
    const arquivo = new Arquivo(blob.nome, blob.bytes, this, blob.tipo);
    this.arquivos.push(arquivo);
    return arquivo;
  }
}

/** Proteção de um intervalo (Dados > Proteger páginas e intervalos). */
class Protecao {
  constructor(aba, intervalo) {
    this.aba = aba;
    this.intervalo = intervalo;
    this.descricao = "";
    this.soAviso = false;
  }
  setDescription(texto) { this.descricao = texto; return this; }
  getDescription() { return this.descricao; }
  setWarningOnly(valor) { this.soAviso = valor; return this; }
  isWarningOnly() { return this.soAviso; }
  getRange() { return this.intervalo; }
  remove() {
    this.aba.gravar();
    const i = this.aba.protecoes.indexOf(this);
    if (i >= 0) this.aba.protecoes.splice(i, 1);
  }
}

class Intervalo {
  constructor(aba, linha, coluna, linhas, colunas) {
    Object.assign(this, { aba, linha, coluna, linhas: linhas || 1, colunas: colunas || 1 });
  }
  /** Chama funcao(linha, coluna, l, c) para cada célula (linha e coluna da planilha; l e c no intervalo). */
  celulas(funcao) {
    for (let l = 0; l < this.linhas; l++) for (let c = 0; c < this.colunas; c++) funcao(this.linha + l, this.coluna + c, l, c);
  }
  matriz(funcao) {
    return Array.from({ length: this.linhas }, (_, l) => Array.from({ length: this.colunas }, (_, c) => funcao(this.linha + l, this.coluna + c)));
  }
  getValues() { return this.matriz((linha, coluna) => this.aba.valorExibido(linha, coluna)); }
  getValue() { return this.getValues()[0][0]; }
  setValues(valores) {
    if (valores.length !== this.linhas || valores[0].length !== this.colunas) throw new Error("tamanho errado");
    this.aba.gravar();
    this.celulas((linha, coluna, l, c) => {
      const v = valores[l][c];
      const formato = this.aba.formatos[`${linha}:${coluna}`];
      delete this.aba.formulas[`${linha}:${coluna}`]; // gravar um valor apaga a fórmula da célula
      const destino = (this.aba.dados[linha - 1] = this.aba.dados[linha - 1] || []);
      // Como no Planilhas: texto em célula sem formato "@" que parece número vira número.
      destino[coluna - 1] = formato !== "@" && typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
    });
    return this;
  }
  setValue(valor) {
    return this.setValues(Array.from({ length: this.linhas }, () => new Array(this.colunas).fill(valor)));
  }
  clearContent() {
    this.aba.gravar();
    this.celulas((linha, coluna) => {
      delete this.aba.formulas[`${linha}:${coluna}`];
      if (this.aba.dados[linha - 1]) this.aba.dados[linha - 1][coluna - 1] = "";
    });
    return this;
  }
  getFormulas() { return this.matriz((linha, coluna) => this.aba.formulas[`${linha}:${coluna}`] || ""); }
  getFormula() { return this.getFormulas()[0][0]; }
  setFormula(formula) {
    this.aba.gravar();
    this.celulas((linha, coluna) => {
      if (this.aba.dados[linha - 1]) this.aba.dados[linha - 1][coluna - 1] = "";
      this.aba.formulas[`${linha}:${coluna}`] = formula;
    });
    return this;
  }
  getNumberFormats() { return this.matriz((linha, coluna) => this.aba.formatos[`${linha}:${coluna}`] || "General"); }
  setNumberFormats(formatos) {
    if (formatos.length !== this.linhas || formatos[0].length !== this.colunas) throw new Error("tamanho errado");
    this.aba.gravar();
    this.celulas((linha, coluna, l, c) => (this.aba.formatos[`${linha}:${coluna}`] = formatos[l][c]));
    return this;
  }
  setNumberFormat(formato) {
    this.celulas((linha, coluna) => (this.aba.formatos[`${linha}:${coluna}`] = formato));
    return this;
  }
  setFontWeight() { return this; }
  setNote(nota) { this.aba.gravar(); this.aba.notas[`${this.linha}:${this.coluna}`] = nota; return this; }
  getNote() { return this.aba.notas[`${this.linha}:${this.coluna}`] || ""; }
  protect() {
    this.aba.gravar();
    const protecao = new Protecao(this.aba, new Intervalo(this.aba, this.linha, this.coluna, this.linhas, this.colunas));
    this.aba.protecoes.push(protecao);
    return protecao;
  }
  getRow() { return this.linha; }
  getColumn() { return this.coluna; }
  getNumRows() { return this.linhas; }
  getNumColumns() { return this.colunas; }
  getLastRow() { return this.linha + this.linhas - 1; }
  getLastColumn() { return this.coluna + this.colunas - 1; }
  createTextFinder(texto) {
    const intervalo = this;
    return {
      matchEntireCell() { return this; },
      findNext() {
        const valores = intervalo.getValues();
        const l = valores.findIndex((linha) => linha.some((v) => String(v) === texto));
        return l < 0 ? null : new Intervalo(intervalo.aba, intervalo.linha + l, intervalo.coluna);
      },
    };
  }
}

// A fórmula da QUANTIDADE HISTÓRICA que o script grava (Relatorio.gs, formulaHistorica), por exemplo
// =ARRAYFORMULA(IF((A2:A="")+((C2:C="")*(F2:F="")),"",F2:F+C2:C-E2:E)). A imitação calcula só esta.
const RE_FORMULA_HISTORICA =
  /^=ARRAYFORMULA\(IF\(\(([A-Z]+)(\d+):\1=""\)\+\(\(([A-Z]+)\2:\3=""\)\*\(([A-Z]+)\2:\4=""\)\),"",([A-Z]+)\2:\5\+([A-Z]+)\2:\6-([A-Z]+)\2:\7\)\)$/;
const colunaDaLetra = (letras) => [...letras].reduce((total, letra) => total * 26 + letra.charCodeAt(0) - 64, 0);

class Aba {
  constructor(nome) {
    this.nome = nome;
    this.dados = [];
    this.formatos = {};
    this.formulas = {}; // "linha:coluna" → fórmula
    this.resultados = {}; // "linha:coluna" → o que uma fórmula que a imitação não calcula mostra
    this.notas = {};
    this.ocultas = new Set();
    this.protecoes = [];
    this.larguras = {};
    this.maxLinhas = 1000; // como uma aba nova do Planilhas: 1000 linhas e 26 colunas (A a Z)
    this.maxColunas = 26;
    this.congeladas = 0;
    this.escritas = 0; // quantas vezes o script mudou algo na aba (abrir a janela de novo não pode mudar)
  }
  /** Conta a escrita. falharAoGravar: mensagem (toda escrita falha) ou função que devolve a mensagem ou "". */
  gravar() {
    const falha = typeof this.falharAoGravar === "function" ? this.falharAoGravar() : this.falharAoGravar;
    if (falha) throw new Error(falha);
    this.escritas++;
  }
  getName() { return this.nome; }
  setName(nome) { this.nome = nome; return this; }
  getLastRow() {
    let ultima = 0;
    for (let i = this.dados.length - 1; i >= 0; i--) {
      if ((this.dados[i] || []).some((v) => !vazio(v))) {
        ultima = i + 1;
        break;
      }
    }
    Object.keys(this.formulas).forEach((chave) => (ultima = Math.max(ultima, Number(chave.split(":")[0]))));
    return ultima;
  }
  getLastColumn() {
    let ultima = 0;
    this.dados.forEach((linha) => {
      for (let c = (linha || []).length; c > ultima; c--) {
        if (!vazio(linha[c - 1])) {
          ultima = c;
          break;
        }
      }
    });
    Object.keys(this.formulas).forEach((chave) => (ultima = Math.max(ultima, Number(chave.split(":")[1]))));
    return ultima;
  }
  getMaxRows() { return this.maxLinhas; }
  getMaxColumns() { return this.maxColunas; }
  getRange(linha, coluna, linhas, colunas) {
    // Como no Planilhas: 0 linhas ou 0 colunas dá erro (sem o argumento, é 1).
    if (linhas === 0) throw new Error("The number of rows in the range must be at least 1.");
    if (colunas === 0) throw new Error("The number of columns in the range must be at least 1.");
    // Como no Planilhas: fora da grade dá erro, não cresce sozinho.
    if (linha + (linhas || 1) - 1 > this.maxLinhas || coluna + (colunas || 1) - 1 > this.maxColunas) {
      throw new Error("As coordenadas do intervalo estão fora das dimensões da planilha.");
    }
    return new Intervalo(this, linha, coluna, linhas, colunas);
  }
  getDataRange() {
    // Como no Planilhas: de A1 até a última linha e a última coluna com dados (aba vazia: só A1).
    return new Intervalo(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn()));
  }
  getProtections() { return this.protecoes.slice(); }
  setFrozenRows(n) { this.congeladas = n; }
  setColumnWidth(coluna, largura) { this.larguras[coluna] = largura; }
  insertRowsAfter(_, n) { this.maxLinhas += n; }
  insertColumnsAfter(depois, n) {
    this.permutarColunas(faixa(1, depois).concat(new Array(n).fill(0), faixa(depois + 1, this.maxColunas)));
  }
  insertColumnAfter(depois) { this.insertColumnsAfter(depois, 1); }
  insertColumnBefore(antes) { this.insertColumnsAfter(antes - 1, 1); }
  /** Como no Planilhas: as colunas do intervalo vão para antes da coluna `destino` (contada antes de mover). */
  moveColumns(intervalo, destino) {
    const movidas = faixa(intervalo.coluna, intervalo.coluna + intervalo.colunas - 1);
    const resto = faixa(1, this.maxColunas).filter((coluna) => movidas.indexOf(coluna) < 0);
    const posicao = destino > this.maxColunas ? resto.length : resto.indexOf(destino);
    if (posicao < 0) throw new Error("Destino inválido para mover as colunas.");
    this.permutarColunas(resto.slice(0, posicao).concat(movidas, resto.slice(posicao)));
  }
  /**
   * Reordena as colunas com tudo o que há nelas. ordem[i] = a coluna antiga (a partir de 1) que vai para a
   * posição i + 1, ou 0 para uma coluna nova, vazia. As fórmulas não são reescritas (o Planilhas reescreve).
   */
  permutarColunas(ordem) {
    this.gravar();
    const nova = {};
    ordem.forEach((antiga, i) => antiga && (nova[antiga] = i + 1));
    this.dados = this.dados.map((linha) => {
      if (!linha) return linha;
      const valores = ordem.map((antiga) => (antiga && linha[antiga - 1] !== undefined ? linha[antiga - 1] : ""));
      while (valores.length && valores[valores.length - 1] === "") valores.pop();
      return valores;
    });
    ["formatos", "formulas", "resultados", "notas"].forEach((onde) => {
      const novos = {};
      Object.keys(this[onde]).forEach((chave) => {
        const [linha, coluna] = chave.split(":").map(Number);
        if (nova[coluna]) novos[`${linha}:${nova[coluna]}`] = this[onde][chave];
      });
      this[onde] = novos;
    });
    this.ocultas = new Set([...this.ocultas].map((coluna) => nova[coluna]).filter(Boolean));
    this.protecoes.forEach((protecao) => {
      if (nova[protecao.intervalo.coluna]) protecao.intervalo.coluna = nova[protecao.intervalo.coluna];
    });
    this.maxColunas = ordem.length;
  }
  hideColumns(coluna, n) { this.gravar(); faixa(coluna, coluna + (n || 1) - 1).forEach((c) => this.ocultas.add(c)); }
  showColumns(coluna, n) { faixa(coluna, coluna + (n || 1) - 1).forEach((c) => this.ocultas.delete(c)); }
  isColumnHiddenByUser(coluna) { return this.ocultas.has(coluna); }
  deleteRows(inicio, n) {
    // falharAoApagar: mensagem (toda exclusão falha) ou função (inicio, n) que devolve a mensagem ou "".
    const falha = typeof this.falharAoApagar === "function" ? this.falharAoApagar(inicio, n) : this.falharAoApagar;
    if (falha) throw new Error(falha);
    if (this.maxLinhas - n <= this.congeladas) throw new Error("Não é possível excluir todas as linhas não congeladas.");
    this.dados.splice(inicio - 1, n);
    // Os formatos, as fórmulas e as notas das linhas de baixo sobem junto, como no Planilhas.
    ["formatos", "formulas", "resultados", "notas"].forEach((onde) => {
      const novos = {};
      Object.keys(this[onde]).forEach((chave) => {
        const [linha, coluna] = chave.split(":").map(Number);
        if (linha < inicio) novos[chave] = this[onde][chave];
        else if (linha >= inicio + n) novos[`${linha - n}:${coluna}`] = this[onde][chave];
      });
      this[onde] = novos;
    });
    this.maxLinhas -= n;
  }
  /** O valor que a célula mostra: o digitado, ou o que a fórmula da célula (ou uma ARRAYFORMULA acima) calcula. */
  valorExibido(linha, coluna) {
    if (`${linha}:${coluna}` in this.formulas) return this.calcular(linha, coluna, linha);
    const bruto = (this.dados[linha - 1] || [])[coluna - 1];
    if (!vazio(bruto)) return bruto;
    for (let acima = linha - 1; acima >= 1; acima--) {
      const formula = this.formulas[`${acima}:${coluna}`];
      if (formula !== undefined) return /^=ARRAYFORMULA/i.test(formula) ? this.calcular(acima, coluna, linha) : "";
    }
    return bruto === undefined || bruto === null ? "" : bruto;
  }
  calcular(linhaDaFormula, coluna, linha) {
    const partes = RE_FORMULA_HISTORICA.exec(this.formulas[`${linhaDaFormula}:${coluna}`]);
    if (!partes) return linha === linhaDaFormula ? this.resultados[`${linha}:${coluna}`] ?? "" : "";
    // Como no Planilhas: com alguma célula preenchida abaixo, a fórmula não se expande e mostra #REF!.
    const travada =
      this.dados.some((valores, i) => i + 1 > linhaDaFormula && valores && !vazio(valores[coluna - 1])) ||
      Object.keys(this.formulas).some((chave) => {
        const [l, c] = chave.split(":").map(Number);
        return c === coluna && l > linhaDaFormula;
      });
    if (travada) return linha === linhaDaFormula ? "#REF!" : "";
    if (linha < Number(partes[2])) return "";
    const celula = (letras) => {
      const valor = (this.dados[linha - 1] || [])[colunaDaLetra(letras) - 1];
      return vazio(valor) ? "" : valor;
    };
    if (celula(partes[1]) === "" || (celula(partes[3]) === "" && celula(partes[4]) === "")) return "";
    const numero = (letras) => {
      const valor = celula(letras);
      if (valor === "") return 0;
      if (typeof valor === "number") return valor;
      return typeof valor === "string" && /^-?\d+(\.\d+)?$/.test(valor.trim()) ? Number(valor) : NaN;
    };
    const resultado = numero(partes[5]) + numero(partes[6]) - numero(partes[7]);
    return Number.isNaN(resultado) ? "#VALUE!" : Math.round(resultado * 1e9) / 1e9;
  }
}

/** Monta o ambiente e devolve {global, ...} para os testes mexerem. */
function criarAmbiente(opcoes) {
  opcoes = opcoes || {};
  const raiz = new Pasta("Meu Drive");
  const pastaPlanilha = raiz.createFolder("Medição");
  const pastaFotos = raiz.createFolder("Fotos");
  const arquivoPlanilha = pastaPlanilha.createFile({ nome: "Lançamentos (teste)", bytes: null, tipo: MIME_PLANILHA });
  const planilha = new Planilha(arquivoPlanilha);
  const abas = planilha.abas;
  const propriedades = {
    PASTA_FOTOS_ID: "PASTA_FOTOS_ID" in opcoes ? opcoes.PASTA_FOTOS_ID : pastaFotos.id,
    URL_GERADOR: "https://gerador.exemplo/",
    CHAVE_GERADOR: "chave-de-teste",
  };
  const propriedadesDocumento = {};
  const ambiente = {
    raiz, pastaPlanilha, pastaFotos, arquivoPlanilha, abas, propriedades, propriedadesDocumento,
    travaLivre: true, telas: [], menus: [], erros: [], pedidosGerador: [], aberturas: [],
    // Gerador falso: recebe (url, params) e devolve {status, texto}, ou lança erro (sem resposta).
    gerador: (url, params) => {
      if (!params || !params.method) return { status: 200, texto: JSON.stringify({ ok: true, servico: "relatorio-embu" }) };
      throw new Error("pedido ao gerador sem resposta preparada no teste");
    },
  };

  const todasPastas = () => {
    const lista = [];
    const andar = (p) => { lista.push(p); p.pastas.forEach(andar); };
    andar(raiz);
    return lista;
  };
  const todosArquivos = () => todasPastas().flatMap((p) => p.arquivos);

  const ui = {
    createMenu(nome) {
      const menu = { nome, itens: [] };
      ambiente.menus.push(menu);
      return {
        addItem(texto, funcao) { menu.itens.push([texto, funcao]); return this; },
        addSeparator() { menu.itens.push(["---"]); return this; },
        addToUi() {},
      };
    },
    showModalDialog(html, titulo) {
      ambiente.telas.push({ tipo: "dialogo", titulo, texto: html.conteudo, modelo: html.modelo, largura: html.largura, altura: html.altura });
    },
  };

  const propriedadesComo = (objeto) => ({
    getProperty: (nome) => (nome in objeto && objeto[nome] !== "" ? objeto[nome] : null),
    setProperty(nome, valor) { objeto[nome] = String(valor); return this; },
    deleteProperty(nome) { delete objeto[nome]; return this; },
  });

  const contexto = {
    console: { log() {}, error: (...partes) => ambiente.erros.push(partes.join(" ")) },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => planilha,
      // falharNoFlush: função que devolve a mensagem (o Planilhas às vezes só acusa o erro de uma escrita no flush) ou "".
      flush() {
        const falha = ambiente.falharNoFlush ? ambiente.falharNoFlush() : "";
        if (falha) throw new Error(falha);
      },
      getUi: () => ui,
      ProtectionType: { RANGE: "RANGE", SHEET: "SHEET" },
      // Como no Planilhas: a planilha nova nasce na raiz do Drive, com uma aba vazia.
      create(nome) {
        const nova = new Planilha(raiz.createFile({ nome, bytes: null, tipo: MIME_PLANILHA }));
        nova.fuso = "Etc/UTC";
        nova.insertSheet("Página1");
        return nova;
      },
      openById(id) {
        ambiente.aberturas.push(id);
        if (ambiente.falharAoAbrir) throw new Error(ambiente.falharAoAbrir);
        const arquivo = todosArquivos().find((a) => a.id === id && a.planilha);
        if (!arquivo) throw new Error("Planilha não encontrada");
        return arquivo.planilha;
      },
    },
    MimeType: { GOOGLE_SHEETS: MIME_PLANILHA },
    DriveApp: {
      getFolderById(id) {
        const pasta = todasPastas().find((p) => p.id === id);
        if (!pasta) throw new Error("Arquivo não encontrado");
        return pasta;
      },
      getFileById(id) {
        const arquivo = todosArquivos().find((a) => a.id === id);
        if (!arquivo) throw new Error("Arquivo não encontrado");
        return arquivo;
      },
      getRootFolder: () => raiz,
    },
    LockService: { getScriptLock: () => ({ tryLock: () => ambiente.travaLivre, releaseLock() {} }) },
    PropertiesService: {
      getScriptProperties: () => propriedadesComo(propriedades),
      getDocumentProperties: () => propriedadesComo(propriedadesDocumento),
    },
    UrlFetchApp: {
      fetch(url, params) {
        ambiente.pedidosGerador.push({ url, params });
        const resposta = ambiente.gerador(url, params);
        return { getResponseCode: () => resposta.status, getContentText: () => resposta.texto };
      },
    },
    ContentService: {
      MimeType: { JSON: "JSON" },
      createTextOutput: (texto) => ({ texto, setMimeType(tipo) { this.tipo = tipo; return this; } }),
    },
    Utilities: {
      base64Decode: (texto) => Buffer.from(texto, "base64"),
      base64Encode: (bytes) => Buffer.from(bytes.map((b) => b & 255)).toString("base64"),
      newBlob: (bytes, tipo, nome) => ({ bytes, tipo, nome }),
      DigestAlgorithm: { SHA_256: "sha256" },
      Charset: { UTF_8: "utf8" },
      // Como no Apps Script: bytes com sinal (-128 a 127).
      computeDigest: (algoritmo, texto, charset) =>
        [...crypto.createHash(algoritmo).update(texto, charset).digest()].map((b) => (b > 127 ? b - 256 : b)),
      formatDate(data, fuso, formato) {
        const partes = {};
        new Intl.DateTimeFormat("en-GB", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
          .formatToParts(data)
          .forEach((parte) => (partes[parte.type] = parte.value));
        return formato.replace("dd", partes.day).replace("MM", partes.month).replace("yyyy", partes.year).replace("HH", partes.hour).replace("mm", partes.minute);
      },
    },
    HtmlService: {
      // Modelo com "<?!= nome ?>": troca pelo valor que o script pôs no modelo.
      createTemplateFromFile(nome) {
        const modelo = {
          evaluate() {
            const html = fs.readFileSync(path.join(PASTA_SCRIPT, `${nome}.html`), "utf8");
            const conteudo = html.replace(/<\?!=\s*(\w+)\s*\?>/g, (_, chave) => String(modelo[chave]));
            return {
              conteudo, modelo,
              setWidth(largura) { this.largura = largura; return this; },
              setHeight(altura) { this.altura = altura; return this; },
            };
          },
        };
        return modelo;
      },
    },
  };
  vm.createContext(contexto);
  ARQUIVOS_GS.forEach((nome) => {
    let codigo = fs.readFileSync(path.join(PASTA_SCRIPT, nome), "utf8");
    if (opcoes.campoExtra && nome === "Logica.gs") {
      // Simula alguém acrescentando uma linha à lista de campos.
      const fimDaLista = codigo.indexOf("];", codigo.indexOf("const CAMPOS = ["));
      codigo = codigo.slice(0, fimDaLista) + `  ${opcoes.campoExtra},\n` + codigo.slice(fimDaLista);
    }
    vm.runInContext(codigo, contexto, { filename: nome });
  });
  ambiente.global = contexto;
  ambiente.post = (corpo) => {
    const saida = contexto.doPost({ postData: { contents: typeof corpo === "string" ? corpo : JSON.stringify(corpo) } });
    assertJson(saida);
    return JSON.parse(saida.texto);
  };
  ambiente.aba = () => planilha.getSheetByName("Lançamentos");
  ambiente.planilha = planilha;
  /** Uma aba nova com essas linhas (a 1ª é o cabeçalho), como o escritório deixou. */
  ambiente.criarAba = (nome, linhas) => {
    const aba = planilha.insertSheet(nome);
    (linhas || []).forEach((linha) => aba.dados.push(linha.slice()));
    return aba;
  };
  ambiente.entradas = () => planilha.getSheetByName("Entradas");
  // Planilha "Lançamentos Antigos" ao lado da principal (null se ainda não existe).
  ambiente.antigos = () => {
    const arquivo = pastaPlanilha.arquivos.find((a) => a.nome === "Lançamentos Antigos" && a.planilha && !a.lixeira);
    return arquivo ? arquivo.planilha : null;
  };
  ambiente.relatorios = () => pastaPlanilha.pastas.find((p) => p.nome === "Relatórios") || null;

  // Aba "Acessos" como o escritório deixa: o cabeçalho do script e, por padrão, o celular de teste
  // liberado. opcoes.acessos: false = sem a aba; uma lista de linhas = essas linhas no lugar.
  const criarAbaAcessos = (linhas) => {
    const aba = planilha.insertSheet("Acessos");
    aba.dados.push(CABECALHO_ACESSOS.slice(), ...linhas.map((linha) => linha.slice()));
    return aba;
  };
  if (opcoes.acessos !== false) {
    criarAbaAcessos(Array.isArray(opcoes.acessos) ? opcoes.acessos : [[CODIGO_TESTE, "Técnico de teste", "sim", ""]]);
  }
  ambiente.codigo = CODIGO_TESTE;
  ambiente.acessos = () => planilha.getSheetByName("Acessos");
  /** Como o escritório: uma linha nova na aba "Acessos" (cria a aba, se faltar). */
  ambiente.liberar = (codigo, nome, ativo = "sim") => {
    const aba = ambiente.acessos() || criarAbaAcessos([]);
    const titulos = aba.dados[0];
    const linha = titulos.map(() => "");
    [["Código", codigo], ["Nome", nome || ""], ["Ativo", ativo]].forEach(([titulo, valor]) => {
      const coluna = titulos.indexOf(titulo); // na coluna do título, mesmo com a aba em outra ordem
      if (coluna >= 0) linha[coluna] = valor;
    });
    aba.dados.push(linha);
  };
  /** Como o escritório: Ativo = "não" nas linhas desse código. */
  ambiente.bloquear = (codigo) => {
    const aba = ambiente.acessos();
    if (!aba) return;
    const colunaCodigo = aba.dados[0].indexOf("Código");
    const colunaAtivo = aba.dados[0].indexOf("Ativo");
    aba.dados.slice(1).forEach((linha) => {
      if (linha && contexto.normalizarCodigo(linha[colunaCodigo]) === contexto.normalizarCodigo(codigo)) linha[colunaAtivo] = "não";
    });
  };
  return ambiente;
}

/**
 * Gerador falso que segue o contrato (docs/lancamento_offline/servidor_gerador.md): devolve o relatório
 * (capa e uma página por serviço) e o saldo de materiais, em ".docx" falsos. opcoes: {ocorrencias: [...]
 * (as das fotos), durante(pedido): roda no meio da geração}. Os pedidos recebidos ficam em ambiente.pedidos.
 */
function geradorFalso(ambiente, opcoes) {
  opcoes = opcoes || {};
  ambiente.pedidos = [];
  ambiente.gerador = (url, params) => {
    if (!params || !params.method) return { status: 200, texto: JSON.stringify({ ok: true, servico: "relatorio-embu" }) };
    const pedido = JSON.parse(params.payload);
    ambiente.pedidos.push(pedido);
    if (opcoes.durante) opcoes.durante(pedido);
    return {
      status: 200,
      texto: JSON.stringify({
        ok: true,
        nome_arquivo: pedido.nome_arquivo,
        docx_base64: DOCX_FALSO.toString("base64"),
        saldo_docx_base64: SALDO_FALSO.toString("base64"),
        paginas: pedido.servicos.length + 1,
        servicos: pedido.servicos.length,
        ocorrencias: opcoes.ocorrencias || [],
      }),
    };
  };
}

function assertJson(saida) {
  if (saida.tipo !== "JSON") throw new Error("a resposta não foi marcada como JSON");
}

module.exports = { criarAmbiente, geradorFalso, CODIGO_TESTE, DOCX_FALSO, SALDO_FALSO };
