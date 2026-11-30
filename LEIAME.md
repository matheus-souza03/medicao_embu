# Medição Embu — app de campo e relatório fotográfico

O técnico de campo registra cada serviço no app **Manutenção**, no celular: fotos do antes e do depois
(até 3 de cada), endereço, data do serviço e o material usado. O app funciona **sem internet**: o lançamento
fica guardado no celular e é enviado sozinho para a planilha quando a internet volta.

É o mesmo app de Quissamã, com a mesma lógica e o mesmo visual, mas com os materiais de Embu-Guaçu. Os
lançamentos vão para uma **planilha nova** do Google e as fotos para uma **pasta nova** do Drive.

Desde a versão 2 (24/11/2026), a planilha gera o **relatório fotográfico em Word (.docx)** (menu
**Relatório > Gerar relatório**): uma página por serviço, com as fotos e o material. O **saldo de
materiais** da aba "Entradas" vai num documento à parte, também em Word.

---

## Configuração inicial (uma vez)

Siga nesta ordem:

1. **Apps Script da planilha.** A planilha deste projeto já está criada, em branco, na pasta do
   projeto no Google Drive. Nela, abra **Extensões > Apps Script** e siga o
   [apps_script/LEIA-ME.md](apps_script/LEIA-ME.md). Ele também explica como criar a pasta nova das
   fotos. No fim, você terá a **URL do app da Web** (termina em `/exec`).
2. **App de campo.** Siga o [app_campo/LEIA-ME.md](app_campo/LEIA-ME.md): cole a URL no `config.js`,
   no lugar de `COLE_AQUI_A_URL_DO_APPS_SCRIPT`, e publique o app no GitHub Pages, num
   **repositório novo**, separado do app de Quissamã.
3. **Celular.** Instale o app no celular do técnico (item 3 do `app_campo/LEIA-ME.md`). O guia para o
   técnico está em [docs/guia_de_uso/](docs/guia_de_uso/) (`passo-a-passo.pdf`).
4. **Liberar cada celular.** Ao abrir o app, o técnico vê um aviso amarelo com o código do celular
   e manda o código para o escritório. Na aba **Acessos** da planilha, numa linha nova, cole o código
   em `Código`, ponha quem é em `Nome` e `sim` em `Ativo` (item 6 do `apps_script/LEIA-ME.md`).
   Só os celulares liberados gravam na planilha; até lá, os lançamentos ficam guardados no celular.
   O `Nome` aparece na coluna `Enviado por` de cada lançamento desse celular.
5. **Relatório.** Publique o gerador do relatório no AWS
   ([docs/lancamento_offline/servidor_gerador.md](docs/lancamento_offline/servidor_gerador.md)) e
   preencha `URL_GERADOR` e `CHAVE_GERADOR` nas Propriedades do script (item 7 do
   `apps_script/LEIA-ME.md`). O gerador é separado do de Quissamã.

**Não use a planilha, a pasta das fotos, o script nem a URL de Quissamã.**

---

## Material usado

Os materiais são os da planilha de consumo (`novos materiais/Planilha_Consumo_de_Materiais.xlsx`),
com os mesmos nomes, mais os que foram acrescentados depois (lâmpada e luminária LED 58W, conector
perfurante e fita isolante). Todos são opcionais: o técnico preenche só o que usou.

| Campo no app                                                              | Coluna na planilha                                                  |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Lâmpada                                                                   | `Lâmpada`                                                           |
| Quantidade (da lâmpada)                                                   | `Lâmpada (QTD)`                                                     |
| Reator                                                                    | `Reator`                                                            |
| Quantidade (do reator)                                                    | `Reator (QTD)`                                                      |
| Cabo                                                                      | `Cabo`                                                              |
| Metros (do cabo)                                                          | `Cabo (metros)`                                                     |
| Luminária                                                                 | `Luminária`                                                         |
| Quantidade (da luminária)                                                 | `Luminária (QTD)`                                                   |
| Conector perfurante (quantidade)                                          | `Conector Perfurante (QTD)`                                         |
| Chave magnética de comando em grupo 2 x 100A (quantidade)                 | `Chave magnética de comando em grupo 2 x 100A (QTD)`                |
| Base para relé fotocélula (quantidade)                                    | `Base para relé fotocélula (QTD)`                                   |
| Relé fotoelétrico com capacidade de 1000W (quantidade)                    | `Relé fotoelétrico com capacidade de 1000W (QTD)`                   |
| Fita isolante (quantidade)                                                | `Fita isolante (quantidade)`                                        |
| Armação secundária pesada com um estribo e isolador roldana (quantidade)  | `Armação secundária pesada com um estribo e isolador roldana (QTD)` |

- **Lâmpada, reator, cabo e luminária** têm mais de um tipo (ou podem ter): o técnico escolhe o tipo na lista e digita a
  quantidade (no cabo, os metros) logo abaixo. Enquanto a lista estiver em **Não usou**, a quantidade
  fica bloqueada e vazia. Com um tipo escolhido, a quantidade é obrigatória e precisa ser maior que zero. Na lista aparece só o tipo ("Vapor de sódio 150W/220V"); na planilha vai o
  nome inteiro da planilha de consumo.
- **Os outros seis** têm um tipo só: o técnico só digita a quantidade.
- Toda quantidade é digitada e vai para a planilha como número, para dar para somar.

Para pôr ou tirar um tipo de lâmpada, reator, cabo ou luminária, veja o item 7 do
`app_campo/LEIA-ME.md` e mude também a lista do mesmo material em `apps_script/Logica.gs`
(`TIPOS_LAMPADA`, `TIPOS_REATOR`...), que o relatório usa.

---

## Pastas do projeto

- `app_campo/`: o app do celular. Vai para o GitHub Pages.
- `apps_script/`: o código da planilha. É colado em **Extensões > Apps Script**.
- `docs/`: o guia do técnico (`guia_de_uso/`) e, para quem mantém o programa, a especificação e o
  design do app (`lancamento_offline/`).
- `relatorio/`: o gerador do relatório e do saldo em Word (Python). Roda no AWS Lambda e é chamado pelo
  menu da planilha. `relatorio/recursos/` tem o logo e as fontes do relatório.
- `aws/`: os scripts que levam o gerador ao AWS (`empacotar_codigo.sh` e `publicar_lambda.sh`).
- `tests/`: os testes do gerador. `ferramentas/`: o script que prepara as fontes.
- `novos materiais/`: a planilha de consumo de onde vieram os materiais.
- `credenciais/`: o arquivo `.json` da conta de serviço do Google. O gerador do relatório usa essa
  conta para baixar as fotos (uma cópia fica na configuração da função no AWS). O app e o Apps Script
  não usam essa conta. A pasta não vai para o git.
  **Nunca envie esse arquivo por e-mail nem cole o conteúdo dele em mensagens.**

---

## Relatório fotográfico

Na planilha, **Relatório > Gerar relatório** monta, com **todos os lançamentos da aba "Lançamentos"**,
dois arquivos do Word (.docx), no design aprovado:

- **o relatório fotográfico**: a capa com o logo EC-CÊLANCE Iluminação Pública e uma página por serviço
  (endereço, data, fotos de antes e depois e o material usado). As fotos a mais de um serviço (a 2ª e a 3ª
  de antes ou de depois) vão numa página logo depois. As observações do técnico não entram;
- **o saldo de materiais**, à parte: o disponibilizado, o utilizado e o saldo de cada material no período.

1. Antes de gerar, confira se o celular de cada técnico mostra "Tudo enviado".
2. Os dois vão para uma pasta com o nome do relatório, dentro da pasta **Relatórios** (ao lado da
   planilha), e nunca substituem os de antes. Abrem no Word com a fonte do relatório (ela vai dentro do
   arquivo) e podem ser editados.
3. Depois de conferir, clique em **Fechar o relatório**: os lançamentos vão para a planilha **Lançamentos
   Antigos** (na mesma pasta) e, na aba **Entradas**, a QUANTIDADE de cada material passa a ser o saldo.
   A **QUANTIDADE HISTÓRICA** guarda tudo o que a obra já recebeu.

Passo a passo, a aba "Entradas" e o que fazer quando algo dá errado: item 7 do
[apps_script/LEIA-ME.md](apps_script/LEIA-ME.md). O gerador roda no AWS Lambda, como o de Quissamã, mas
numa função separada ([docs/lancamento_offline/servidor_gerador.md](docs/lancamento_offline/servidor_gerador.md)).
Ele baixa as fotos pela conta de serviço: por isso a pasta das fotos precisa ser compartilhada com o
e-mail dela como **Leitor**.

---

## Para quem mantém o programa

- **Testes**, com o [Node.js](https://nodejs.org) 22 ou mais novo, na pasta do projeto:

  ```
  node --test "app_campo/tests/*.test.js"
  node --test "apps_script/tests/*.test.js"
  ```

  Eles usam uma fila em memória e uma imitação dos serviços do Google. Não mexem na planilha de verdade.
- **Gerador do relatório** (Python 3.12, o mesmo do AWS Lambda), na pasta do projeto:

  ```
  python3.12 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
  .venv/bin/python -m pytest
  .venv/bin/python -m relatorio.amostra saida/amostra.docx
  PYTHON_GERADOR=.venv/bin/python node --test "apps_script/tests/*.test.js"
  ```

  O `relatorio.amostra` monta um relatório e um saldo de exemplo com fotos falsas, para conferir o visual
  sem o Google. Com o LibreOffice instalado, o `pytest` também confere onde cada coisa cai na página.
  O último comando roda também o teste de ponta a ponta: o menu imitado chama o gerador de verdade.
- **Roteiro no Chrome de verdade** (opcional, precisa do Google Chrome instalado):
  `node app_campo/tests/teste_navegador.mjs /caminho/para/os/prints`. Ele sobe o app e uma planilha
  falsa e salva um print de cada etapa.
- **Decisões e formato do envio:**
  [docs/lancamento_offline/especificacao.md](docs/lancamento_offline/especificacao.md).
  **Aparência do app:** [docs/lancamento_offline/design_app_campo.md](docs/lancamento_offline/design_app_campo.md).
- O projeto começou em 16/11/2026 como cópia do projeto de Quissamã, sem o gerador do relatório
  fotográfico. O gerador de Embu (24/11/2026) é outro: monta o relatório em Word com o design de Embu e o
  saldo de materiais num documento à parte, mas segue o mesmo caminho do de Quissamã (menu da planilha,
  AWS Lambda, pasta "Relatórios" e planilha "Lançamentos Antigos").
