import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { defineConfig } from 'vitest/config';

/**
 * Versão mostrada no rodapé: a do build do Docker (APP_VERSION, passada pelo auditoria.sh) ou,
 * fora dele, o último commit. Sem nenhum dos dois, "dev".
 */
function appVersion(): string {
  if (process.env.APP_VERSION) return process.env.APP_VERSION;
  try {
    return execSync("git log -1 --format='%h de %cd' --date=format-local:'%d/%m/%Y às %H:%M'", {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    return 'dev';
  }
}

const apiProxy = { '/api': process.env.API_URL ?? 'http://localhost:3333' };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __APP_VERSION__: JSON.stringify(appVersion()) },
  server: {
    // API_URL permite apontar para outra instância (ex.: verificação com dados de teste).
    proxy: apiProxy,
    // Só em desenvolvimento: aceita o endereço encaminhado do GitHub Codespaces (porta privada).
    allowedHosts: ['.app.github.dev'],
  },
  // O build servido por `vite preview` é o que os testes de ponta a ponta usam.
  preview: { proxy: apiProxy },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // e2e/ é do Playwright (`npm run test:e2e`); o Vitest só roda os testes de src/.
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
