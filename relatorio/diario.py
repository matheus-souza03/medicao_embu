"""Relatório diário: apresenta os consumos somados pelo Apps Script, sem baixar fotos."""

from __future__ import annotations

import base64
from datetime import date
import logging
from typing import Callable

from flask import Flask, jsonify, request
from werkzeug.exceptions import RequestEntityTooLarge

from .historico import PedidoHistorico, gerar_tabela_materiais, ler_pedido_historico
from .pedido import ErroPedido, MAXIMO_DATA, _texto

log = logging.getLogger(__name__)


def ler_pedido_diario(corpo: object) -> PedidoHistorico:
    if not isinstance(corpo, dict):
        raise ErroPedido("Pedido inválido: o corpo deve ser um objeto JSON.")
    texto = _texto(corpo, "data", "data", MAXIMO_DATA, obrigatorio=True)
    try:
        dia = date.fromisoformat(texto)
    except ValueError:
        raise ErroPedido("Pedido inválido: informe uma data válida no formato AAAA-MM-DD.") from None
    if dia.isoformat() != texto:
        raise ErroPedido("Pedido inválido: informe uma data válida no formato AAAA-MM-DD.")
    if dia.weekday() >= 5:
        raise ErroPedido("Pedido inválido: escolha um dia de segunda a sexta-feira.")
    data_exibida = dia.strftime("%d/%m/%Y")
    pedido = ler_pedido_historico({**corpo, "periodo": {"inicio": data_exibida, "fim": data_exibida}})
    if any(item.quantidade < 0 for item in pedido.materiais):
        raise ErroPedido("Pedido inválido: o consumo de materiais não pode ser negativo.")
    pedido.materiais = [item for item in pedido.materiais if item.quantidade > 0]
    if not pedido.materiais:
        raise ErroPedido("Pedido inválido: não há materiais utilizados na data escolhida.")
    return pedido


def gerar_diario(pedido: PedidoHistorico) -> bytes:
    return gerar_tabela_materiais(pedido, "Relatório diário de materiais", "Quantidade utilizada")


def registrar_diario(app: Flask, chave_confere: Callable[[str], bool]) -> None:
    @app.post("/gerar-diario")
    def gerar_diario_http():
        if not chave_confere(request.headers.get("X-Chave", "")):
            return jsonify(ok=False, erro="Acesso negado."), 403
        try:
            pedido = ler_pedido_diario(request.get_json(silent=True))
            docx = gerar_diario(pedido)
        except RequestEntityTooLarge:
            return jsonify(ok=False, erro="Pedido inválido: o corpo passa de 5 MB."), 400
        except ErroPedido as erro:
            return jsonify(ok=False, erro=str(erro)), 400
        except Exception:
            log.exception("Erro inesperado ao gerar o relatório diário de materiais")
            return jsonify(ok=False, erro="Não foi possível gerar o relatório diário. Avise quem mantém o programa."), 500
        return jsonify(ok=True, nome_arquivo=pedido.nome_arquivo, docx_base64=base64.b64encode(docx).decode("ascii"))
