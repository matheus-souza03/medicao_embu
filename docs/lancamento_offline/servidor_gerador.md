# Servidor do gerador do relatório (AWS Lambda)

Passo a passo para quem mantém o programa. O servidor roda o código de `relatorio/` e é chamado pelo
menu **Relatório > Gerar relatório** da planilha. A planilha manda os serviços e o saldo de materiais;
o servidor baixa as fotos do Drive como a conta de serviço do Google, monta os dois arquivos do Word
(.docx): o relatório fotográfico e, à parte, o saldo de materiais. Devolve os dois ao Apps Script, que
salva numa pasta com o nome do relatório, dentro de "Relatórios". O servidor **não grava nada no Drive** e não lê a planilha. Contrato e decisões: [especificacao.md](especificacao.md), "Relatório fotográfico".

É o mesmo jeito do gerador de Quissamã, numa **função separada** (`relatorio-gerador-embu`): a função de
Quissamã (`relatorio-gerador`) não é tocada. As duas podem ficar na mesma conta da AWS.

Tudo é feito pelo navegador, no **AWS CloudShell** (um terminal da AWS que já tem o `aws` e o Python).
O script [aws/publicar_lambda.sh](../../aws/publicar_lambda.sh) faz a publicação inteira.

O que o script cria na conta da AWS, na região **São Paulo (`sa-east-1`)**:

| Item          | Nome                                      | Para quê                                                                                                                                 |
| ------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Função Lambda | `relatorio-gerador-embu`                  | Roda o gerador (Python 3.12, 3008 MB, limite de 300 s).                                                                                  |
| URL da função | `https://....lambda-url.sa-east-1.on.aws` | Endereço chamado pelo Apps Script (`URL_GERADOR`). Pública, protegida pelo código secreto. Modo streaming, para respostas acima de 6 MB. |
| Papel do IAM  | `relatorio-gerador-embu-lambda`           | Só permite à função gravar os logs no CloudWatch.                                                                                        |

Custo: zero. O Lambda é **sempre gratuito** até 1 milhão de pedidos e 400 mil GB-segundos por mês, e um
relatório de 250 serviços usa uns 120 GB-segundos. Os logs ficam dentro da cota gratuita do CloudWatch.

---

## 1. Preparar a conta da AWS (uma vez)

Se a conta já tem o gerador de Quissamã, este passo já foi feito: vá para o 2.

1. Entre no console da AWS: <https://console.aws.amazon.com/>.
2. **Plano da conta.** Contas criadas a partir de 15/07/2025 começam no **plano gratuito ("Free
   plan")**, que dura **6 meses**. No fim, a AWS **fecha a conta e apaga o servidor**, a não ser que ela
   passe para o plano pago. Veja a data em Menu > **Billing and Cost Management** > **Free Tier**.
   Antes do fim, clique em **Upgrade plan**. No plano pago o Lambda continua grátis dentro dos limites
   acima.
3. **Alerta de custo (recomendado).** Billing and Cost Management > **Budgets** > **Create budget** >
   modelo **Zero spend budget**, com o seu e-mail.
4. **Verificação em duas etapas (MFA).** Canto superior direito > nome da conta > **Security
   credentials** > **Assign MFA device**. A chave da conta de serviço do Google fica guardada na função,
   e quem entra na conta da AWS consegue lê-la.
5. No topo do console, escolha a região **América do Sul (São Paulo) sa-east-1**.

## 2. Dar à conta de serviço acesso às fotos (uma vez)

O gerador baixa as fotos como a conta de serviço do Google, o `.json` da pasta `credenciais/`. O e-mail
dela está no campo `"client_email"` do `.json` (termina em `.iam.gserviceaccount.com`).

No Google Drive, abra a **pasta das fotos de Embu** (a do `PASTA_FOTOS_ID`), clique em
**Compartilhar** e adicione esse e-mail como **Leitor** (pode desmarcar "Notificar"). As fotos que
chegarem depois herdam o acesso. Sem isso, o relatório sai com "Foto não disponível" no lugar de todas as
fotos.

Confira também, no Google Cloud do projeto da conta de serviço, se a **Google Drive API** está ativada
(APIs e serviços > Biblioteca). Se a conta é a mesma do gerador de Quissamã, ela já está.

## 3. Gerar o código secreto

O código secreto impede que outra pessoa use o servidor. Ele fica em dois lugares: na configuração da
função (`CHAVE_GERADOR`) e nas Propriedades do script da planilha
([apps_script/LEIA-ME.md](../../apps_script/LEIA-ME.md), item 7). **Use um código diferente do de
Quissamã.**

Abra o **CloudShell** (ícone `>_` na barra superior do console) e rode:

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(32))"
```

Copie o resultado para um lugar seguro (um gerenciador de senhas). **Nunca** coloque o código num
arquivo do projeto, numa mensagem ou num e-mail.

## 4. Levar o código e a credencial ao CloudShell

**Código.** Este projeto não tem repositório próprio no GitHub, então o código vai num `.zip`. No
computador, na pasta `Producao/`:

```bash
bash aws/empacotar_codigo.sh
```

Ele monta `build/codigo-gerador.zip` só com o gerador (`relatorio/`, `aws/` e os `requirements`). O
`.zip` nunca leva a pasta `credenciais/` nem arquivos `.json`: o script confere e para se achar algum.
**Não** compacte a pasta pelo Finder ou pelo Explorer, porque isso levaria o `.json`.

No CloudShell, **Actions > Upload file** > escolha `build/codigo-gerador.zip`. Depois:

```bash
mkdir -p ~/gerador-embu && cd ~/gerador-embu && unzip -o ~/codigo-gerador.zip && rm ~/codigo-gerador.zip
```

**Credencial do Google.** Ainda no CloudShell, **Actions > Upload file** > escolha o `.json` da pasta
`credenciais/`. Ele vai para a pasta inicial (`~/nome-do-arquivo.json`). O script guarda uma cópia na
configuração da função e oferece apagar o arquivo do CloudShell. Responda **S**.

## 5. Publicar

Na pasta `~/gerador-embu` do CloudShell:

```bash
bash aws/publicar_lambda.sh
```

Na primeira vez, o script pede:

1. o código secreto (cole e tecle Enter; ele não aparece na tela);
2. o caminho do `.json` enviado, por exemplo `~/central-octane-510419-j6-xxxxxxxxxxxx.json`.

Depois ele:

- monta o pacote com as bibliotecas, as fontes e os logos;
- confere que não há nenhum `.json` nem nada de `credenciais/` no pacote;
- cria o papel e a função;
- libera a URL.

Leva uns 2 minutos. No fim aparece:

```
Pronto. URL do gerador (URL_GERADOR): https://xxxxxxxxxxxxxxxxxxxxxxxx.lambda-url.sa-east-1.on.aws
```

Essa URL vai nas Propriedades do script, junto com o código secreto
([apps_script/LEIA-ME.md](../../apps_script/LEIA-ME.md), item 7).

O script deixa a função baixando **24 fotos ao mesmo tempo** (`DOWNLOADS_SIMULTANEOS`), porque o Apps
Script espera no máximo ~60 s pela resposta. Para mudar, vá em Lambda > `relatorio-gerador-embu` >
**Configuration** > **Environment variables** > **Edit**. As publicações seguintes mantêm o valor.

## 6. Testar

```bash
URL=$(aws lambda get-function-url-config --region sa-east-1 --function-name relatorio-gerador-embu --query FunctionUrl --output text)
URL=${URL%/}

# Teste de vida (sem código): deve responder {"ok": true, "servico": "relatorio-embu"}
curl -s "$URL/"

# Código errado: deve responder 403
curl -s -o /dev/null -w "%{http_code}\n" -X POST "$URL/gerar" -H "X-Chave: errado"
```

O primeiro pedido depois de um tempo parado leva uns segundos a mais: o Lambda está ligando.

Um relatório pequeno, sem fotos (as caixas das fotos saem com "Foto não disponível"):

```bash
read -rs CHAVE   # cole o código secreto e tecle Enter

cat > pedido.json <<'FIM'
{
  "nome_arquivo": "TESTE",
  "cidade": "Embu-Guaçu – SP",
  "periodo": {"inicio": "03/11/2026", "fim": "03/11/2026"},
  "servicos": [
    {"linha": 2, "endereco": "Rua Teste, 1 — Centro", "data": "03/11/2026", "fotos_antes": [], "fotos_depois": [],
     "materiais": [{"nome": "Relé fotoelétrico com capacidade de 1000W", "quantidade": 1, "unidade": "un"}]}
  ],
  "saldo": [{"material": "Relé fotoelétrico com capacidade de 1000W", "unidade": "un", "disponibilizado": 10, "utilizado": 1, "saldo": 9}]
}
FIM

curl -s -X POST "$URL/gerar" -H "X-Chave: $CHAVE" -H "Content-Type: application/json" \
  --data @pedido.json -o resposta.json

python3 - <<'FIM'
import base64, json
r = json.load(open("resposta.json"))
if not r["ok"]:
    raise SystemExit("ERRO: " + r["erro"])
open("TESTE.docx", "wb").write(base64.b64decode(r.pop("docx_base64")))
open("TESTE-saldo.docx", "wb").write(base64.b64decode(r.pop("saldo_docx_base64")))
print(json.dumps(r, ensure_ascii=False, indent=2))
FIM
```

Para baixar os arquivos, use **Actions > Download file** e os caminhos `gerador-embu/TESTE.docx` e
`gerador-embu/TESTE-saldo.docx`. Depois apague os arquivos do teste com
`rm pedido.json resposta.json TESTE.docx TESTE-saldo.docx`.

O teste com as fotos de verdade é o da planilha: preencha as Propriedades do script, rode
`testarGerador` e gere um relatório pelo menu ([apps_script/LEIA-ME.md](../../apps_script/LEIA-ME.md),
item 7).

## 7. Atualizar depois de mudar o código

Se a mudança também mexe no Apps Script (por exemplo, um campo novo no pedido), cole e salve antes o
código novo na planilha. Só depois publique o gerador.

No computador, na pasta `Producao/`, monte o `.zip` de novo (`bash aws/empacotar_codigo.sh`) e envie ao
CloudShell (**Actions > Upload file**). No CloudShell:

```bash
cd ~/gerador-embu && unzip -o ~/codigo-gerador.zip && rm ~/codigo-gerador.zip
bash aws/publicar_lambda.sh
```

O código secreto e a credencial continuam os mesmos. A pasta do CloudShell fica guardada entre uma
sessão e outra, mas a AWS apaga pastas sem uso por 120 dias. Se o `cd` falhar, refaça o passo 4.

## 8. Trocar o código secreto ou a credencial do Google

Troque o código se ele vazar, ou se alguém que o conhecia sair da equipe. Troque a credencial se
criar uma chave nova para a conta de serviço (e apague a antiga no Google Cloud).

```bash
cd ~/gerador-embu
bash aws/publicar_lambda.sh --configurar
```

Deixe em branco o que não for trocar. Logo em seguida, troque o `CHAVE_GERADOR` nas Propriedades do
script da planilha. Entre uma troca e outra, o "Gerar relatório" recebe "código secreto não confere";
faça as duas juntas.

## 9. Ver os logs

Console > **CloudWatch** > **Log groups** > `/aws/lambda/relatorio-gerador-embu`. Ou, no CloudShell:

```bash
aws logs tail /aws/lambda/relatorio-gerador-embu --region sa-east-1 --since 1h
```

Cada geração registra:

- o pedido (quantos serviços, quantos materiais no saldo e o nome do arquivo);
- `Baixar e preparar fotos`: o tempo, a quantidade de fotos, as que deram erro e quantos MB elas ocupam;
- `Montar documentos`: o tempo, as páginas do relatório, o tamanho dos dois arquivos, as ocorrências e
  o tempo `Total`.

As mensagens têm a gravidade no campo `"severity"`. Para ver só os erros: `--filter-pattern ERROR`. O
código secreto nunca é registrado. Pedidos com o código errado aparecem como `Pedido recusado: código
secreto ausente ou errado.`

## Tempo e tamanho

Medido em 24/11/2026 no computador, com fotos falsas de 1600 px do tamanho das de verdade (o app manda
JPEG de 1600 px; as fotos de rua de Quissamã, reduzidas a 600 px, têm em média 54 KB):

| Serviços | Fotos no relatório                   | Relatório (.docx) | Resposta (base64) |
| -------- | ------------------------------------ | ----------------- | ----------------- |
| 120      | lado de 860 px, ~70 KB cada          | ~18 MB            | ~24 MB            |
| 250      | lado de 680 px, ~43 KB cada          | ~22 MB            | ~29 MB            |

O saldo de materiais tem uns 430 KB (quase tudo é a fonte, que vai dentro do arquivo).

Quanto mais serviços, menores as fotos: elas dividem um orçamento de 16 MB (de 32 a 220 KB cada,
`relatorio/imagens.py`).

Limites que importam:

- **O Apps Script desiste de cada chamada em ~60 s** (limite fixo do `UrlFetchApp`).
- A URL da função usa o modo streaming: aceita respostas de até 200 MB, mas **depois dos primeiros
  6 MB a AWS envia a 2 MB/s**. Uma resposta de 29 MB leva uns 12 s só para chegar à planilha.
- O tempo no servidor é quase todo download das fotos. No gerador de Quissamã, 250 fotos com 16
  downloads ao mesmo tempo levaram ~15 s; com 24, 500 fotos devem levar ~17 s.
- Somando a partida do Lambda (~3 s), as fotos (~20 s) e o envio (~12 s), um relatório de 250
  serviços fica em ~35 s. Se o `Total` nos logs passar de ~40 s, aumente `DOWNLOADS_SIMULTANEOS`
  (passo 5) para 32.
- **O Apps Script aceita respostas de até 50 MB.** O gerador recusa arquivos acima de 36 MB, o relatório
  e o saldo juntos ("O relatório ficou grande demais"). Com o orçamento de 16 MB, isso só acontece com bem mais de 600 serviços, e o
  pedido já é limitado a 600.

## Problemas comuns

| Mensagem ou sintoma                                                                       | O que fazer                                                                                                                       |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `sem acesso à AWS` ao rodar o script                                                      | Rode no CloudShell do console, não no computador.                                                                                 |
| `não foi possível liberar a URL da função` com `--invoked-via-function-url`               | O `aws` do CloudShell está desatualizado. Feche e abra o CloudShell, ou rode **Actions > Restart**.                               |
| 403 em **todos** os pedidos, até no teste de vida                                         | A URL está sem as permissões públicas. Rode `bash aws/publicar_lambda.sh` de novo: ele recoloca as duas.                          |
| "O código secreto do gerador não confere" na planilha                                     | O `CHAVE_GERADOR` da função e o das Propriedades do script estão diferentes. Refaça o passo 8.                                    |
| "O gerador não tem as credenciais do Google" ou "não é o .json de uma conta de serviço"   | Rode `bash aws/publicar_lambda.sh --configurar` e informe o `.json` da pasta `credenciais/`.                                      |
| "O Google recusou as credenciais do gerador"                                              | A chave da conta de serviço foi apagada ou desativada no Google Cloud. Crie outra chave e rode `--configurar`.                    |
| "A Google Drive API não está ativada no projeto do Google Cloud do gerador"               | No Google Cloud do projeto da conta de serviço, ative a Google Drive API (APIs e serviços > Biblioteca).                          |
| Todas as fotos com "Foto não disponível" e "foto não encontrada no Google Drive"          | A pasta das fotos não foi compartilhada com o e-mail da conta de serviço (passo 2).                                               |
| "O gerador não respondeu" na planilha, mas o log mostra a geração terminando              | Passou dos ~60 s que o Apps Script espera. Gere de novo (a 2ª vez costuma ser mais rápida: as fotos já estão no servidor) ou aumente `DOWNLOADS_SIMULTANEOS` (passo 5). |
| Conta da AWS fechada ao fim do plano gratuito                                             | Passe para o plano pago antes do fim (passo 1.2) e publique de novo (passos 4 e 5).                                              |

## Rodar no computador (para desenvolver)

Com o Python 3.12 (o mesmo do Lambda), na pasta `Producao/`:

```bash
python3.12 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest
```

- **Ver o visual sem o Google:** `.venv/bin/python -m relatorio.amostra saida/amostra.docx` monta um
  relatório de exemplo com fotos falsas (fotos em pé e deitadas, foto que falta, endereço longo, muitos
  materiais) e, ao lado, o saldo (`amostra - saldo de materiais.docx`, com saldo negativo). Com
  `--servicos 250`, mede o tempo e o tamanho.
- **Gerar a partir de um pedido:** `.venv/bin/python -m relatorio.principal pedido.json saida/relatorio.docx`
  usa a conta de serviço da pasta `credenciais/` para baixar as fotos (`--sem-fotos` não acessa o Google).
- **Onde cada coisa cai na página:** com o LibreOffice instalado (`brew install --cask libreoffice`), o
  `pytest` também roda `tests/test_libreoffice.py`, que converte a amostra em PDF e confere as posições do
  design. Sem ele, esse teste é pulado.
- **Servidor no computador:** `CHAVE_GERADOR=teste .venv/bin/flask --app relatorio.servidor run --port 8080`.
- **Ponta a ponta com o Apps Script imitado:**
  `PYTHON_GERADOR=.venv/bin/python node --test "apps_script/tests/*.test.js"`.
- **Só montar o pacote do Lambda e conferir o conteúdo:** `bash aws/publicar_lambda.sh --pacote` (fica
  em `build/relatorio-gerador-embu.zip`, que não vai para o Git).
- **Fontes:** `relatorio/recursos/fontes/` tem a Barlow (licença OFL, no `OFL.txt` ao lado) e duas
  cópias com os números de largura igual (`-tnum`), para as colunas das tabelas ficarem alinhadas. Elas
  são feitas por `ferramentas/fontes_tabulares.py`; só rode de novo se trocar as fontes.
