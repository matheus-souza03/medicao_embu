"""Os dois documentos do Word (.docx) de cada relatório, igual ao design.

- O relatório fotográfico (gerar_relatorio): a capa e uma página por serviço, com o endereço, a data, as
  fotos de antes e depois e os materiais utilizados. Com mais de uma foto de um lado, a 1ª fica na página
  do serviço e as outras vão numa página a mais, logo depois ("Antes 2", "Depois 2"...).
- O saldo de materiais (gerar_saldo): um documento à parte, só com o saldo do período do relatório
  (disponibilizado, utilizado e saldo de cada material).

Medidas em pontos (A4 = 595,3 × 841,9), com y medido de cima para baixo, como no design. Os textos têm
altura de linha exata e as tabelas, linhas de altura conhecida: assim o programa sabe onde cada coisa cai
na página. Quando os materiais de um serviço não cabem, as fotos diminuem e, se nem assim couberem, a
tabela continua numa página nova com o endereço e a data no alto ("Materiais utilizados (continuação)").
"""

from __future__ import annotations

import math
import threading
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from typing import Callable

from PIL import Image, ImageDraw, ImageFont, UnidentifiedImageError

from .imagens import ErroFoto
from .pedido import LinhaDeSaldo, Material, Pedido, Servico
from .word import ArquivoWord, Letra, Pagina, celula, linha_da_tabela, paragrafo, tabela, trecho, twips

PASTA_RECURSOS = Path(__file__).resolve().parent / "recursos"
LOGO_CAPA = PASTA_RECURSOS / "logo_capa.jpg"
LOGO_SELO = PASTA_RECURSOS / "logo_selo.png"
SUFIXO_DO_SALDO = " - saldo de materiais"  # o saldo de "Relatório X" é "Relatório X - saldo de materiais.docx"

# Fontes Barlow (licença OFL, em recursos/fontes), embutidas nos documentos. O nome é o da família, como
# aparece no Word. Nas tabelas os algarismos têm todos a mesma largura (números tabulares, como no
# design): as fontes "Barlow Tnum" foram criadas por ferramentas/fontes_tabulares.py.
TITULO = "Barlow Condensed SemiBold"
REGULAR = "Barlow"
TABULAR = "Barlow Tnum"
MEDIA = "Barlow Medium"
SEMINEGRITO = "Barlow Tnum SemiBold"
ARQUIVOS_DAS_FONTES = {
    REGULAR: "Barlow-Regular.ttf",
    TABULAR: "Barlow-Regular-tnum.ttf",
    MEDIA: "Barlow-Medium.ttf",
    SEMINEGRITO: "Barlow-SemiBold-tnum.ttf",
    TITULO: "BarlowCondensed-SemiBold.ttf",
}
# Parte das letras que fica abaixo da linha de base, em fração do tamanho da letra (da própria fonte).
DESCIDA = {TITULO: 0.274, REGULAR: 0.249, TABULAR: 0.249, MEDIA: 0.249, SEMINEGRITO: 0.249}

TEXTO = "0F2522"
SECUNDARIO = "5B6763"
CAIXA_DA_FOTO = "EEF2F1"
LINHA_DO_CABECALHO = "CED4D2"
LINHA_ENTRE_LINHAS = "E5E9E8"
NEGATIVO = "A5251D"
COR_DO_ICONE = (0xA3, 0xB1, 0xAE)
ESPESSURA_DAS_LINHAS = 0.75

# Página A4. O texto começa a 105 pontos do alto (o título); o selo fica no cabeçalho, a 42 do alto, em
# todas as páginas menos na capa. Nada passa do limite de baixo (800); a margem de baixo do Word fica
# mais abaixo (823,9), uma sobra para o caso de o texto ocupar um pouco mais em outro computador.
MARGEM = 42
TOPO_DO_TEXTO = 105
LIMITE_DE_BAIXO = 800
PAGINA = Pagina(largura=595.3, altura=841.9, topo=TOPO_DO_TEXTO, direita=MARGEM, baixo=18, esquerda=MARGEM, cabecalho=42)
LARGURA_UTIL = 511.3  # 10.226 twips
LADO_DO_SELO = 37
LINHA = 14  # altura de cada linha de texto de 11 pontos
LINHA_PEQUENA = 11  # de 9 pontos

# Capa
LARGURA_LOGO_CAPA = 297
TOPO_LOGO_CAPA = 200.25
TAMANHO_TITULO_CAPA = 30
LINHA_TITULO_CAPA = 36
ESPACO_ENTRE_LETRAS_CAPA = -0.25
BASE_TITULO_CAPA = 519.5
BASE_SUBTITULO_CAPA = 549.5

# Alto das outras páginas: título (o endereço) e, embaixo, a data
TAMANHO_TITULO = 17.5
MENOR_TAMANHO_TITULO = 13
ENTRELINHA_TITULO = 20  # com a fonte de 17,5; diminui junto com a fonte
BASE_DATA = 140.25

# Página do serviço
BASE_ANTES_DEPOIS = 180
TOPO_FOTOS = 192
COLUNAS_DAS_FOTOS = [5000, 226, 5000]  # twips: foto de antes (250 pontos), espaço, foto de depois
LARGURA_FOTO = 250
ALTURA_FOTO = 334
MENOR_ALTURA_FOTO = 220
FOLGA_DA_FOTO = 1  # a foto fica 1 ponto mais baixa que a caixa: a linha dela não passa da caixa
# Página das fotos a mais: duas linhas de fotos por página, com o rótulo 12 pontos acima de cada foto.
LINHAS_DE_FOTOS_POR_PAGINA = 2
ESPACO_ENTRE_LINHAS_DE_FOTOS = 40  # do fundo de uma foto ao alto da foto de baixo
DO_FUNDO_DAS_FOTOS_AO_ROTULO = 46
LARGURA_DO_MOTIVO = 220

# Tabela "Materiais utilizados", a partir da linha de base do rótulo
COLUNAS_DOS_MATERIAIS = [8426, 1800]  # twips: material (421,3 pontos) e quantidade (90)
LARGURA_DO_NOME = 421.3
DO_ROTULO_AO_CABECALHO = 20.5
DO_ROTULO_A_LINHA_DO_CABECALHO = 29
PASSO_MATERIAIS = 27.8  # altura de cada linha; um nome que quebra soma 14 por linha a mais
BASE_NA_LINHA_DE_MATERIAL = 17.4  # da linha de cima à linha de base do texto

# Saldo de materiais. No design a tabela começava logo abaixo do título (títulos das colunas em 152);
# com o período embaixo do título, ela desce 20 pontos para manter o mesmo espaço.
BASE_CABECALHO_SALDO = 172
LINHA_CABECALHO_SALDO = 180.75
PASSO_SALDO = 29.5
BASE_NA_LINHA_DO_SALDO = 18.5
COLUNAS_DO_SALDO = [4952, 1080, 1440, 1440, 1314]  # twips: material, unid., disponibilizado, utilizado, saldo
LARGURA_MATERIAL_SALDO = 235  # o nome quebra antes da coluna "Unid." (a coluna tem 247,6)

# Ícone da câmera da foto que falta (linha de 3): corpo 60 × 44 com cantos de raio 8, lente de raio 13,
# ressalto 22 × 7.
LINHA_DO_ICONE = 3
CORPO_LARGURA, CORPO_ALTURA, CORPO_RAIO = 60, 44, 8
LENTE_RAIO = 13
RESSALTO_LARGURA, RESSALTO_ALTURA = 22, 7
LARGURA_DO_ICONE = CORPO_LARGURA + LINHA_DO_ICONE
ALTURA_DO_ICONE = RESSALTO_ALTURA + CORPO_ALTURA + LINHA_DO_ICONE
DO_ICONE_AO_AVISO = 21  # do fundo do ícone à linha de base de "Foto não disponível"
DO_AVISO_AO_MOTIVO = 15
ENTRELINHA_DO_MOTIVO = 12

MENOS = "−"  # o sinal de menos tipográfico ("−"), não o hífen
TRAVESSAO = "—"  # quantidade em branco ("—")

ObterFoto = Callable[[Servico, str, int], "bytes | ErroFoto"]  # (serviço, "antes" ou "depois", 0 = a 1ª foto)


def gerar_relatorio(pedido: Pedido, obter_foto: ObterFoto) -> tuple[bytes, int]:
    """O relatório fotográfico (.docx) e o número de páginas.

    obter_foto devolve o JPEG pronto (imagens.preparar_foto) ou o ErroFoto com o motivo da falta.
    """
    subtitulo = subtitulo_da_capa(pedido.cidade, pedido.inicio, pedido.fim)
    arquivo = _novo_arquivo(pedido.nome_arquivo, subtitulo, capa_sem_cabecalho=True)
    arquivo.adicionar(_capa(arquivo, subtitulo))
    paginas = 1
    for servico in pedido.servicos:
        xml, quantas = _paginas_do_servico(arquivo, servico, obter_foto)
        arquivo.adicionar(xml)
        paginas += quantas
    arquivo.adicionar(_FIM_DO_DOCUMENTO)
    return arquivo.salvar(), paginas


def gerar_saldo(pedido: Pedido) -> bytes:
    """O saldo de materiais do período (.docx), à parte do relatório fotográfico."""
    subtitulo = subtitulo_da_capa(pedido.cidade, pedido.inicio, pedido.fim)
    arquivo = _novo_arquivo(pedido.nome_arquivo + SUFIXO_DO_SALDO, subtitulo, capa_sem_cabecalho=False)
    titulo = _Titulo(["Saldo de materiais"], TAMANHO_TITULO, "Saldo de materiais")
    arquivo.adicionar(_alto_da_pagina(titulo, TEXTO, subtitulo, pagina_nova=False))
    arquivo.adicionar(_tabela_do_saldo(pedido.saldo))
    arquivo.adicionar(_FIM_DO_DOCUMENTO)
    return arquivo.salvar()


# ---------------------------------------------------------------------------------------------------
# Textos e números


def formatar_numero(valor: float) -> str:
    """Número como se escreve no Brasil: "4.200", "2,5", "0,75", "−3" (até 2 casas, sem zeros à direita)."""
    numero = _arredondar(valor)
    if numero == 0:
        return "0"
    inteiro, _, decimais = f"{abs(numero):.2f}".partition(".")
    texto = f"{int(inteiro):,}".replace(",", ".")
    decimais = decimais.rstrip("0")
    if decimais:
        texto += "," + decimais
    return MENOS + texto if numero < 0 else texto


def texto_da_quantidade(material: Material) -> str:
    """ "1 un", "2,5 m", "3 rl"; sem quantidade: "—"."""
    if material.quantidade is None:
        return TRAVESSAO
    return f"{formatar_numero(material.quantidade)} {material.unidade}".strip()


def subtitulo_da_capa(cidade: str, inicio: str, fim: str) -> str:
    """ "Embu-Guaçu – SP · 03/11/2026 a 22/11/2026"; com um dia só: "Embu-Guaçu – SP · 03/11/2026"."""
    periodo = f"{inicio} a {fim}" if inicio and fim and inicio != fim else inicio or fim
    return " · ".join(parte for parte in (cidade, periodo) if parte)


def _arredondar(valor: float) -> Decimal:
    # repr: o número como foi digitado (2.675 arredonda para 2,68, e não para 2,67 do binário).
    return Decimal(repr(valor)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def quebrar_linhas(texto: str, fonte: str, tamanho: float, largura: float) -> list[str]:
    """Quebra o texto em linhas que cabem na largura (entre palavras; palavra enorme é cortada), como o Word.

    Só quebra nos espaços comuns: o espaço sem quebra (U+00A0) mantém as palavras juntas.
    """
    linhas: list[str] = []
    atual = ""
    for palavra in (p for p in texto.split(" ") if p):
        candidata = f"{atual} {palavra}" if atual else palavra
        if _largura(candidata, fonte, tamanho) <= largura:
            atual = candidata
            continue
        if atual:
            linhas.append(atual)
        while _largura(palavra, fonte, tamanho) > largura and len(palavra) > 1:
            corte = len(palavra) - 1
            while corte > 1 and _largura(palavra[:corte], fonte, tamanho) > largura:
                corte -= 1
            linhas.append(palavra[:corte])
            palavra = palavra[corte:]
        atual = palavra
    if atual:
        linhas.append(atual)
    return linhas


def linhas_equilibradas(texto: str, fonte: str, tamanho: float, largura: float) -> list[str]:
    """Como quebrar_linhas, com o mesmo número de linhas, mas com as linhas de tamanhos parecidos.

    Evita sobrar uma palavra sozinha na última linha ("...apagada ou sem / acesso).").
    """
    linhas = quebrar_linhas(texto, fonte, tamanho, largura)
    if len(linhas) < 2:
        return linhas
    maior_palavra = max(_largura(palavra, fonte, tamanho) for palavra in texto.split(" ") if palavra)
    menor, maior = min(maior_palavra, largura), largura
    while maior - menor > 0.5:  # a menor largura que ainda dá o mesmo número de linhas
        meio = (menor + maior) / 2
        if len(quebrar_linhas(texto, fonte, tamanho, meio)) <= len(linhas):
            maior = meio
        else:
            menor = meio
    return quebrar_linhas(texto, fonte, tamanho, maior)


def _cortar_com_reticencias(texto: str, fonte: str, tamanho: float, largura: float) -> str:
    if _largura(texto, fonte, tamanho) <= largura:
        return texto
    while texto and _largura(texto + "…", fonte, tamanho) > largura:
        texto = texto[:-1]
    return texto.rstrip() + "…"


_TRAVA_DAS_MEDIDAS = threading.Lock()


@lru_cache(maxsize=None)
def _fonte_para_medir(fonte: str) -> ImageFont.FreeTypeFont:
    # Com 1000 pixels por letra, cada unidade da Barlow (1000 por letra) é um pixel: a largura exata.
    caminho = PASTA_RECURSOS / "fontes" / ARQUIVOS_DAS_FONTES[fonte]
    return ImageFont.truetype(str(caminho), 1000, layout_engine=ImageFont.Layout.BASIC)


@lru_cache(maxsize=None)
def _avanco(fonte: str, letra: str) -> float:
    with _TRAVA_DAS_MEDIDAS:
        return _fonte_para_medir(fonte).getlength(letra) / 1000


def _largura(texto: str, fonte: str, tamanho: float) -> float:
    """Largura do texto em pontos: a soma das larguras das letras (o Word não aproxima pares de letras)."""
    return sum(_avanco(fonte, letra) for letra in texto) * tamanho


def _base(linha: float, tamanho: float, fonte: str) -> float:
    """Do alto de uma linha de altura exata à linha de base: o Word põe o texto no fundo da linha, com a
    parte de baixo das letras (a descida da fonte) livre."""
    return linha - DESCIDA[fonte] * tamanho


def _em_twips(pontos: float) -> float:
    """O valor que o Word vai usar (ele guarda as medidas em twips, 1/20 de ponto)."""
    return twips(pontos) / 20


# ---------------------------------------------------------------------------------------------------
# Arquivo, capa e alto das páginas


def _novo_arquivo(titulo: str, assunto: str, capa_sem_cabecalho: bool) -> ArquivoWord:
    fontes = {nome: PASTA_RECURSOS / "fontes" / arquivo for nome, arquivo in ARQUIVOS_DAS_FONTES.items()}
    arquivo = ArquivoWord(titulo, assunto, PAGINA, Letra(REGULAR, 11, TEXTO), fontes)
    selo = arquivo.desenho(arquivo.imagem(_selo(), no_cabecalho=True), LADO_DO_SELO, LADO_DO_SELO, "Logo")
    arquivo.definir_cabecalho(paragrafo(selo, marca=1), capa_sem_cabecalho)
    return arquivo


_FIM_DO_DOCUMENTO = paragrafo(linha=1, marca=1)  # o Word pede um parágrafo depois da última tabela


def _capa(arquivo: ArquivoWord, subtitulo: str) -> str:
    dados, (largura_px, altura_px) = _logo_da_capa_jpeg()
    altura_logo = LARGURA_LOGO_CAPA * altura_px / largura_px
    desenho = arquivo.desenho(arquivo.imagem(dados), LARGURA_LOGO_CAPA, altura_logo, "Logo")
    logo = paragrafo(desenho, antes=TOPO_LOGO_CAPA - TOPO_DO_TEXTO, alinhar="center", marca=1)
    topo_titulo = BASE_TITULO_CAPA - _base(LINHA_TITULO_CAPA, TAMANHO_TITULO_CAPA, TITULO)
    letra_titulo = Letra(TITULO, TAMANHO_TITULO_CAPA, TEXTO, ESPACO_ENTRE_LETRAS_CAPA)
    titulo = paragrafo(
        trecho("Relatório fotográfico", letra_titulo),
        antes=topo_titulo - (TOPO_LOGO_CAPA + altura_logo),
        linha=LINHA_TITULO_CAPA,
        alinhar="center",
    )
    topo_subtitulo = BASE_SUBTITULO_CAPA - _base(LINHA, 11, REGULAR)
    linha_de_baixo = paragrafo(
        trecho(subtitulo, Letra(REGULAR, 11, SECUNDARIO)),
        antes=topo_subtitulo - (topo_titulo + LINHA_TITULO_CAPA),
        linha=LINHA,
        alinhar="center",
    )
    return logo + titulo + linha_de_baixo


@lru_cache(maxsize=1)
def _logo_da_capa_jpeg() -> tuple[bytes, tuple[int, int]]:
    """O logo da capa com o fundo branco puro.

    O fundo do logo_capa.jpg é quase branco (253 e 254, não 255) e, na página branca, aparecia um
    retângulo claro em volta do logo, que o design não tem. Feito uma vez por instância do servidor.
    """
    with Image.open(LOGO_CAPA) as original:
        imagem = original.convert("RGB")
    quase_branco = imagem.convert("L").point(lambda v: 255 if v >= 248 else 0)
    imagem.paste((255, 255, 255), mask=quase_branco)
    saida = BytesIO()
    imagem.save(saida, "JPEG", quality=95)
    return saida.getvalue(), imagem.size


@lru_cache(maxsize=1)
def _selo() -> bytes:
    return LOGO_SELO.read_bytes()


@dataclass
class _Titulo:
    """Endereço (ou outro título) com as linhas em que ele quebra e a fonte que coube."""

    linhas: list[str]
    tamanho: float
    texto: str  # o que vai no documento (o Word quebra as linhas sozinho, nos mesmos lugares)

    @property
    def entrelinha(self) -> float:
        return _em_twips(ENTRELINHA_TITULO * self.tamanho / TAMANHO_TITULO)

    @property
    def desce(self) -> float:
        """Quanto tudo abaixo do título desce por causa da 2ª linha."""
        return (len(self.linhas) - 1) * self.entrelinha


def titulo_em_linhas(texto: str) -> _Titulo:
    """Até 2 linhas; se nem assim couber, diminui a fonte até 13 e, por fim, corta com "…"."""
    tamanho = TAMANHO_TITULO
    linhas = quebrar_linhas(texto, TITULO, tamanho, LARGURA_UTIL)
    while len(linhas) > 2 and tamanho > MENOR_TAMANHO_TITULO:
        tamanho = max(MENOR_TAMANHO_TITULO, tamanho - 0.5)
        linhas = quebrar_linhas(texto, TITULO, tamanho, LARGURA_UTIL)
    if len(linhas) > 2:
        linhas = [linhas[0], _cortar_com_reticencias(" ".join(linhas[1:]), TITULO, tamanho, LARGURA_UTIL)]
        texto = " ".join(linhas)
    return _Titulo(linhas or [""], tamanho, texto)


# A data fica 4 pontos abaixo do título; o fim da linha dela é o ponto de partida do resto da página.
ANTES_DA_DATA = _em_twips(BASE_DATA - _base(LINHA, 11, REGULAR) - (TOPO_DO_TEXTO + ENTRELINHA_TITULO))
FIM_DA_DATA = TOPO_DO_TEXTO + ENTRELINHA_TITULO + ANTES_DA_DATA + LINHA


def _alto_da_pagina(titulo: _Titulo, cor: str, linha_de_baixo: str, pagina_nova: bool = True) -> str:
    """O título (endereço) e, embaixo, a data (ou o período). Com a fonte menor, o título ocupa a mesma
    altura na 1ª linha: o espaço que sobra fica embaixo dele."""
    paragrafo_titulo = paragrafo(
        trecho(titulo.texto, Letra(TITULO, titulo.tamanho, cor)),
        linha=titulo.entrelinha,
        depois=ENTRELINHA_TITULO - titulo.entrelinha,
        quebra_de_pagina=pagina_nova,
    )
    texto = trecho(linha_de_baixo, Letra(REGULAR, 11, SECUNDARIO)) if linha_de_baixo else ""
    return paragrafo_titulo + paragrafo(texto, antes=ANTES_DA_DATA, linha=LINHA)


# ---------------------------------------------------------------------------------------------------
# Página do serviço


@dataclass
class _LinhaDeMaterial:
    nome: str
    linhas: int  # em quantas linhas o nome quebra
    quantidade: str
    cor: str

    @property
    def altura(self) -> float:
        return PASSO_MATERIAIS + LINHA * (self.linhas - 1)


def _linhas_de_materiais(materiais: list[Material]) -> list[_LinhaDeMaterial]:
    if not materiais:
        return [_LinhaDeMaterial("Nenhum material informado.", 1, "", SECUNDARIO)]
    return [
        _LinhaDeMaterial(m.nome, max(1, len(quebrar_linhas(m.nome, TABULAR, 11, LARGURA_DO_NOME))), texto_da_quantidade(m), TEXTO)
        for m in materiais
    ]


def altura_das_fotos(titulo: _Titulo, linhas: list[_LinhaDeMaterial]) -> float:
    """334; se a tabela passar do limite de baixo, as fotos diminuem (até 220) para ela caber."""
    rotulo = TOPO_FOTOS + titulo.desce + ALTURA_FOTO + DO_FUNDO_DAS_FOTOS_AO_ROTULO
    excesso = rotulo + DO_ROTULO_A_LINHA_DO_CABECALHO + sum(linha.altura for linha in linhas) - LIMITE_DE_BAIXO
    if excesso <= 0:
        return ALTURA_FOTO
    return max(MENOR_ALTURA_FOTO, math.floor((ALTURA_FOTO - excesso) * 20) / 20)


def _dividir(linhas: list[_LinhaDeMaterial], rotulo: float) -> tuple[list[_LinhaDeMaterial], list[_LinhaDeMaterial]]:
    """As linhas que cabem até o limite de baixo (rotulo: a linha de base do rótulo da tabela) e as que sobram."""
    fundo = rotulo + DO_ROTULO_A_LINHA_DO_CABECALHO
    for i, linha in enumerate(linhas):
        fundo += linha.altura
        if fundo > LIMITE_DE_BAIXO + 0.01 and i > 0:
            return linhas[:i], linhas[i:]
    return linhas, []


def _paginas_do_servico(arquivo: ArquivoWord, servico: Servico, obter_foto: ObterFoto) -> tuple[str, int]:
    """O XML das páginas do serviço (a das fotos, as de continuação dos materiais e as das fotos a mais) e
    quantas páginas são."""
    titulo = titulo_em_linhas(servico.endereco or "Endereço não informado")
    cor = TEXTO if servico.endereco else SECUNDARIO
    linhas = _linhas_de_materiais(servico.materiais)
    altura = altura_das_fotos(titulo, linhas)

    nesta, restantes = _dividir(linhas, TOPO_FOTOS + titulo.desce + altura + DO_FUNDO_DAS_FOTOS_AO_ROTULO)
    principais = _FotosLadoALado(
        ("Antes", obter_foto(servico, "antes", 0), "Foto de antes"),
        ("Depois", obter_foto(servico, "depois", 0), "Foto de depois"),
    )
    partes = [
        _alto_da_pagina(titulo, cor, servico.data),
        _tabela_de_fotos(arquivo, [principais], altura),
        _tabela_de_materiais("Materiais utilizados", DO_FUNDO_DAS_FOTOS_AO_ROTULO - _base(LINHA, 11, MEDIA), nesta),
    ]
    paginas = 1
    while restantes:
        nesta, restantes = _dividir(restantes, BASE_ANTES_DEPOIS + titulo.desce)
        antes_do_rotulo = BASE_ANTES_DEPOIS - _base(LINHA, 11, MEDIA) - FIM_DA_DATA
        partes.append(_alto_da_pagina(titulo, cor, servico.data))
        partes.append(_tabela_de_materiais("Materiais utilizados (continuação)", antes_do_rotulo, nesta))
        paginas += 1

    a_mais = _fotos_a_mais(servico, obter_foto)
    for inicio in range(0, len(a_mais), LINHAS_DE_FOTOS_POR_PAGINA):
        partes.append(_alto_da_pagina(titulo, cor, servico.data))
        partes.append(_tabela_de_fotos(arquivo, a_mais[inicio : inicio + LINHAS_DE_FOTOS_POR_PAGINA], altura_das_fotos_a_mais(titulo)))
        paginas += 1
    return "".join(partes), paginas


@dataclass
class _FotosLadoALado:
    """Uma linha de fotos: (rótulo, foto, descrição) de antes e de depois. Foto None: o lado fica em branco."""

    antes: tuple[str, "bytes | ErroFoto | None", str]
    depois: tuple[str, "bytes | ErroFoto | None", str]


def _fotos_a_mais(servico: Servico, obter_foto: ObterFoto) -> list[_FotosLadoALado]:
    """Da 2ª foto em diante, lado a lado: "Antes 2" com "Depois 2", "Antes 3" com "Depois 3"..."""
    quantas = max(len(servico.fotos_antes), len(servico.fotos_depois))

    def lado(momento: str, numero: int) -> tuple[str, "bytes | ErroFoto | None", str]:
        fotos = servico.fotos_antes if momento == "antes" else servico.fotos_depois
        if numero > len(fotos):
            return "", None, ""
        return f"{momento.capitalize()} {numero}", obter_foto(servico, momento, numero - 1), f"Foto {numero} de {momento}"

    return [_FotosLadoALado(lado("antes", numero), lado("depois", numero)) for numero in range(2, quantas + 1)]


def altura_das_fotos_a_mais(titulo: _Titulo) -> float:
    """Duas linhas de fotos na página, até o limite de baixo (284 com o endereço numa linha só)."""
    livre = LIMITE_DE_BAIXO - TOPO_FOTOS - titulo.desce - ESPACO_ENTRE_LINHAS_DE_FOTOS
    return math.floor(livre / LINHAS_DE_FOTOS_POR_PAGINA * 20) / 20


def _tabela_de_fotos(arquivo: ArquivoWord, linhas: list[_FotosLadoALado], altura: float) -> str:
    """Para cada linha, os rótulos ("Antes", "Depois") e, embaixo, as duas caixas das fotos, lado a lado.
    A 1ª linha começa logo abaixo da data, como na página do serviço; as outras, 40 pontos abaixo da de cima."""
    letra = Letra(MEDIA, 11, TEXTO)
    acima_da_foto = TOPO_FOTOS - BASE_ANTES_DEPOIS  # da linha de base do rótulo ao alto da foto
    foto, espaco, _ = COLUNAS_DAS_FOTOS
    xml = []
    for i, linha in enumerate(linhas):
        altura_dos_rotulos = TOPO_FOTOS - FIM_DA_DATA if i == 0 else ESPACO_ENTRE_LINHAS_DE_FOTOS
        antes_do_rotulo = altura_dos_rotulos - acima_da_foto - _base(LINHA, 11, MEDIA)

        def rotulo(texto: str) -> str:
            return celula(paragrafo(trecho(texto, letra) if texto else "", antes=antes_do_rotulo, linha=LINHA), foto)

        def caixa(lado: tuple[str, "bytes | ErroFoto | None", str]) -> str:
            _, imagem, descricao = lado
            return celula("", foto) if imagem is None else _caixa_da_foto(arquivo, imagem, descricao, altura)

        xml.append(linha_da_tabela([rotulo(linha.antes[0]), celula("", espaco), rotulo(linha.depois[0])], altura_dos_rotulos, exata=True))
        xml.append(linha_da_tabela([caixa(linha.antes), celula("", espaco), caixa(linha.depois)], altura, exata=True))
    return tabela(COLUNAS_DAS_FOTOS, xml)


def _caixa_da_foto(arquivo: ArquivoWord, foto: bytes | ErroFoto, descricao: str, altura: float) -> str:
    """A foto inteira, sem cortar, o maior possível dentro da caixa cinza e no meio dela."""
    if isinstance(foto, bytes):
        try:
            dados, (largura_px, altura_px) = _foto_para_o_word(foto)
        except ErroFoto as erro:
            foto = erro
    if isinstance(foto, ErroFoto):
        conteudo = _foto_que_falta(arquivo, str(foto))
    else:
        escala = min(LARGURA_FOTO / largura_px, (altura - FOLGA_DA_FOTO) / altura_px)
        desenho = arquivo.desenho(arquivo.imagem(dados), largura_px * escala, altura_px * escala, descricao)
        conteudo = paragrafo(desenho, alinhar="center", marca=1)
    return celula(conteudo, COLUNAS_DAS_FOTOS[0], vertical="center", fundo=CAIXA_DA_FOTO)


def _foto_para_o_word(dados: bytes) -> tuple[bytes, tuple[int, int]]:
    """JPEG em RGB (o que imagens.preparar_foto entrega) e PNG vão como estão; outro formato vira JPEG."""
    try:
        with Image.open(BytesIO(dados)) as imagem:
            if imagem.format == "PNG" or (imagem.format == "JPEG" and imagem.mode in ("RGB", "L")):
                return dados, imagem.size
            saida = BytesIO()
            imagem.convert("RGB").save(saida, "JPEG", quality=90)
            return saida.getvalue(), imagem.size
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as erro:
        raise ErroFoto("o arquivo não é uma foto válida") from erro


def _foto_que_falta(arquivo: ArquivoWord, motivo: str) -> str:
    """Ícone de câmera, "Foto não disponível" e o motivo, no meio da caixa. No Word, a pessoa pode
    apagar isso e colar a foto no lugar."""
    motivo = motivo.strip().rstrip(".")
    motivo = (motivo[:1].upper() + motivo[1:] + ".") if motivo else ""
    motivo = motivo.replace("Google Drive", "Google\u00a0Drive")  # o nome não fica partido em duas linhas
    linhas = linhas_equilibradas(motivo, REGULAR, 9, LARGURA_DO_MOTIVO)[:3]
    icone = arquivo.desenho(arquivo.imagem(_icone_da_camera()), LARGURA_DO_ICONE, ALTURA_DO_ICONE, "Foto não disponível")
    partes = paragrafo(icone, alinhar="center", marca=1)
    partes += paragrafo(
        trecho("Foto não disponível", Letra(REGULAR, 11, NEGATIVO)),
        antes=DO_ICONE_AO_AVISO - _base(LINHA, 11, REGULAR),
        linha=LINHA,
        alinhar="center",
    )
    if linhas:
        partes += paragrafo(
            trecho("\n".join(linhas), Letra(REGULAR, 9, SECUNDARIO)),
            antes=DO_AVISO_AO_MOTIVO - _base(ENTRELINHA_DO_MOTIVO, 9, REGULAR) - (LINHA - _base(LINHA, 11, REGULAR)),
            linha=ENTRELINHA_DO_MOTIVO,
            alinhar="center",
            recuo=((LARGURA_FOTO - LARGURA_DO_MOTIVO) / 2,) * 2,
        )
    return partes


@lru_cache(maxsize=1)
def _icone_da_camera() -> bytes:
    """O ícone da câmera do design em PNG transparente (4 pixels por ponto), desenhado grande e reduzido
    para as bordas ficarem suaves."""
    escala = 16
    cor = COR_DO_ICONE + (255,)
    imagem = Image.new("RGBA", (LARGURA_DO_ICONE * escala, ALTURA_DO_ICONE * escala), COR_DO_ICONE + (0,))
    desenho = ImageDraw.Draw(imagem)
    meia = LINHA_DO_ICONE / 2

    def caixa(x0: float, y0: float, x1: float, y1: float) -> list[float]:
        # O traço do Pillow fica dentro da caixa; o do design, metade para cada lado da linha.
        return [(x0 - meia) * escala, (y0 - meia) * escala, (x1 + meia) * escala, (y1 + meia) * escala]

    meio = LARGURA_DO_ICONE / 2
    topo_do_corpo = meia + RESSALTO_ALTURA
    traco = LINHA_DO_ICONE * escala
    desenho.rounded_rectangle(
        caixa(meio - CORPO_LARGURA / 2, topo_do_corpo, meio + CORPO_LARGURA / 2, topo_do_corpo + CORPO_ALTURA),
        radius=(CORPO_RAIO + meia) * escala,
        outline=cor,
        width=traco,
    )
    centro = topo_do_corpo + CORPO_ALTURA / 2
    desenho.ellipse(caixa(meio - LENTE_RAIO, centro - LENTE_RAIO, meio + LENTE_RAIO, centro + LENTE_RAIO), outline=cor, width=traco)
    desenho.rounded_rectangle(
        caixa(meio - RESSALTO_LARGURA / 2, meia, meio + RESSALTO_LARGURA / 2, topo_do_corpo),
        radius=(2 + meia) * escala,
        outline=cor,
        width=traco,
    )
    imagem = imagem.resize((LARGURA_DO_ICONE * 4, ALTURA_DO_ICONE * 4), Image.Resampling.LANCZOS)
    saida = BytesIO()
    imagem.save(saida, "PNG", optimize=True)
    return saida.getvalue()


def _tabela_de_materiais(rotulo: str, antes: float, linhas: list[_LinhaDeMaterial]) -> str:
    """O rótulo ("Materiais utilizados") e a tabela, com o espaço `antes` acima do rótulo."""
    titulo = paragrafo(trecho(rotulo, Letra(MEDIA, 11, TEXTO)), antes=antes, linha=LINHA)
    letra = Letra(REGULAR, 9, SECUNDARIO)
    fim_do_rotulo = LINHA - _base(LINHA, 11, MEDIA)  # da linha de base do rótulo ao fim da linha dele
    cabecalho = _linha_de_titulos(
        [("Material", "", letra), ("Qtd.", "right", letra)],
        COLUNAS_DOS_MATERIAIS,
        altura=DO_ROTULO_A_LINHA_DO_CABECALHO - fim_do_rotulo,
        base=DO_ROTULO_AO_CABECALHO - fim_do_rotulo,
    )
    return titulo + tabela(COLUNAS_DOS_MATERIAIS, [cabecalho] + [_linha_de_material(linha) for linha in linhas])


def _linha_de_titulos(titulos: list[tuple[str, str, Letra]], colunas: list[int], altura: float, base: float) -> str:
    """Linha dos títulos das colunas (letra de 9), com a linha de baixo mais escura. Repete-se em cada
    página por onde a tabela passar. base: do alto da linha à linha de base dos títulos."""
    antes = base - _base(LINHA_PEQUENA, 9, REGULAR)
    celulas = [
        celula(
            paragrafo(trecho(texto, letra), antes=antes, linha=LINHA_PEQUENA, alinhar=alinhar),
            largura,
            borda_de_baixo=(LINHA_DO_CABECALHO, ESPESSURA_DAS_LINHAS),
        )
        for (texto, alinhar, letra), largura in zip(titulos, colunas)
    ]
    return linha_da_tabela(celulas, altura, exata=True, repetir=True)


def _celula_de_valor(texto: str, letra: Letra, largura: int, base: float, alinhar: str = "right", recuo_direito: float = 0) -> str:
    """Célula de uma linha da tabela, com a linha de base do texto a `base` do alto da linha."""
    return celula(
        paragrafo(
            trecho(texto, letra) if texto else "",
            antes=base - _base(LINHA, 11, letra.fonte),
            linha=LINHA,
            alinhar=alinhar,
            recuo=(0, recuo_direito),
        ),
        largura,
        borda_de_baixo=(LINHA_ENTRE_LINHAS, ESPESSURA_DAS_LINHAS),
    )


def _linha_de_material(linha: _LinhaDeMaterial) -> str:
    nome, quantidade = COLUNAS_DOS_MATERIAIS
    celulas = [
        _celula_de_valor(linha.nome, Letra(TABULAR, 11, linha.cor), nome, BASE_NA_LINHA_DE_MATERIAL, alinhar=""),
        _celula_de_valor(linha.quantidade, Letra(TABULAR, 11, TEXTO), quantidade, BASE_NA_LINHA_DE_MATERIAL),
    ]
    return linha_da_tabela(celulas, linha.altura)


# ---------------------------------------------------------------------------------------------------
# Saldo de materiais


def _tabela_do_saldo(saldo: list[LinhaDeSaldo]) -> str:
    letra = Letra(REGULAR, 9, SECUNDARIO)
    cabecalho = _linha_de_titulos(
        [
            ("Material", "", letra),
            ("Unid.", "", letra),
            ("Disponibilizado", "right", letra),
            ("Utilizado", "right", letra),
            ("Saldo", "right", Letra(MEDIA, 9, TEXTO)),
        ],
        COLUNAS_DO_SALDO,
        altura=LINHA_CABECALHO_SALDO - FIM_DA_DATA,
        base=BASE_CABECALHO_SALDO - FIM_DA_DATA,
    )
    if not saldo:
        letra = Letra(REGULAR, 11, SECUNDARIO)
        vazio = celula(
            paragrafo(trecho("Nenhum material neste relatório.", letra), antes=BASE_NA_LINHA_DO_SALDO - _base(LINHA, 11, REGULAR), linha=LINHA),
            sum(COLUNAS_DO_SALDO),
            borda_de_baixo=(LINHA_ENTRE_LINHAS, ESPESSURA_DAS_LINHAS),
            colunas=len(COLUNAS_DO_SALDO),
        )
        return tabela(COLUNAS_DO_SALDO, [cabecalho, linha_da_tabela([vazio], PASSO_SALDO)])
    return tabela(COLUNAS_DO_SALDO, [cabecalho] + [_linha_do_saldo(item) for item in saldo])


def _linha_do_saldo(item: LinhaDeSaldo) -> str:
    arredondado = _arredondar(item.saldo)
    cor = NEGATIVO if arredondado < 0 else SECUNDARIO if arredondado == 0 else TEXTO
    linhas = max(1, len(quebrar_linhas(item.material, TABULAR, 11, LARGURA_MATERIAL_SALDO)))
    material, unidade, disponibilizado, utilizado, saldo = COLUNAS_DO_SALDO
    base = BASE_NA_LINHA_DO_SALDO
    celulas = [
        _celula_de_valor(item.material, Letra(TABULAR, 11, TEXTO), material, base, "", material / 20 - LARGURA_MATERIAL_SALDO),
        _celula_de_valor(item.unidade, Letra(TABULAR, 11, SECUNDARIO), unidade, base, ""),
        _celula_de_valor(formatar_numero(item.disponibilizado), Letra(TABULAR, 11, TEXTO), disponibilizado, base),
        _celula_de_valor(formatar_numero(item.utilizado), Letra(TABULAR, 11, TEXTO), utilizado, base),
        _celula_de_valor(formatar_numero(item.saldo), Letra(SEMINEGRITO, 11, cor), saldo, base),
    ]
    return linha_da_tabela(celulas, PASSO_SALDO + LINHA * (linhas - 1))
