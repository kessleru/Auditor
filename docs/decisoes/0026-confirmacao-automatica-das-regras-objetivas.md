# 0026 — Confirmação automática das regras objetivas

- **Status:** aceita (pedido do autor)
- **Data:** 12/12/2026

## Contexto

A ADR 0025 tirou o falso positivo das regras objetivas, mas os achados delas continuavam na
lista de validação, à espera de um clique em "Confirmar" que não podia ter outro resultado. No
IFAC, 12 dos 77 problemas eram desse tipo; somados à verificação assistiva e às tarefas-alvo,
viravam trabalho manual sem valor de pesquisa.

## Decisão

1. Na coleta, achado de regra da lista `OBJECTIVE_RULES` (ADR 0025) entra já como `confirmed`,
   com `validated_automatically = true`, `validated_at` da gravação e sem `validated_by`.
2. A migração 0014 faz o mesmo com os achados **pendentes** dessas regras nas coletas já feitas.
   Confirmações manuais e falsos positivos registrados antes não mudam.
3. A aba de validação mostra só o que depende de julgamento; o total dos confirmados
   automaticamente aparece ao lado, e eles seguem visíveis nas páginas com marcações, com o selo
   "Confirmado automaticamente".
4. Como estão confirmados, aparecem na visão pública e contam nas métricas como os demais.

## Implicações para a pesquisa

- A validação manual passa a cobrir só as regras que dependem de interpretação (contraste,
  alvo de toque, estrutura ARIA montada por script...). É nelas que se mede a taxa de
  confirmação.
- Na visão pública, portais fora da subamostra passam a mostrar os problemas das regras
  objetivas, e só esses, porque os demais aguardam validação.
