# 0023 — Páginas que não são o portal, recuo da rede ociosa e animações congeladas

- **Status:** aceita (o recuo e o congelamento foram aprovados pelo autor, pois mudam a seção 3.2.1 do plano)
- **Data:** 07/12/2026

## Contexto

Rodamos o motor contra cerca de 30 páginas falsas, cada uma reproduzindo uma situação de portal
real, e depois contra 7 portais da Rede Federal. A comparação mostrou erros que afetam a validade
dos dados:

| Situação | Antes | Efeito |
|---|---|---|
| Widget que nunca deixa a rede ociosa (VLibras, chat, analytics) | página falhava por tempo esgotado | portal sem dado sem motivo real |
| Desafio antirrobô no **mesmo** domínio ("Just a moment…") | auditado como página: 0 problemas | conformidade inflada |
| 404 disfarçado (HTTP 200, "Página não encontrada") | auditado: 0 problemas | conformidade inflada |
| Redireciona para login | auditava a tela de login | página errada |
| Página vazia / só "habilite o JavaScript" | 0 problemas | conformidade inflada |
| Conteúdo que chega por script depois da rede ociosa; redirecionamento por script | avaliava a tela intermediária ou falhava | página errada ou sem dado |
| Banner com animação de opacidade | contraste reprovado no meio do fade, variando entre coletas | falso positivo, não reprodutível |
| Script em laço infinito | a coleta travava para sempre | coleta parada |
| Alto contraste só "Contraste", checkbox/interruptor, em menu fechado, só ícone, por filtro, com recarga | não achava ou mostrava resultado enganoso | teste da ADR 0022 incompleto |

## Decisão

1. **Rede ociosa com recuo.** `goto` espera o evento `load` e depois a rede ociosa, dentro do
   mesmo prazo de 30 s. Se a rede nunca ficar ociosa, a página é avaliada assim mesmo, e
   `collection_pages.load_state = 'load'` registra o recuo. A tela e a CLI mostram quantas
   páginas foram avaliadas assim, para a seção de limitações.
2. **Esperar o conteúdo assentar.** A espera termina com 1 s sem nós entrando ou saindo do DOM,
   ou em no máximo 5 s. Página vazia ganha mais 5 s. Redirecionamento por script no meio da
   espera: o motor espera a nova página e confere de novo.
3. **Não auditar o que não é a página** (`page-checks.ts`). O motor falha com motivo próprio
   (novos `failureKind`: `challenge`, `login`, `soft_404`, `empty`) quando acontece um destes casos:
   - **desafio antirrobô:** pelo título ou, em página curta, pelo texto ou pela marcação típica
     de WAF/CDN;
   - **login:** redirecionamento para `/login`, `/cas`, `/entrar`… ou campo de senha em página
     curta, como diz a seção 3.1.5;
   - **404 disfarçado:** o título ou o `<h1>` inteiro dizem "não encontrada";
   - **página vazia:** menos de 10 caracteres de texto e nenhuma mídia.

   Desafio conta como "bloqueou a ferramenta" na visão pública, e o motor nunca tenta contorná-lo.
4. **Animações congeladas.** Antes do axe (e do axe do alto contraste), toda animação ou
   transição CSS e da Web Animations API vai para o estado final. Animação infinita para no fim
   do primeiro ciclo.
5. **Teto da análise.** A navegação mais 120 s. Passou disso, o contexto do navegador é fechado e
   a página falha com motivo "muito grande ou travada". Medimos o custo: o axe 4.13 leva cerca de
   17 s com 2.000 links e 116 s com 6.000; metade desse tempo é da regra `target-size`, que não
   desligamos.
6. **Alto contraste (ADR 0022).** O motor também acha o controle quando o nome inteiro é
   "Contraste", quando é checkbox, `role=switch` ou `menuitem`, ou quando está num menu fechado
   (aciona por script, `detection: 'hidden'`). Sem nome, acha só pela classe ou id
   (`detection: 'attribute'`, e avisa para conferir à mão). A mudança de aparência é detectada
   pelas cores de até 300 elementos, o que também vale quando o modo recarrega a página. O teste
   avisa quando o modo usa filtro CSS (`usesFilter`), que o axe não considera.

## Por quê

- Página que não é o portal registrada como "0 problemas" é o pior erro possível para o estudo:
  sobe a média sem que ninguém perceba. Ausência de dado é a regra do plano (seção 3).
- Toda heurística tem o caso parecido que **não** pode disparar, e esse caso está nos testes
  (`page-checks.test.ts`): frase de bloqueio no meio de página longa, `/acesso-a-informacao`,
  `/entrar-em-contato`, caixa de senha num portal cheio de conteúdo, "404" no meio do texto.
- A documentação e a comunidade do Playwright desaconselham `networkidle` como critério único: com
  tráfego contínuo, o evento nunca chega.
- Congelar as animações torna o resultado reprodutível. O estado final é o que a pessoa lê
  quando a animação para.

## Limites

- Animação feita por script (`setInterval` mudando estilo) não é congelada.
- Tela de "carregando" que some por tempo (e não pelo evento load) e demora mais que a espera
  pode ainda aparecer na avaliação.
- O IFTM bloqueia o servidor de testes pela proteção da Radware (perfdrive). O motor registra
  "fora do domínio" e não contorna.
