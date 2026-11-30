import base64
import json

import pytest

from relatorio import servidor
from relatorio import google_drive
from relatorio.imagens import ErroFoto
from tests.auxiliares import abrir_docx, corpo, foto_jpeg, paginas, saldo, servico, texto_de

CHAVE = "chave-de-teste"


@pytest.fixture
def cliente_com(monkeypatch):
    monkeypatch.setenv("CHAVE_GERADOR", CHAVE)

    def criar(baixar=None):
        """baixar padrão: todas as fotos existem, menos as de ID começando com "sumiu"."""
        pedidos = {}

        def baixar_falso(ids, preparar):
            pedidos["ids"] = ids
            return {
                i: ErroFoto("foto não encontrada no Google Drive (apagada ou sem acesso)") if i.startswith("sumiu") else preparar(foto_jpeg())
                for i in ids
            }

        app = servidor.criar_app(baixar=baixar or baixar_falso)
        return app.test_client(), pedidos

    return criar


def gerar(cliente, corpo_=None, chave=CHAVE, **opcoes):
    cabecalhos = {"X-Chave": chave} if chave is not None else {}
    return cliente.post("/gerar", json=corpo() if corpo_ is None else corpo_, headers=cabecalhos, **opcoes)


def test_teste_de_vida_sem_codigo(cliente_com):
    cliente, _ = cliente_com()
    resposta = cliente.get("/")
    assert resposta.status_code == 200
    assert resposta.get_json() == {"ok": True, "servico": "relatorio-embu"}


@pytest.mark.parametrize("chave", [None, "", "errada", "chave-de-teste "])
def test_codigo_ausente_ou_errado_recebe_403_sem_detalhes(cliente_com, chave):
    cliente, pedidos = cliente_com()
    resposta = gerar(cliente, chave=chave)
    assert resposta.status_code == 403
    assert resposta.get_json() == {"ok": False, "erro": "Acesso negado."}
    assert pedidos == {}  # nem chegou a baixar fotos


def test_servidor_sem_chave_configurada_recusa_tudo(cliente_com, monkeypatch, capsys):
    cliente, _ = cliente_com()
    monkeypatch.delenv("CHAVE_GERADOR")
    assert gerar(cliente, chave="").status_code == 403
    assert gerar(cliente, chave="qualquer").status_code == 403
    assert "CHAVE_GERADOR não está configurada" in capsys.readouterr().out


def test_geracao(cliente_com, capsys):
    cliente, pedidos = cliente_com()
    servicos = [servico(linha=5, endereco="Rua A, 10 — Centro"), servico(linha=6, fotos_depois=["sumiu-0000000001"])]
    resposta = gerar(cliente, corpo(servicos, [saldo("Fita isolante", "rl", 10, 4)]))
    corpo_resposta = json.loads(resposta.get_data())

    assert resposta.status_code == 200 and resposta.mimetype == "application/json"
    assert list(corpo_resposta) == ["ok", "nome_arquivo", "docx_base64", "saldo_docx_base64", "paginas", "servicos", "ocorrencias"]
    assert corpo_resposta["ok"] is True
    assert corpo_resposta["nome_arquivo"] == "Relatório fotográfico 03-11-2026 a 22-11-2026"
    assert (corpo_resposta["paginas"], corpo_resposta["servicos"]) == (3, 2)  # capa e 2 serviços
    assert corpo_resposta["ocorrencias"] == [
        "Linha 6 (Rua Barão de Vila Franca, 60 — Centro): foto de depois não pôde ser usada: "
        "foto não encontrada no Google Drive (apagada ou sem acesso)."
    ]
    assert len(pedidos["ids"]) == 4
    relatorio = paginas(abrir_docx(base64.b64decode(corpo_resposta["docx_base64"])))
    assert len(relatorio) == 3 and "Rua A, 10 — Centro" in texto_de(relatorio[1])
    assert "Saldo" not in texto_de([elemento for pagina in relatorio for elemento in pagina])
    [saldo_] = paginas(abrir_docx(base64.b64decode(corpo_resposta["saldo_docx_base64"])))
    assert "Saldo de materiais" in texto_de(saldo_) and "Fita isolante" in texto_de(saldo_)

    log = capsys.readouterr().out
    linhas = [json.loads(linha) for linha in log.splitlines()]
    mensagens = " | ".join(linha["message"] for linha in linhas)
    assert "Pedido: 2 serviços" in mensagens and "Baixar e preparar fotos" in mensagens and "Montar documentos" in mensagens
    assert "Total:" in mensagens and CHAVE not in log


def test_resposta_vai_em_pedacos(cliente_com, monkeypatch):
    monkeypatch.setattr(servidor, "TAMANHO_DO_PEDACO", 4096)
    cliente, _ = cliente_com()
    resposta = gerar(cliente, buffered=False)
    pedacos = list(resposta.response)
    assert resposta.is_streamed and len(pedacos) > 3
    assert all(len(p) == 4096 for p in pedacos[:-1])
    assert json.loads(b"".join(pedacos))["ok"] is True


@pytest.mark.parametrize(
    "corpo_errado, mensagem",
    [
        (corpo(servicos=[servico(fotos_antes=["../../credenciais"])]), '"servicos[0].fotos_antes[0]" não é o ID'),
        (corpo(servicos=[servico()] * 601), '"servicos" tem 601 itens; o máximo é 600'),
        (corpo(nome_arquivo=""), '"nome_arquivo" está vazio'),
        ([1, 2, 3], "o corpo deve ser um objeto JSON"),
    ],
)
def test_pedido_invalido_recebe_400_com_a_mensagem(cliente_com, corpo_errado, mensagem):
    cliente, pedidos = cliente_com()
    resposta = gerar(cliente, corpo_errado)
    assert resposta.status_code == 400
    assert resposta.get_json()["ok"] is False and mensagem in resposta.get_json()["erro"]
    assert resposta.get_json()["erro"].startswith("Pedido inválido: ")
    assert pedidos == {}


def test_corpo_que_nao_e_json(cliente_com):
    cliente, _ = cliente_com()
    resposta = cliente.post("/gerar", data="isto não é json", headers={"X-Chave": CHAVE, "Content-Type": "application/json"})
    assert resposta.status_code == 400
    assert resposta.get_json() == {"ok": False, "erro": "Pedido inválido: o corpo deve ser um objeto JSON."}


def test_corpo_grande_demais(cliente_com):
    cliente, _ = cliente_com()
    enorme = json.dumps({"nome_arquivo": "x" * (6 * 1024 * 1024)})
    resposta = cliente.post("/gerar", data=enorme, headers={"X-Chave": CHAVE, "Content-Type": "application/json"})
    assert resposta.status_code == 400
    assert resposta.get_json() == {"ok": False, "erro": "Pedido inválido: o corpo passa de 5 MB."}


def test_documentos_grandes_demais_recebem_422(cliente_com, monkeypatch):
    monkeypatch.setattr(servidor, "LIMITE_DOS_ARQUIVOS", 1000)
    cliente, _ = cliente_com()
    resposta = gerar(cliente)
    assert resposta.status_code == 422
    erro = resposta.get_json()["erro"]
    assert erro.startswith("O relatório ficou grande demais (") and erro.endswith(" MB). Avise quem mantém o programa.")
    assert "," in erro  # número com vírgula: "(0,1 MB)"


def test_problema_com_o_google_recebe_422_com_a_mensagem(cliente_com):
    def baixar(_ids, _preparar):
        raise google_drive.ErroCredenciais("A Google Drive API não está ativada no projeto do Google Cloud do gerador.")

    cliente, _ = cliente_com(baixar)
    resposta = gerar(cliente)
    assert resposta.status_code == 422
    assert resposta.get_json() == {
        "ok": False,
        "erro": "A Google Drive API não está ativada no projeto do Google Cloud do gerador.",
    }


def test_erro_inesperado_nao_mostra_detalhes(cliente_com, capsys):
    def baixar_quebrado(_ids, _preparar):
        raise RuntimeError("detalhe interno")

    cliente, _ = cliente_com(baixar_quebrado)
    resposta = gerar(cliente)
    assert resposta.status_code == 500
    assert resposta.get_json() == {"ok": False, "erro": "Erro inesperado no gerador. Avise quem mantém o programa."}
    log = capsys.readouterr().out
    assert "RuntimeError: detalhe interno" in log and '"severity": "ERROR"' in log


def test_baixar_do_drive_usa_a_conta_de_servico_e_o_cache_do_servidor(monkeypatch):
    chamadas = {}
    monkeypatch.setattr(servidor, "_credenciais", None)
    monkeypatch.setattr(google_drive, "credenciais_do_servidor", lambda: "credenciais do servidor")

    def baixar_fotos(credenciais, ids, pasta, preparar):
        chamadas.update(credenciais=credenciais, ids=ids, pasta=pasta, preparar=preparar)
        return {}

    monkeypatch.setattr(google_drive, "baixar_fotos", baixar_fotos)
    servidor._baixar_do_drive(["id1"], len)
    assert chamadas == {
        "credenciais": "credenciais do servidor",
        "ids": ["id1"],
        "pasta": google_drive.pasta_cache_servidor(),
        "preparar": len,
    }
