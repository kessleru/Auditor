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
  // Sem botão: uma linha só, sem cartão.
  if (!result.found && !result.error)
    return <p className="text-label text-text-muted">Modo alto contraste: botão não encontrado.</p>;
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
      ) : !result.found ? null : (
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

/**
 * Para link ou botão sem nome acessível, diz por que, lendo o código salvo: a pessoa vê "Mais
 * notícias" na tela, mas o texto pode estar numa imagem sem `alt`, escondido do leitor de tela
 * (`aria-hidden`) ou só no CSS. `null` quando não é o caso ou não dá para saber pelo código.
 */
export function explainMissingName(ruleId: string, html: string): string | null {
  if (ruleId !== 'link-name' && ruleId !== 'button-name') return null;
  const el = new DOMParser().parseFromString(html, 'text/html').body.firstElementChild;
  if (!el) return null;
  const what = ruleId === 'link-name' ? 'O link' : 'O botão';
  const imgs = [...el.querySelectorAll('img')];
  const noAlt = imgs.filter((img) => !(img.getAttribute('alt') ?? '').trim());
  const hiddenText = [...el.querySelectorAll('[aria-hidden="true"]')]
    .map((n) => (n.textContent ?? '').trim())
    .filter(Boolean);
  const visibleText = (el.textContent ?? '').trim();
  if (noAlt.length > 0 && !visibleText) {
    return `${what} é só uma imagem sem texto alternativo (alt vazio ou ausente). Quem enxerga lê o que está desenhado na imagem; o leitor de tela anuncia só "link", sem dizer para onde vai. É erro real: a correção é um alt descrevendo o destino.`;
  }
  if (
    hiddenText.length > 0 &&
    hiddenText.join('').replace(/\s+/g, '') === visibleText.replace(/\s+/g, '')
  ) {
    return `${what} tem o texto "${hiddenText.join(' ').slice(0, 60)}", mas ele está com aria-hidden="true", ou seja, escondido do leitor de tela. Na tela aparece; para quem usa leitor, o nome fica vazio.`;
  }
  if (el.querySelector('svg, i, span[class*="icon"], span[class*="fa-"]') && !visibleText) {
    return `${what} tem só um ícone (svg ou fonte de ícones), sem texto, aria-label nem title. Na tela o ícone se entende; o leitor de tela não tem o que anunciar.`;
  }
  if (!visibleText && imgs.length === 0) {
    return `${what} não tem conteúdo no código. Se na tela aparece um texto, ele vem do CSS (::before/::after ou imagem de fundo), que não entra no nome acessível. Também pode ser um link vazio sobreposto a um card (padrão "card clicável"), que o teclado e o leitor de tela alcançam sem nome.`;
  }
  return null;
}

/** Lista dos elementos que continuam reprovados em contraste no modo alto contraste. */
export function ContrastFailures({
  headingId,
  Heading,
  failing,
  total,
  statuses,
  selected,
  onSelect,
}: {
  headingId: string;
  Heading: 'h2' | 'h3';
  failing: HighContrast['failing'];
  total: number;
  statuses: Record<number, string>;
  selected: number | null;
  onSelect: (id: number) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Heading id={headingId} className="text-section text-text">
        Ainda reprovados no alto contraste ({total})
      </Heading>
      <p className="text-label text-text-muted">
        Só a regra de contraste, medida depois de acionar o modo. Fica à parte: não entra na
        conformidade nem na validação.
        {total > failing.length ? ` Mostrando os primeiros ${failing.length}.` : ''}
      </p>
      {failing.length === 0 ? (
        <p className="text-body text-text">Nenhum elemento reprovado em contraste neste modo.</p>
      ) : (
        <ol className="flex flex-col gap-1">
          {failing.map((f, i) => {
            const id = i + 1;
            const located = statuses[id];
            const unmarked = located !== undefined && located !== 'found' && located !== 'tiny';
            return (
              <li key={f.selector + i}>
                <button
                  type="button"
                  aria-current={selected === id ? 'true' : undefined}
                  aria-label={`${id}. ${elementLabel(f.html)}${unmarked ? ', sem marcação' : ''}`}
                  onClick={() => onSelect(id)}
                  className={cn(
                    'flex w-full items-start gap-2 rounded-md border px-2 py-1.5 text-left',
                    selected === id
                      ? 'border-accent bg-accent-soft'
                      : 'border-transparent hover:bg-muted',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-sm bg-critical text-badge font-semibold text-white"
                  >
                    {id}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="font-mono text-code break-all text-text">
                      {elementLabel(f.html)}
                    </span>
                    {unmarked ? (
                      <span className="text-label text-text-muted">sem marcação</span>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function elementLabel(html: string): string {
  const el = new DOMParser().parseFromString(html, 'text/html').body.firstElementChild;
  if (!el) return html.slice(0, 50);
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  const tag = el.tagName.toLowerCase();
  return text ? `<${tag}> ${text.length > 50 ? `${text.slice(0, 50)}…` : text}` : `<${tag}>`;
}
