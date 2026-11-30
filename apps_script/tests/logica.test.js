// Testes da lógica pura (node --test apps_script/tests/).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const L = require("../Logica.gs");

const JPEG = "/9j/4AAQSkZJRgABAQ==";
const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

function envioValido(mudancas) {
  return Object.assign(
    {
      versao: 5,
      id: ID,
      registrado_em: "2026-10-30T14:05:00-03:00",
      logradouro: "  Rua  Barão de Vila Franca ",
      bairro: "Centro",
      numero: "s/n",
      data: "2026-10-30",
      fotos_antes: [{ tipo: "image/jpeg", base64: JPEG }],
      fotos_depois: [{ tipo: "image/jpeg", base64: JPEG }],
    },
    mudancas
  );
}

test("envio válido é limpo e mantém o número como texto", () => {
  const { erros, envio } = L.validarEnvio(envioValido({ numero: "03" }));
  assert.deepEqual(erros, []);
  const { logradouro, bairro, numero, data, lampada, lampada_qtd } = envio.valores;
  assert.deepEqual([logradouro, bairro, numero, lampada, lampada_qtd], ["Rua Barão de Vila Franca", "Centro", "03", "", ""]);
  assert.deepEqual([data.getFullYear(), data.getMonth() + 1, data.getDate()], [2026, 10, 30]);
  assert.deepEqual(Object.keys(envio.valores), L.CAMPOS.map((c) => c.chave));
  assert.equal(envio.dataRegistro.toISOString(), "2026-10-30T17:05:00.000Z");
  assert.deepEqual([envio.fotosAntes, envio.fotosDepois], [[JPEG], [JPEG]]);
});

test("até 3 fotos de cada lado, na ordem do app; a versão 4 (uma foto de cada) continua valendo", () => {
  const foto = (b) => ({ tipo: "image/jpeg", base64: "/9j/" + b });
  const tres = L.validarEnvio(envioValido({ fotos_antes: [foto("AAAA"), foto("BBBB"), foto("CCCC")] }));
  assert.deepEqual(tres.erros, []);
  assert.deepEqual(tres.envio.fotosAntes, ["/9j/AAAA", "/9j/BBBB", "/9j/CCCC"]);
  assert.deepEqual(L.validarEnvio(envioValido({ fotos_antes: [foto("A"), foto("B"), foto("C"), foto("D")] })).erros, [
    "Mande no máximo 3 fotos do antes.",
  ]);
  assert.deepEqual(L.validarEnvio(envioValido({ fotos_depois: [] })).erros, ["Falta a foto do depois."]);
  assert.deepEqual(L.validarEnvio(envioValido({ fotos_depois: [foto("AAAA"), { tipo: "image/png", base64: JPEG }] })).erros, [
    "A 2ª foto do depois não está em JPEG. Escolha a foto de novo.",
  ]);

  const antigo = envioValido({ versao: 4, fotos_antes: undefined, fotos_depois: undefined, foto_antes: foto("AAAA"), foto_depois: foto("BBBB") });
  const lido = L.validarEnvio(antigo);
  assert.deepEqual(lido.erros, []);
  assert.deepEqual([lido.envio.fotosAntes, lido.envio.fotosDepois], [["/9j/AAAA"], ["/9j/BBBB"]]);
  assert.deepEqual(L.VERSOES_ACEITAS, [4, 5]);
  assert.equal(L.versaoAceita(3), false);
});

test("número digitado como número vira texto", () => {
  assert.equal(L.validarEnvio(envioValido({ numero: 123 })).envio.valores.numero, "123");
});

test("corpo vazio ou que não é objeto", () => {
  for (const dados of [null, undefined, "texto", 5, []]) {
    assert.deepEqual(L.validarEnvio(dados).erros, ["O envio chegou vazio ou com defeito."]);
  }
});

test("junta todos os erros, em pt-BR", () => {
  const { erros, envio } = L.validarEnvio(
    envioValido({ versao: 1, id: "abc", registrado_em: "30/10/2026", logradouro: " ", bairro: undefined, numero: "", fotos_antes: null })
  );
  assert.equal(envio, undefined);
  assert.equal(erros.length, 6);
  assert.match(erros[0], /versões diferentes \(app: 1, planilha: 5\)/);
  assert.match(erros[1], /identificação/);
  assert.match(erros[2], /data e hora/);
  assert.deepEqual(erros.slice(3), ["Falta o logradouro.", "Falta o bairro.", "Falta a foto do antes."]);
});

test("Nº vazio ou só com espaços vira s/n", () => {
  assert.equal(L.validarEnvio(envioValido({ numero: "" })).envio.valores.numero, "s/n");
  assert.equal(L.validarEnvio(envioValido({ numero: "   " })).envio.valores.numero, "s/n");
  assert.equal(L.validarEnvio(envioValido({ numero: undefined })).envio.valores.numero, "s/n");
});

test("data do serviço: obrigatória e válida", () => {
  assert.deepEqual(L.validarEnvio(envioValido({ data: "" })).erros, ["Falta a data do serviço."]);
  assert.match(L.validarEnvio(envioValido({ data: "2026-02-30" })).erros[0], /^A data do serviço está com defeito \(veio "2026-02-30"\)/);
  assert.equal(L.lerDataServico("30/10/2026"), null);
  assert.equal(L.lerDataServico("2026-10-30").getDate(), 30);
});

test("quantidades viram número; vazio fica em branco", () => {
  const campo = { chave: "x", nome: "a quantidade de lâmpadas", tipo: "numero" };
  assert.deepEqual(L.lerCampo(campo, "06"), { valor: 6 });
  assert.deepEqual(L.lerCampo(campo, " 1,5 "), { valor: 1.5 });
  assert.deepEqual(L.lerCampo(campo, 2), { valor: 2 });
  assert.deepEqual(L.lerCampo(campo, ""), { valor: "" });
  assert.deepEqual(L.lerCampo(campo, "06 metros"), { erro: 'A quantidade de lâmpadas precisa ser um número (veio "06 metros").' });
});

test("texto longo demais", () => {
  const { erros } = L.validarEnvio(envioValido({ bairro: "x".repeat(L.TAMANHO_MAXIMO_TEXTO + 1) }));
  assert.deepEqual(erros, ["O bairro passou de 300 letras."]);
});

test("data sem fuso é recusada", () => {
  assert.equal(L.lerDataIso("2026-10-30T14:05:00"), null);
  assert.equal(L.lerDataIso("2026-13-40T14:05:00-03:00"), null);
  assert.ok(L.lerDataIso("2026-10-30T14:05:00.123Z"));
});

test("fotos: tipo, defeito, prefixo data: e tamanho", () => {
  assert.match(L.lerFoto({ tipo: "image/png", base64: JPEG }, "a foto do antes").erro, /^A foto do antes não está em JPEG/);
  assert.match(L.lerFoto({ tipo: "image/jpeg", base64: "iVBORw0KGgo=" }, "a foto do antes").erro, /com defeito/);
  assert.match(L.lerFoto({ tipo: "image/jpeg", base64: "/9j/!!!!" }, "a foto do antes").erro, /com defeito/);
  assert.equal(L.lerFoto({ tipo: "image/jpeg", base64: "data:image/jpeg;base64," + JPEG }, "x").base64, JPEG);
  const grande = "/9j/" + "A".repeat(14 * 1024 * 1024);
  assert.match(L.lerFoto({ tipo: "image/jpeg", base64: grande }, "a foto do depois").erro, /grande demais \(10,5 MB/);
});

test("nomes de pasta e de arquivo usam a data do celular", () => {
  // 23h no celular (-03:00) já é dia 31 em UTC; vale a data do celular.
  const quando = "2026-10-31T23:30:00-03:00";
  assert.equal(L.nomeSubpasta(quando), "2026-10");
  assert.equal(L.nomeArquivoFoto(quando, ID, "antes", 1), `2026-10-31_${ID}_antes.jpg`);
  assert.equal(L.nomeArquivoFoto(quando, ID, "depois", 3), `2026-10-31_${ID}_depois_3.jpg`);
});

test("links das fotos: os de antes e os de depois, separados", () => {
  assert.equal(
    L.textoFotos(["A1"], ["B2"]),
    "Antes: https://drive.google.com/open?id=A1 | Depois: https://drive.google.com/open?id=B2"
  );
  assert.equal(
    L.textoFotos(["A1", "A2"], ["B1", "B2", "B3"]),
    "Antes: https://drive.google.com/open?id=A1, https://drive.google.com/open?id=A2 | " +
      "Depois: https://drive.google.com/open?id=B1, https://drive.google.com/open?id=B2, https://drive.google.com/open?id=B3"
  );
});

test("linha segue o cabeçalho da aba, mesmo com colunas extras ou fora de ordem", () => {
  const { envio } = L.validarEnvio(envioValido());
  const recebido = new Date("2026-10-30T18:00:00Z");
  const completa = L.montarLinha(L.CABECALHO, envio, ["A"], ["B"], recebido, "Técnico de teste");
  assert.equal(completa.length, L.CABECALHO.length);
  assert.deepEqual(completa.slice(0, 4), [envio.dataRegistro, "Rua Barão de Vila Franca", "Centro", "s/n"]);
  assert.equal(completa[4], envio.valores.data);
  assert.equal(completa[5], "Antes: https://drive.google.com/open?id=A | Depois: https://drive.google.com/open?id=B");
  assert.deepEqual(completa.slice(6, -3), new Array(L.CABECALHO.length - 9).fill("")); // material não usado
  assert.deepEqual(completa.slice(-3), ["Técnico de teste", ID, recebido]);
  const cabecalho = ["ID", "Observação", "Nº", "Logradouro", "Bairro", "Fotos (antes e depois)", "Carimbo de data/hora", "Recebido em"];
  const linha = L.montarLinha(cabecalho, envio, ["A"], ["B"], recebido);
  assert.equal(linha[0], ID);
  assert.equal(linha[1], "");
  assert.equal(linha[2], "s/n");
  // Sem quem enviou, a coluna fica vazia.
  assert.equal(L.montarLinha(L.CABECALHO, envio, ["A"], ["B"], recebido)[L.CABECALHO.indexOf("Enviado por")], "");
});

test("cabeçalho: \"Enviado por\" logo antes do ID, como texto", () => {
  assert.equal(L.VERSAO_CONTRATO, 5);
  assert.equal(L.CABECALHO.length, 24);
  assert.deepEqual(L.CABECALHO.slice(-5), [
    "Armação secundária pesada com um estribo e isolador roldana (QTD)", "Observações", "Enviado por", "ID", "Recebido em",
  ]);
  assert.equal(L.FORMATOS.enviado_por, "@");
  assert.equal(L.COLUNAS.enviado_por, "Enviado por");
});

test("títulos do Forms, com \":\" e maiúsculas diferentes, são reconhecidos", () => {
  const { indices, faltando } = L.posicoesColunas([
    "carimbo de data/hora", "Logradouro:", " BAIRRO : ", "Nº", "Fotos (antes e depois)", "ID", "Recebido em",
  ]);
  assert.equal(faltando.indexOf("Logradouro"), -1);
  assert.equal(faltando.indexOf("Bairro"), -1);
  assert.equal(indices.logradouro, 1);
  assert.equal(indices.bairro, 2);
});

test("colunas que faltam no cabeçalho", () => {
  const { faltando } = L.posicoesColunas(["Logradouro", " Bairro ", null]);
  assert.deepEqual(faltando.slice(0, 4), ["Carimbo de data/hora", "Nº", "Data", "Fotos (antes e depois)"]);
  assert.deepEqual(faltando.slice(-2), ["ID", "Recebido em"]);
  assert.equal(faltando.length, L.CABECALHO.length - 2);
});

test("cabeçalho arrumado: ordem do código e colunas extras no fim", () => {
  assert.deepEqual(L.cabecalhoArrumado(["ID", "Obs", "Logradouro:", "", "Nº"]), L.CABECALHO.concat(["Obs"]));
  assert.deepEqual(L.cabecalhoArrumado(L.CABECALHO), L.CABECALHO);
});

test("código da pasta a partir do link ou do código", () => {
  const codigo = "1AbCdEfGhIjKlMnOpQrStUvWxYz";
  assert.equal(L.extrairIdDrive(codigo), codigo);
  assert.equal(L.extrairIdDrive(` https://drive.google.com/drive/folders/${codigo}?usp=sharing `), codigo);
  assert.equal(L.extrairIdDrive(`https://drive.google.com/drive/u/0/folders/${codigo}`), codigo);
  assert.equal(L.extrairIdDrive(`https://drive.google.com/open?id=${codigo}`), codigo);
  assert.equal(L.extrairIdDrive(""), "");
  assert.equal(L.extrairIdDrive(null), "");
  assert.equal(L.extrairIdDrive("pasta das fotos"), "");
});

test("resposta de erro sempre diz se é temporário", () => {
  assert.deepEqual(L.respostaErro("x"), { ok: false, erro: "x", temporario: false });
  assert.deepEqual(L.respostaErro("x", true), { ok: false, erro: "x", temporario: true });
});

// ---------- Código do celular (aba "Acessos") ----------

const CODIGO = "7KQM2X9PH4RTW8ZDB3NC"; // "7KQM-2X9P-H4RT-W8ZD-B3NC" normalizado
const CABECALHO_ACESSOS = ["Código", "Nome", "Ativo", "Último uso"];

test("código do celular: aceita o que o escritório colou ou digitou", () => {
  const formas = [
    "7KQM-2X9P-H4RT-W8ZD-B3NC",
    "7kqm-2x9p-h4rt-w8zd-b3nc",
    " 7KQM 2X9P\tH4RT\nW8ZD B3NC ", // espaços, tab, quebra de linha e o espaço do WhatsApp
    "7KQM2X9PH4RTW8ZDB3NC",
    "7KQM - 2X9P - H4RT - W8ZD - B3NC",
  ];
  formas.forEach((texto) => assert.equal(L.normalizarCodigo(texto), CODIGO, texto));
  assert.equal(L.normalizarCodigo("rOkI-zz9q-lMoP-4w2x-8h7t"), "R0K1ZZ9Q1M0P4W2X8H7T"); // O vira 0; I e L viram 1
  assert.equal(L.normalizarCodigo("7KQM.2X9P_H4RT"), "7KQM.2X9P_H4RT"); // só espaços e "-" saem
  assert.equal(L.normalizarCodigo(null), "");
  assert.equal(L.normalizarCodigo(undefined), "");
  assert.equal(L.normalizarCodigo(12345), "12345");
});

test("código do celular: 20 letras e números do app, sem I, L, O e U", () => {
  ["0123456789ABCDEFGHJK", "MNPQRSTVWXYZ01234567", CODIGO].forEach((texto) => assert.equal(L.codigoValido(texto), true, texto));
  const invalidos = [
    "", CODIGO.slice(0, -1), CODIGO + "A", "7KQM-2X9P-H4RT-W8ZD-B3NC", CODIGO.toLowerCase(), CODIGO + "\n",
    ...["I", "L", "O", "U", "Ç", "*"].map((letra) => letra + CODIGO.slice(1)),
    undefined, null, 12345, [CODIGO],
  ];
  invalidos.forEach((texto) => assert.equal(L.codigoValido(texto), false, String(texto)));
  assert.equal(L.codigoValido(L.normalizarCodigo("7KQM-2X9P-H4RT-W8ZD-B3NU")), false); // U não vira outra letra
});

test("código do celular: volta ao formato do app, em 5 grupos de 4", () => {
  assert.equal(L.formatarCodigo(CODIGO), "7KQM-2X9P-H4RT-W8ZD-B3NC");
  assert.equal(L.formatarCodigo(L.normalizarCodigo(" 7kqm 2x9p h4rt w8zd b3nc ")), "7KQM-2X9P-H4RT-W8ZD-B3NC");
});

test("Ativo: caixa de seleção marcada, sim, s ou x", () => {
  [true, "sim", "Sim", " SIM ", "s", "S", "x", "X", " sim "].forEach((valor) => {
    assert.equal(L.estaAtivo(valor), true, JSON.stringify(valor));
  });
  [false, "", "não", "nao", "n", "sim.", "si m", "talvez", "true", 1, 0, null, undefined].forEach((valor) => {
    assert.equal(L.estaAtivo(valor), false, JSON.stringify(valor));
  });
});

test("procura o código na aba Acessos: linha da planilha, nome, ativo e coluna do último uso", () => {
  const valores = [
    CABECALHO_ACESSOS,
    ["ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ", "Outro", "sim", ""],
    ["7KQM-2X9P-H4RT-W8ZD-B3NC", "  Técnico   de teste ", "sim", ""],
    ["", "", "", ""],
  ];
  assert.deepEqual(L.procurarAcesso(valores, CODIGO), { linha: 3, nome: "Técnico de teste", ativo: true, colunaUltimoUso: 4 });
  assert.equal(L.procurarAcesso(valores, "R0K1ZZ9Q1M0P4W2X8H7T"), null); // não está na aba
  assert.equal(L.procurarAcesso(valores, ""), null); // a linha vazia não libera um código vazio
});

test("código repetido: vale a primeira linha ativa; sem nenhuma ativa, a primeira, com ativo false", () => {
  const valores = [
    CABECALHO_ACESSOS,
    [CODIGO, "Antigo", "não", ""],
    [CODIGO, "Novo", "sim", ""],
    [CODIGO, "Outro", "sim", ""],
  ];
  assert.deepEqual(L.procurarAcesso(valores, CODIGO), { linha: 3, nome: "Novo", ativo: true, colunaUltimoUso: 4 });
  assert.deepEqual(L.procurarAcesso(valores.slice(0, 2), CODIGO), { linha: 2, nome: "Antigo", ativo: false, colunaUltimoUso: 4 });
});

test("aba Acessos: colunas pelo título, em qualquer ordem; sem Código ou sem Ativo, ninguém passa", () => {
  const valores = [["Obs", "ATIVO:", " código "], ["celular da obra", true, CODIGO]];
  assert.deepEqual(L.procurarAcesso(valores, CODIGO), { linha: 2, nome: "", ativo: true, colunaUltimoUso: 0 });
  assert.equal(L.procurarAcesso([["Código", "Nome"], [CODIGO, "Técnico"]], CODIGO), null);
  assert.equal(L.procurarAcesso([["Nome", "Ativo"], ["Técnico", "sim"]], CODIGO), null);
  assert.equal(L.procurarAcesso([[""]], CODIGO), null); // aba vazia
});

test("aba Acessos: a célula tem de ser o código inteiro, não basta conter o código", () => {
  const celulas = [
    "Código: 7KQM-2X9P-H4RT-W8ZD-B3NC",
    "7KQM-2X9P-H4RT-W8ZD-B3NC (celular do João)",
    "A7KQM2X9PH4RTW8ZDB3NC",
    "7KQM2X9PH4RTW8ZDB3NCA",
    "7KQM-2X9P-H4RT-W8ZD-B3NC\nR0K1-ZZ9Q-1M0P-4W2X-8H7T",
    "7KQM-2X9P-H4RT-W8ZD",
  ];
  celulas.forEach((celula) => {
    assert.equal(L.procurarAcesso([CABECALHO_ACESSOS, [celula, "Técnico", "sim", ""]], CODIGO), null, celula);
  });
});

test("resumo da aba Acessos: liberados, bloqueados e linhas com código fora do formato", () => {
  const valores = [
    CABECALHO_ACESSOS,
    ["7KQM-2X9P-H4RT-W8ZD-B3NC", "A", "sim", ""],
    ["R0K1-ZZ9Q-1M0P-4W2X-8H7T", "B", true, ""],
    ["ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ", "C", "não", ""],
    ["", "linha sem código", "sim", ""],
    ["7KQM-2X9P", "D", "sim", ""],
    ["  ", "", "", ""],
    ["celular do João", "E", "", ""],
  ];
  assert.deepEqual(L.resumoAcessos(valores), { liberados: 2, bloqueados: 1, invalidos: [6, 8] });
  assert.deepEqual(L.resumoAcessos([CABECALHO_ACESSOS]), { liberados: 0, bloqueados: 0, invalidos: [] });
  assert.deepEqual(L.resumoAcessos([["Nome"], ["Técnico"]]), { liberados: 0, bloqueados: 0, invalidos: [] });
});

test("aba Acessos: nome e cabeçalho", () => {
  assert.equal(L.NOME_ABA_ACESSOS, "Acessos");
  assert.deepEqual(L.CABECALHO_ACESSOS, CABECALHO_ACESSOS);
  assert.deepEqual(Object.keys(L.COLUNAS_ACESSOS), ["codigo", "nome", "ativo", "ultimo_uso"]);
});

test("resposta de celular não liberado: o app guarda o lançamento e tenta depois", () => {
  assert.deepEqual(L.respostaNaoLiberado(), {
    ok: false,
    erro: "Este celular não está liberado para enviar. Fale com o escritório.",
    temporario: true,
    liberado: false,
  });
});
