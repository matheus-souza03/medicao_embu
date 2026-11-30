import json

from relatorio import principal
from relatorio.imagens import ErroFoto
from relatorio import imagens
from relatorio.pedido import ler_pedido
from relatorio.principal import ids_das_fotos, montar_relatorio
from tests.auxiliares import abrir_docx, corpo, foto_jpeg, paginas, servico, texto_de


def test_ids_sem_repetir_e_sem_vazios():
    a = servico(linha=2)
    b = servico(linha=3, fotos_antes=a["fotos_depois"] + ["outra-foto-de-antes"], fotos_depois=[])
    assert ids_das_fotos(ler_pedido(corpo([a, b]))) == a["fotos_antes"] + a["fotos_depois"] + ["outra-foto-de-antes"]


def test_monta_com_as_fotos_preparadas_e_lista_as_ocorrencias():
    a = servico(linha=7, endereco="Rua A, 10 — Centro")
    b = servico(linha=9, endereco="", fotos_depois=[])
    pedido = ler_pedido(corpo([a, b]))
    pedidos = {}

    def baixar(ids, preparar):
        pedidos.update(ids=ids, orcamento=preparar.keywords["orcamento"])
        fotos = {i: preparar(foto_jpeg(1600, 1200)) for i in ids}
        fotos[a["fotos_depois"][0]] = ErroFoto("foto não encontrada no Google Drive (apagada ou sem acesso)")
        del fotos[b["fotos_antes"][0]]  # como se o download tivesse sumido com ela
        return fotos

    resultado = montar_relatorio(pedido, baixar)

    assert pedidos["ids"] == a["fotos_antes"] + a["fotos_depois"] + b["fotos_antes"]
    assert pedidos["orcamento"] == imagens.orcamento_por_foto(3)
    assert resultado.paginas == 1 + 2  # capa e 2 serviços (o saldo vai em outro documento)
    assert len(paginas(abrir_docx(resultado.docx))) == 3
    assert "Saldo de materiais" in texto_de(paginas(abrir_docx(resultado.saldo))[0])
    assert resultado.ocorrencias == [
        "Linha 7 (Rua A, 10 — Centro): foto de depois não pôde ser usada: "
        "foto não encontrada no Google Drive (apagada ou sem acesso).",
        "Linha 9: foto de antes não pôde ser usada: a foto não foi baixada.",
        "Linha 9: foto de depois não pôde ser usada: a planilha não tem o link desta foto.",
    ]


def test_com_mais_de_uma_foto_do_lado_a_ocorrencia_diz_qual():
    a = servico(linha=4, endereco="Rua A, 10 — Centro", fotos_antes=["antes-1-xxxxxx", "antes-2-xxxxxx", "antes-3-xxxxxx"])

    def baixar(ids, preparar):
        fotos = {i: preparar(foto_jpeg(400, 300)) for i in ids}
        fotos["antes-2-xxxxxx"] = ErroFoto("foto não encontrada no Google Drive (apagada ou sem acesso)")
        return fotos

    resultado = montar_relatorio(ler_pedido(corpo([a])), baixar)
    assert resultado.paginas == 1 + 1 + 1  # capa, o serviço e a página das fotos a mais
    assert resultado.ocorrencias == [
        "Linha 4 (Rua A, 10 — Centro): 2ª foto de antes não pôde ser usada: "
        "foto não encontrada no Google Drive (apagada ou sem acesso)."
    ]


def test_orcamento_depende_de_quantas_fotos_o_relatorio_tem():
    servicos = [servico(linha=n) for n in range(2, 252)]  # 250 serviços = 500 fotos
    orcamentos = []

    def baixar(ids, preparar):
        orcamentos.append(preparar.keywords["orcamento"])
        return {}

    montar_relatorio(ler_pedido(corpo(servicos)), baixar)
    assert orcamentos == [imagens.orcamento_por_foto(500)]  # 16 MB divididos pelas 500 fotos


def test_sem_baixar_as_fotos_saem_como_nao_disponiveis():
    resultado = montar_relatorio(ler_pedido(corpo([servico(linha=4, endereco="Rua B, s/n")])), None)
    assert resultado.paginas == 2
    assert resultado.ocorrencias == [
        "Linha 4 (Rua B, s/n): foto de antes não pôde ser usada: as fotos não foram baixadas (teste sem fotos).",
        "Linha 4 (Rua B, s/n): foto de depois não pôde ser usada: as fotos não foram baixadas (teste sem fotos).",
    ]
    assert "Foto não disponível" in texto_de(paginas(abrir_docx(resultado.docx))[1])


def test_sem_fotos_no_pedido_nem_chama_o_download():
    def baixar(_ids, _preparar):
        raise AssertionError("não devia baixar nada")

    resultado = montar_relatorio(ler_pedido(corpo([servico(fotos_antes=[], fotos_depois=[])])), baixar)
    assert len(resultado.ocorrencias) == 2


def test_linha_de_comando_sem_fotos(tmp_path, capsys):
    arquivo = tmp_path / "pedido.json"
    arquivo.write_text(json.dumps(corpo([servico()])), encoding="utf-8")
    destino = tmp_path / "saida" / "relatorio.docx"
    assert principal.main([str(arquivo), str(destino), "--sem-fotos"]) == 0
    assert len(paginas(abrir_docx(destino.read_bytes()))) == 2
    saldo = tmp_path / "saida" / "relatorio - saldo de materiais.docx"
    assert "Saldo de materiais" in texto_de(paginas(abrir_docx(saldo.read_bytes()))[0])
    saida = capsys.readouterr().out
    assert "2 páginas" in saida and "Saldo de materiais salvo em" in saida


def test_linha_de_comando_com_pedido_errado(tmp_path, capsys):
    arquivo = tmp_path / "pedido.json"
    arquivo.write_text(json.dumps(corpo(nome_arquivo="")), encoding="utf-8")
    assert principal.main([str(arquivo), str(tmp_path / "x.docx"), "--sem-fotos"]) == 1
    assert 'ERRO: Pedido inválido: "nome_arquivo" está vazio.' in capsys.readouterr().out
