"""Montagem do relatório: baixa e prepara as fotos e gera os dois documentos do Word (.docx).

montar_relatorio() não escreve na tela nem grava arquivos; é usada pelo servidor (servidor.py).

Teste manual no computador, com o Google de verdade (a conta de serviço da pasta credenciais/):

    python -m relatorio.principal pedido.json saida/relatorio.docx
    python -m relatorio.principal pedido.json saida/relatorio.docx --sem-fotos   (sem acessar o Google)

Grava o relatório fotográfico e, ao lado, o saldo de materiais ("relatorio - saldo de materiais.docx").
pedido.json é o corpo que a planilha manda ao gerador (docs/lancamento_offline/servidor_gerador.md).
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import traceback
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from typing import Callable

from . import imagens
from . import google_drive
from .imagens import ErroFoto
from .documento import SUFIXO_DO_SALDO, gerar_relatorio, gerar_saldo
from .pedido import ErroPedido, Pedido, Servico, ler_pedido

RAIZ = Path(__file__).resolve().parent.parent
MOMENTOS = ("antes", "depois")

Preparar = Callable[[bytes], bytes]
# Recebe os IDs do Drive (sem repetir) e a função que prepara cada foto; devolve foto pronta ou ErroFoto.
BaixarFotos = Callable[[list[str], Preparar], "dict[str, bytes | ErroFoto]"]


@dataclass
class Resultado:
    """Os dois documentos montados, ainda sem gravar em arquivo."""

    docx: bytes  # o relatório fotográfico
    saldo: bytes  # o saldo de materiais do período, à parte
    paginas: int  # do relatório fotográfico
    ocorrencias: list[str]


def montar_relatorio(pedido: Pedido, baixar: BaixarFotos | None) -> Resultado:
    """Baixa as fotos, monta os dois documentos e lista as ocorrências (fotos que não puderam ser usadas).

    baixar = None: não baixa nada e todas as fotos saem como "Foto não disponível" (teste do visual).
    """
    ids = ids_das_fotos(pedido)
    # O tamanho de cada foto no documento depende de quantas fotos (diferentes) o relatório tem.
    preparar = partial(imagens.preparar_foto, orcamento=imagens.orcamento_por_foto(len(ids)))
    fotos = baixar(ids, preparar) if baixar is not None and ids else {}

    def obter_foto(servico: Servico, momento: str, indice: int) -> bytes | ErroFoto:
        ids = fotos_do_servico(servico, momento)
        if indice >= len(ids):  # só a 1ª, quando o lado não tem nenhuma foto
            return ErroFoto("a planilha não tem o link desta foto")
        if baixar is None:
            return ErroFoto("as fotos não foram baixadas (teste sem fotos)")
        foto = fotos.get(ids[indice])
        return foto if foto is not None else ErroFoto("a foto não foi baixada")

    docx, paginas = gerar_relatorio(pedido, obter_foto)
    saldo = gerar_saldo(pedido)
    ocorrencias = []
    for servico in pedido.servicos:
        for momento in MOMENTOS:
            total = len(fotos_do_servico(servico, momento))
            for indice in range(max(1, total)):
                foto = obter_foto(servico, momento, indice)
                if isinstance(foto, ErroFoto):
                    nome = nome_da_foto(momento, indice + 1, total)
                    ocorrencias.append(f"{_onde(servico)}: {nome} não pôde ser usada: {foto}.")
    return Resultado(docx=docx, saldo=saldo, paginas=paginas, ocorrencias=ocorrencias)


def caminho_do_saldo(destino: Path) -> Path:
    """O saldo fica ao lado do relatório: "saida/relatorio.docx" -> "saida/relatorio - saldo de materiais.docx"."""
    return destino.with_name(destino.stem + SUFIXO_DO_SALDO + ".docx")


def fotos_do_servico(servico: Servico, momento: str) -> list[str]:
    return servico.fotos_antes if momento == "antes" else servico.fotos_depois


def nome_da_foto(momento: str, numero: int, total: int) -> str:
    """ "foto de antes"; com mais de uma foto do lado, "2ª foto de antes" (como nas ocorrências da planilha)."""
    return f"{numero}ª foto de {momento}" if total > 1 else f"foto de {momento}"


def ids_das_fotos(pedido: Pedido) -> list[str]:
    """IDs das fotos do relatório, na ordem, sem repetir."""
    ids = (id_arquivo for s in pedido.servicos for id_arquivo in s.fotos_antes + s.fotos_depois)
    return list(dict.fromkeys(ids))


def _onde(servico: Servico) -> str:
    """ "Linha 7 (Rua A, 10 — Centro)", como nas ocorrências que a planilha monta."""
    return f"Linha {servico.linha} ({servico.endereco})" if servico.endereco else f"Linha {servico.linha}"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Gera o relatório fotográfico e o saldo (.docx) a partir de um pedido em JSON.")
    parser.add_argument("pedido", type=Path, help="arquivo .json com o corpo do pedido (como a planilha manda)")
    parser.add_argument("saida", type=Path, nargs="?", default=RAIZ / "saida" / "relatorio.docx", help=".docx a gravar")
    parser.add_argument("--sem-fotos", action="store_true", help="não acessa o Google; as fotos saem como não disponíveis")
    argumentos = parser.parse_args(argv)
    try:
        pedido = ler_pedido(json.loads(argumentos.pedido.read_text(encoding="utf-8")))
        baixar = None if argumentos.sem_fotos else _baixar_no_computador
        inicio = time.monotonic()
        resultado = montar_relatorio(pedido, baixar)
    except (OSError, ValueError, ErroPedido, google_drive.ErroCredenciais) as erro:
        print(f"\nERRO: {erro}")
        return 1
    except KeyboardInterrupt:
        print("\nCancelado.")
        return 130
    except Exception:
        traceback.print_exc()
        print("\nERRO inesperado. Envie a mensagem acima para quem mantém o programa.")
        return 1

    argumentos.saida.parent.mkdir(parents=True, exist_ok=True)
    argumentos.saida.write_bytes(resultado.docx)
    caminho_do_saldo(argumentos.saida).write_bytes(resultado.saldo)
    tamanho = len(resultado.docx) / imagens.MB
    print(f"\nRelatório salvo em {argumentos.saida} ({resultado.paginas} páginas, {tamanho:.1f} MB, {time.monotonic() - inicio:.1f} s).")
    print(f"Saldo de materiais salvo em {caminho_do_saldo(argumentos.saida)}.")
    for ocorrencia in resultado.ocorrencias:
        print(f"  - {ocorrencia}")
    return 0


def _baixar_no_computador(ids: list[str], preparar: Preparar) -> dict[str, bytes | ErroFoto]:
    credenciais = google_drive.carregar_credenciais(RAIZ / "credenciais")
    fotos = google_drive.baixar_fotos(
        credenciais, ids, google_drive.pasta_cache_padrao(), preparar, ao_progredir=_mostrar_progresso
    )
    print()
    return fotos


def _mostrar_progresso(feitas: int, total: int) -> None:
    print(f"\rBaixando fotos do Google Drive... {feitas}/{total}", end="", flush=True)


if __name__ == "__main__":
    sys.exit(main())
