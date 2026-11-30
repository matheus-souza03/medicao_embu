"""Acesso ao Drive com uma sessão imitada: nada sai do computador."""

import json
import os
import time

import pytest

from relatorio import google_drive
from relatorio.google_drive import ErroCredenciais, baixar_fotos, carregar_credenciais
from relatorio.imagens import ErroFoto
from tests.auxiliares import foto_jpeg


class RespostaFalsa:
    def __init__(self, status: int, conteudo: bytes = b"", motivo: str = "", tamanho: int | None = None):
        self.status_code = status
        self.content = conteudo
        self.headers = {"Content-Length": str(len(conteudo) if tamanho is None else tamanho)}
        self._motivo = motivo

    def json(self):
        return {"error": {"errors": [{"reason": self._motivo}]}}

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False


class SessaoFalsa:
    def __init__(self, respostas):
        self.respostas = list(respostas)
        self.pedidos = []

    def get(self, url, **kwargs):
        self.pedidos.append((url, kwargs.get("params")))
        return self.respostas.pop(0)


@pytest.fixture
def sem_espera(monkeypatch):
    monkeypatch.setattr(google_drive.time, "sleep", lambda _: None)


@pytest.mark.parametrize(
    "resposta, mensagem",
    [
        (RespostaFalsa(404, motivo="notFound"), "foto não encontrada no Google Drive (apagada ou sem acesso)"),
        (RespostaFalsa(403, motivo="insufficientFilePermissions"), "sem permissão para abrir a foto no Google Drive"),
        (RespostaFalsa(403, motivo="fileNotDownloadable"), "o link não aponta para uma foto"),
        (RespostaFalsa(401), "o Google recusou as credenciais do gerador"),
        (RespostaFalsa(400), "o Google Drive respondeu com erro 400 ao baixar a foto"),
        (RespostaFalsa(200, b"x", tamanho=80 * 1024 * 1024), "grande demais para ser uma foto"),
    ],
)
def test_erros_de_download_viram_o_motivo(resposta, mensagem):
    with pytest.raises(ErroFoto) as erro:
        google_drive._baixar_arquivo(SessaoFalsa([resposta]), "ID_DA_FOTO_123")
    assert mensagem in str(erro.value)


def test_pede_o_arquivo_certo():
    sessao = SessaoFalsa([RespostaFalsa(200, b"foto")])
    assert google_drive._baixar_arquivo(sessao, "ID_DA_FOTO_123") == b"foto"
    assert sessao.pedidos == [
        ("https://www.googleapis.com/drive/v3/files/ID_DA_FOTO_123", {"alt": "media", "supportsAllDrives": "true"})
    ]


def test_falhas_passageiras_tentam_de_novo(sem_espera):
    sessao = SessaoFalsa(
        [RespostaFalsa(429), RespostaFalsa(403, motivo="userRateLimitExceeded"), RespostaFalsa(503), RespostaFalsa(200, b"ok")]
    )
    assert google_drive._baixar_arquivo(sessao, "id") == b"ok"


def test_desiste_depois_de_4_tentativas(sem_espera):
    sessao = SessaoFalsa([RespostaFalsa(503)] * 4)
    with pytest.raises(ErroFoto, match="erro 503"):
        google_drive._baixar_arquivo(sessao, "id")
    assert len(sessao.pedidos) == 4


def test_sem_conexao(sem_espera):
    class SessaoSemRede:
        def get(self, *_args, **_kwargs):
            raise google_drive.requests.ConnectionError("sem rede")

    with pytest.raises(ErroFoto, match="falha de conexão com o Google Drive"):
        google_drive._baixar_arquivo(SessaoSemRede(), "id")


def test_drive_api_desativada_para_o_relatorio_inteiro():
    with pytest.raises(ErroCredenciais, match="Google Drive API não está ativada"):
        google_drive._baixar_arquivo(SessaoFalsa([RespostaFalsa(403, motivo="accessNotConfigured")]), "id")


class CredenciaisFalsas:
    def __init__(self, valida=True):
        self.valid = valida
        self.renovacoes = 0

    def refresh(self, _pedido):
        self.renovacoes += 1
        raise google_drive.RefreshError("chave apagada")


@pytest.fixture
def drive_falso(monkeypatch):
    """Downloads imitados: "quebrada" não existe no Drive; as outras viram uma foto."""
    baixadas = []

    def baixar_arquivo(_sessao, id_arquivo):
        baixadas.append(id_arquivo)
        if id_arquivo == "quebrada":
            raise ErroFoto("foto não encontrada no Google Drive (apagada ou sem acesso)")
        return foto_jpeg(cor="red")

    monkeypatch.setattr(google_drive, "AuthorizedSession", lambda _credenciais: object())
    monkeypatch.setattr(google_drive, "_baixar_arquivo", baixar_arquivo)
    return baixadas


def test_baixar_fotos_usa_o_cache_dos_originais_e_prepara_cada_uma(tmp_path, drive_falso):
    (tmp_path / "no_cache.original").write_bytes(b"original do cache")
    preparadas = []

    def preparar(original):
        preparadas.append(original)
        return b"pronta:" + original[:8]

    progresso = []
    fotos = baixar_fotos(
        CredenciaisFalsas(), ["no_cache", "nova", "quebrada", "nova"], tmp_path, preparar,
        ao_progredir=lambda feitas, total: progresso.append((feitas, total)),
    )

    assert fotos["no_cache"] == b"pronta:original"
    assert fotos["nova"].startswith(b"pronta:\xff\xd8")
    assert isinstance(fotos["quebrada"], ErroFoto)
    assert sorted(drive_falso) == ["nova", "quebrada"]  # a do cache não é baixada; a repetida, uma vez só
    assert (tmp_path / "nova.original").read_bytes()[:2] == b"\xff\xd8"  # o cache guarda a original
    assert not (tmp_path / "quebrada.original").exists()
    assert len(preparadas) == 2 and progresso[-1] == (3, 3)


def test_sem_preparar_devolve_a_original(tmp_path, drive_falso):
    fotos = baixar_fotos(CredenciaisFalsas(), ["nova"], tmp_path)
    assert fotos["nova"][:2] == b"\xff\xd8"


def test_erro_ao_preparar_vira_o_motivo(tmp_path, drive_falso):
    def preparar(_original):
        raise ErroFoto("o arquivo não é uma foto válida")

    fotos = baixar_fotos(CredenciaisFalsas(), ["nova"], tmp_path, preparar)
    assert str(fotos["nova"]) == "o arquivo não é uma foto válida"
    assert (tmp_path / "nova.original").exists()  # a original fica no cache mesmo assim


def test_tudo_no_cache_nem_renova_o_acesso(tmp_path, drive_falso):
    (tmp_path / "a1234567890.original").write_bytes(b"foto")
    credenciais = CredenciaisFalsas(valida=False)
    fotos = baixar_fotos(credenciais, ["a1234567890"], tmp_path)
    assert fotos == {"a1234567890": b"foto"} and credenciais.renovacoes == 0 and drive_falso == []


def test_credenciais_recusadas_param_tudo(tmp_path, drive_falso):
    with pytest.raises(ErroCredenciais, match="O Google recusou as credenciais do gerador"):
        baixar_fotos(CredenciaisFalsas(valida=False), ["nova"], tmp_path)


def test_lista_vazia_nao_faz_nada(tmp_path):
    assert baixar_fotos(CredenciaisFalsas(valida=False), [], tmp_path / "nao_criada") == {}
    assert not (tmp_path / "nao_criada").exists()


def test_disco_cheio_nao_impede_a_foto(tmp_path, drive_falso, monkeypatch):
    def sem_espaco(self, _dados):
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(google_drive.Path, "write_bytes", sem_espaco)
    fotos = baixar_fotos(CredenciaisFalsas(), ["nova"], tmp_path)
    assert fotos["nova"][:2] == b"\xff\xd8"
    assert list(tmp_path.iterdir()) == []


def _arquivo(pasta, nome, tamanho, dias_atras):
    caminho = pasta / f"{nome}.original"
    caminho.write_bytes(b"x" * tamanho)
    momento = time.time() - dias_atras * 24 * 3600
    os.utime(caminho, (momento, momento))
    return caminho


def test_cache_apaga_as_antigas_e_as_menos_usadas(tmp_path):
    velha = _arquivo(tmp_path, "velha", 10, dias_atras=100)
    usada_ha_mais_tempo = _arquivo(tmp_path, "a", 400, dias_atras=3)
    do_relatorio = _arquivo(tmp_path, "b", 400, dias_atras=2)
    recente = _arquivo(tmp_path, "c", 400, dias_atras=1)

    google_drive._limitar_cache(tmp_path, manter={"b"}, limite=900)
    assert not velha.exists()  # mais de 90 dias
    assert not usada_ha_mais_tempo.exists()  # passou do limite: sai a usada há mais tempo
    assert do_relatorio.exists() and recente.exists()

    google_drive._limitar_cache(tmp_path, limite=500)  # depois do relatório, vale para todas
    assert not do_relatorio.exists() and recente.exists()


def test_foto_lida_do_cache_fica_entre_as_ultimas_a_sair(tmp_path):
    caminho = _arquivo(tmp_path, "lida", 10, dias_atras=30)
    google_drive._ler_do_cache(caminho)
    assert time.time() - caminho.stat().st_mtime < 60


# ---------------------------------------------------------------------------------------------------
# Credenciais


def test_credenciais_do_servidor_pela_variavel(monkeypatch):
    lidas = {}

    def da_conta(info, scopes):
        lidas.update(info=info, scopes=scopes)
        return "credenciais"

    monkeypatch.setattr(google_drive.service_account.Credentials, "from_service_account_info", da_conta)
    monkeypatch.setenv("GOOGLE_CREDENCIAIS_JSON", json.dumps({"type": "service_account", "client_email": "a@b"}))
    assert google_drive.credenciais_do_servidor() == "credenciais"
    assert lidas == {"info": {"type": "service_account", "client_email": "a@b"}, "scopes": google_drive.ESCOPOS}
    assert google_drive.ESCOPOS == ["https://www.googleapis.com/auth/drive.readonly"]  # só leitura


@pytest.mark.parametrize("valor", ["não é json", json.dumps({"type": "authorized_user"}), "[]"])
def test_credenciais_do_servidor_invalidas(monkeypatch, valor):
    monkeypatch.setenv("GOOGLE_CREDENCIAIS_JSON", valor)
    with pytest.raises(ErroCredenciais, match="GOOGLE_CREDENCIAIS_JSON do gerador não é o .json"):
        google_drive.credenciais_do_servidor()


def test_servidor_sem_credenciais(monkeypatch):
    def sem_credenciais(scopes):
        raise google_drive.DefaultCredentialsError("nada")

    monkeypatch.delenv("GOOGLE_CREDENCIAIS_JSON", raising=False)
    monkeypatch.setattr(google_drive.google.auth, "default", sem_credenciais)
    with pytest.raises(ErroCredenciais, match="não tem as credenciais do Google"):
        google_drive.credenciais_do_servidor()


def test_pasta_sem_credenciais(tmp_path):
    with pytest.raises(ErroCredenciais, match="Nenhum arquivo de credenciais"):
        carregar_credenciais(tmp_path)


def test_pasta_sem_conta_de_servico(tmp_path):
    (tmp_path / "qualquer.json").write_text(json.dumps({"installed": {"client_id": "x"}}))
    (tmp_path / "quebrado.json").write_text("{")
    with pytest.raises(ErroCredenciais, match="é de uma conta de serviço"):
        carregar_credenciais(tmp_path)


def test_pasta_com_conta_de_servico(tmp_path, monkeypatch):
    monkeypatch.setattr(
        google_drive.service_account.Credentials, "from_service_account_info", lambda info, scopes: ("conta", info["client_email"])
    )
    (tmp_path / "a.json").write_text(json.dumps({"installed": {}}))
    (tmp_path / "b.json").write_text(json.dumps({"type": "service_account", "client_email": "gerador@projeto"}))
    assert carregar_credenciais(tmp_path) == ("conta", "gerador@projeto")


def test_downloads_simultaneos_pela_variavel_de_ambiente(monkeypatch):
    monkeypatch.setenv("DOWNLOADS_SIMULTANEOS", "24")
    assert google_drive._inteiro_do_ambiente("DOWNLOADS_SIMULTANEOS", 16) == 24
    monkeypatch.setenv("DOWNLOADS_SIMULTANEOS", "muitos")
    assert google_drive._inteiro_do_ambiente("DOWNLOADS_SIMULTANEOS", 16) == 16
    monkeypatch.delenv("DOWNLOADS_SIMULTANEOS")
    assert google_drive._inteiro_do_ambiente("DOWNLOADS_SIMULTANEOS", 16) == 16


def test_padrao_de_16_downloads_ao_mesmo_tempo():
    if "DOWNLOADS_SIMULTANEOS" not in os.environ:
        assert google_drive.DOWNLOADS_SIMULTANEOS == 16
