"""Acesso ao Google Drive: credenciais da conta de serviço e download das fotos, em paralelo e com cache.

O cache guarda as fotos originais (como vieram do Drive). Quem chama diz como preparar cada foto
(`preparar`), porque o tamanho dela no relatório depende de quantas fotos o relatório tem.
"""

from __future__ import annotations

import json
import logging
import os
import random
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Callable

import google.auth
import requests
from google.auth.exceptions import DefaultCredentialsError, GoogleAuthError, RefreshError
from google.auth.transport.requests import AuthorizedSession, Request
from google.oauth2 import service_account

from .imagens import ErroFoto

ESCOPOS = ["https://www.googleapis.com/auth/drive.readonly"]
URL_ARQUIVO = "https://www.googleapis.com/drive/v3/files/{id}"
VARIAVEL_CREDENCIAIS = "GOOGLE_CREDENCIAIS_JSON"  # no servidor: o conteúdo do .json da conta de serviço
TENTATIVAS = 4
TAMANHO_MAXIMO_BYTES = 60 * 1024 * 1024  # acima disso provavelmente é um vídeo, não uma foto
DIAS_NO_CACHE = 90
# No Lambda, /tmp tem 512 MB. O cache fica abaixo disso; se o disco encher, a foto é usada sem cache.
LIMITE_DO_CACHE = 250 * 1024 * 1024
EXTENSAO_NO_CACHE = ".original"

Preparar = Callable[[bytes], bytes]

log = logging.getLogger(__name__)


def _inteiro_do_ambiente(nome: str, padrao: int) -> int:
    try:
        return max(1, int(os.environ.get(nome) or padrao))
    except ValueError:
        return padrao


# O Apps Script espera no máximo ~60 s: com 16 downloads ao mesmo tempo, ~500 fotos levam ~25 s.
DOWNLOADS_SIMULTANEOS = _inteiro_do_ambiente("DOWNLOADS_SIMULTANEOS", 16)


class ErroCredenciais(Exception):
    """Problema com o acesso ao Google, que impede o relatório inteiro; a mensagem vai para a planilha."""


class _FalhaNoGoogle(Exception):
    """Resposta de erro do Google depois das novas tentativas (status None = sem conexão)."""

    def __init__(self, status: int | None, motivo: str = ""):
        super().__init__(status, motivo)
        self.status = status
        self.motivo = motivo


class _GrandeDemais(Exception):
    pass


def pasta_cache_padrao() -> Path:
    """Cache das fotos no computador, fora da pasta do projeto (que pode estar sincronizada na nuvem)."""
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Caches"
    else:
        base = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache")
    return base / "relatorio_embu" / "fotos"


def pasta_cache_servidor() -> Path:
    """No Lambda só /tmp aceita escrita, e ele vale enquanto a instância vive (alguns minutos parada)."""
    return Path(tempfile.gettempdir()) / "relatorio_embu" / "fotos"


def carregar_credenciais(pasta: Path):
    """Computador (testes manuais): o primeiro .json de conta de serviço da pasta credenciais/."""
    arquivos = sorted(pasta.glob("*.json"))
    if not arquivos:
        raise ErroCredenciais(
            f'Nenhum arquivo de credenciais (.json) foi encontrado na pasta "{pasta.name}". '
            "Coloque lá o .json da conta de serviço do Google."
        )
    for caminho in arquivos:
        try:
            info = json.loads(caminho.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(info, dict) and info.get("type") == "service_account":
            try:
                return service_account.Credentials.from_service_account_info(info, scopes=ESCOPOS)
            except (ValueError, KeyError):
                continue
    raise ErroCredenciais(f'Nenhum arquivo .json da pasta "{pasta.name}" é de uma conta de serviço do Google.')


def credenciais_do_servidor():
    """Conta de serviço do servidor: o .json na variável GOOGLE_CREDENCIAIS_JSON (AWS Lambda).

    Sem a variável, usa as credenciais padrão do Google (em outra nuvem, a conta do próprio serviço).
    """
    texto = os.environ.get(VARIAVEL_CREDENCIAIS, "").strip()
    if texto:
        try:
            info = json.loads(texto)
            if info.get("type") != "service_account":
                raise ValueError("não é uma conta de serviço")
            return service_account.Credentials.from_service_account_info(info, scopes=ESCOPOS)
        except (ValueError, KeyError, AttributeError) as erro:
            raise ErroCredenciais(
                f"A configuração {VARIAVEL_CREDENCIAIS} do gerador não é o .json de uma conta de serviço do "
                "Google. Avise quem mantém o programa."
            ) from erro
    try:
        credenciais, _projeto = google.auth.default(scopes=ESCOPOS)
    except DefaultCredentialsError as erro:
        raise ErroCredenciais(
            f"O gerador não tem as credenciais do Google ({VARIAVEL_CREDENCIAIS}). Avise quem mantém o programa."
        ) from erro
    return credenciais


def baixar_fotos(
    credenciais,
    ids: list[str],
    pasta_cache: Path,
    preparar: Preparar | None = None,
    simultaneos: int | None = None,
    ao_progredir: Callable[[int, int], None] | None = None,
) -> dict[str, bytes | ErroFoto]:
    """Baixa as fotos (as que já estão no cache não são baixadas de novo) e prepara cada uma.

    Devolve, para cada ID, a foto preparada (ou a original, sem `preparar`) ou o ErroFoto com o motivo.
    A preparação roda junto com os downloads: enquanto uma foto chega, outra já está sendo reduzida.
    """
    ids = list(dict.fromkeys(ids))
    total = len(ids)
    resultado: dict[str, bytes | ErroFoto] = {}
    if not ids:
        return resultado
    try:
        pasta_cache.mkdir(parents=True, exist_ok=True)
        _limitar_cache(pasta_cache, manter=set(ids))
    except OSError:
        log.warning("Cache das fotos indisponível em %s; as fotos serão baixadas.", pasta_cache)

    if any(not _no_cache(pasta_cache, id_arquivo).exists() for id_arquivo in ids):
        _garantir_token(credenciais)
    sessoes = threading.local()

    def obter(id_arquivo: str) -> tuple[bytes | ErroFoto, bool]:
        """Foto preparada (ou o erro) e se ela veio do cache."""
        caminho = _no_cache(pasta_cache, id_arquivo)
        original = _ler_do_cache(caminho)
        do_cache = original is not None
        if original is None:
            if not hasattr(sessoes, "sessao"):
                sessoes.sessao = AuthorizedSession(credenciais)
            try:
                original = _baixar_arquivo(sessoes.sessao, id_arquivo)
            except ErroFoto as erro:
                return erro, False
            _salvar_no_cache(caminho, original)
        if preparar is None:
            return original, do_cache
        try:
            return preparar(original), do_cache
        except ErroFoto as erro:
            return erro, do_cache

    vindas_do_cache = 0
    with ThreadPoolExecutor(max_workers=simultaneos or DOWNLOADS_SIMULTANEOS) as executor:
        futuros = {executor.submit(obter, id_arquivo): id_arquivo for id_arquivo in ids}
        for futuro in as_completed(futuros):
            resultado[futuros[futuro]], do_cache = futuro.result()
            vindas_do_cache += do_cache
            if ao_progredir:
                ao_progredir(len(resultado), total)

    log.info("Fotos no cache: %d de %d.", vindas_do_cache, total)
    try:
        _limitar_cache(pasta_cache)
    except OSError:
        pass
    return resultado


def _garantir_token(credenciais) -> None:
    if credenciais.valid:
        return
    try:
        credenciais.refresh(Request())
    except RefreshError as erro:
        raise ErroCredenciais(
            "O Google recusou as credenciais do gerador (a chave da conta de serviço pode ter sido apagada). "
            "Avise quem mantém o programa."
        ) from erro
    except GoogleAuthError as erro:
        raise ErroCredenciais("Não foi possível conectar ao Google para baixar as fotos. Tente de novo.") from erro


def _baixar_arquivo(sessao: AuthorizedSession, id_arquivo: str) -> bytes:
    params = {"alt": "media", "supportsAllDrives": "true"}
    try:
        return _pedir(sessao, URL_ARQUIVO.format(id=id_arquivo), params, TAMANHO_MAXIMO_BYTES)
    except _GrandeDemais:
        raise ErroFoto("o arquivo é grande demais para ser uma foto (pode ser um vídeo)") from None
    except _FalhaNoGoogle as falha:
        if falha.status is None:
            raise ErroFoto("falha de conexão com o Google Drive ao baixar a foto") from falha
        if falha.motivo == "accessNotConfigured":
            # Vale para todas as fotos: melhor parar e avisar do que gerar um relatório sem nenhuma foto.
            raise ErroCredenciais(
                "A Google Drive API não está ativada no projeto do Google Cloud do gerador. "
                "Avise quem mantém o programa."
            ) from None
        raise ErroFoto(_mensagem_de_erro(falha.status, falha.motivo)) from None


def _pedir(sessao: AuthorizedSession, url: str, params: dict, tamanho_maximo: int | None = None) -> bytes:
    """GET com novas tentativas nas falhas passageiras (limite de requisições, Google fora do ar)."""
    for tentativa in range(1, TENTATIVAS + 1):
        try:
            with sessao.get(url, params=params, timeout=(15, 60), stream=True) as resposta:
                if resposta.status_code == 200:
                    if tamanho_maximo and int(resposta.headers.get("Content-Length") or 0) > tamanho_maximo:
                        raise _GrandeDemais()
                    return resposta.content
                motivo = _motivo_do_erro(resposta)
                temporario = resposta.status_code in (429, 500, 502, 503, 504) or motivo in (
                    "rateLimitExceeded",
                    "userRateLimitExceeded",
                )
                if not temporario or tentativa == TENTATIVAS:
                    raise _FalhaNoGoogle(resposta.status_code, motivo)
        except (requests.RequestException, GoogleAuthError) as erro:
            if tentativa == TENTATIVAS:
                raise _FalhaNoGoogle(None) from erro
        time.sleep(2**tentativa + random.random())
    raise AssertionError("inalcançável")


def _motivo_do_erro(resposta: requests.Response) -> str:
    try:
        return resposta.json()["error"]["errors"][0]["reason"]
    except (ValueError, KeyError, IndexError, TypeError):
        return ""


def _mensagem_de_erro(status: int, motivo: str) -> str:
    if status == 404:
        return "foto não encontrada no Google Drive (apagada ou sem acesso)"
    if motivo == "fileNotDownloadable":
        return "o link não aponta para uma foto"
    if status == 403:
        return "sem permissão para abrir a foto no Google Drive"
    if status == 401:
        return "o Google recusou as credenciais do gerador"
    return f"o Google Drive respondeu com erro {status} ao baixar a foto"


def _no_cache(pasta_cache: Path, id_arquivo: str) -> Path:
    return pasta_cache / f"{id_arquivo}{EXTENSAO_NO_CACHE}"


def _ler_do_cache(caminho: Path) -> bytes | None:
    try:
        dados = caminho.read_bytes()
        os.utime(caminho)  # usada agora: fica entre as últimas a sair do cache
        return dados or None
    except OSError:
        return None


def _salvar_no_cache(destino: Path, dados: bytes) -> None:
    """Grava por um arquivo temporário: um download interrompido nunca deixa foto pela metade no cache."""
    temporario = destino.with_suffix(".tmp")
    try:
        temporario.write_bytes(dados)
        temporario.replace(destino)
    except OSError:  # disco cheio ou sem permissão: segue sem cache
        try:
            temporario.unlink(missing_ok=True)
        except OSError:
            pass


def _limitar_cache(pasta_cache: Path, manter: set[str] = frozenset(), limite: int | None = None) -> None:
    """Apaga as fotos com mais de 90 dias e, se o cache passar do limite, as usadas há mais tempo.

    `manter`: IDs do relatório de agora, que só saem se não houver outro jeito.
    """
    limite = LIMITE_DO_CACHE if limite is None else limite
    antigas = time.time() - DIAS_NO_CACHE * 24 * 3600
    arquivos = []
    for arquivo in pasta_cache.iterdir():
        try:
            info = arquivo.stat()
        except OSError:
            continue
        if info.st_mtime < antigas:
            arquivo.unlink(missing_ok=True)
        else:
            arquivos.append((info.st_mtime, info.st_size, arquivo))
    total = sum(tamanho for _, tamanho, _ in arquivos)
    # Primeiro as que não são deste relatório; dentro de cada grupo, as usadas há mais tempo.
    arquivos.sort(key=lambda item: (item[2].stem in manter, item[0]))
    for _, tamanho, arquivo in arquivos:
        if total <= limite or arquivo.stem in manter:
            break
        try:
            arquivo.unlink()
            total -= tamanho
        except OSError:
            pass
