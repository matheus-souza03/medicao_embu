# Apps Script da planilha de lançamentos

Este código fica "dentro" da planilha do Google. Ele **recebe os lançamentos do app do técnico**:
grava as fotos numa pasta do Drive e acrescenta uma linha na aba **Lançamentos**, com o endereço,
a data do serviço, as fotos e o material usado. Só grava o que vem de um celular que o escritório
liberou na aba **Acessos** (item 6). Ele também põe na planilha o menu **Relatório > Gerar relatório**,
que monta o relatório fotográfico e o saldo de materiais em arquivos do Word (.docx) e controla o saldo
da aba **Entradas** (item 7).

Faça tudo com a conta do Google que é **dona da planilha**. As fotos e as linhas serão gravadas
em nome dela.

## 1. Preparar a planilha e a pasta das fotos

1. No Google Drive, abra a planilha deste projeto. Ela já está criada, em branco, na pasta do projeto.
2. Confira o fuso: **Arquivo > Configurações > Fuso horário** deve ser **(GMT-03:00) São Paulo**.
3. No Google Drive, crie uma pasta nova onde as fotos vão ficar, por exemplo "Fotos dos lançamentos".
   Não use a pasta das fotos de Quissamã. Abra a pasta e copie o endereço da barra do navegador.
   Ele termina com o código da pasta:
   `https://drive.google.com/drive/folders/`**`1AbC...xyz`**
4. Compartilhe **a pasta das fotos** como **Leitor** com o e-mail da conta de serviço deste
   projeto (a planilha já está compartilhada com ela). O e-mail está no campo `"client_email"` do
   arquivo `.json` da pasta `credenciais/` do projeto. Abra esse arquivo no seu computador e copie
   só o e-mail. Não envie o arquivo para ninguém. O app e este script não usam essa conta: quem usa
   é o gerador do relatório (item 7), que baixa as fotos para montar o relatório.

Não precisa criar a aba "Lançamentos". O script cria a aba e o cabeçalho no primeiro envio.
Enquanto a aba não tiver nenhum lançamento, o script refaz o cabeçalho na ordem certa sempre que
o código muda. Colunas que você acrescentar à mão continuam lá, no fim.

Também não precisa criar a aba "Acessos", onde você vai liberar os celulares (item 6). O script cria
a aba e o cabeçalho quando você roda o `testarConfiguracao` (item 4).

## 2. Colar o código

1. Na planilha deste projeto, abra **Extensões > Apps Script**. Abre um editor com um arquivo
   `Código.gs`.
2. Apague tudo o que estiver em `Código.gs` e cole o conteúdo de [Codigo.gs](Codigo.gs).
3. Clique no **+** ao lado de "Arquivos" > **Script** e dê o nome `Logica` (o editor põe o `.gs`).
   Cole o conteúdo de [Logica.gs](Logica.gs).
4. Do mesmo jeito, crie os scripts `Relatorio` e `Menu` e cole [Relatorio.gs](Relatorio.gs) e
   [Menu.gs](Menu.gs). Depois clique no **+** > **HTML**, dê o nome `Janela` (o editor põe o `.html`)
   e cole [Janela.html](Janela.html). Os quatro arquivos (`Codigo`, `Logica`, `Relatorio` e `Menu`)
   trabalham juntos: falta um, e o recebimento ou o menu param.
5. Clique na engrenagem (**Configurações do projeto**) e marque
   **"Mostrar arquivo de manifesto 'appsscript.json' no editor"**. Volte ao editor (ícone `< >`),
   abra `appsscript.json`, apague tudo e cole o conteúdo de [appsscript.json](appsscript.json).
6. Clique em **Salvar** (ícone de disquete).

Não copie a pasta `tests/` nem este arquivo. Eles servem só para conferir o código no computador.

## 3. Propriedades do script: pasta das fotos

Na engrenagem (**Configurações do projeto**), desça até **Propriedades do script** e clique em
**Adicionar propriedade do script**:

| Propriedade | Valor |
|-------------|-------|
| `PASTA_FOTOS_ID` | O código da pasta das fotos (pode colar o link inteiro). |

Clique em **Salvar propriedades do script**. As propriedades do relatório (`URL_GERADOR` e
`CHAVE_GERADOR`) estão no item 7.

## 4. Conferir e dar as permissões

1. No editor, abra `Codigo.gs`, escolha **testarConfiguracao** na lista de funções (ao lado de
   "Depurar") e clique em **Executar**.
2. O Google pede permissão. Clique em **Revisar permissões**, escolha a conta dona da planilha e,
   na tela "O Google não verificou este app", clique em **Avançado > Acessar (não seguro)**.
   Isso é normal: o "app" é o seu próprio script. Clique em **Permitir**.
3. No **Registro de execução** deve aparecer
   `Tudo certo. Pasta das fotos: "...". Aba "Lançamentos" com ... lançamento(s). Aba "Acessos": ... celular(es) liberado(s).`
   Se aparecer um erro, a mensagem diz o que corrigir (em geral, a propriedade `PASTA_FOTOS_ID`).
4. Se aparecer também uma linha como `Linha 3 da aba "Acessos": o código não está no formato do app.`,
   o código dessa linha foi colado errado (pela metade ou com texto a mais). Cole de novo o código
   que o técnico mandou.

**Depois de colar código novo, rode o `testarConfiguracao` de novo.** Se o código novo usa uma
permissão nova, o Google pede autorização outra vez.

## 5. Publicar como app da Web

1. Clique em **Implantar > Nova implantação**. Na engrenagem de "Selecionar tipo", escolha **App da Web**.
2. Preencha:
   - Descrição: `Lançamentos` (qualquer texto);
   - **Executar como: Eu** (a conta dona da planilha);
   - **Quem pode acessar: Qualquer pessoa**.
3. Clique em **Implantar** e copie o **URL do app da Web** (termina em `/exec`). Esse é o
   endereço que vai no `config.js` do app de campo.
4. Teste: abra esse URL numa aba anônima do navegador. Deve aparecer
   `{"ok":true,"servico":"lancamentos"}`.

### Depois de mudar o código

1. Cole o código novo por cima do antigo em cada arquivo que mudou e clique em **Salvar**. Depois
   rode o `testarConfiguracao` (item 4) para dar as permissões novas.
2. Salvar **não** atualiza o app da Web, que recebe os lançamentos do celular. Para publicar a
   mudança sem trocar o endereço:
   **Implantar > Gerenciar implantações** > lápis (editar) > em "Versão", escolha **Nova versão** >
   **Implantar**. Se você fizer uma _Nova implantação_, o endereço muda e o `config.js` do app
   precisa ser atualizado.
3. Se o app também mudou, publique **primeiro o script** e depois o app. Se o app novo chegar
   antes, a fila do celular espera com a mensagem _"O app e a planilha estão em versões
   diferentes"_ e envia sozinha quando o script novo for publicado. O app e este script usam a
   versão 4 do envio, e os de Quissamã, a versão 2: assim, um nunca grava na planilha do outro.
4. Na passagem para a versão 4, cada celular mostra o seu código depois de atualizar o app.
   Libere todos (item 6). Até lá, os lançamentos esperam guardados no celular.

## 6. Liberar o celular de cada técnico

Só grava na planilha o celular que você liberar na aba **Acessos**. Faça isso uma vez para cada
celular, depois de instalar o app nele (item 3 do `app_campo/LEIA-ME.md`).

1. O técnico abre o app. Enquanto o celular não está liberado, aparece em todas as telas um aviso
   amarelo: _"Este celular ainda não pode enviar para a planilha. Mande este código para o
   escritório liberar:"_, com um código como `7KQM-2X9P-H4RT-W8ZD-B3NC`.
2. Ele toca em **Enviar código**, que abre o compartilhar do Android (por exemplo, o WhatsApp), e
   manda para você. Se o botão for **Copiar código**, ele copia e cola na conversa. A mensagem
   chega só com o código.
3. Na planilha, abra a aba **Acessos** e preencha uma linha nova:

   | Coluna       | O que pôr                                                                                                                               |
   | ------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
   | `Código`     | Cole o código que o técnico mandou. Pode ser com ou sem os tracinhos, em maiúsculas ou minúsculas, mas a célula deve ter só o código.   |
   | `Nome`       | Quem é e qual celular, por exemplo `João (Moto G)`. Vai para a coluna "Enviado por" da aba "Lançamentos". Se ficar vazio, vai o código. |
   | `Ativo`      | `sim`, ou marque a caixa de seleção. Vazio ou `não` deixa o celular bloqueado.                                                          |
   | `Último uso` | Deixe em branco. O script preenche com a data e hora da última vez que o celular falou com a planilha.                                  |

4. Na próxima vez que o técnico abrir o app ou voltar para ele, com internet, o aviso some e os
   lançamentos guardados vão sozinhos para a planilha. Se houver lançamentos guardados, ele também
   pode tocar em **Enviar agora**, na tela **Fila**.

A coluna "Enviado por" é criada sozinha. Se a aba "Lançamentos" já tinha lançamentos, ela aparece
no fim do cabeçalho, depois de "Recebido em".

**Bloquear um celular** (perdido, trocado, de quem saiu da equipe): na linha dele, troque `Ativo`
para `não` ou apague a linha. No próximo envio desse celular, a planilha recusa. Os lançamentos
que estiverem nele não se perdem: ficam guardados no celular, com a mensagem _"Este celular não
está liberado para enviar. Fale com o escritório."_, e o aviso amarelo com o código volta. Se você
liberar de novo, eles vão sozinhos.

**Código novo:** num celular novo, com o app instalado de novo ou com os dados do Chrome apagados,
o app pode criar outro código, e o aviso amarelo volta. Libere o código novo numa linha nova e
bloqueie o antigo.

Quem consegue abrir a planilha vê todos os códigos, e cada código funciona como a chave de um
celular. Compartilhe a planilha só com quem precisa.

## 7. Relatório fotográfico (menu Relatório)

O menu **Relatório > Gerar relatório** monta, com **todos os lançamentos da aba "Lançamentos"**, dois
arquivos do Word (.docx):

- **o relatório fotográfico** (`<nome>.docx`): a capa e uma página por serviço (endereço, data, fotos de
  antes e depois e material usado). Quando o técnico manda mais de uma foto de um lado (até 3), a 1ª fica na
  página do serviço e as outras vão numa página logo depois ("Antes 2", "Depois 2"...);
- **o saldo de materiais**, à parte (`<nome> - saldo de materiais.docx`): o disponibilizado, o utilizado e o
  saldo de cada material no período do relatório.

Os dois vão para uma pasta com o nome do relatório, dentro da pasta **Relatórios** (ao lado da planilha,
criada no primeiro relatório), junto com as ocorrências, se houver. Um nome repetido vira `Nome (2)`: nada de
um relatório anterior é substituído. Abrem no Word como estão, com a fonte do relatório dentro do arquivo, e
podem ser editados (por exemplo, para colar uma foto que faltou).

Quem monta os arquivos é o gerador do relatório, um programa na nuvem (AWS), igual ao de Quissamã mas
separado dele. Antes de usar o menu pela primeira vez:

1. Publique o gerador: [docs/lancamento_offline/servidor_gerador.md](../docs/lancamento_offline/servidor_gerador.md).
   No fim aparece a **URL do gerador**. Ali também está como compartilhar a pasta das fotos com a conta
   de serviço (sem isso, o relatório sai sem as fotos).
2. Em **Propriedades do script** (item 3), acrescente:

   | Propriedade     | Valor                                                                   |
   | --------------- | ----------------------------------------------------------------------- |
   | `URL_GERADOR`   | A URL do gerador (começa com `https://` e termina em `.on.aws`).        |
   | `CHAVE_GERADOR` | O código secreto que você gerou ao publicar o gerador (passo 3 de lá). |

3. No editor, abra `Menu.gs`, escolha **testarGerador** na lista de funções e clique em **Executar**.
   O Google pede as permissões novas (como no item 4). No **Registro de execução** deve aparecer
   `Tudo certo. Gerador respondendo.`
4. Recarregue a planilha. O menu **Relatório** aparece ao lado de "Ajuda".

### Gerar e fechar o relatório

1. **Confira o celular de cada técnico:** a fila do app deve mostrar "Tudo enviado".
2. Abra **Relatório > Gerar relatório**. A janela mostra quantos lançamentos vão entrar, de que data a
   que data, a sugestão de nome do arquivo e a prévia do saldo de materiais. Os **avisos** (por exemplo,
   material usado sem entrada, ou saldo negativo) não impedem gerar. Os erros, na caixa vermelha, sim:
   corrija o que ela diz e abra a janela de novo.
3. Clique em **Gerar relatório** e espere, sem fechar a janela. Leva até um minuto.
4. Quando aparecer **"Relatório pronto"**, clique em **Baixar o relatório**, **Baixar o saldo** ou **Abrir a
   pasta no Drive** e confira. As **ocorrências** (por exemplo, uma foto que não foi
   encontrada no Drive) aparecem na janela e ficam em `<nome> - ocorrências.txt`, na mesma pasta. A foto
   que faltou aparece no relatório como "Foto não disponível": no Word, dá para colar a foto no lugar. Para
   corrigir algo na planilha, corrija, feche a janela e gere de novo.
5. Clique em **Fechar o relatório**:
   - os lançamentos do relatório vão para o fim da planilha **Lançamentos Antigos** (na mesma pasta,
     criada no primeiro fechamento), com a coluna **Relatório** dizendo em qual relatório entraram, e saem da
     aba "Lançamentos";
   - na aba **Entradas**, a **QUANTIDADE** de cada material passa a ser o saldo.

   Lançamentos que chegarem enquanto você confere ficam na aba, para o próximo relatório. Se preferir
   não fechar agora, clique em **Agora não**: nada muda. Para fechar depois, gere de novo.

Se aparecer _"A planilha mudou desde que o relatório foi gerado"_, alguém mexeu nas linhas do relatório
ou na aba "Entradas" entre gerar e fechar: gere de novo (nada foi apagado).

### A aba "Entradas"

É onde fica o material que a obra recebeu. Ao abrir a janela, o script arruma a aba: põe as colunas na
ordem, usa os nomes de material do app (os mesmos da aba "Lançamentos") e acrescenta, com a quantidade
em branco, os materiais do app que ainda não estão nela.

| Coluna                 | O que é                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `MATERIAL`             | O nome do material, como no app.                                                                                                |
| `UNID.`                | A unidade (`un`, `m` ou `rl`). O script preenche.                                                                                |
| `QUANTIDADE`           | Quanto há na obra para usar. **Quando chegar material, some à quantidade** (sobraram 5 e chegaram 20: ponha 25). Ao fechar um relatório, o script troca pelo saldo. |
| `QUANTIDADE HISTÓRICA` | Tudo o que a obra já recebeu. É uma fórmula: muda sozinha quando você muda a QUANTIDADE e não muda com o uso.                  |

Exemplo: chegaram 20 relés (QUANTIDADE 20, HISTÓRICA 20). O relatório usou 15: ao fechar, a QUANTIDADE
vira 5 e a HISTÓRICA continua 20. Chegam mais 20: você põe 25 na QUANTIDADE e a HISTÓRICA mostra 40.

Duas colunas ficam escondidas no fim (`SALDO DO ÚLTIMO RELATÓRIO` e `HISTÓRICA DO ÚLTIMO RELATÓRIO`):
o script usa as duas para calcular a histórica. Não apague. Para corrigir a histórica de um material,
digite o valor certo na célula dela: o Planilhas avisa que a coluna é protegida (pode continuar), e na
próxima vez que a janela abrir o script ajusta as colunas escondidas e põe a fórmula de volta.

Um material repetido (o mesmo nome em duas linhas) ou uma QUANTIDADE que não é número impedem gerar o
relatório até você corrigir.

### Envio repetido depois de fechar

Se um celular mandar de novo um lançamento que já foi para "Lançamentos Antigos" (o celular não recebeu
a resposta e tentou de novo), o script reconhece e não grava de novo. Por isso o `Codigo.gs` também
mudou: publique a nova versão do app da Web (item 5, "Depois de mudar o código").

## 8. Total de materiais usados

O menu **Relatório > Total de materiais usados** gera um documento do Word independente. A janela
permite escolher os materiais e o nome do arquivo. O documento mantém o layout, as cores, as fontes
e o logo do saldo, com duas colunas: **Material** e **Quantidade histórica utilizada**. As quantidades
usam a formatação numérica brasileira, por exemplo `3,75`.

O relatório copia os valores das colunas **MATERIAL** e **QUANTIDADE HISTÓRICA UTILIZADA** da aba
**Entradas**, identificadas pelo título. Usa os resultados calculados das fórmulas e mantém os
materiais na ordem da aba, inclusive os que têm quantidade zero. Ao gerar, relê esses valores para
usar os dados atuais. Células vazias ou com erro em um material selecionado precisam ser corrigidas.

As quantidades vêm somente dessa coluna de Entradas. O relatório não consulta Lançamentos nem
Lançamentos Antigos, não soma consumos e não calcula novamente a diferença entre outras colunas.
O documento contém o nome do material e a quantidade, sem acrescentar unidades ou período.

Para disponibilizar este relatório:

1. Publique o gerador atualizado na Lambda, incluindo `relatorio/historico.py`. Ele acrescenta a rota
   `POST /gerar-historico` e usa as mesmas propriedades `URL_GERADOR` e `CHAVE_GERADOR`.
2. No Apps Script da planilha, acrescente o script [Historico.gs](Historico.gs) e o HTML
   [JanelaHistorico.html](JanelaHistorico.html), e atualize [Menu.gs](Menu.gs).
   Quem publica pelo clasp já terá esses arquivos incluídos.
3. Salve e reabra a planilha para carregar o novo item do menu.

O arquivo é salvo em **Relatórios > Histórico de Materiais**, com links para baixar e abrir a pasta.
Essa pasta mantém somente o DOCX mais recente: a cada geração, os DOCX anteriores dessa pasta são
enviados para a lixeira depois que o novo arquivo é salvo, mesmo que o nome escolhido seja diferente.
Se a geração ou a gravação do novo arquivo falhar, o histórico anterior é preservado.
Gerar o histórico não fecha relatórios, não movimenta lançamentos, não altera Entradas e não
substitui o relatório fotográfico pendente. Os fotográficos e seus saldos continuam juntos em suas
próprias subpastas de **Relatórios**, com o mesmo nome-base do arquivo fotográfico.

## 9. Relatório diário de materiais

Abra **Relatório > Relatório diário de materiais**, escolha a data e clique em **Gerar relatório**.
São aceitos os dias de segunda a sexta-feira, sem exclusão automática de feriados. A data usada é
a da coluna **Data**, que registra o dia do serviço, e não o carimbo de recebimento do celular.

O script consulta **Lançamentos** e **Lançamentos Antigos** para incluir os serviços já fechados.
Soma os consumos por material, reconhece os nomes antigos e conta uma única vez os registros com o
mesmo ID. Os lançamentos atuais têm prioridade sobre uma cópia arquivada; registros sem ID são
considerados individualmente. Materiais sem consumo ficam fora do documento. Uma quantidade
inválida ou um tipo de material ausente na data escolhida precisa ser corrigido antes de gerar.

O Word usa o layout, as fontes, as cores e o logo do saldo de materiais, com as colunas **Material**
e **Quantidade utilizada**. O dia aparece abaixo do título. A janela oferece os links **Baixar
relatório** e **Abrir pasta**.

Ao lado da planilha, a pasta **Relatório Diário** recebe uma nova subpasta por geração, por exemplo:

```text
Relatório Diário/
  2026-12-10__Relatório diário de materiais/
    Relatório diário de materiais - 10-12-2026.docx
```

Repetir a geração cria outra subpasta, com um sufixo no nome, e preserva os documentos anteriores.
A consulta não altera nem apaga registros, não prepara Entradas e não fecha o relatório fotográfico.
Se Lançamentos Antigos estiver configurada, mas inacessível, o diário avisa em vez de gerar um total
incompleto. A primeira tela abre sem ler os lançamentos; a consulta acontece após escolher a data.

Para disponibilizar: publique a Lambda com a rota `POST /gerar-diario` de `relatorio/diario.py`, envie
[Diario.gs](Diario.gs), [JanelaDiario.html](JanelaDiario.html) e [Menu.gs](Menu.gs) ao Apps Script e
reabra a planilha. São usadas as mesmas propriedades `URL_GERADOR` e `CHAVE_GERADOR` dos outros
relatórios. O clasp inclui os novos arquivos automaticamente.

## O que o app recebe como resposta

Para quem for mexer no app de campo:

| Situação                                                                      | Resposta                                                              | O que o app faz                                                     |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Gravou                                                                        | `{"ok": true, "id": "...", "linha": 42, "duplicado": false}`          | Marca como enviado                                                  |
| Esse ID já estava na planilha                                                 | `{"ok": true, ..., "duplicado": true}`                                | Marca como enviado (não grava de novo)                              |
| Erro nos dados (campo vazio, foto com defeito)                                | `{"ok": false, "erro": "...", "temporario": false}`                   | Mostra o erro; o técnico corrige ou apaga                           |
| Falha passageira (Google fora do ar, pasta mal configurada, planilha ocupada) | `{"ok": false, "erro": "...", "temporario": true}`                    | Mostra a mensagem e tenta de novo sozinho                           |
| App e script em versões diferentes                                            | `{"ok": false, "erro": "...", "temporario": true}`                    | Espera e tenta de novo sozinho                                      |
| Celular não liberado ou bloqueado na aba "Acessos"                            | `{"ok": false, "erro": "...", "temporario": true, "liberado": false}` | Deixa pendente, mostra o aviso com o código e tenta de novo sozinho |
| Pergunta do app se o celular está liberado (`"consulta": "acesso"`)           | `{"ok": true, "liberado": true}`                                      | Esconde o aviso e envia o que está na fila                          |

O script confere nesta ordem: a versão, o código do celular e só depois os dados. Assim, o app
antigo, que não manda código, recebe a mensagem de versões diferentes. A pergunta não leva fotos e
não grava nada em "Lançamentos".

## Acrescentar um campo

Os campos ficam na lista `CAMPOS`, em `Logica.gs`. Para acrescentar um:

1. Acrescente uma linha na lista, por exemplo:
   `{ chave: "braco_qtd", coluna: "Braço para iluminação (QTD)", nome: "a quantidade de braços", tipo: "numero" },`
   - `chave`: nome do campo no envio do app (sem acento nem espaço);
   - `coluna`: título da coluna na planilha;
   - `nome`: como o campo aparece nas mensagens de erro ("Falta a quantidade de...");
   - `obrigatorio: true` recusa o envio sem esse campo. Sem isso, aceita vazio;
   - `tipo`: `"texto"` (o padrão, pode omitir), `"numero"` (vira número na planilha, dá para
     somar; aceita "1,5") ou `"data"`;
   - num material, para o relatório (item 7): `unidade` quando não for `"un"` (por exemplo, `"m"`);
     num material com tipos (como lâmpada e reator), o campo do tipo leva `opcoes` (os tipos, com o
     mesmo texto de `campos.js`) e o da quantidade leva `material` (a chave do campo do tipo). Num
     material de um tipo só, o nome no relatório é o título da coluna sem o "(QTD)" do fim.
2. Publique a nova versão do script (item 5, "Depois de mudar o código").
3. Acrescente o mesmo campo no app de campo (`campos.js`) e publique o app.

Não precisa mexer na planilha: a coluna é criada sozinha no fim do cabeçalho no próximo envio.
Prefira campo opcional (sem `obrigatorio`) enquanto houver celular com a versão antiga do app, que
não manda o campo novo.

As opções das listas (tipos de lâmpada, reator etc.) ficam no app, em `campos.js`, e também aqui, em
`Logica.gs` (`TIPOS_LAMPADA`, `TIPOS_REATOR`...): o relatório usa essas listas para montar a aba
"Entradas". Mude nos dois lugares, com o mesmo texto; os testes do app conferem.

O script também aceita títulos de coluna com ":" no fim e maiúsculas diferentes, como os do Forms
("Logradouro:", "Bairro:").

A checagem do código do celular fica na função `autorizado(dados)`, em `Codigo.gs`. A busca do
código na aba "Acessos" (`procurarAcesso`) e o ajuste do código colado ou digitado
(`normalizarCodigo`) ficam em `Logica.gs`.

## Conferir o código no computador

Com o [Node.js](https://nodejs.org) 18 ou mais novo, na pasta do projeto:

```
node --test "apps_script/tests/*.test.js"
```

Os testes usam uma imitação dos serviços do Google. Não mexem na planilha de verdade. Com o gerador
do relatório instalado no computador ([docs/lancamento_offline/servidor_gerador.md](../docs/lancamento_offline/servidor_gerador.md),
"Rodar no computador"), o teste de ponta a ponta também roda: o menu imitado chama o gerador de
verdade, salva o relatório e o saldo (.docx) e fecha o relatório:

```
PYTHON_GERADOR=.venv/bin/python node --test "apps_script/tests/*.test.js"
```

## Opção avançada: clasp

Quem já usa o [clasp](https://github.com/google/clasp) pode enviar os arquivos pela linha de
comando em vez de copiar e colar. Crie `apps_script/.clasp.json` com
`{"scriptId": "<ID do script>", "rootDir": "."}` (o ID está na engrenagem do editor) e rode
`clasp push` dentro de `apps_script/`. O `.claspignore` já deixa de fora os testes e este arquivo,
e o `.clasp.json` não vai para o git. Depois, publique a nova versão como no item 5.
