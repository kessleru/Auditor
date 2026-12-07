# 0020 — Novas tentativas automáticas e planos B contra falhas passageiras

- **Status:** aceita
- **Data:** 07/12/2026

## Contexto

Portais lentos ou fora do ar por alguns minutos (ex.: CEFET-MG respondendo em mais de 20 s)
faziam a descoberta e páginas da coleta falharem, e o auditor precisava voltar e clicar em
"tentar de novo". O autor quer o sistema resistente a erros e o mínimo de acompanhamento manual,
sem mudar a qualidade da auditoria.

## Decisão

1. **Cliente HTTP do crawler:** a nova tentativa que já existia (ADR 0012) agora espera o dobro
   (20 s → 40 s). Tempo esgotado aparece em português, com `[timeout]`.
2. **Descoberta:** falha passageira (tempo esgotado, rede, DNS, 5xx/429) volta sozinha para a fila
   5, 20 e 60 min depois (até 4 tentativas). `discovery_runs.attempt` e `not_before` guardam isso,
   e a tela mostra quando será a próxima, com o erro anterior. "Tentar agora" antecipa. A fila
   continua no banco e sobrevive a reinício. Proibição do robots.txt, domínio errado ou falta de
   configuração não voltam para a fila.
3. **Coleta:** antes de fechar, as páginas que falharam por motivo passageiro (tempo esgotado,
   rede, navegador, 5xx/429) voltam para a fila 10 e depois 30 min mais tarde
   (`PAGE_RETRY_DELAYS_MIN=10,30`; vazio desliga). `collection_pages.attempt` registra a tentativa
   que valeu. 404, página fora do domínio e arquivo que não é HTML não voltam. "Tentar de novo"
   numa página agendada roda já.

## Por quê

É o mesmo "tentar de novo" que o auditor já fazia à mão (seção 3.2), com o mesmo método: mesma
URL, mesmo navegador, mesmo axe, mesma espera `networkidle` de 30 s. A espera da coleta **não**
aumenta: isso mudaria o método (decisão 1 em aberto no CONTINUAR). Portal que continua falhando
segue como ausência de dado, nunca 0%. A tentativa fica registrada para o relatório de
confiabilidade. O user-agent nunca muda (ADR 0012).
