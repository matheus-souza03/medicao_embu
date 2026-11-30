#!/usr/bin/env bash
# Monta build/codigo-gerador.zip só com os arquivos do gerador, para levar ao AWS CloudShell
# (Actions > Upload file). Rode no computador, na pasta do projeto:
#
#   bash aws/empacotar_codigo.sh
#
# Este projeto não tem repositório próprio no GitHub, então o código vai num .zip. O .zip nunca leva a
# pasta credenciais/ nem arquivos .json. Não compacte a pasta pelo Finder/Explorer: levaria o .json.
# Passo a passo: docs/lancamento_offline/servidor_gerador.md
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
PACOTE="$RAIZ/build/codigo-gerador.zip"
cd "$RAIZ"
mkdir -p build
rm -f "$PACOTE"

zip -qr9 "$PACOTE" relatorio aws requirements.txt requirements-servidor.txt \
  -x '*/__pycache__/*' '*.pyc' '*.json' '*.DS_Store'

# A lista vai para uma variável: com "unzip | grep -q" e pipefail, a conferência poderia falhar à toa.
CONTEUDO="$(unzip -Z1 "$PACOTE")"
if grep -E -q '(^|/)credenciais/|\.json$' <<<"$CONTEUDO"; then
  rm -f "$PACOTE"
  echo "ERRO: o .zip ficou com arquivos .json ou da pasta credenciais/. Nada foi gerado." >&2
  exit 1
fi
for arquivo in aws/publicar_lambda.sh aws/run.sh relatorio/servidor.py relatorio/recursos/logo_capa.jpg; do
  grep -q -x "$arquivo" <<<"$CONTEUDO" || { rm -f "$PACOTE"; echo "ERRO: falta $arquivo no .zip." >&2; exit 1; }
done

echo "Pronto: build/codigo-gerador.zip ($(du -h "$PACOTE" | cut -f1), $(grep -cv '/$' <<<"$CONTEUDO") arquivos)."
echo "Envie ao CloudShell por Actions > Upload file (docs/lancamento_offline/servidor_gerador.md, passo 4)."
