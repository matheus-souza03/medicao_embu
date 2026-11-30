#!/usr/bin/env bash
# Publica ou atualiza o servidor do gerador de Embu no AWS Lambda. Rode no AWS CloudShell, na pasta
# do código (o .zip montado por aws/empacotar_codigo.sh):
#
#   bash aws/publicar_lambda.sh               1ª vez: cria tudo. Depois: atualiza o código.
#   bash aws/publicar_lambda.sh --configurar  troca o código secreto e/ou o .json da conta de serviço
#   bash aws/publicar_lambda.sh --pacote      só monta build/relatorio-gerador-embu.zip (para conferir)
#
# A função de Quissamã ("relatorio-gerador") não é tocada: esta usa outro nome e outro papel.
# Passo a passo: docs/lancamento_offline/servidor_gerador.md
set -euo pipefail

FUNCAO="relatorio-gerador-embu"
REGIAO="${REGIAO:-sa-east-1}"  # São Paulo
PAPEL="relatorio-gerador-embu-lambda"
# Lambda Web Adapter: repassa os pedidos da URL da função para o servidor Flask (gunicorn).
CAMADA="arn:aws:lambda:${REGIAO}:753240598075:layer:LambdaAdapterLayerX86:30"
MEMORIA=3008       # MB; no Lambda a CPU cresce com a memória (3008 MB = quase 2 CPUs, para preparar as fotos)
TEMPO_LIMITE=300   # s; na prática o Apps Script desiste antes, em ~60 s por chamada
PYTHON="${PYTHON:-python3}"

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
PASTA="$RAIZ/build/lambda"
PACOTE="$RAIZ/build/relatorio-gerador-embu.zip"
AMBIENTE="$(mktemp)"  # variáveis da função; tem o código secreto, apagado no fim
trap 'rm -f "$AMBIENTE"' EXIT

aws_() { aws --region "$REGIAO" "$@"; }
falha() { echo; echo "ERRO: $*" >&2; exit 1; }

montar_pacote() {
  echo "Montando o pacote (dependências para o Lambda, Python 3.12)..."
  rm -rf "$PASTA" "$PACOTE"
  mkdir -p "$PASTA"
  # --no-warn-conflicts: as bibliotecas vão só para $PASTA; o aviso sobre as ferramentas do próprio
  # CloudShell (por exemplo, aws-sam-cli) não tem a ver com o pacote.
  "$PYTHON" -m pip install --quiet --disable-pip-version-check --no-warn-conflicts \
    --platform manylinux2014_x86_64 --implementation cp --python-version 3.12 --only-binary=:all: \
    --target "$PASTA" -r "$RAIZ/requirements-servidor.txt"
  # Só o código do gerador, com as fontes e os logos (relatorio/recursos/). A pasta credenciais/
  # nunca entra no pacote.
  cp -R "$RAIZ/relatorio" "$PASTA/"
  cp "$RAIZ/aws/run.sh" "$PASTA/run.sh"
  chmod 755 "$PASTA/run.sh"
  find "$PASTA" -name __pycache__ -type d -prune -exec rm -rf {} +
  find "$PASTA/relatorio" \( -name '*.json' -o -name '.DS_Store' \) -delete
  (cd "$PASTA" && zip -qr9 "$PACOTE" .)
  # A lista vai para uma variável: com "unzip | grep -q" e pipefail, o grep pode fechar o cano antes
  # do fim e a conferência falharia à toa.
  local conteudo
  conteudo="$(unzip -Z1 "$PACOTE")"
  if grep -E -q '(^|/)credenciais/|^[^/]+\.json$|^relatorio/.*\.json$' <<<"$conteudo"; then
    falha "o pacote tem arquivos .json ou da pasta credenciais/. Nada foi publicado."
  fi
  for recurso in logo_capa.jpg logo_selo.png fontes/Barlow-Regular-tnum.ttf fontes/OFL.txt; do
    grep -q -x "relatorio/recursos/$recurso" <<<"$conteudo" || falha "falta relatorio/recursos/$recurso no pacote."
  done
  echo "Pacote: build/relatorio-gerador-embu.zip ($(du -h "$PACOTE" | cut -f1))"
}

# Lê o código secreto e o .json e grava as variáveis da função em $AMBIENTE.
# Em branco = mantém o valor atual (só quando a função já existe).
ler_configuracao() {
  local atual="$1" obrigatorio="$2" chave json
  echo
  read -rsp "Cole o código secreto (CHAVE_GERADOR) e tecle Enter: " chave
  echo
  read -rp "Caminho do .json da conta de serviço enviado ao CloudShell (ex.: ~/conta-servico.json): " json
  json="${json/#\~/$HOME}"
  if [[ -n "$obrigatorio" && ( -z "$chave" || -z "$json" ) ]]; then
    falha "na primeira publicação, o código secreto e o .json são obrigatórios."
  fi
  [[ -z "$json" || -f "$json" ]] || falha "arquivo não encontrado: $json"
  montar_ambiente "$atual" "$chave" "$json"
  JSON_ENVIADO="$json"
}

# Grava em $AMBIENTE as variáveis atuais da função com as fixas deste script por cima e, se vierem,
# o código secreto e o .json novos.
montar_ambiente() {
  local atual="$1" chave="$2" json="$3"
  CHAVE_NOVA="$chave" AMBIENTE_ATUAL="$atual" "$PYTHON" - "$AMBIENTE" "$json" <<'FIM'
import json, os, sys

destino, arquivo_conta = sys.argv[1], sys.argv[2]
variaveis = json.loads(os.environ.get("AMBIENTE_ATUAL") or "{}") or {}
variaveis.update({"AWS_LAMBDA_EXEC_WRAPPER": "/opt/bootstrap", "AWS_LWA_INVOKE_MODE": "response_stream", "PORT": "8080"})
# O Apps Script desiste da chamada em ~60 s: com 24 downloads ao mesmo tempo, 500 fotos (250 serviços)
# levam ~17 s; com 16, ~25 s.
variaveis.setdefault("DOWNLOADS_SIMULTANEOS", "24")
if os.environ["CHAVE_NOVA"]:
    variaveis["CHAVE_GERADOR"] = os.environ["CHAVE_NOVA"]
if arquivo_conta:
    with open(arquivo_conta, encoding="utf-8") as arquivo:
        conta = json.load(arquivo)
    if conta.get("type") != "service_account":
        sys.exit("ERRO: o .json não é de uma conta de serviço do Google.")
    variaveis["GOOGLE_CREDENCIAIS_JSON"] = json.dumps(conta, separators=(",", ":"))
    print(f"Conta de serviço: {conta.get('client_email')}")
if sum(len(k) + len(v) for k, v in variaveis.items()) > 4000:
    sys.exit("ERRO: as configurações passam do limite de 4 KB do Lambda.")
with open(destino, "w", encoding="utf-8") as arquivo:
    json.dump({"Variables": variaveis}, arquivo)
FIM
}

oferecer_apagar_json() {
  [[ -n "${JSON_ENVIADO:-}" ]] || return 0
  read -rp "Apagar $JSON_ENVIADO do CloudShell agora? A função já guardou uma cópia. [S/n] " resposta
  if [[ ! "$resposta" =~ ^[nN] ]]; then
    rm -f "$JSON_ENVIADO"
    echo "Apagado."
  fi
}

garantir_papel() {
  if ! aws iam get-role --role-name "$PAPEL" >/dev/null 2>&1; then
    echo "Criando o papel $PAPEL (permite à função gravar os logs)..." >&2
    aws iam create-role --role-name "$PAPEL" --assume-role-policy-document \
      '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}' >/dev/null
    aws iam attach-role-policy --role-name "$PAPEL" \
      --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
    sleep 15  # o papel novo leva alguns segundos para valer
  fi
  aws iam get-role --role-name "$PAPEL" --query Role.Arn --output text
}

criar_funcao() {
  local papel="$1"
  echo "Criando a função $FUNCAO em $REGIAO..."
  for tentativa in 1 2 3 4 5; do
    if aws_ lambda create-function --function-name "$FUNCAO" --runtime python3.12 --handler run.sh \
      --architectures x86_64 --role "$papel" --zip-file "fileb://$PACOTE" --layers "$CAMADA" \
      --memory-size "$MEMORIA" --timeout "$TEMPO_LIMITE" --environment "file://$AMBIENTE" >/dev/null; then
      aws_ lambda wait function-active-v2 --function-name "$FUNCAO"
      return 0
    fi
    [[ $tentativa -lt 5 ]] && { echo "Tentando de novo em 10 s (o papel pode ainda não valer)..."; sleep 10; }
  done
  falha "não foi possível criar a função."
}

atualizar_funcao() {
  echo "Atualizando o código da função $FUNCAO..."
  aws_ lambda update-function-code --function-name "$FUNCAO" --zip-file "fileb://$PACOTE" >/dev/null
  aws_ lambda wait function-updated-v2 --function-name "$FUNCAO"
  montar_ambiente "$(aws_ lambda get-function-configuration --function-name "$FUNCAO" --query Environment.Variables --output json)" "" ""
  aws_ lambda update-function-configuration --function-name "$FUNCAO" --runtime python3.12 --handler run.sh \
    --layers "$CAMADA" --memory-size "$MEMORIA" --timeout "$TEMPO_LIMITE" --environment "file://$AMBIENTE" >/dev/null
  aws_ lambda wait function-updated-v2 --function-name "$FUNCAO"
}

# Acrescenta uma permissão à função; se ela já existe (publicação repetida), segue em frente.
permitir() {
  local id="$1" saida
  shift
  if ! saida="$(aws_ lambda add-permission --function-name "$FUNCAO" --statement-id "$id" --principal '*' "$@" 2>&1)"; then
    [[ "$saida" == *ResourceConflictException* ]] || falha "não foi possível liberar a URL da função: $saida"
  fi
}

# URL pública com streaming (respostas acima de 6 MB). A proteção é o código secreto (X-Chave).
garantir_url() {
  if ! aws_ lambda get-function-url-config --function-name "$FUNCAO" >/dev/null 2>&1; then
    aws_ lambda create-function-url-config --function-name "$FUNCAO" --auth-type NONE \
      --invoke-mode RESPONSE_STREAM >/dev/null
  fi
  permitir UrlPublica --action lambda:InvokeFunctionUrl --function-url-auth-type NONE
  permitir UrlPublicaInvocar --action lambda:InvokeFunction --invoked-via-function-url
  aws_ lambda get-function-url-config --function-name "$FUNCAO" --query FunctionUrl --output text
}

if [[ "${1:-}" == "--pacote" ]]; then
  montar_pacote
  exit 0
fi

aws_ sts get-caller-identity >/dev/null || falha "sem acesso à AWS. Rode este script no AWS CloudShell."

if aws_ lambda get-function --function-name "$FUNCAO" >/dev/null 2>&1; then
  if [[ "${1:-}" == "--configurar" ]]; then
    atual="$(aws_ lambda get-function-configuration --function-name "$FUNCAO" --query Environment.Variables --output json)"
    ler_configuracao "$atual" ""
    aws_ lambda update-function-configuration --function-name "$FUNCAO" --environment "file://$AMBIENTE" >/dev/null
    aws_ lambda wait function-updated-v2 --function-name "$FUNCAO"
    echo "Configuração trocada. Se trocou o código secreto, troque também nas Propriedades do script da planilha."
    oferecer_apagar_json
  else
    montar_pacote
    atualizar_funcao
  fi
else
  ler_configuracao "" "sim"
  montar_pacote
  criar_funcao "$(garantir_papel)"
  oferecer_apagar_json
fi

URL="$(garantir_url)"
echo
echo "Pronto. URL do gerador (URL_GERADOR): ${URL%/}"
echo "Teste de vida: curl -s ${URL%/}/"
