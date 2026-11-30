# Design do app de campo ("Manutenção")

Contexto para quem for mexer na aparência do app em `app_campo/`. O código (`estilo.css`) é a fonte da verdade; este arquivo explica o porquê.

## Para quem e para quê

- **Quem:** o técnico de manutenção de iluminação pública, no Android dele, na rua, muitas vezes com uma mão só, sob sol forte, às vezes sem internet.
- **A única tarefa:** registrar um serviço feito (fotos do antes e do depois, endereço, data e material usado) e ter certeza de que ele não se perde.
- **O que o app precisa transmitir:** "o que você salvou está guardado e vai chegar". Por isso o estado da conexão e o número de itens aguardando ficam sempre visíveis no topo.

## Identidade

Paleta da SENCO (manual de marca):

| Papel | Cor | Uso no app |
|---|---|---|
| Sunglow (Pantone 1225 C) | `#ffc844` | Faixa do topo, faixa zebrada, anel de foco. É a "moldura" da marca. |
| Midnight Blue (Pantone 2755 C) | `#211261` | Texto, botão principal, faixa zebrada. É a cor da ação. |
| Branco | `#ffffff` | Fundo da área de trabalho (leitura no sol). |

Os cinzas são levemente azulados (matiz do Midnight Blue) para combinar com a marca. Vermelho e verde aparecem só para situação (erro, enviado), sempre junto com texto.

**Elemento de assinatura:** a faixa zebrada amarelo e azul embaixo do topo, como a fita de obra do material da marca. É o único enfeite do app.

**Marca:** o símbolo azul da SENCO (`icones/marca.png`) ao lado de "Manutenção", no topo. O logo completo não entra, porque as partes amarelas dele somem no topo amarelo e "engenharia" fica ilegível em 32 px. Ícone da tela inicial: símbolo azul sobre fundo amarelo.

## Regras

- Três tamanhos de letra: 24 px (título), 18 px (texto, campos e botões), 15 px (rótulos e detalhes). Letra do sistema (Roboto no Android): nada para baixar, funciona offline.
- Alvos de toque com pelo menos 48 px. Campos com 56 px e botão principal com 60 px.
- Alto contraste para o sol: texto principal Midnight sobre branco (cerca de 15:1).
- Espaçamento em degraus de 4, 8, 12, 16, 24, 32 e 48 px. Mais espaço entre grupos do que dentro deles.
- Fila em lista simples com divisórias, sem cartões.
- Fotos: tocar no quadro abre **direto a câmera** (`capture`); embaixo dele, "Escolher da galeria" abre o seletor de fotos. No Android 14 ou mais novo, o seletor do sistema não oferece a câmera, por isso são dois caminhos. (04/11/2026)
- Até 3 fotos de cada lado (24/11/2026). A 1ª ocupa o quadro, com a faixa "Antes · principal"; as outras ficam menores, embaixo. Cada foto tem o × para remover, que pede confirmação (uma foto do antes não dá para tirar de novo). Com uma foto, o quadro grande vira um botão tracejado "Tirar foto", menor; com 3, os dois caminhos somem e aparece "Máximo de 3 fotos". Acima das fotos, a dica "Até 3 fotos de cada lado. A 1ª é a principal."
- Formulário: a data do serviço no topo (já vem com hoje), depois as fotos, o endereço (Nº obrigatório; sem número, "s/n") e, numa seção "Material usado", os materiais da planilha de consumo, todos opcionais. (04/11/2026: antes a data vinha depois do endereço.)
- Campos de número digitado (todas as quantidades e os metros de cabo) abrem o teclado numérico e só aceitam algarismos; os de metros aceitam também uma vírgula (1,5). Nenhum campo usa mais botões de quantidade. (16/11/2026)
- O "Próximo" do teclado (Enter) leva ao campo seguinte, pulando os bloqueados; no último, só fecha o teclado. Ele nunca salva o lançamento: só o botão Salvar salva. Na caixa de Observações, o Enter quebra a linha. (18/11/2026)
- Escolhas curtas (até umas 4 opções) em botões lado a lado: um toque, sem abrir nada. O escolhido fica azul; tocar de novo desmarca. Listas compridas (lâmpada, reator, cabo) numa lista que abre por cima, começando em "Não usou". Nelas a tela mostra o tipo sem o começo que o rótulo já diz ("Vapor de sódio 150W/220V" no campo Reator): o nome inteiro da planilha de consumo não cabe na lista fechada, e a parte cortada seria a potência. A planilha recebe o nome inteiro. (16/11/2026)
- A quantidade fica colada ao material (12 px); entre um material e o seguinte, 32 px. Campos de número digitado são estreitos. Com o material em "Não usou", a quantidade (ou os metros) fica bloqueada, com o rótulo e a borda apagados.
- Aviso do código do celular: enquanto o escritório não libera o celular, um aviso amarelo (como o de pendências antigas) fica logo abaixo do topo, em todas as telas. O código vem numa caixa branca, para ler bem no sol, em letra de largura fixa e negrito (18 px), e há um único botão, secundário: "Enviar código" (abre o compartilhar do Android) ou "Copiar código". O aviso nunca impede de lançar: o formulário e a fila funcionam como sempre. (17/11/2026)
- Sem modo escuro, sem degradês, sem animação além de um esmaecer curto do recado (desligado com "reduzir movimento").

## Não fazer

- Texto cinza sobre amarelo, amarelo como cor de texto, ou amarelo como único sinal de algo.
- Ícone ao lado de tudo. Os ícones ficam só nas fotos (câmera) e na situação da fila.
- Mais de um botão principal por tela.
- Textos técnicos ("sincronização", "requisição", "servidor"). Falar como o técnico: "enviar", "planilha", "internet".
