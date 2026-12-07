# 0019 — Confirmação em lote por regra

- **Status:** aceita
- **Data:** 07/12/2026

## Contexto

Portais com centenas de problemas distintos tornam a validação um a um lenta, e boa parte das
regras do axe é objetiva (imagem sem `alt`, contraste medido). O autor quer o mínimo de trabalho
manual sem perder a qualidade da auditoria.

## Decisão

- Na aba de validação, com uma regra escolhida no filtro, o auditor confirma de uma vez os
  problemas **pendentes** dessa regra no portal (`POST
  /collections/:id/institutions/:institutionId/rule-validations`). A tela pergunta antes.
- Só confirma. Falso positivo continua um a um, com justificativa (seção 3.4 do plano), e nunca é
  sobrescrito pelo lote.
- Cada achado confirmado assim fica com `findings.validated_in_batch = true`, e o selo diz
  "Confirmado em lote". Validar um a um grava `false`.
- Continua por portal (seção 5.2.1): o lote nunca mistura portais.

## Por quê

A taxa de confirmação é resultado da pesquisa. Confirmar sem olhar cada cartão pode inflar essa
taxa, então o modo da confirmação fica registrado: a análise pode separar as confirmações em lote
das individuais, ou relatar a proporção nas limitações. Nada é aplicado sem ação do auditor.
