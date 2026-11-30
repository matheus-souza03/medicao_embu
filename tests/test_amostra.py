from relatorio import amostra
from relatorio.pedido import ler_pedido
from tests.auxiliares import abrir_docx, paginas, texto_de


def test_amostra_tem_um_caso_de_cada(tmp_path, capsys):
    destino = tmp_path / "amostra.docx"
    assert amostra.main([str(destino), "--lado", "400"]) == 0
    grupos = paginas(abrir_docx(destino.read_bytes()))
    texto = texto_de([elemento for grupo in grupos for elemento in grupo])
    assert len(grupos) == 1 + 7 + 1 + 2  # capa, 7 serviços, 1 continuação e 2 páginas de fotos a mais
    for esperado in ("Foto não disponível", "Materiais utilizados (continuação)", "Nenhum material informado.", "30,75 m", "—", "Depois 3"):
        assert esperado in texto
    [saldo] = paginas(abrir_docx((tmp_path / "amostra - saldo de materiais.docx").read_bytes()))
    assert "−2" in texto_de(saldo) and "4.169,25" in texto_de(saldo)
    assert "Relatório salvo em" in capsys.readouterr().out


def test_pedido_grande_e_valido():
    corpo = amostra.pedido_grande(30)
    pedido = ler_pedido(corpo)
    assert len(pedido.servicos) == 30 and pedido.inicio == "03/11/2026"
    fotos = amostra.fotos_falsas(corpo, 200)
    assert len(fotos) == 60 and len(set(fotos.values())) == 60  # todas diferentes, como fotos de verdade
