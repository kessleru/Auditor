import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['development'] },
  // Sem novas tentativas automáticas de página nos testes (ADR 0020); quem testa isso passa
  // `pageRetryDelaysMs` ao montar o app.
  test: { environment: 'node', env: { PAGE_RETRY_DELAYS_MIN: '' } },
});
