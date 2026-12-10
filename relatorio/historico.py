"""Documento e endpoint próprios para o total histórico de materiais usados.

Os totais são calculados na planilha. Este módulo só valida os materiais selecionados e apresenta
duas colunas usando as fontes, cores, logo, medidas e elementos de tabela do relatório de saldo.
"""

from __future__ import annotations

import base64
import logging
from dataclasses import dataclass
from typing import Callable

from flask import Flask, jsonify, request
from werkzeug.exceptions import RequestEntityTooLarge

from . import documento as estilo
from .pedido import (
    ErroPedido, MAXIMO_CIDADE, MAXIMO_DATA, MAXIMO_LINHAS_DE_SALDO, MAXIMO_MATERIAL,
    MAXIMO_NOME_ARQUIVO, MAXIMO_UNIDADE, _lista, _numero, _objeto, _texto,
)
from .word import Letra, linha_da_tabela, tabela

COLUNAS = [6500, 3726]  # mesma largura total do saldo, em twips
LARGURA_DO_MATERIAL = COLUNAS[0] / 20 - 12
log = logging.getLogger(__name__)


@dataclass
class LinhaHistorica:
    material: str
    unidade: str
    quantidade: float


@dataclass
class PedidoHistorico:
    nome_arquivo: str
    cidade: str
    inicio: str
    fim: str
    materiais: list[LinhaHistorica]


def ler_pedido_historico(corpo: object) -> PedidoHistorico:
    if not isinstance(corpo, dict):
        raise ErroPedido("Pedido inválido: o corpo deve ser um objeto JSON.")
    periodo = _objeto(corpo, "periodo", "periodo")
    materiais = _lista(corpo, "materiais", "materiais", MAXIMO_LINHAS_DE_SALDO)
    if not materiais:
        raise ErroPedido("Pedido inválido: escolha pelo menos um material.")
    linhas = []
    for i, item in enumerate(materiais):
        caminho = f"materiais[{i}]"
        if not isinstance(item, dict):
            raise ErroPedido(f'Pedido inválido: "{caminho}" deve ser um objeto.')
        linhas.append(LinhaHistorica(
            material=_texto(item, "material", f"{caminho}.material", MAXIMO_MATERIAL, obrigatorio=True),
            unidade=_texto(item, "unidade", f"{caminho}.unidade", MAXIMO_UNIDADE),
            quantidade=_numero(item, "quantidade", f"{caminho}.quantidade"),
        ))
    return PedidoHistorico(
        nome_arquivo=_texto(corpo, "nome_arquivo", "nome_arquivo", MAXIMO_NOME_ARQUIVO, obrigatorio=True),
        cidade=_texto(corpo, "cidade", "cidade", MAXIMO_CIDADE),
        inicio=_texto(periodo, "inicio", "periodo.inicio", MAXIMO_DATA),
        fim=_texto(periodo, "fim", "periodo.fim", MAXIMO_DATA),
        materiais=linhas,
    )


def gerar_historico(pedido: PedidoHistorico) -> bytes:
    return gerar_tabela_materiais(pedido, "Total de materiais usados", "Quantidade histórica utilizada")


def gerar_tabela_materiais(pedido: PedidoHistorico, titulo: str, coluna_quantidade: str) -> bytes:
    """Tabela de duas colunas com o mesmo layout do saldo de materiais."""
    subtitulo = estilo.subtitulo_da_capa(pedido.cidade, pedido.inicio, pedido.fim)
    arquivo = estilo._novo_arquivo(pedido.nome_arquivo, subtitulo, capa_sem_cabecalho=False)
    titulo_pagina = estilo._Titulo([titulo], estilo.TAMANHO_TITULO, titulo)
    arquivo.adicionar(estilo._alto_da_pagina(titulo_pagina, estilo.TEXTO, subtitulo, pagina_nova=False))
    letra = Letra(estilo.REGULAR, 9, estilo.SECUNDARIO)
    cabecalho = estilo._linha_de_titulos(
        [("Material", "", letra), (coluna_quantidade, "right", Letra(estilo.MEDIA, 9, estilo.TEXTO))],
        COLUNAS,
        altura=estilo.LINHA_CABECALHO_SALDO - estilo.FIM_DA_DATA,
        base=estilo.BASE_CABECALHO_SALDO - estilo.FIM_DA_DATA,
    )
    linhas = [cabecalho]
    for item in pedido.materiais:
        material, quantidade = COLUNAS
        quantas = max(1, len(estilo.quebrar_linhas(item.material, estilo.TABULAR, 11, LARGURA_DO_MATERIAL)))
        cor = estilo.NEGATIVO if item.quantidade < 0 else estilo.SECUNDARIO if item.quantidade == 0 else estilo.TEXTO
        numero = " ".join(parte for parte in (estilo.formatar_numero(item.quantidade), item.unidade) if parte)
        celulas = [
            estilo._celula_de_valor(item.material, Letra(estilo.TABULAR, 11, estilo.TEXTO), material,
                                   estilo.BASE_NA_LINHA_DO_SALDO, "", 12),
            estilo._celula_de_valor(numero, Letra(estilo.SEMINEGRITO, 11, cor), quantidade, estilo.BASE_NA_LINHA_DO_SALDO),
        ]
        linhas.append(linha_da_tabela(celulas, estilo.PASSO_SALDO + estilo.LINHA * (quantas - 1)))
    arquivo.adicionar(tabela(COLUNAS, linhas))
    arquivo.adicionar(estilo._FIM_DO_DOCUMENTO)
    return arquivo.salvar()


def registrar_historico(app: Flask, chave_confere: Callable[[str], bool]) -> None:
    @app.post("/gerar-historico")
    def gerar_historico_http():
        if not chave_confere(request.headers.get("X-Chave", "")):
            return jsonify(ok=False, erro="Acesso negado."), 403
        try:
            pedido = ler_pedido_historico(request.get_json(silent=True))
            docx = gerar_historico(pedido)
        except RequestEntityTooLarge:
            return jsonify(ok=False, erro="Pedido inválido: o corpo passa de 5 MB."), 400
        except ErroPedido as erro:
            return jsonify(ok=False, erro=str(erro)), 400
        except Exception:
            log.exception("Erro inesperado ao gerar o histórico de materiais")
            return jsonify(ok=False, erro="Não foi possível gerar o histórico. Avise quem mantém o programa."), 500
        return jsonify(ok=True, nome_arquivo=pedido.nome_arquivo, docx_base64=base64.b64encode(docx).decode("ascii"))
