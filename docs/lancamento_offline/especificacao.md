# Lançamento offline de serviços (app de campo + fila local)

Especificação fechada em 30/10/2026 no projeto de Quissamã, a partir de uma sessão de perguntas com o
responsável pelo projeto. Copiada para este projeto em 16/11/2026 e adaptada sem o relatório fotográfico
e com os materiais da planilha de consumo (decisões 16 a 18). Em 17/11/2026, ganhou o código do celular
(decisão 19). Em 24/11/2026, ganhou o relatório fotográfico e o saldo de materiais, em arquivos do Word, e
até 3 fotos de antes e 3 de depois por lançamento (decisões 20 a 25 e a seção "Relatório fotográfico").

## Problema

O técnico de campo registra cada serviço concluído: logradouro, bairro, número, data do serviço, foto de
antes, foto de depois e o material usado. Na rua, às vezes falta internet. Sem internet, um formulário
comum não envia, e o lançamento fica para depois ou se perde.
Resultado: serviços e material faltando na planilha.

## Objetivo

Um app no celular do técnico que **sempre aceita o lançamento**, mesmo sem internet, guarda numa
**fila de saída local** e envia sozinho quando a conexão volta, gravando numa **planilha nova** do Google
e numa **pasta nova** do Drive, no mesmo formato do app de Quissamã. Só os campos de material mudam.

## Decisões

| # | Tema | Decisão |
|---|------|---------|
| 1 | Quem usa | Só o técnico de campo, no celular **Android** dele. Uma pessoa só envia. |
| 2 | Tipo de app | Página web instalável (PWA), funciona offline. Sem loja de apps. |
| 3 | Relação com o Forms | O app não envia a um Google Forms. Ele grava direto na planilha e no Drive. |
| 4 | Recebimento dos dados | **Google Apps Script** vinculado à planilha (sem servidor próprio, sem custo). Publicado como app da Web, "executar como: eu", "quem tem acesso: qualquer pessoa". |
| 5 | Acesso | Só grava na planilha o celular que o escritório liberou na aba "Acessos", pelo código que o app mostra (decisão 19). O endereço do Apps Script continua aberto, como o de um Google Forms, mas um envio sem o código de um celular liberado não grava nada. (Revisto em 17/11/2026: antes, qualquer pessoa com o link enviava, sem código secreto.) |
| 6 | Hospedagem da página | **GitHub Pages**, num repositório **público** só com o app de campo (a página não tem nenhum segredo). Deve ser fácil migrar para VPS/outro serviço depois: arquivos estáticos, sem caminhos absolutos fixos. O Apps Script **não** pode servir a página, porque nele o service worker (offline) não funciona. |
| 7 | Campos | Obrigatórios: logradouro, bairro, número, data do serviço (já vem com o dia de hoje, pode mudar; não pode ser depois de hoje), foto do antes, foto do depois (de 1 a 3 de cada, decisão 24). Opcionais, na seção "Material usado": lâmpada e quantidade, reator e quantidade, cabo e metros, e a quantidade de chave magnética, base para relé fotocélula, relé fotoelétrico e armação secundária (decisão 16). Quantidades vão para a planilha como número. Data e hora do registro preenchidas sozinhas no celular. Sem campo de equipe. Até 3 fotos de antes e 3 de depois (até 24/11/2026, uma de cada). (Revisto em 16/11/2026: os materiais do Forms de Quissamã deram lugar aos da planilha de consumo.) |
| 8 | Fotos | Câmera ou galeria. Reduzidas no celular antes de entrar na fila (lado maior 1600 px, JPEG ~0,8). Gravadas numa pasta do Drive; a planilha guarda só os links. A cópia local é apagada após envio confirmado. |
| 9 | Fila | Envio em ordem de registro (FIFO), automático quando há internet. Cada lançamento tem um ID único (UUID); o Apps Script ignora um ID já gravado (sem duplicar se a resposta se perder). |
| 10 | Erros | Itens com erro ficam visíveis para o técnico, com a mensagem. Só o técnico apaga. |
| 11 | Edição | Pode editar ou apagar um item enquanto está pendente ou com erro. Depois de enviado, correção só na planilha, pelo escritório. |
| 12 | Ordem na planilha | Não reordenar. Como tudo passa pela fila na ordem de registro, a ordem das linhas se mantém. |
| 13 | Teste | Planilha de teste separada, com sua própria pasta de fotos. Aprovado, cria-se a planilha oficial nova e o app passa a apontar para ela (troca de uma URL na configuração do app). |
| 14 | Código | Tudo neste repositório: `app_campo/` (PWA) e `apps_script/` (Apps Script). O repositório público do GitHub Pages recebe só o conteúdo de `app_campo/`. |
| 15 | Quantidade do material | No app de campo, a quantidade de lâmpada e de reator e os metros de cabo ficam bloqueados (e vazios) enquanto o material está em "Não usou". Com um tipo escolhido, são obrigatórios e maiores que zero; a regra fica só no app, como a do Nº: o Apps Script continua aceitando vazio, para não travar lançamento de versão antiga. (13/11/2026; obrigatória desde 18/11/2026) |
| 16 | Materiais | Os da planilha de consumo (`novos materiais/Planilha_Consumo_de_Materiais.xlsx`, aba "Consumo de Materiais", 14 itens), com os mesmos textos e na mesma ordem. Na tela, as listas mostram o tipo sem o começo que o rótulo já diz ("Vapor de sódio 150W/220V" no campo Reator), porque o nome inteiro não cabe na lista fechada do celular e a potência ficaria cortada; a planilha recebe o nome inteiro. Lâmpada (4 tipos), reator (4) e cabo (2): o tipo numa lista que começa em "Não usou" e, logo abaixo, a quantidade (no cabo, os metros, que aceitam vírgula: 1,5). Chave magnética, base para relé fotocélula, relé fotoelétrico e armação secundária têm um tipo só: só a quantidade, sempre liberada. Todas as quantidades são digitadas, sem botões. As de um tipo só são opcionais; as de lâmpada, reator e cabo são obrigatórias com o tipo escolhido (decisão 15). (16/11/2026) |
| 17 | Separado de Quissamã | Planilha, pasta das fotos, Apps Script e URL novos: nada disso é reaproveitado de Quissamã. Versão do contrato **5** (até 3 fotos de cada lado, 24/11/2026, decisão 24; a 4 ainda é aceita; 3 até 17/11/2026, decisão 19; o app de Quissamã usa a 2): o app de um projeto não grava na planilha do outro. O app vai para um repositório novo do GitHub Pages e, no celular, usa nomes próprios (`medicao-embu`) para o `id` do app no manifesto (com o `"./"` de Quissamã, o Chrome calcula o mesmo id para os dois apps da mesma conta e os trata como um app só), a fila (IndexedDB), o cache e o canal de avisos (BroadcastChannel). Os sites do GitHub Pages da mesma conta dividem o endereço base, ainda que em repositórios diferentes: com os mesmos nomes, um celular com os dois apps dividiria a fila (um lançamento de um app iria para a planilha do outro) e cada app apagaria o cache do outro. O `config.js` começa com `COLE_AQUI_A_URL_DO_APPS_SCRIPT`, até a URL do script novo ser colada. (16/11/2026) |
| 18 | Relatório | Fora desta versão: o projeto foi copiado sem o gerador do relatório fotográfico (sem o menu "Relatório", a aba "Configurações", o servidor e as colunas "Reaproveitado" e "Foto de dia"). A próxima versão terá um relatório com gráficos: quanto material foi usado e em qual serviço, com filtro por data e com as fotos como prova do serviço. Ele vai ler a planilha e as fotos como a conta de serviço (o `.json` em `credenciais/`); por isso, a planilha e a pasta das fotos são compartilhadas com ela como Leitor. Nesta versão, nem o app nem o Apps Script usam essa conta. (16/11/2026) Substituída em 24/11/2026 pelas decisões 20 a 23. |
| 19 | Código do celular | Só grava na planilha o celular liberado pelo escritório. Na primeira vez que abre (mesmo sem internet), o app sorteia o código do celular: 20 letras e números sem I, L, O e U (100 bits, de `crypto.getRandomValues`), mostrados em 5 grupos de 4, como `7KQM-2X9P-H4RT-W8ZD-B3NC`. Ele fica guardado no celular (IndexedDB, `controle`, chave `aparelho`) e nunca muda; celular novo, app instalado de novo ou dados do Chrome apagados podem dar outro código. Enquanto o celular não está liberado, um aviso amarelo em todas as telas mostra o código, com o botão "Enviar código" (o compartilhar do Android) ou "Copiar código". O técnico manda o código ao escritório, que cola numa linha da aba "Acessos" com `Ativo` = sim; para bloquear, `Ativo` = não ou apagar a linha. Todo envio leva o código (`aparelho`), e o Apps Script só grava se ele está na aba e ativo, pondo o `Nome` da linha em "Enviado por". Enquanto a planilha não confirmou que o celular está liberado, o app pergunta antes de mandar fotos (`consulta: "acesso"`, sem fotos; mesmo com a fila vazia, para o aviso sumir assim que o escritório liberar) e guarda a resposta com a URL (chave `acesso`): com outra URL em `config.js`, pergunta de novo. Celular não liberado ou bloqueado nunca vira "erro" nem perde lançamento: os itens ficam pendentes e vão sozinhos depois da liberação. Sem cadastro automático de código desconhecido (qualquer um poderia se cadastrar). (17/11/2026) |
| 20 | Relatório fotográfico | Arquivo do Word (.docx) no design aprovado ("Relatório Fotográfico Embu"): capa com o logo EC-CÊLANCE Iluminação Pública e "Embu-Guaçu – SP · <primeira> a <última data>" e uma página por lançamento (endereço "Rua, Nº — Bairro", data do serviço, fotos de antes e depois inteiras, sem cortar, e a tabela "Materiais utilizados" na largura toda; materiais demais continuam na página seguinte, com o endereço no alto). O saldo de materiais fica fora do relatório fotográfico, num .docx à parte (`<nome> - saldo de materiais.docx`), só com o saldo do período. Fontes Barlow e Barlow Condensed, embutidas no arquivo (o Word mostra o design mesmo sem elas instaladas). Sem as observações do técnico e sem a caixa de observações do design. Todos os lançamentos da aba entram, na ordem da data do serviço. (24/11/2026; no mesmo dia, o PDF com o saldo na última página virou estes dois arquivos do Word) |
| 21 | Gerador | Como Quissamã: o menu "Relatório > Gerar relatório" (Apps Script) monta o pedido com os serviços e o saldo e chama um gerador em Python numa função **nova** do AWS Lambda (`relatorio-gerador-embu`), que baixa as fotos pela conta de serviço e devolve os dois .docx (o relatório e o saldo). O Apps Script salva numa pasta com o nome do relatório, dentro de "Relatórios" (decisão 25). O gerador não grava no Drive nem lê a planilha. Até ~250 serviços por relatório (limite do pedido: 600). (24/11/2026) |
| 22 | Fechar o relatório | Com confirmação ("Fechar o relatório" / "Agora não"), como o "Fechar o mês" de Quissamã: as linhas do relatório vão para o fim da planilha separada "Lançamentos Antigos" (mesma pasta), com a coluna "Relatório" (nome do relatório), e saem da aba; a aba "Entradas" recebe o saldo. Só fecha se as linhas e a aba "Entradas" estiverem iguais às da geração; se algo falhar antes de as linhas saírem da aba, tudo volta ao que era. Envio repetido depois do fechamento é reconhecido em "Lançamentos Antigos". (24/11/2026) |
| 23 | Aba "Entradas" e materiais | Nomes de material os do app (os 5 nomes digitados antes foram trocados; o reator "75W/220V" do app era 70W). QUANTIDADE = disponível na obra (o escritório soma o que chega; o fechamento troca pelo saldo). QUANTIDADE HISTÓRICA = total bruto recebido, por fórmula. Unidades: cabo em metros, fita isolante em rolos, o resto em unidades. (24/11/2026) |
| 24 | Mais de uma foto | Até 3 fotos de antes e 3 de depois por lançamento (pelo menos 1 de cada), na ordem em que o técnico pôs; a 1ª de cada lado é a principal. No relatório, a 1ª fica na página do serviço, como no design, e as outras vão numa página a mais logo depois dela (e da continuação dos materiais): "Antes 2" ao lado de "Depois 2", "Antes 3" ao lado de "Depois 3", duas linhas de fotos por página, com o endereço e a data no alto. Na planilha, a coluna "Fotos (antes e depois)" fica "Antes: <links> \| Depois: <links>". Cada foto a mais pesa no relatório: o gerador dá conta de umas 500 fotos por vez (a planilha espera até 1 minuto); acima disso, a janela avisa. (24/11/2026) |
| 25 | Pasta de cada relatório | Cada relatório ganha uma pasta com o nome que a pessoa deu, dentro de "Relatórios": o relatório fotográfico, o saldo de materiais e, se houver, as ocorrências. Nome repetido vira "Nome (2)". A janela mostra os botões "Baixar o relatório", "Baixar o saldo" e "Abrir a pasta no Drive". (24/11/2026) |

## Arquitetura

```
 Celular Android (PWA, GitHub Pages)          Google (conta dona da planilha)
 ┌───────────────────────────────┐            ┌───────────────────────────────────┐
 │ Formulário → fila (IndexedDB) │── POST ──▶ │ Apps Script (doPost)              │
 │ Service worker (offline)      │  JSON      │  ├─ grava fotos na pasta do Drive │
 │ Envio automático ao ter rede  │ ◀── ok ─── │  └─ acrescenta linha na planilha  │
 └───────────────────────────────┘            └───────────────────────────────────┘
```

## Contrato de dados

### Planilha (aba "Lançamentos", linha 1 = cabeçalho)

As 20 colunas, na ordem do cabeçalho. Quem for ler a planilha (por exemplo, os gráficos da próxima versão) acha as colunas pelo título:

| Coluna | Conteúdo |
|--------|----------|
| `Carimbo de data/hora` | Data e hora do **registro no celular** (não do envio), como data do Sheets. |
| `Logradouro` | Texto. |
| `Bairro` | Texto. |
| `Nº` | Texto (preservar "s/n", não converter para número). Obrigatório no app: sem número, o técnico escreve "s/n" (04/11/2026). O Apps Script ainda grava "s/n" se chegar vazio. |
| `Data` | Data do serviço informada no app, como data do Sheets. |
| `Fotos (antes e depois)` | `Antes: https://drive.google.com/open?id=<ID>, ... \| Depois: https://drive.google.com/open?id=<ID>, ...` (de 1 a 3 links de cada lado, na ordem do app; desde 24/11/2026). As linhas de antes têm o formato do Google Forms: `<link do antes>, <link do depois>`. Os arquivos ficam na pasta das fotos, numa subpasta por mês: `2026-10-30_<ID>_antes.jpg`, `..._antes_2.jpg`, `..._antes_3.jpg` e o mesmo com `depois`. |
| Material | `Lâmpada`, `Lâmpada (QTD)`, `Reator`, `Reator (QTD)`, `Cabo`, `Cabo (metros)`, `Chave magnética de comando em grupo 2 x 100A (QTD)`, `Base para relé fotocélula (QTD)`, `Relé fotoelétrico com capacidade de 1000W (QTD)`, `Armação secundária pesada com um estribo e isolador roldana (QTD)`. Em branco quando não usado. Quantidades e metros como número. Em `Lâmpada`, `Reator` e `Cabo`, o tipo com o texto da planilha de consumo; as quatro últimas colunas têm o nome do material de um tipo só (decisão 16). |
| `Observações` | Texto livre, opcional, escrito no fim do formulário (até 300 letras; quebras de linha viram espaço). Em branco quando não há. Numa aba que já tinha lançamentos, a coluna é criada no fim do cabeçalho. (18/11/2026) |
| `Enviado por` | O `Nome` do celular na aba "Acessos" (ou o código do celular, se o `Nome` estiver vazio). Numa aba que já tinha lançamentos, a coluna é criada no fim do cabeçalho, depois de `Recebido em`. (17/11/2026) |
| `ID` | UUID do lançamento (controle de duplicidade). |
| `Recebido em` | Data e hora em que o Apps Script gravou. |

### Planilha (aba "Acessos", linha 1 = cabeçalho)

Uma linha por celular liberado, preenchida pelo escritório (decisão 19). O script cria a aba com o cabeçalho
(no `testarConfiguracao` ou no primeiro envio de um celular) e acha as colunas pelo título, em qualquer ordem,
como em "Lançamentos" (maiúsculas, espaços e ":" no fim não importam; colunas a mais são ignoradas).

| Coluna | Conteúdo |
|--------|----------|
| `Código` | O código que o app mostra, colado pelo escritório. |
| `Nome` | Quem é e qual celular. Vai para `Enviado por`. Pode ficar vazio. |
| `Ativo` | `sim`, `s`, `x` ou a caixa de seleção marcada libera o celular (maiúsculas e espaços não importam). Qualquer outra coisa (`não`, vazio) bloqueia. |
| `Último uso` | Data e hora da última vez que o celular falou com a planilha (envio ou pergunta), preenchida pelo script. |

Antes de comparar, o script normaliza o código que chega e o da célula: maiúsculas, sem espaços nem "-", e O,
I e L trocados por 0, 1 e 1 (o app não usa essas letras). Só vale um código com as 20 letras e números do app,
e a comparação é do código inteiro: uma célula com texto a mais em volta não libera. Se o mesmo código está em
mais de uma linha, vale a primeira com `Ativo` = sim.

### Envio (POST do app para o Apps Script)

`Content-Type: text/plain;charset=utf-8` (evita a requisição prévia de CORS que o Apps Script não atende); corpo JSON:

```json
{
  "versao": 5,
  "aparelho": "7KQM-2X9P-H4RT-W8ZD-B3NC",
  "id": "uuid",
  "registrado_em": "2026-10-30T14:05:00-03:00",
  "logradouro": "Rua ...",
  "bairro": "...",
  "numero": "123",
  "data": "2026-10-30",
  "lampada": "Lâmpada vapor de sódio 150W", "lampada_qtd": "2",
  "...": "um campo para cada material, \"\" quando não usado (lista em apps_script/Logica.gs, CAMPOS)",
  "fotos_antes":  [{"tipo": "image/jpeg", "base64": "..."}, {"tipo": "image/jpeg", "base64": "..."}],
  "fotos_depois": [{"tipo": "image/jpeg", "base64": "..."}]
}
```

Resposta JSON: `{"ok": true, "id": "...", "linha": 42, "duplicado": false}` ou `{"ok": false, "erro": "mensagem em pt-BR", "temporario": false}`.
Um ID já presente na planilha devolve `ok: true, duplicado: true` sem gravar de novo.

`aparelho` (acrescentado em 17/11/2026): o código do celular (decisão 19). O script confere o código na aba
"Acessos" antes de conferir os dados ou de gravar qualquer coisa. Celular não liberado ou bloqueado devolve
`{"ok": false, "erro": "Este celular não está liberado para enviar. Fale com o escritório.", "temporario": true, "liberado": false}`.
Não é erro do lançamento: o app deixa o item pendente (nunca "erro"), mostra o aviso com o código e tenta de
novo depois.

Pergunta de liberação (17/11/2026): enquanto não sabe se o celular está liberado, o app pergunta antes de
mandar fotos, com o mesmo POST e este corpo:

```json
{"versao": 5, "aparelho": "7KQM-2X9P-H4RT-W8ZD-B3NC", "consulta": "acesso"}
```

Celular liberado: `{"ok": true, "liberado": true}`, sem gravar nada em "Lançamentos". Não liberado: a mesma
resposta de cima, com `"liberado": false`. Qualquer outra resposta (sem internet, Google fora do ar, versão
diferente) só faz o app perguntar de novo mais tarde: a pergunta nunca para a fila.

`versao` 5 (24/11/2026): as fotos em listas, `fotos_antes` e `fotos_depois`, de 1 a 3 cada uma (decisão 24). A
planilha também aceita a 4, com uma foto de cada lado em `foto_antes` e `foto_depois` (objetos, não listas), para
o celular que ainda não atualizou o app.
`versao` 4 (17/11/2026): o código do celular (`aparelho`) e a pergunta de liberação. A 3 (16/11/2026) trouxe
os materiais da planilha de consumo. A 2 (30/10/2026), que acrescentou `data` e o material, é a do app de
Quissamã: com números diferentes, nenhum dos dois grava na planilha do outro.
Versão diferente entre app e script volta com `temporario: true`: a fila espera e envia sozinha quando
os dois estiverem iguais. Por isso o script novo é publicado antes do app novo. A versão é conferida antes
do código: o app antigo, que não manda `aparelho`, recebe a mensagem de versões diferentes, e não a de
celular não liberado.

`temporario` (acrescentado em 30/10/2026):
- `false`: erro nos dados (campo vazio, foto com defeito). Só o técnico resolve, editando ou apagando o item.
- `true`: falha passageira (Google fora do ar, planilha ocupada, pasta de fotos mal configurada). O app tenta de novo sozinho, como faz quando falta internet.

### Drive

Pasta raiz configurada no Apps Script; subpastas `AAAA-MM` pelo mês do registro. Arquivos `<AAAA-MM-DD>_<id>_antes.jpg` / `_depois.jpg`.
Se o arquivo daquele ID já existe (envio anterior interrompido), reaproveitar em vez de duplicar.
A pasta raiz deve ser compartilhada como **Leitor** com o e-mail da conta de serviço (campo
`"client_email"` do `.json` em `credenciais/`): o gerador do relatório baixa as fotos com ela
(decisão 21).

## Relatório fotográfico

### Aba "Entradas"

O script arruma a aba ao abrir a janela do relatório (só grava se algo mudar): colunas na ordem abaixo,
nomes de material do app, unidades, a fórmula da histórica e os materiais do app que faltam (com a
quantidade em branco). Colunas achadas pelo título, como nas outras abas.

| Coluna | Conteúdo |
|--------|----------|
| `MATERIAL` | Nome do material como no app: o valor da coluna do tipo ("Lâmpada LED 58W") ou, num material de um tipo só, o título da coluna sem o "(QTD)" ("Conector Perfurante"). |
| `UNID.` | Do código (`unidade` em `CAMPOS`): "m", "rl" ou "un". |
| `QUANTIDADE` | Disponível na obra. O escritório soma o que chega; o fechamento troca pelo saldo. |
| `QUANTIDADE HISTÓRICA` | Uma fórmula na linha 2 (ARRAYFORMULA) para a coluna toda: `HISTÓRICA DO ÚLTIMO + QUANTIDADE − SALDO DO ÚLTIMO`. |
| `SALDO DO ÚLTIMO RELATÓRIO` | Oculta. O saldo gravado no último fechamento. |
| `HISTÓRICA DO ÚLTIMO RELATÓRIO` | Oculta. A histórica no último fechamento. |

Ao fechar: `HISTÓRICA DO ÚLTIMO += QUANTIDADE − SALDO DO ÚLTIMO`; `QUANTIDADE = SALDO DO ÚLTIMO =
saldo`. Assim a histórica não muda com o uso. Valor digitado na histórica (corrigir à mão) vira o novo
valor: o script ajusta a oculta e devolve a fórmula. Material repetido ou QUANTIDADE que não é número
impedem gerar.

### Saldo

Para cada linha da aba "Entradas" (na ordem dela) com quantidade ou uso: disponibilizado =
QUANTIDADE, utilizado = soma dos lançamentos, saldo = diferença. Material usado sem linha na aba entra
no fim com disponibilizado 0 (e aviso); no fechamento, ganha a linha.

### Pedido ao gerador (POST `/gerar`, cabeçalho `X-Chave`)

```json
{
  "nome_arquivo": "Relatório fotográfico 03-11-2026 a 22-11-2026",
  "cidade": "Embu-Guaçu – SP",
  "periodo": {"inicio": "03/11/2026", "fim": "22/11/2026"},
  "servicos": [
    {"linha": 5, "endereco": "Rua Barão de Vila Franca, 120 — Centro", "data": "18/11/2026",
     "fotos_antes": ["<ID do Drive>", "<ID do Drive>"], "fotos_depois": ["<ID do Drive>"],
     "materiais": [{"nome": "Lâmpada LED 58W", "quantidade": 1, "unidade": "un"}]}
  ],
  "saldo": [{"material": "Lâmpada LED 58W", "unidade": "un", "disponibilizado": 0, "utilizado": 3, "saldo": -3}]
}
```

`quantidade` pode ser `null` (tipo sem quantidade: o relatório mostra "—" e não soma); `fotos_*` pode
ser `[]` (a 1ª de cada lista vai na página do serviço; as outras, na página das fotos a mais). O gerador
ainda aceita o formato de antes de 24/11/2026, com `foto_antes` e `foto_depois` (um ID, ou `""`). Resposta: `{"ok": true, "nome_arquivo", "docx_base64", "saldo_docx_base64", "paginas",
"servicos", "ocorrencias"}` (os dois .docx em base64; `paginas` é a do relatório fotográfico) ou
`{"ok": false, "erro"}` (403 código errado, 400 pedido inválido, 422 arquivos grandes demais, 500 erro
inesperado). Teste de vida: `GET /` → `{"ok": true, "servico": "relatorio-embu"}`.

O Apps Script desiste em ~60 s e não recebe mais de 50 MB; depois de 6 MB a URL do Lambda envia a
2 MB/s. Por isso as fotos dividem um orçamento de 16 MB (de 32 a 220 KB cada): ~29 MB de resposta com
250 serviços. Publicação e medidas: [servidor_gerador.md](servidor_gerador.md).

## Fora do escopo agora

- Login. O código secreto no envio, que estava aqui, entrou em 17/11/2026 como o código do celular (decisão 19), sem QR code e sem cadastro automático de códigos.
- Campo de equipe.
- Campos além dos da decisão 7. Acrescentar um campo depois é uma linha no app (`campos.js`) e uma no Apps Script (`CAMPOS`), e a coluna é criada sozinha na planilha.
- Notificações ao escritório.
- Migração de lançamentos antigos para a planilha nova.
- Relatório com gráficos do material usado (era a ideia da próxima versão; o relatório que veio é o
  fotográfico em Word, com o saldo de materiais à parte, decisões 20 a 23).

## Riscos conhecidos

- Endereço aberto: qualquer um com o link chega ao Apps Script, mas desde 17/11/2026 só grava quem manda o código de um celular liberado na aba "Acessos" (decisão 19). O que sobra: um código tirado de um celular desbloqueado (ou da conversa em que foi mandado) funciona até o escritório bloqueá-lo, e quem abre a planilha vê os códigos. O Apps Script não limita tentativas, mas isso não pesa: o código tem 100 bits e não dá para adivinhar.
- O Android pode apagar dados do site se o armazenamento estiver cheio. Mitigar com `navigator.storage.persist()` e aviso na tela quando houver pendências antigas.
- Cotas do Apps Script (conta gratuita): folgadas para ~6 lançamentos por dia.
