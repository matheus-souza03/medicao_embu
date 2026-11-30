// Fluxo do doPost com os serviços do Google imitados (tests/google_falso.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { criarAmbiente, CODIGO_TESTE } = require("./google_falso.js");
const { CABECALHO, CABECALHO_ACESSOS } = require("../Logica.gs");

const JPEG_ANTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");
const JPEG_DEPOIS = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]).toString("base64");

function uuid(n) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function envio(n, mudancas) {
  return Object.assign(
    {
      versao: 5,
      aparelho: CODIGO_TESTE,
      id: uuid(n),
      registrado_em: "2026-10-30T14:05:00-03:00",
      logradouro: `Rua ${n}`,
      bairro: "Centro",
      numero: "0" + n,
      data: "2026-10-30",
      fotos_antes: [{ tipo: "image/jpeg", base64: JPEG_ANTES }],
      fotos_depois: [{ tipo: "image/jpeg", base64: JPEG_DEPOIS }],
    },
    mudancas
  );
}

/** Valor da célula pelo título da coluna (linha 1 = cabeçalho). */
function celula(aba, linha, titulo) {
  const coluna = aba.dados[0].indexOf(titulo);
  assert.ok(coluna >= 0, `coluna "${titulo}" no cabeçalho`);
  return aba.dados[linha - 1][coluna];
}

function formato(aba, linha, titulo) {
  return aba.formatos[`${linha}:${aba.dados[0].indexOf(titulo) + 1}`];
}

const ehData = (valor) => Object.prototype.toString.call(valor) === "[object Date]";

test("doGet responde o teste de vida", () => {
  const ambiente = criarAmbiente();
  const saida = ambiente.global.doGet({});
  assert.deepEqual(JSON.parse(saida.texto), { ok: true, servico: "lancamentos" });
});

test("primeiro envio cria a aba, grava as fotos e a linha", () => {
  const ambiente = criarAmbiente();
  const resposta = ambiente.post(envio(1));
  assert.deepEqual(resposta, { ok: true, id: uuid(1), linha: 2, duplicado: false });

  const aba = ambiente.aba();
  assert.deepEqual(aba.dados[0], CABECALHO);
  assert.deepEqual(aba.dados[0].slice(0, 7), [
    "Carimbo de data/hora", "Logradouro", "Bairro", "Nº", "Data", "Fotos (antes e depois)", "Lâmpada",
  ]);
  assert.deepEqual(aba.dados[0].slice(-3), ["Enviado por", "ID", "Recebido em"]);
  assert.equal(aba.congeladas, 1);

  const subpasta = ambiente.pastaFotos.pastas[0];
  assert.equal(subpasta.nome, "2026-10");
  const [antes, depois] = subpasta.arquivos;
  assert.equal(antes.nome, `2026-10-30_${uuid(1)}_antes.jpg`);
  assert.equal(depois.nome, `2026-10-30_${uuid(1)}_depois.jpg`);
  assert.deepEqual([...antes.bytes], [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

  assert.equal(celula(aba, 2, "Carimbo de data/hora").getTime(), new Date("2026-10-30T17:05:00Z").getTime());
  assert.equal(celula(aba, 2, "Logradouro"), "Rua 1");
  assert.equal(celula(aba, 2, "Bairro"), "Centro");
  assert.equal(celula(aba, 2, "Nº"), "01"); // continua texto, com o zero
  const data = celula(aba, 2, "Data");
  assert.deepEqual([data.getFullYear(), data.getMonth() + 1, data.getDate()], [2026, 10, 30]);
  assert.equal(
    celula(aba, 2, "Fotos (antes e depois)"),
    `Antes: https://drive.google.com/open?id=${antes.id} | Depois: https://drive.google.com/open?id=${depois.id}`
  );
  assert.equal(celula(aba, 2, "Enviado por"), "Técnico de teste"); // o nome na aba "Acessos"
  assert.equal(celula(aba, 2, "ID"), uuid(1));
  assert.ok(ehData(celula(aba, 2, "Recebido em")));
  assert.equal(celula(aba, 2, "Lâmpada"), ""); // material não usado fica em branco
  assert.equal(formato(aba, 2, "Nº"), "@");
  assert.equal(formato(aba, 2, "Enviado por"), "@");
  assert.equal(formato(aba, 2, "Carimbo de data/hora"), "dd/MM/yyyy HH:mm:ss");
  assert.equal(formato(aba, 2, "Data"), "dd/MM/yyyy");
});

test("três fotos de antes e duas de depois: arquivos numerados e os links na ordem do app", () => {
  const ambiente = criarAmbiente();
  const foto = (n) => ({ tipo: "image/jpeg", base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, n]).toString("base64") });
  const resposta = ambiente.post(envio(1, { fotos_antes: [foto(1), foto(2), foto(3)], fotos_depois: [foto(4), foto(5)] }));
  assert.equal(resposta.ok, true);
  const arquivos = ambiente.pastaFotos.pastas[0].arquivos;
  assert.deepEqual(
    arquivos.map((a) => a.nome.replace(`2026-10-30_${uuid(1)}_`, "")),
    ["antes.jpg", "antes_2.jpg", "antes_3.jpg", "depois.jpg", "depois_2.jpg"]
  );
  assert.deepEqual(arquivos.map((a) => a.bytes[4]), [1, 2, 3, 4, 5]);
  const link = (a) => `https://drive.google.com/open?id=${a.id}`;
  assert.equal(
    celula(ambiente.aba(), 2, "Fotos (antes e depois)"),
    `Antes: ${arquivos.slice(0, 3).map(link).join(", ")} | Depois: ${arquivos.slice(3).map(link).join(", ")}`
  );
});

test("app da versão 4 (uma foto de cada lado, antes da atualização) continua gravando", () => {
  const ambiente = criarAmbiente();
  const antigo = envio(1, {
    versao: 4,
    fotos_antes: undefined,
    fotos_depois: undefined,
    foto_antes: { tipo: "image/jpeg", base64: JPEG_ANTES },
    foto_depois: { tipo: "image/jpeg", base64: JPEG_DEPOIS },
  });
  assert.equal(ambiente.post(antigo).ok, true);
  assert.deepEqual(ambiente.pastaFotos.pastas[0].arquivos.map((a) => a.nome), [
    `2026-10-30_${uuid(1)}_antes.jpg`,
    `2026-10-30_${uuid(1)}_depois.jpg`,
  ]);
  assert.match(celula(ambiente.aba(), 2, "Fotos (antes e depois)"), /^Antes: https:\/\/drive\.google\.com\/open\?id=\S+ \| Depois: /);
});

test("material usado: texto como veio e quantidades como número", () => {
  const ambiente = criarAmbiente();
  ambiente.post(
    envio(1, { lampada: "Lâmpada vapor de sódio 150W", lampada_qtd: "2", cabo: "Cabo de alumínio isolado 25 mm² – duplex", cabo_metros: "1,5", armacao_qtd: "06" })
  );
  const aba = ambiente.aba();
  assert.equal(celula(aba, 2, "Lâmpada"), "Lâmpada vapor de sódio 150W");
  assert.equal(celula(aba, 2, "Lâmpada (QTD)"), 2);
  assert.equal(celula(aba, 2, "Cabo"), "Cabo de alumínio isolado 25 mm² – duplex");
  assert.equal(celula(aba, 2, "Cabo (metros)"), 1.5);
  assert.equal(celula(aba, 2, "Armação secundária pesada com um estribo e isolador roldana (QTD)"), 6);
  assert.equal(celula(aba, 2, "Reator (QTD)"), "");
  assert.equal(formato(aba, 2, "Lâmpada (QTD)"), undefined); // formato automático: dá para somar
  assert.equal(formato(aba, 2, "Lâmpada"), "@");
});

test("aba com 10 colunas e sem linhas sobrando: cresce para caber", () => {
  const ambiente = criarAmbiente();
  const aba = ambiente.global.SpreadsheetApp.getActiveSpreadsheet().insertSheet("Lançamentos");
  aba.maxColunas = 10;
  ambiente.post(envio(1));
  assert.ok(CABECALHO.length > 10);
  assert.equal(aba.getMaxColumns(), CABECALHO.length);
  aba.maxLinhas = aba.getLastRow(); // como se alguém tivesse apagado as linhas vazias
  const resposta = ambiente.post(envio(2));
  assert.equal(resposta.ok, true);
  assert.equal(resposta.linha, 3);
  assert.equal(aba.getMaxRows(), 3);
});

test("app de outra versão: o app tenta de novo sozinho, nada é gravado", () => {
  const ambiente = criarAmbiente();
  const resposta = ambiente.post(envio(1, { versao: 3 })); // o app de antes do código do celular
  assert.equal(resposta.ok, false);
  assert.equal(resposta.temporario, true);
  assert.match(resposta.erro, /versões diferentes \(app: 3, planilha: 5\)/);
  assert.equal(ambiente.aba(), null);
});

test("quantidade que não é número: erro nos dados", () => {
  const ambiente = criarAmbiente();
  const resposta = ambiente.post(envio(1, { cabo_metros: "6 metros" }));
  assert.deepEqual(resposta, { ok: false, erro: 'Os metros de cabo precisa ser um número (veio "6 metros").', temporario: false });
});

test("ID repetido não grava de novo e devolve a linha existente", () => {
  const ambiente = criarAmbiente();
  ambiente.post(envio(1));
  ambiente.post(envio(2));
  const resposta = ambiente.post(envio(1, { logradouro: "Outra" }));
  assert.deepEqual(resposta, { ok: true, id: uuid(1), linha: 2, duplicado: true });
  assert.equal(ambiente.aba().getLastRow(), 3);
  assert.equal(ambiente.pastaFotos.pastas[0].arquivos.length, 4);
});

test("envio interrompido depois das fotos reaproveita os arquivos", () => {
  const ambiente = criarAmbiente();
  ambiente.post(envio(1));
  const aba = ambiente.aba();
  aba.dados.pop(); // a linha não chegou a ser gravada
  const resposta = ambiente.post(envio(1));
  assert.equal(resposta.ok, true);
  assert.equal(resposta.duplicado, false);
  const arquivos = ambiente.pastaFotos.pastas[0].arquivos;
  assert.equal(arquivos.length, 2);
  assert.match(celula(aba, 2, "Fotos (antes e depois)"), new RegExp(`id=${arquivos[0].id} \\| Depois: .*id=${arquivos[1].id}$`));
});

test("ordem de chegada vira a ordem das linhas", () => {
  const ambiente = criarAmbiente();
  [3, 1, 2].forEach((n) => ambiente.post(envio(n)));
  assert.deepEqual(ambiente.aba().dados.slice(1).map((l) => l[1]), ["Rua 3", "Rua 1", "Rua 2"]);
});

test("aba com lançamentos, colunas fora de ordem e coluna extra: a ordem é respeitada", () => {
  const ambiente = criarAmbiente();
  const aba = ambiente.global.SpreadsheetApp.getActiveSpreadsheet().insertSheet("Lançamentos");
  const cabecalho = ["ID", "Obs", "Logradouro", "Bairro", "Nº", "Fotos (antes e depois)", "Carimbo de data/hora", "Recebido em"];
  aba.dados.push(cabecalho.slice(), ["antigo", "nota do escritório", "Rua 0", "Centro", "00", "", "", ""]);
  ambiente.post(envio(1));
  assert.deepEqual(aba.dados[0].slice(0, cabecalho.length), cabecalho);
  assert.equal(aba.dados[2][0], uuid(1));
  assert.equal(aba.dados[2][1], "");
  assert.equal(aba.dados[2][4], "01");
  assert.equal(celula(aba, 3, "Data").getDate(), 30); // coluna nova, criada no fim
});

test("aba ainda sem lançamentos: cabeçalho refeito na ordem certa, colunas extras no fim", () => {
  const ambiente = criarAmbiente();
  const aba = ambiente.global.SpreadsheetApp.getActiveSpreadsheet().insertSheet("Lançamentos");
  // Como a planilha oficial ficou depois do primeiro teste de configuração, com uma coluna a mais.
  aba.dados.push(["Carimbo de data/hora", "Logradouro", "Bairro", "Nº", "Fotos (antes e depois)", "Obs", "ID", "Recebido em"]);
  ambiente.global.testarConfiguracao();
  assert.deepEqual(aba.dados[0].filter(Boolean), CABECALHO.concat(["Obs"]));
  assert.equal(aba.congeladas, 1);
  ambiente.post(envio(1));
  assert.equal(celula(aba, 2, "Nº"), "01");
  assert.equal(celula(aba, 2, "Obs"), "");
});

test("erro de dados: temporario false, nada gravado", () => {
  const ambiente = criarAmbiente();
  const resposta = ambiente.post(envio(1, { bairro: "", fotos_depois: [] }));
  assert.deepEqual(resposta, { ok: false, erro: "Falta o bairro. Falta a foto do depois.", temporario: false });
  assert.equal(ambiente.aba(), null);
});

test("corpo que não é JSON: temporario true", () => {
  const ambiente = criarAmbiente();
  const resposta = ambiente.post('{"versao": 1, "id": "abc');
  assert.equal(resposta.ok, false);
  assert.equal(resposta.temporario, true);
  const semCorpo = JSON.parse(ambiente.global.doPost({}).texto);
  assert.equal(semCorpo.temporario, true);
});

test("pasta das fotos sem configurar ou inacessível: temporario true, com a mensagem", () => {
  for (const [valor, trecho] of [["", /falta configurar a pasta das fotos/], ["1XyzNaoExisteNenhumaPasta00", /não foi encontrada/]]) {
    const ambiente = criarAmbiente({ PASTA_FOTOS_ID: valor });
    const resposta = ambiente.post(envio(1));
    assert.equal(resposta.ok, false);
    assert.equal(resposta.temporario, true);
    assert.match(resposta.erro, /^Não foi possível gravar agora: /);
    assert.match(resposta.erro, trecho);
    assert.match(resposta.erro, /O app vai tentar de novo sozinho\.$/);
    assert.equal(ambiente.aba().getLastRow(), 1); // só o cabeçalho
  }
});

test("link inteiro da pasta nas propriedades também funciona", () => {
  const ambiente = criarAmbiente();
  ambiente.propriedades.PASTA_FOTOS_ID = `https://drive.google.com/drive/folders/${ambiente.pastaFotos.id}?usp=sharing`;
  assert.equal(ambiente.post(envio(1)).ok, true);
});

test("planilha ocupada: temporario true", () => {
  const ambiente = criarAmbiente();
  ambiente.travaLivre = false;
  const resposta = ambiente.post(envio(1));
  assert.equal(resposta.temporario, true);
  assert.match(resposta.erro, /ocupada/);
});

test("aba com lançamentos: colunas que faltam são criadas no fim; títulos do Forms são aceitos", () => {
  const ambiente = criarAmbiente();
  const aba = ambiente.global.SpreadsheetApp.getActiveSpreadsheet().insertSheet("Lançamentos");
  aba.dados.push(["Logradouro:", "Bairro:"], ["Rua 0", "Centro"]);
  assert.equal(ambiente.post(envio(1)).ok, true);
  assert.deepEqual(aba.dados[0].slice(0, 5), ["Logradouro:", "Bairro:", "Carimbo de data/hora", "Nº", "Data"]);
  assert.equal(aba.dados[0].length, CABECALHO.length);
  assert.deepEqual(aba.dados[2].slice(0, 2), ["Rua 1", "Centro"]);
  assert.equal(celula(aba, 3, "Nº"), "01");
});

test("campo novo: uma linha na lista cria a coluna e grava o valor", () => {
  const extra = '{ chave: "material", coluna: "Material utilizado", nome: "o material" }';
  const ambiente = criarAmbiente({ campoExtra: extra });
  ambiente.post(envio(1)); // planilha nova já nasce com a coluna, antes do ID
  const aba = ambiente.aba();
  assert.deepEqual(aba.dados[0].slice(-4), ["Material utilizado", "Enviado por", "ID", "Recebido em"]);
  assert.equal(celula(aba, 2, "Material utilizado"), ""); // opcional: pode vir vazio

  ambiente.post(envio(2, { material: "  Lâmpada  LED " }));
  assert.equal(celula(aba, 3, "Material utilizado"), "Lâmpada LED");

  // Planilha com lançamentos, sem a coluna: ela é criada no fim do cabeçalho.
  const antiga = criarAmbiente({ campoExtra: extra });
  antiga.post(envio(3));
  const abaAntiga = antiga.aba();
  const coluna = abaAntiga.dados[0].indexOf("Material utilizado");
  abaAntiga.dados.forEach((linha) => linha.splice(coluna, 1));
  antiga.post(envio(4, { material: "Reator" }));
  assert.equal(abaAntiga.dados[0][abaAntiga.dados[0].length - 1], "Material utilizado");
  assert.equal(celula(abaAntiga, 3, "Material utilizado"), "Reator");
});

function ambienteCom(linhas) {
  const ambiente = criarAmbiente();
  for (let n = 1; n <= linhas; n++) ambiente.post(envio(n));
  return ambiente;
}

test("lançamento que chega vai logo abaixo do último", () => {
  const ambiente = ambienteCom(2); // linhas 2 e 3
  assert.equal(ambiente.post(envio(3)).linha, 4);
});

// ---------- Código do celular (aba "Acessos") ----------

const NAO_LIBERADO = {
  ok: false,
  erro: "Este celular não está liberado para enviar. Fale com o escritório.",
  temporario: true,
  liberado: false,
};
const OUTRO_CODIGO = "R0K1-ZZ9Q-1M0P-4W2X-8H7T"; // tem 0 e 1, que o escritório pode digitar como O, I ou L

/** Linhas da aba "Lançamentos" (com o cabeçalho) e fotos no Drive, para conferir que nada foi gravado. */
function gravados(ambiente) {
  const fotos = ambiente.pastaFotos.pastas.reduce((total, pasta) => total + pasta.arquivos.length, 0);
  return { linhas: ambiente.aba() ? ambiente.aba().getLastRow() : 0, fotos: fotos };
}

test("celular sem liberação (código desconhecido ou Ativo = não): nada é gravado e o app espera", () => {
  const desconhecido = criarAmbiente();
  assert.deepEqual(desconhecido.post(envio(1, { aparelho: OUTRO_CODIGO })), NAO_LIBERADO);
  assert.deepEqual(gravados(desconhecido), { linhas: 0, fotos: 0 });
  assert.equal(desconhecido.acessos().dados.length, 2); // o código desconhecido não entra na aba sozinho

  const bloqueado = criarAmbiente({ acessos: [[CODIGO_TESTE, "Técnico de teste", "não", ""]] });
  assert.deepEqual(bloqueado.post(envio(1)), NAO_LIBERADO);
  assert.deepEqual(gravados(bloqueado), { linhas: 0, fotos: 0 });
  assert.equal(bloqueado.acessos().dados[1][3], ""); // "Último uso" fica como estava
});

test("celular bloqueado depois de liberado: os próximos lançamentos não são gravados", () => {
  const ambiente = criarAmbiente();
  assert.equal(ambiente.post(envio(1)).ok, true);
  ambiente.bloquear(CODIGO_TESTE);
  assert.deepEqual(ambiente.post(envio(2)), NAO_LIBERADO);
  assert.deepEqual(gravados(ambiente), { linhas: 2, fotos: 2 });
});

test("sem código do celular, código com defeito ou corpo que não é objeto: recusado sem abrir a aba", () => {
  const ambiente = criarAmbiente({ acessos: false });
  const defeituosos = [
    undefined, null, "", "abc", 12345, {}, [], true,
    CODIGO_TESTE.slice(0, -1), // faltando uma letra
    CODIGO_TESTE + "X", // com uma a mais
    CODIGO_TESTE.replace("B", "U"), // U não é do app
  ];
  for (const aparelho of defeituosos) {
    assert.deepEqual(ambiente.post(envio(1, { aparelho: aparelho })), NAO_LIBERADO, JSON.stringify(aparelho));
  }
  for (const corpo of ['"texto"', "5", "true", "false"]) {
    assert.deepEqual(ambiente.post(corpo), NAO_LIBERADO, corpo);
  }
  assert.equal(ambiente.acessos(), null); // código fora do formato nem chega a abrir a planilha
  assert.deepEqual(gravados(ambiente), { linhas: 0, fotos: 0 });
});

test("app antigo, que não manda o código: recebe a mensagem de versão, não a de celular não liberado", () => {
  for (const versao of [2, 3]) { // 2: app de Quissamã; 3: app de antes do código do celular
    const ambiente = criarAmbiente();
    const resposta = ambiente.post(envio(1, { versao: versao, aparelho: undefined }));
    assert.equal(resposta.ok, false);
    assert.equal(resposta.temporario, true);
    assert.match(resposta.erro, new RegExp(`versões diferentes \\(app: ${versao}, planilha: 5\\)`));
    assert.equal(resposta.liberado, undefined);
    assert.deepEqual(gravados(ambiente), { linhas: 0, fotos: 0 });
  }
});

test("consulta do app antes de mandar as fotos: liberado recebe ok e nada é gravado", () => {
  const ambiente = criarAmbiente();
  const consulta = { versao: 4, aparelho: CODIGO_TESTE, consulta: "acesso" };
  assert.deepEqual(ambiente.post(consulta), { ok: true, liberado: true });
  assert.deepEqual(gravados(ambiente), { linhas: 0, fotos: 0 });
  assert.equal(ambiente.aba(), null);
  assert.ok(ehData(ambiente.acessos().dados[1][3])); // a consulta também conta como uso

  const outro = Object.assign({}, consulta, { aparelho: OUTRO_CODIGO });
  assert.deepEqual(ambiente.post(outro), NAO_LIBERADO);
  ambiente.liberar(OUTRO_CODIGO, "Celular novo"); // o escritório cola o código na aba
  assert.deepEqual(ambiente.post(outro), { ok: true, liberado: true });
  assert.equal(ambiente.aba(), null);
});

test("código digitado à mão na aba vale; célula com texto a mais em volta do código não libera", () => {
  const digitados = [
    [CODIGO_TESTE, "7kqm-2x9p-h4rt-w8zd-b3nc"], // minúsculas
    [CODIGO_TESTE, " 7KQM 2X9P H4RT W8ZD B3NC "], // espaços no lugar do "-"
    [CODIGO_TESTE, "7KQM2X9PH4RTW8ZDB3NC"], // sem "-"
    [OUTRO_CODIGO, "ROKI-ZZ9Q-LMOP-4W2X-8H7T"], // O no lugar de 0; I e L no lugar de 1
    ["7kqm 2x9p h4rt w8zd b3nc", CODIGO_TESTE], // o mesmo vale para o código que chega
  ];
  for (const [aparelho, celulaCodigo] of digitados) {
    const ambiente = criarAmbiente({ acessos: [[celulaCodigo, "Técnico de teste", "sim", ""]] });
    assert.equal(ambiente.post(envio(1, { aparelho: aparelho })).ok, true, celulaCodigo);
  }
  const comTextoAMais = [
    `Código: ${CODIGO_TESTE}`,
    `${CODIGO_TESTE} (celular do João)`,
    `${CODIGO_TESTE}-B3NC`,
    `X${CODIGO_TESTE}`,
    `${CODIGO_TESTE}\n${OUTRO_CODIGO}`, // dois códigos na mesma célula
  ];
  for (const celulaCodigo of comTextoAMais) {
    const ambiente = criarAmbiente({ acessos: [[celulaCodigo, "Técnico de teste", "sim", ""]] });
    assert.deepEqual(ambiente.post(envio(1)), NAO_LIBERADO, celulaCodigo);
    assert.deepEqual(gravados(ambiente), { linhas: 0, fotos: 0 });
  }
});

test("Ativo como caixa de seleção: marcada libera, desmarcada não", () => {
  const marcada = criarAmbiente({ acessos: [[CODIGO_TESTE, "Técnico de teste", true, ""]] });
  assert.equal(marcada.post(envio(1)).ok, true);
  const desmarcada = criarAmbiente({ acessos: [[CODIGO_TESTE, "Técnico de teste", false, ""]] });
  assert.deepEqual(desmarcada.post(envio(1)), NAO_LIBERADO);
});

test("código repetido na aba (uma linha com não, outra com sim): vale a linha ativa, com o nome dela", () => {
  const ambiente = criarAmbiente({
    acessos: [
      [CODIGO_TESTE, "Celular antigo", "não", ""],
      [CODIGO_TESTE, "Celular novo", "sim", ""],
    ],
  });
  assert.equal(ambiente.post(envio(1)).ok, true);
  assert.equal(celula(ambiente.aba(), 2, "Enviado por"), "Celular novo");
  const acessos = ambiente.acessos();
  assert.equal(acessos.dados[1][3], ""); // a linha com "não" fica como está
  assert.ok(ehData(acessos.dados[2][3]));
});

test("\"Enviado por\": o nome da aba Acessos; sem nome, o código do celular", () => {
  const comNome = criarAmbiente({ acessos: [[CODIGO_TESTE, "  João   da Silva ", "sim", ""]] });
  comNome.post(envio(1));
  assert.equal(celula(comNome.aba(), 2, "Enviado por"), "João da Silva");
  const semNome = criarAmbiente({ acessos: [["7kqm 2x9p h4rt w8zd b3nc", "", "sim", ""]] });
  semNome.post(envio(1));
  assert.equal(celula(semNome.aba(), 2, "Enviado por"), CODIGO_TESTE); // no formato do app
});

test("\"Último uso\" recebe a data e a hora de cada envio", () => {
  const ambiente = criarAmbiente();
  const antes = Date.now();
  ambiente.post(envio(1));
  const acessos = ambiente.acessos();
  const ultimoUso = acessos.dados[1][3];
  assert.ok(ehData(ultimoUso));
  assert.ok(ultimoUso.getTime() >= antes && ultimoUso.getTime() <= Date.now());
  assert.equal(acessos.formatos["2:4"], "dd/MM/yyyy HH:mm:ss");
});

test("sem a aba Acessos: o primeiro envio cria a aba com o cabeçalho e é recusado", () => {
  const ambiente = criarAmbiente({ acessos: false });
  assert.equal(ambiente.acessos(), null);
  assert.deepEqual(ambiente.post(envio(1)), NAO_LIBERADO);
  const acessos = ambiente.acessos();
  assert.deepEqual(acessos.dados, [CABECALHO_ACESSOS]);
  assert.deepEqual(CABECALHO_ACESSOS, ["Código", "Nome", "Ativo", "Último uso"]);
  assert.equal(acessos.congeladas, 1);
  assert.deepEqual(gravados(ambiente), { linhas: 0, fotos: 0 });

  ambiente.liberar(CODIGO_TESTE, "Técnico de teste"); // o escritório cola o código na aba
  assert.equal(ambiente.post(envio(1)).ok, true);

  // Aba criada à mão e ainda vazia: o script põe o cabeçalho.
  const vazia = criarAmbiente({ acessos: false });
  vazia.planilha.insertSheet("Acessos");
  assert.deepEqual(vazia.post(envio(1)), NAO_LIBERADO);
  assert.deepEqual(vazia.acessos().dados, [CABECALHO_ACESSOS]);
});

test("aba Acessos com colunas em outra ordem e coluna a mais: continua valendo", () => {
  const ambiente = criarAmbiente({ acessos: false });
  const aba = ambiente.planilha.insertSheet("Acessos");
  aba.dados.push(["Obs", "ATIVO", "Último uso", "Nome:", " código "], ["celular da obra", "Sim", "", "Maria", CODIGO_TESTE]);
  assert.equal(ambiente.post(envio(1)).ok, true);
  assert.equal(celula(ambiente.aba(), 2, "Enviado por"), "Maria");
  assert.ok(ehData(aba.dados[1][2]));
  assert.equal(aba.dados[1][0], "celular da obra");

  // Sem as colunas "Nome" e "Último uso": libera do mesmo jeito e não escreve nada na aba.
  const curta = criarAmbiente({ acessos: false });
  const abaCurta = curta.planilha.insertSheet("Acessos");
  abaCurta.dados.push(["Código", "Ativo"], [CODIGO_TESTE, "x"]);
  assert.equal(curta.post(envio(1)).ok, true);
  assert.equal(celula(curta.aba(), 2, "Enviado por"), CODIGO_TESTE);
  assert.deepEqual(abaCurta.dados, [["Código", "Ativo"], [CODIGO_TESTE, "x"]]);
});

test("testarConfiguracao cria a aba Acessos e mostra quantos celulares estão liberados", () => {
  const ambiente = criarAmbiente({ acessos: false });
  const registro = [];
  ambiente.global.console.log = (texto) => registro.push(texto);
  ambiente.global.testarConfiguracao();
  assert.deepEqual(ambiente.acessos().dados, [CABECALHO_ACESSOS]);
  assert.deepEqual(registro, [
    'Tudo certo. Pasta das fotos: "Fotos". Aba "Lançamentos" com 0 lançamento(s). Aba "Acessos": 0 celular(es) liberado(s).',
  ]);

  ambiente.liberar(CODIGO_TESTE, "Técnico de teste");
  ambiente.liberar(OUTRO_CODIGO, "Celular devolvido", "não");
  ambiente.liberar("7KQM-2X9P", "Código pela metade"); // linha 4
  ambiente.liberar("celular do João", "", ""); // linha 5
  ambiente.liberar("ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ", "Outro", true);
  registro.length = 0;
  ambiente.global.testarConfiguracao();
  assert.deepEqual(registro, [
    'Tudo certo. Pasta das fotos: "Fotos". Aba "Lançamentos" com 0 lançamento(s). Aba "Acessos": 2 celular(es) liberado(s).',
    'Linha 4 da aba "Acessos": o código não está no formato do app.',
    'Linha 5 da aba "Acessos": o código não está no formato do app.',
  ]);
});

// ---------- Envio repetido depois do "Fechar o relatório" (menu Relatório) ----------

const { geradorFalso } = require("./google_falso.js");

/** Gera e fecha o relatório com o que está na aba (gerador falso): as linhas vão para "Lançamentos Antigos". */
function fecharRelatorio(ambiente) {
  geradorFalso(ambiente);
  const gerado = ambiente.global.gerarRelatorio({ nome_arquivo: "RF teste" });
  assert.equal(gerado.ok, true, gerado.erro);
  const fechado = ambiente.global.confirmarFechamento();
  assert.equal(fechado.ok, true, fechado.erro);
}

const fotosNoDrive = (ambiente) => ambiente.pastaFotos.pastas.reduce((total, pasta) => total + pasta.arquivos.length, 0);

test("depois do fechamento, um envio repetido (já em Lançamentos Antigos) não é gravado de novo", () => {
  const ambiente = ambienteCom(3);
  fecharRelatorio(ambiente);
  assert.equal(ambiente.aba().getLastRow(), 1);
  const fotos = fotosNoDrive(ambiente);
  // O celular não recebeu a resposta do lançamento 2 e manda de novo: a resposta é "já gravado".
  assert.deepEqual(ambiente.post(envio(2)), { ok: true, id: uuid(2), linha: 3, duplicado: true, planilha: "Lançamentos Antigos" });
  assert.equal(ambiente.aba().getLastRow(), 1); // nenhuma linha nova
  assert.equal(fotosNoDrive(ambiente), fotos); // nenhuma foto nova
  // Um lançamento registrado antes do fechamento, que ainda estava no celular, é gravado normalmente.
  assert.deepEqual(ambiente.post(envio(4)), { ok: true, id: uuid(4), linha: 2, duplicado: false });
  // E, se ele também for repetido, vale a aba "Lançamentos" (a planilha antiga nem precisa ser aberta).
  const aberturas = ambiente.aberturas.length;
  assert.equal(ambiente.post(envio(4)).linha, 2);
  assert.equal(ambiente.aberturas.length, aberturas);
});

test("depois do fechamento, quem foi registrado mais de 24 horas depois nem abre Lançamentos Antigos", () => {
  const ambiente = ambienteCom(1);
  fecharRelatorio(ambiente);
  const aberturas = ambiente.aberturas.length;
  const fechamento = Number(ambiente.propriedades.ULTIMO_FECHAMENTO);
  const depois = new Date(fechamento + 25 * 3600 * 1000).toISOString().replace(/\.\d+Z$/, "Z");
  assert.equal(ambiente.post(envio(5, { registrado_em: depois })).duplicado, false);
  assert.equal(ambiente.aberturas.length, aberturas);
  // Sem nenhum fechamento ainda, também não.
  const nova = ambienteCom(1);
  assert.equal(nova.aberturas.length, 0);
});

test("sem o ID guardado, o recebimento acha Lançamentos Antigos pelo nome; se ela não abrir, grava", () => {
  const ambiente = ambienteCom(2);
  fecharRelatorio(ambiente);
  delete ambiente.propriedades.PLANILHA_ANTIGOS_ID;
  assert.equal(ambiente.post(envio(1)).duplicado, true);

  ambiente.falharAoAbrir = "Serviço indisponível";
  const resposta = ambiente.post(envio(2));
  assert.deepEqual(resposta, { ok: true, id: uuid(2), linha: 2, duplicado: false }); // uma linha repetida é melhor que um lançamento parado
  assert.ok(ambiente.erros.some((erro) => /Não foi possível procurar o envio .* em "Lançamentos Antigos": Serviço indisponível\./.test(erro)));
});
