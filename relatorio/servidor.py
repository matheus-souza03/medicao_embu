"""Servidor do gerador no AWS Lambda, chamado pelo menu "Relatório > Gerar relatório" da planilha.

A planilha manda os serviços e o saldo já prontos. O servidor baixa as fotos do Drive como a conta de
serviço, monta os dois documentos do Word (o relatório fotográfico e o saldo de materiais) e devolve
tudo na resposta; não grava nada no Drive. Formato do pedido e da resposta e publicação:
docs/lancamento_offline/servidor_gerador.md e aws/publicar_lambda.sh.

Rodar no computador (teste): CHAVE_GERADOR=teste flask --app relatorio.servidor run --port 8080
"""

from __future__ import annotations

import base64
import hmac
import json
import logging
import os
import sys
import threading
import time

from flask import Flask, Response, jsonify, request
from werkzeug.exceptions import RequestEntityTooLarge

from . import imagens
from . import google_drive
from .imagens import ErroFoto
from .historico import registrar_historico
from .diario import registrar_diario
from .pedido import ErroPedido, ler_pedido
from .principal import BaixarFotos, Preparar, montar_relatorio

ERRO_INESPERADO = "Erro inesperado no gerador. Avise quem mantém o programa."
TAMANHO_DO_PEDACO = 1024 * 1024
# O Apps Script não recebe respostas acima de 50 MB, e o base64 aumenta os arquivos em 1/3: 36 MB viram 48 MB.
LIMITE_DOS_ARQUIVOS = 36 * imagens.MB  # o relatório e o saldo juntos
TAMANHO_MAXIMO_DO_PEDIDO = 5 * imagens.MB  # 600 serviços dão uns 600 KB

log = logging.getLogger(__name__)


class ErroGrandeDemais(Exception):
    """Os documentos passaram do que a planilha consegue receber."""


class _FormatoDoLog(logging.Formatter):
    """Uma linha JSON por mensagem, com a gravidade (INFO, ERROR) em "severity": fácil de filtrar no CloudWatch."""

    def format(self, registro: logging.LogRecord) -> str:
        mensagem = registro.getMessage()
        if registro.exc_info:
            mensagem += "\n" + self.formatException(registro.exc_info)
        return json.dumps({"severity": registro.levelname, "message": mensagem}, ensure_ascii=False)


class _SaidaPadrao(logging.Handler):
    """Escreve no stdout (o Lambda envia o stdout para o CloudWatch Logs)."""

    def emit(self, registro: logging.LogRecord) -> None:
        try:
            print(self.format(registro), file=sys.stdout, flush=True)
        except Exception:
            self.handleError(registro)


def _configurar_log() -> None:
    # No logger "relatorio": vale também para as mensagens de google_drive.py.
    raiz = logging.getLogger("relatorio")
    if raiz.handlers:
        return
    saida = _SaidaPadrao()
    saida.setFormatter(_FormatoDoLog())
    raiz.addHandler(saida)
    raiz.setLevel(logging.INFO)
    raiz.propagate = False


def criar_app(baixar: BaixarFotos | None = None) -> Flask:
    """baixar é trocado nos testes; o padrão baixa do Google Drive como a conta de serviço."""
    _configurar_log()
    baixar = baixar or _baixar_do_drive
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = TAMANHO_MAXIMO_DO_PEDIDO
    app.json.ensure_ascii = False
    app.json.sort_keys = False
    registrar_historico(app, _chave_confere)
    registrar_diario(app, _chave_confere)

    @app.get("/")
    def vida():
        return jsonify(ok=True, servico="relatorio-embu")

    @app.post("/gerar")
    def gerar():
        if not _chave_confere(request.headers.get("X-Chave", "")):
            log.warning("Pedido recusado: código secreto ausente ou errado.")
            return jsonify(ok=False, erro="Acesso negado."), 403
        try:
            resposta = _gerar(request.get_json(silent=True), baixar)
        except RequestEntityTooLarge:
            log.info("Pedido recusado: corpo grande demais.")
            return jsonify(ok=False, erro="Pedido inválido: o corpo passa de 5 MB."), 400
        except ErroPedido as erro:
            log.info("Pedido recusado: %s", erro)
            return jsonify(ok=False, erro=str(erro)), 400
        except (google_drive.ErroCredenciais, ErroGrandeDemais) as erro:
            log.warning("Geração recusada: %s", erro)
            return jsonify(ok=False, erro=str(erro)), 422
        except Exception:
            log.exception("Erro inesperado na geração")
            return jsonify(ok=False, erro=ERRO_INESPERADO), 500
        # Em pedaços: a URL do Lambda usa o modo de streaming, que aceita respostas acima de 6 MB.
        corpo = json.dumps(resposta, ensure_ascii=False).encode("utf-8")
        pedacos = (corpo[i : i + TAMANHO_DO_PEDACO] for i in range(0, len(corpo), TAMANHO_DO_PEDACO))
        return Response(pedacos, mimetype="application/json")

    return app


def _chave_confere(recebida: str) -> bool:
    chave = os.environ.get("CHAVE_GERADOR", "")
    if not chave:
        log.error("CHAVE_GERADOR não está configurada no servidor: todos os pedidos são recusados.")
        return False
    return hmac.compare_digest(recebida.encode("utf-8"), chave.encode("utf-8"))


def _gerar(corpo: object, baixar: BaixarFotos) -> dict:
    pedido = ler_pedido(corpo)
    log.info(
        'Pedido: %d serviços, %d materiais no saldo, "%s".', len(pedido.servicos), len(pedido.saldo), pedido.nome_arquivo
    )
    inicio = time.monotonic()
    tempos = {"documentos": inicio}

    def baixar_medindo(ids: list[str], preparar: Preparar) -> dict[str, bytes | ErroFoto]:
        fotos = baixar(ids, preparar)
        erros = sum(isinstance(foto, ErroFoto) for foto in fotos.values())
        tamanho = sum(len(foto) for foto in fotos.values() if isinstance(foto, bytes))
        log.info(
            "Baixar e preparar fotos: %.1f s (%d fotos, %d com erro, %.1f MB no relatório)",
            time.monotonic() - inicio,
            len(ids),
            erros,
            tamanho / imagens.MB,
        )
        tempos["documentos"] = time.monotonic()
        return fotos

    resultado = montar_relatorio(pedido, baixar_medindo)
    tamanho = len(resultado.docx) + len(resultado.saldo)
    megas = tamanho / imagens.MB
    log.info(
        "Montar documentos: %.1f s (%d páginas, %.1f MB, %d ocorrências). Total: %.1f s",
        time.monotonic() - tempos["documentos"],
        resultado.paginas,
        megas,
        len(resultado.ocorrencias),
        time.monotonic() - inicio,
    )
    if tamanho > LIMITE_DOS_ARQUIVOS:
        texto = f"{megas:.1f}".replace(".", ",")
        raise ErroGrandeDemais(f"O relatório ficou grande demais ({texto} MB). Avise quem mantém o programa.")
    return {
        "ok": True,
        "nome_arquivo": pedido.nome_arquivo,
        "docx_base64": base64.b64encode(resultado.docx).decode("ascii"),
        "saldo_docx_base64": base64.b64encode(resultado.saldo).decode("ascii"),
        "paginas": resultado.paginas,
        "servicos": len(pedido.servicos),
        "ocorrencias": resultado.ocorrencias,
    }


# Credenciais da conta de serviço, lidas uma vez por instância.
_credenciais = None
_trava_credenciais = threading.Lock()


def _credenciais_do_servidor():
    global _credenciais
    with _trava_credenciais:
        if _credenciais is None:
            _credenciais = google_drive.credenciais_do_servidor()
        return _credenciais


def _baixar_do_drive(ids: list[str], preparar: Preparar) -> dict[str, bytes | ErroFoto]:
    return google_drive.baixar_fotos(_credenciais_do_servidor(), ids, google_drive.pasta_cache_servidor(), preparar)


app = criar_app()
