"""Leitura e conferência do pedido que a planilha manda ao gerador (POST /gerar).

O formato está em docs/lancamento_offline/servidor_gerador.md ("O pedido"). O que estiver fora dele vira
ErroPedido, com uma mensagem que começa com "Pedido inválido:" e aparece na janela da planilha.
"""

from __future__ import annotations

import math
import re
import unicodedata
from dataclasses import dataclass

MAXIMO_SERVICOS = 600
MAXIMO_MATERIAIS_POR_SERVICO = 100
MAXIMO_FOTOS_POR_LADO = 10  # o app manda até 3 de antes e 3 de depois; a folga não recusa um relatório à toa
MAXIMO_LINHAS_DE_SALDO = 500
MAIOR_NUMERO = 1_000_000_000  # nenhuma quantidade de material chega perto disso
RE_ID_DO_DRIVE = re.compile(r"[A-Za-z0-9_-]{10,200}")

# Tamanho máximo de cada texto, em letras. Folgado: só barra pedidos claramente errados.
MAXIMO_NOME_ARQUIVO = 200
MAXIMO_CIDADE = 100
MAXIMO_DATA = 40
MAXIMO_ENDERECO = 500
MAXIMO_MATERIAL = 300
MAXIMO_UNIDADE = 20


class ErroPedido(Exception):
    """Pedido fora do formato combinado; a mensagem vai para a janela da planilha."""


@dataclass
class Material:
    nome: str
    quantidade: float | None  # None: o técnico escolheu o tipo e não digitou a quantidade (o relatório mostra "—")
    unidade: str


@dataclass
class Servico:
    linha: int  # linha na aba "Lançamentos" (só para as ocorrências)
    endereco: str
    data: str
    fotos_antes: list[str]  # IDs dos arquivos no Google Drive, na ordem (a 1ª é a principal); vazia = sem foto
    fotos_depois: list[str]
    materiais: list[Material]


@dataclass
class LinhaDeSaldo:
    material: str
    unidade: str
    disponibilizado: float
    utilizado: float
    saldo: float


@dataclass
class Pedido:
    nome_arquivo: str
    cidade: str
    inicio: str  # "dd/mm/aaaa"
    fim: str
    servicos: list[Servico]
    saldo: list[LinhaDeSaldo]


def ler_pedido(corpo: object) -> Pedido:
    """Confere o corpo JSON (já convertido em dict) e devolve o pedido com os textos limpos."""
    if not isinstance(corpo, dict):
        raise ErroPedido("Pedido inválido: o corpo deve ser um objeto JSON.")
    periodo = _objeto(corpo, "periodo", "periodo")
    servicos = _lista(corpo, "servicos", "servicos", MAXIMO_SERVICOS)
    saldo = _lista(corpo, "saldo", "saldo", MAXIMO_LINHAS_DE_SALDO)
    return Pedido(
        nome_arquivo=_texto(corpo, "nome_arquivo", "nome_arquivo", MAXIMO_NOME_ARQUIVO, obrigatorio=True),
        cidade=_texto(corpo, "cidade", "cidade", MAXIMO_CIDADE),
        inicio=_texto(periodo, "inicio", "periodo.inicio", MAXIMO_DATA),
        fim=_texto(periodo, "fim", "periodo.fim", MAXIMO_DATA),
        servicos=[_servico(item, f"servicos[{i}]") for i, item in enumerate(servicos)],
        saldo=[_linha_de_saldo(item, f"saldo[{i}]") for i, item in enumerate(saldo)],
    )


def limpar_texto(texto: str) -> str:
    """Tira quebras de linha, tabulações e caracteres invisíveis; junta os espaços.

    NFC junta letra e acento num caractere só ("é"), que é como as fontes desenham e o Word mede o texto.
    """
    texto = unicodedata.normalize("NFC", texto)
    texto = "".join(" " if letra.isspace() else letra for letra in texto)
    texto = "".join(letra for letra in texto if unicodedata.category(letra) not in ("Cc", "Cf"))
    return " ".join(texto.split())


def _servico(item: object, caminho: str) -> Servico:
    if not isinstance(item, dict):
        raise ErroPedido(f'Pedido inválido: "{caminho}" deve ser um objeto.')
    linha = item.get("linha")
    if isinstance(linha, bool) or not isinstance(linha, int) or not 1 <= linha <= 10_000_000:
        raise ErroPedido(f'Pedido inválido: "{caminho}.linha" deve ser um número inteiro a partir de 1.')
    materiais = _lista(item, "materiais", f"{caminho}.materiais", MAXIMO_MATERIAIS_POR_SERVICO)
    return Servico(
        linha=linha,
        endereco=_texto(item, "endereco", f"{caminho}.endereco", MAXIMO_ENDERECO),
        data=_texto(item, "data", f"{caminho}.data", MAXIMO_DATA),
        fotos_antes=_fotos(item, "antes", caminho),
        fotos_depois=_fotos(item, "depois", caminho),
        materiais=[_material(m, f"{caminho}.materiais[{i}]") for i, m in enumerate(materiais)],
    )


def _material(item: object, caminho: str) -> Material:
    if not isinstance(item, dict):
        raise ErroPedido(f'Pedido inválido: "{caminho}" deve ser um objeto.')
    return Material(
        nome=_texto(item, "nome", f"{caminho}.nome", MAXIMO_MATERIAL, obrigatorio=True),
        quantidade=_numero(item, "quantidade", f"{caminho}.quantidade", aceita_nulo=True),
        unidade=_texto(item, "unidade", f"{caminho}.unidade", MAXIMO_UNIDADE),
    )


def _linha_de_saldo(item: object, caminho: str) -> LinhaDeSaldo:
    if not isinstance(item, dict):
        raise ErroPedido(f'Pedido inválido: "{caminho}" deve ser um objeto.')
    return LinhaDeSaldo(
        material=_texto(item, "material", f"{caminho}.material", MAXIMO_MATERIAL, obrigatorio=True),
        unidade=_texto(item, "unidade", f"{caminho}.unidade", MAXIMO_UNIDADE),
        disponibilizado=_numero(item, "disponibilizado", f"{caminho}.disponibilizado"),
        utilizado=_numero(item, "utilizado", f"{caminho}.utilizado"),
        saldo=_numero(item, "saldo", f"{caminho}.saldo"),
    )


def _objeto(origem: dict, chave: str, caminho: str) -> dict:
    valor = origem.get(chave)
    if not isinstance(valor, dict):
        raise ErroPedido(f'Pedido inválido: "{caminho}" deve ser um objeto.')
    return valor


def _lista(origem: dict, chave: str, caminho: str, maximo: int) -> list:
    valor = origem.get(chave)
    if not isinstance(valor, list):
        raise ErroPedido(f'Pedido inválido: "{caminho}" deve ser uma lista.')
    if len(valor) > maximo:
        raise ErroPedido(f'Pedido inválido: "{caminho}" tem {len(valor)} itens; o máximo é {maximo}.')
    return valor


def _texto(origem: dict, chave: str, caminho: str, maximo: int, obrigatorio: bool = False) -> str:
    valor = origem.get(chave)
    if not isinstance(valor, str):
        raise ErroPedido(f'Pedido inválido: "{caminho}" deve ser um texto.')
    if len(valor) > maximo:
        raise ErroPedido(f'Pedido inválido: "{caminho}" passa de {maximo} letras.')
    texto = limpar_texto(valor)
    if obrigatorio and not texto:
        raise ErroPedido(f'Pedido inválido: "{caminho}" está vazio.')
    return texto


def _fotos(item: dict, lado: str, caminho: str) -> list[str]:
    """Os IDs das fotos de um lado: a lista "fotos_antes" ou, no pedido de antes de 24/11/2026, o texto
    "foto_antes" (uma foto só; "" = sem foto). IDs vazios ficam de fora."""
    antigo = f"foto_{lado}"
    if antigo in item and f"fotos_{lado}" not in item:
        ids = [_id_da_foto(item[antigo], f"{caminho}.{antigo}")]
    else:
        chave = f"fotos_{lado}"
        lista = _lista(item, chave, f"{caminho}.{chave}", MAXIMO_FOTOS_POR_LADO)
        ids = [_id_da_foto(valor, f"{caminho}.{chave}[{i}]") for i, valor in enumerate(lista)]
    return [id_ for id_ in ids if id_]


def _id_da_foto(valor: object, caminho: str) -> str:
    # O ID vira nome de arquivo no cache: só letras, números, "_" e "-" (nada de "../").
    if not isinstance(valor, str) or (valor and not RE_ID_DO_DRIVE.fullmatch(valor)):
        raise ErroPedido(f'Pedido inválido: "{caminho}" não é o ID de um arquivo do Google Drive.')
    return valor


def _numero(origem: dict, chave: str, caminho: str, aceita_nulo: bool = False) -> float | None:
    valor = origem.get(chave)
    if valor is None and aceita_nulo and chave in origem:
        return None
    # bool é um tipo de int no Python: true não pode valer 1. NaN e Infinity passam no JSON do Python.
    if (
        isinstance(valor, bool)
        or not isinstance(valor, (int, float))
        or not math.isfinite(valor)
        or abs(valor) > MAIOR_NUMERO
    ):
        nulo = " ou null" if aceita_nulo else ""
        raise ErroPedido(f'Pedido inválido: "{caminho}" deve ser um número{nulo}.')
    return valor
