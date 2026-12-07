import type { HighContrast, PagePass, PageViewerMarker } from '@auditoria-rf/contracts';
import { Check, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Badge, cn } from '../../components/ui';
import { usePagePasses } from './api';

// Partes do painel do visualizador: problemas agrupados por regra, o que passou e o teste do
// modo de alto contraste do portal (ADR 0022).

export interface MarkerGroup {
  ruleId: string;
  title: string;
  markers: PageViewerMarker[];
}

/** Agrupa os achados pela regra, na ordem do primeiro de cada uma. */
export function groupMarkers(markers: PageViewerMarker[]): MarkerGroup[] {
  const groups = new Map<string, MarkerGroup>();
  for (const marker of markers) {
    const group = groups.get(marker.ruleId) ?? {
      ruleId: marker.ruleId,
      title: marker.title,
      markers: [],
    };
    group.markers.push(marker);
    groups.set(marker.ruleId, group);
  }
  return [...groups.values()];
}

const elementsText = (n: number) => (n === 1 ? '1 elemento' : `${n} elementos`);

/**
 * O que passou na página: regras aprovadas pelo axe, com um botão que marca em verde os
 * elementos aprovados (para conferir à mão). Fechado por padrão; só busca quando abre.
 */
export function PassesPanel({
  passesUrl,
  shownRule,
  onShow,
  Heading,
}: {
  passesUrl: string | null;
  shownRule: string | null;
  onShow: (pass: PagePass | null) => void;
  Heading: 'h3' | 'h4';
}) {
  const [open, setOpen] = useState(false);
  const passes = usePagePasses(passesUrl, open);
  if (!passesUrl) return null;
  const rules = passes.data?.rules ?? [];
  return (
    <details
      className="group rounded-md border border-border"
      onToggle={(e) => {
        const isOpen = (e.currentTarget as HTMLDetailsElement).open;
        setOpen(isOpen);
        if (!isOpen && shownRule) onShow(null);
      }}
    >
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 px-3 py-2 text-body font-medium text-text [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden="true"
          size={16}
          className="shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        O que passou nesta página
        {passes.data ? ` (${rules.length} regras)` : null}
      </summary>
      <div className="flex flex-col gap-2 border-t border-border p-3">
        <Heading className="sr-only">Regras em que a página passou</Heading>
        <p className="text-label text-text-muted">
          O axe aprovou estes itens. &quot;Mostrar&quot; marca em verde, na página, os elementos
          aprovados, para conferir à mão.
        </p>
        {passes.isPending ? (
          <p className="text-label text-text-muted">Carregando…</p>
        ) : passes.isError ? (
          <p className="text-label text-critical-text">
            Não foi possível carregar: {passes.error.message}
          </p>
        ) : rules.length === 0 ? (
          <p className="text-label text-text-muted">Nenhuma regra aprovada nesta página.</p>
        ) : (
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">Regras aprovadas, com quantos elementos passaram</caption>
            <thead>
              <tr className="border-b border-border text-label text-text-muted">
                <th scope="col" className="py-1 pr-2 font-medium">
                  Regra
                </th>
                <th scope="col" className="py-1 pr-2 font-medium">
                  Elementos
                </th>
                <th scope="col" className="py-1 font-medium">
                  <span className="sr-only">Na página</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => {
                const shown = shownRule === rule.ruleId;
                return (
                  <tr key={rule.ruleId} className="border-b border-border align-top last:border-0">
                    <td className="py-1.5 pr-2">
                      <span className="flex items-start gap-1.5">
                        <Check
                          aria-hidden="true"
                          size={14}
                          strokeWidth={2.5}
                          className="mt-1 shrink-0 text-ok"
                        />
                        <span className="flex flex-col">
                          <span className="text-label text-text">
                            <span className="sr-only">Passou: </span>
                            {rule.title}
                          </span>
                          <span className="text-label text-text-muted">
                            {rule.wcagCriteria ? `WCAG ${rule.wcagCriteria} · ` : ''}
                            <a
                              href={rule.helpUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-accent-text underline underline-offset-2"
                              aria-label={`${rule.ruleId}: documentação do axe (abre em nova aba)`}
                            >
                              {rule.ruleId}
                            </a>
                          </span>
                        </span>
                      </span>
                    </td>
                    <td className="py-1.5 pr-2 text-label text-text tabular-nums">{rule.count}</td>
                    <td className="py-1.5">
                      {rule.count > 0 ? (
                        <button
                          type="button"
                          aria-pressed={shown}
                          aria-label={`${shown ? 'Esconder' : 'Mostrar'} na página: ${rule.title}`}
                          onClick={() => onShow(shown ? null : rule)}
                          className={cn(
                            'min-h-6 rounded-sm border px-2 text-label',
                            shown
                              ? 'border-ok bg-ok-soft text-ok-text'
                              : 'border-border-strong text-text hover:bg-muted',
                          )}
                        >
                          {shown ? 'Esconder' : 'Mostrar'}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </details>
  );
}

/** Resultado do teste do botão de alto contraste do portal (só para o auditor). */
export function HighContrastNote({ result }: { result: HighContrast | null }) {
  if (!result) return null;
  return (
    <section
      aria-label="Modo alto contraste do portal"
      className="flex flex-col gap-1.5 rounded-md border border-border p-3"
    >
      <p className="flex flex-wrap items-center gap-2 text-label font-medium text-text">
        Modo alto contraste do portal
        {result.found && !result.error ? (
          result.violations === 0 ? (
            <Badge variant="good">Passa em contraste</Badge>
          ) : (
            <Badge variant="critical">Ainda reprova</Badge>
          )
        ) : null}
      </p>
      {result.error ? (
        <p className="text-label text-text-muted">{result.error}</p>
      ) : !result.found ? (
        <p className="text-label text-text-muted">
          O motor não achou um botão de alto contraste nesta página.
        </p>
      ) : (
        <>
          <p className="text-label text-text">
            Botão &quot;{result.control ?? 'sem nome'}&quot; encontrado e acionado. Contraste
            insuficiente: {elementsText(result.before)} na página normal,{' '}
            {elementsText(result.violations)} no modo alto contraste ({result.passes} aprovados
            {result.incomplete ? `, ${result.incomplete} a conferir` : ''}).
          </p>
          {result.detection === 'hidden' ? (
            <p className="text-label text-text-muted">
              O botão estava escondido (menu fechado) e foi acionado por script.
            </p>
          ) : result.detection === 'attribute' ? (
            <p className="text-label text-text">
              O controle não tem nome: foi achado só pela classe ou id &quot;contraste&quot;.
              Confira à mão se é mesmo o alto contraste (e note que, sem nome, o leitor de tela não
              o anuncia).
            </p>
          ) : null}
          {result.usesFilter ? (
            <p className="text-label text-text">
              O modo usa filtro de cor (inversão). O axe não considera filtros ao calcular
              contraste, então os números acima podem não refletir o que se vê: confira à mão.
            </p>
          ) : null}
          {!result.changed ? (
            <p className="text-label text-text-muted">
              O clique não mudou a aparência da página: confira à mão se o modo funciona.
            </p>
          ) : null}
          {result.controlFailsContrast ? (
            <p className="text-label text-text">
              O próprio botão reprova em contraste: quem precisa do modo pode não conseguir ler o
              botão (técnica G174 do W3C).
            </p>
          ) : null}
          {result.failing.length > 0 ? (
            <details>
              <summary className="min-h-6 cursor-pointer text-label text-accent-text underline underline-offset-2">
                Elementos que continuam reprovados
              </summary>
              <ul className="mt-1 flex flex-col gap-1">
                {result.failing.map((f) => (
                  <li
                    key={f.selector}
                    className="font-mono text-code break-all text-text-muted"
                    title={f.selector}
                  >
                    {f.html}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <p className="text-label text-text-muted">
            Fica à parte: a conformidade da página é a da versão que abre por padrão.
          </p>
        </>
      )}
    </section>
  );
}
