import {
  type PageViewer as PageViewerData,
  type PageViewerMarker,
  type PagePass,
  type PageViewerPage,
  type ScreenReaderItem,
  pageFunctionLabels,
} from '@auditoria-rf/contracts';
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  ExternalLink,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useSearchParams } from 'react-router';
import { Badge, Button, cn, EmptyState, FindingPreview } from '../../components/ui';
import { formatDate } from '../../lib/format';
import {
  ContrastFailures,
  explainMissingName,
  groupMarkers,
  HighContrastNote,
  PassesPanel,
} from './PageExtras';
import { ScreenReaderPanel, ScreenReaderSays, ScreenReaderSection } from './ScreenReader';
import { usePageScreenReader } from './api';

// Visualizador de páginas (ADR 0018): a página salva na coleta num quadro isolado, com caixas
// sobre os elementos reprovados; tudo o que se lê fica no painel ao lado, que é a forma acessível
// de percorrer os mesmos problemas. O quadro e o painel conversam por postMessage.

type LocateStatus = 'found' | 'tiny' | 'hidden' | 'page' | 'missing';
interface FrameItem {
  id: number;
  selector: string;
  severity: 'critical' | 'moderate';
  number: number;
}
/** Tem caixa no quadro (mesmo que o elemento seja minúsculo). */
const isMarked = (status: LocateStatus | undefined) => status === 'found' || status === 'tiny';

const FROM_FRAME = 'auditoria-rf-preview';
const TO_FRAME = 'auditoria-rf';

const locateText: Record<Exclude<LocateStatus, 'found'>, string> = {
  tiny: 'O elemento quase não aparece na tela (mede poucos pixels), por isso a caixa é estreita. Costuma ser um link ou botão vazio: o teclado e o leitor de tela chegam nele, mas não há nada para ver nem um nome para ouvir.',
  hidden:
    'O elemento existe no código da página, mas não ocupa espaço na tela (tamanho zero), então não há área para marcar. Mesmo invisível, ele continua no que o leitor de tela lê e, se for link ou botão, recebe o foco do teclado; por isso o axe o conta.',
  page: 'É um problema da página como um todo (por exemplo, o idioma ou o título do documento): não há área para marcar.',
  missing:
    'Não foi possível localizar o elemento na página salva. Ele pode estar dentro de um quadro incorporado ou ter sido criado depois do carregamento.',
};

const pageLabel = (page: PageViewerPage) =>
  page.functionKey ? pageFunctionLabels[page.functionKey] : 'Página';

const problemsText = (n: number) =>
  n === 0 ? 'nenhum problema' : n === 1 ? '1 problema' : `${n} problemas`;

/**
 * Resumo do elemento para diferenciar itens da mesma regra: a tag e o que identifica o elemento
 * (texto, arquivo da imagem, destino do link, tipo do campo). O parser não executa nem carrega nada.
 */
export function elementSummary(html: string): string {
  const element = new DOMParser().parseFromString(html, 'text/html').body.firstElementChild;
  if (!element) return html.slice(0, 40);
  const tag = element.tagName.toLowerCase();
  const src = element.getAttribute('src');
  const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim();
  const detail =
    (tag === 'img' && src ? src.split('/').pop() : null) ??
    (text ||
      element.getAttribute('aria-label') ||
      element.getAttribute('placeholder') ||
      element.getAttribute('href') ||
      element.getAttribute('type') ||
      (element.getAttribute('class') ? `.${element.getAttribute('class')!.split(' ')[0]}` : ''));
  const short = detail && detail.length > 40 ? `${detail.slice(0, 40)}…` : detail;
  return short ? `<${tag}> ${short}` : `<${tag}>`;
}

const severityBadge = (marker: PageViewerMarker) =>
  marker.severity === 'critical' ? (
    <Badge variant="critical">Crítico</Badge>
  ) : (
    <Badge variant="moderate">Moderado</Badge>
  );

export interface PageViewerProps {
  viewer: PageViewerData;
  /** Ações sobre o achado escolhido, no fim do painel (ex.: validação, na inspeção). */
  renderActions?: (marker: PageViewerMarker) => ReactNode;
  /** Nível do título da lista de problemas (o da página fica acima, fora daqui). */
  headingLevel?: 2 | 3;
}

/**
 * A página e o achado escolhidos ficam na URL (`?pagina=` e `?achado=`): dá para mandar o link de
 * um problema e voltar pelo histórico do navegador. Só `?achado=` também serve: a página é a dele.
 */
export function PageViewer({ viewer, renderActions, headingLevel = 2 }: PageViewerProps) {
  const [params, setParams] = useSearchParams();
  const pages = viewer.pages;
  const wantedFinding = Number(params.get('achado')) || null;
  const wantedPage = Number(params.get('pagina')) || null;
  const page =
    pages.find((p) => p.pageId === wantedPage) ??
    pages.find((p) => p.markers.some((m) => m.findingId === wantedFinding)) ??
    pages.find((p) => p.previewUrl) ??
    pages[0];
  const selected = page?.markers.find((m) => m.findingId === wantedFinding) ?? null;

  const choose = useCallback(
    (pageId: number, findingId: number | null) => {
      const next = new URLSearchParams(params);
      next.set('pagina', String(pageId));
      if (findingId === null) next.delete('achado');
      else next.set('achado', String(findingId));
      // Trocar de página entra no histórico; trocar de problema na mesma página, não.
      setParams(next, { replace: pageId === page?.pageId, preventScrollReset: true });
    },
    [params, setParams, page?.pageId],
  );

  if (!page) {
    return (
      <EmptyState
        headingLevel={headingLevel}
        title="Nenhuma página para mostrar"
        description="Este portal não tem páginas avaliadas nesta coleta."
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <PageNavigation pages={pages} current={page} onChoose={(id) => choose(id, null)} />
      <PageBody
        key={page.pageId}
        viewer={viewer}
        page={page}
        selected={selected}
        onSelect={(findingId) => choose(page.pageId, findingId)}
        renderActions={renderActions}
        headingLevel={headingLevel}
      />
    </div>
  );
}

function PageNavigation({
  pages,
  current,
  onChoose,
}: {
  pages: PageViewerPage[];
  current: PageViewerPage;
  onChoose: (pageId: number) => void;
}) {
  const selectId = useId();
  const index = pages.indexOf(current);
  const prev = pages[index - 1];
  const next = pages[index + 1];
  return (
    <nav
      aria-label="Páginas auditadas"
      className="flex flex-wrap items-end gap-2 rounded-md border border-border bg-surface p-3"
    >
      <Button
        variant="secondary"
        className="min-h-10 px-3"
        disabled={!prev}
        aria-label={prev ? `Página anterior: ${pageLabel(prev)}` : 'Página anterior'}
        onClick={() => prev && onChoose(prev.pageId)}
      >
        <ArrowLeft aria-hidden="true" size={16} strokeWidth={1.75} /> Anterior
      </Button>
      <div className="flex min-w-60 flex-1 flex-col gap-1">
        <label htmlFor={selectId} className="text-label font-medium text-text">
          Página {index + 1} de {pages.length}
        </label>
        <select
          id={selectId}
          value={current.pageId}
          onChange={(e) => onChoose(Number(e.target.value))}
          className="min-h-10 rounded-md border border-border-strong bg-surface px-2 text-body"
        >
          {pages.map((p, i) => (
            <option key={p.pageId} value={p.pageId}>
              {i + 1}. {pageLabel(p)} —{' '}
              {p.previewUrl ? problemsText(p.markers.length) : 'não avaliada'}
            </option>
          ))}
        </select>
      </div>
      <Button
        variant="secondary"
        className="min-h-10 px-3"
        disabled={!next}
        aria-label={next ? `Próxima página: ${pageLabel(next)}` : 'Próxima página'}
        onClick={() => next && onChoose(next.pageId)}
      >
        Próxima <ArrowRight aria-hidden="true" size={16} strokeWidth={1.75} />
      </Button>
    </nav>
  );
}

function PageBody({
  viewer,
  page,
  selected,
  onSelect,
  renderActions,
  headingLevel,
}: {
  viewer: PageViewerData;
  page: PageViewerPage;
  selected: PageViewerMarker | null;
  onSelect: (findingId: number | null) => void;
  renderActions?: PageViewerProps['renderActions'];
  headingLevel: 2 | 3;
}) {
  const Heading = `h${headingLevel}` as const;
  const SubHeading = `h${headingLevel + 1}` as 'h3' | 'h4';
  const listHeadingId = useId();
  const [statuses, setStatuses] = useState<Record<number, LocateStatus>>({});
  const [announcement, setAnnouncement] = useState('');
  const detailsHeading = useRef<HTMLHeadingElement>(null);
  const focusOnSelect = useRef<number | null>(null);
  const markers = page.markers;
  const stage = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [shownPass, setShownPass] = useState<PagePass | null>(null);
  // Versão mostrada: a padrão (a avaliada) ou a do modo alto contraste do portal (ADR 0022).
  const highContrast = page.highContrast;
  const [mode, setMode] = useState<'default' | 'contrast'>('default');
  const [readerSelector, setReaderSelector] = useState<string | null>(null);
  const reading = usePageScreenReader(page.screenReaderUrl);
  const contrastMode = mode === 'contrast' && !!highContrast?.previewUrl;
  const [contrastSelected, setContrastSelected] = useState<number | null>(null);
  const [contrastStatuses, setContrastStatuses] = useState<Record<number, LocateStatus>>({});
  const modeName = useId();
  const markerItems = useMemo(
    () =>
      markers.map((m) => ({
        id: m.findingId,
        selector: m.selector,
        severity: m.severity,
        number: m.number,
      })),
    [markers],
  );
  const contrastItems = useMemo(
    () =>
      (highContrast?.failing ?? []).map((f, i) => ({
        id: i + 1,
        selector: f.selector,
        severity: 'critical' as const,
        number: i + 1,
      })),
    [highContrast?.failing],
  );
  const groups = useMemo(() => groupMarkers(markers), [markers]);
  // Grupo aberto/fechado pelo auditor; sem escolha, abre o do problema escolhido (ou o único).
  const [toggled, setToggled] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === stage.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.current?.requestFullscreen?.();
  };

  const select = useCallback(
    (marker: PageViewerMarker, { fromFrame = false } = {}) => {
      // Clique numa caixa do quadro: o foco vai para os detalhes, que é onde está o texto (depois
      // que a URL muda e os detalhes do achado aparecem; ver o efeito abaixo).
      focusOnSelect.current = fromFrame ? marker.findingId : null;
      // Escolher um problema (na lista ou numa caixa) abre o grupo dele.
      setToggled((prev) => ({ ...prev, [marker.ruleId]: true }));
      onSelect(marker.findingId);
      setAnnouncement(`Problema ${marker.number} de ${markers.length}: ${marker.title}`);
    },
    [onSelect, markers.length],
  );

  useEffect(() => {
    if (selected && focusOnSelect.current === selected.findingId) {
      focusOnSelect.current = null;
      detailsHeading.current?.focus();
    }
  }, [selected]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-body text-text-muted">
          <span className="font-medium text-text">{pageLabel(page)}</span> ·{' '}
          <a
            href={page.url}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all text-accent-text underline underline-offset-2 hover:decoration-2"
          >
            {page.url}
            <ExternalLink aria-hidden="true" size={14} className="ml-1 inline align-[-2px]" />
            <span className="sr-only"> (abre o portal hoje, em nova aba)</span>
          </a>
        </p>
        {viewer.collectedAt ? (
          <p className="text-label text-text-muted">
            Como estava na coleta de {formatDate(viewer.collectedAt)}
          </p>
        ) : null}
      </div>

      {page.previewUrl ? (
        <div
          ref={stage}
          className={cn(
            'grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(340px,420px)]',
            fullscreen && 'h-screen overflow-hidden bg-canvas p-4',
          )}
        >
          <PageFrame
            key={contrastMode ? 'contrast' : 'default'}
            items={contrastMode ? contrastItems : markerItems}
            selectedId={contrastMode ? contrastSelected : (selected?.findingId ?? null)}
            modeControl={
              highContrast?.previewUrl ? (
                <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <legend className="float-left mr-2 text-label font-medium text-text">
                    Versão
                  </legend>
                  {(
                    [
                      ['default', 'Padrão'],
                      ['contrast', 'Alto contraste do portal'],
                    ] as const
                  ).map(([value, label]) => (
                    <label
                      key={value}
                      className="inline-flex min-h-6 items-center gap-1.5 text-label text-text"
                    >
                      <input
                        type="radio"
                        name={modeName}
                        checked={mode === value}
                        onChange={() => {
                          setMode(value);
                          setAnnouncement(
                            value === 'contrast'
                              ? `Mostrando a página no modo alto contraste: ${contrastItems.length} ${contrastItems.length === 1 ? 'elemento ainda reprovado' : 'elementos ainda reprovados'} em contraste.`
                              : 'Mostrando a página padrão, a avaliada.',
                          );
                        }}
                        className="size-4 accent-accent"
                      />
                      {label}
                    </label>
                  ))}
                </fieldset>
              ) : undefined
            }
            fullscreen={fullscreen}
            onToggleFullscreen={
              typeof document !== 'undefined' && document.fullscreenEnabled
                ? toggleFullscreen
                : undefined
            }
            viewer={viewer}
            page={page}
            previewUrl={contrastMode ? highContrast!.previewUrl! : page.previewUrl}
            focusSelector={contrastMode ? null : readerSelector}
            onResolved={contrastMode ? setContrastStatuses : setStatuses}
            onFrameSelect={(id) => {
              if (contrastMode) {
                setContrastSelected(id);
                return;
              }
              const marker = markers.find((m) => m.findingId === id);
              if (marker) select(marker, { fromFrame: true });
            }}
            passSelectors={contrastMode ? null : (shownPass?.nodes.map((n) => n.selector) ?? null)}
            onPassesResolved={(shown) =>
              shownPass &&
              setAnnouncement(
                shown === 0
                  ? `Nenhum elemento aprovado em ${shownPass.title} aparece na página salva.`
                  : `${shown} ${shown === 1 ? 'elemento aprovado marcado' : 'elementos aprovados marcados'} em verde: ${shownPass.title}`,
              )
            }
          />

          <aside
            aria-labelledby={listHeadingId}
            className={cn(
              'flex flex-col gap-4 rounded-md border border-border bg-surface p-4 lg:overflow-y-auto',
              fullscreen ? 'max-h-full overflow-y-auto' : 'lg:max-h-[calc(70vh+3.5rem)]',
            )}
          >
            {contrastMode && highContrast ? (
              <ContrastFailures
                headingId={listHeadingId}
                Heading={Heading}
                failing={highContrast.failing}
                total={highContrast.violations}
                statuses={contrastStatuses}
                selected={contrastSelected}
                onSelect={setContrastSelected}
              />
            ) : null}
            <Heading
              id={contrastMode ? undefined : listHeadingId}
              hidden={contrastMode}
              className="text-section text-text"
            >
              Problemas nesta página ({markers.length})
            </Heading>
            {contrastMode ? null : selected ? (
              <MarkerDetails
                marker={selected}
                total={markers.length}
                status={statuses[selected.findingId]}
                pagesEvaluated={viewer.pages.filter((p) => p.status === 'done').length}
                headingRef={detailsHeading}
                Heading={SubHeading}
                onStep={(delta) => {
                  const next = markers[markers.indexOf(selected) + delta];
                  if (next) select(next);
                }}
                actions={renderActions?.(selected)}
                said={reading.data?.bySelector[selected.selector]}
              />
            ) : markers.length > 0 ? (
              <p className="rounded-md bg-muted p-3 text-body text-text">
                Escolha um problema na lista abaixo, ou clique numa caixa sobre a página, para ver o
                que é e onde está.
              </p>
            ) : null}

            {contrastMode ? null : markers.length === 0 ? (
              <p className="text-body text-text-muted">
                {viewer.scope === 'confirmed'
                  ? 'Nenhum problema confirmado nesta página.'
                  : 'O axe não encontrou violações nesta página.'}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                <SubHeading className="text-label font-medium text-text-muted">
                  Problemas desta página, por tipo ({groups.length})
                </SubHeading>
                <ul className="flex flex-col gap-1.5">
                  {groups.map((group) => {
                    const open =
                      toggled[group.ruleId] ??
                      (groups.length === 1 ||
                        group.markers.some((m) => m.findingId === selected?.findingId));
                    const critical = group.markers.some((m) => m.severity === 'critical');
                    return (
                      <li key={group.ruleId}>
                        <details
                          open={open}
                          onToggle={(e) => {
                            const now = (e.currentTarget as HTMLDetailsElement).open;
                            if (now !== open) {
                              setToggled((prev) => ({ ...prev, [group.ruleId]: now }));
                            }
                          }}
                          className="group rounded-md border border-border"
                        >
                          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 px-2.5 py-2 text-left [&::-webkit-details-marker]:hidden">
                            <ChevronRight
                              aria-hidden="true"
                              size={16}
                              className="shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
                            />
                            <span className="min-w-0 flex-1 text-body text-text">
                              {group.title}
                            </span>
                            <span className="sr-only">,</span>
                            <Badge variant={critical ? 'critical' : 'moderate'}>
                              {group.markers.length} {group.markers.length === 1 ? 'item' : 'itens'}
                            </Badge>
                          </summary>
                          <ol className="flex flex-col gap-1.5 border-t border-border p-1.5">
                            {group.markers.map((marker) => (
                              <li key={marker.findingId}>
                                <button
                                  type="button"
                                  aria-current={
                                    marker.findingId === selected?.findingId ? 'true' : undefined
                                  }
                                  aria-label={[
                                    `${marker.number}. ${marker.title}`,
                                    elementSummary(marker.htmlSnippet),
                                    marker.severity === 'critical' ? 'Crítico' : 'Moderado',
                                    marker.validation === 'false_positive'
                                      ? 'Falso positivo'
                                      : null,
                                    statuses[marker.findingId] &&
                                    !isMarked(statuses[marker.findingId])
                                      ? 'sem marcação'
                                      : null,
                                  ]
                                    .filter(Boolean)
                                    .join(', ')}
                                  onClick={() => select(marker)}
                                  className={cn(
                                    'flex w-full items-start gap-2.5 rounded-md border px-2.5 py-2 text-left transition-colors duration-150',
                                    marker.findingId === selected?.findingId
                                      ? 'border-accent bg-accent-soft'
                                      : 'border-transparent hover:bg-muted',
                                  )}
                                >
                                  <span
                                    aria-hidden="true"
                                    className={cn(
                                      'mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-badge font-semibold text-white',
                                      marker.severity === 'critical' ? 'bg-critical' : 'bg-warn',
                                    )}
                                  >
                                    {marker.number}
                                  </span>
                                  <span className="flex min-w-0 flex-col gap-1">
                                    <span className="text-body text-text">{marker.title}</span>
                                    <span className="font-mono text-code break-all text-text-muted">
                                      {elementSummary(marker.htmlSnippet)}
                                    </span>
                                    <span className="flex flex-wrap items-center gap-1.5">
                                      {severityBadge(marker)}
                                      {marker.validation === 'false_positive' ? (
                                        <Badge variant="neutral">Falso positivo</Badge>
                                      ) : null}
                                      {statuses[marker.findingId] &&
                                      !isMarked(statuses[marker.findingId]) ? (
                                        <span className="text-label text-text-muted">
                                          sem marcação
                                        </span>
                                      ) : null}
                                    </span>
                                  </span>
                                </button>
                              </li>
                            ))}
                          </ol>
                        </details>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            <HighContrastNote result={page.highContrast} />
            {contrastMode || !reading.data ? null : (
              <ScreenReaderSection onClose={() => setReaderSelector(null)}>
                <ScreenReaderPanel
                  items={reading.data.items}
                  truncated={reading.data.truncated}
                  onFocus={setReaderSelector}
                  onAnnounce={setAnnouncement}
                />
              </ScreenReaderSection>
            )}
            {contrastMode ? null : (
              <PassesPanel
                passesUrl={page.passesUrl}
                shownRule={shownPass?.ruleId ?? null}
                onShow={setShownPass}
                Heading={SubHeading}
              />
            )}
          </aside>
        </div>
      ) : (
        <EmptyState
          headingLevel={headingLevel}
          title="Esta página não foi avaliada"
          description={page.error ?? 'A página ainda está na fila desta coleta.'}
        />
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}

function MarkerDetails({
  marker,
  total,
  status,
  pagesEvaluated,
  headingRef,
  Heading,
  onStep,
  actions,
  said,
}: {
  marker: PageViewerMarker;
  total: number;
  status: LocateStatus | undefined;
  pagesEvaluated: number;
  headingRef: RefObject<HTMLHeadingElement | null>;
  Heading: 'h3' | 'h4';
  onStep: (delta: -1 | 1) => void;
  actions?: ReactNode;
  said?: ScreenReaderItem;
}) {
  return (
    <section
      aria-label={`Detalhes do problema ${marker.number}`}
      className="motion-safe:animate-fade flex flex-col gap-3 border-b border-border pb-4"
    >
      <div className="flex flex-col gap-1">
        <p className="text-label text-text-muted">
          Problema {marker.number} de {total}
        </p>
        <Heading ref={headingRef} tabIndex={-1} className="text-card text-text outline-none">
          {marker.title}
        </Heading>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {severityBadge(marker)}
        <Badge variant="automated">WCAG {marker.wcagCriteria}</Badge>
        {marker.template ? <Badge variant="partial">Problema de template</Badge> : null}
      </div>
      <p className="text-body text-text">{marker.description}</p>
      {explainMissingName(marker.ruleId, marker.htmlSnippet) ? (
        <p className="rounded-md bg-muted p-2.5 text-label text-text">
          <span className="font-medium">Por que o axe diz isso: </span>
          {explainMissingName(marker.ruleId, marker.htmlSnippet)}
        </p>
      ) : null}
      {status && status !== 'found' ? (
        <p className="rounded-md bg-muted p-3 text-label text-text">{locateText[status]}</p>
      ) : null}
      <ScreenReaderSays item={said} />
      <p className="text-label text-text-muted">
        Aparece em {marker.problemPages} de {pagesEvaluated}{' '}
        {pagesEvaluated === 1 ? 'página avaliada' : 'páginas avaliadas'} deste portal
        {marker.template ? ' (80% ou mais: vem do modelo do site)' : ''}.
      </p>
      {marker.evidence ? (
        <FindingPreview
          example={{
            findingId: marker.findingId,
            pageUrl: '',
            selector: marker.selector,
            htmlSnippet: marker.htmlSnippet,
            // A página está ao lado: a foto repetiria o que já se vê.
            screenshotUrl: null,
            evidence: marker.evidence,
          }}
        />
      ) : null}
      {marker.screenshotUrl ? (
        <details className="rounded-md border border-border">
          <summary className="min-h-9 cursor-pointer px-2.5 py-2 text-label font-medium text-text">
            Foto tirada na coleta (com os scripts do portal)
          </summary>
          <div className="flex flex-col gap-1.5 border-t border-border p-2.5">
            <p className="text-label text-text-muted">
              A página ao lado roda sem os scripts do portal; se a caixa parece vazia, a foto mostra
              o elemento como o navegador da coleta viu.
            </p>
            <img
              src={marker.screenshotUrl}
              alt={`Foto do elemento do problema ${marker.number} no portal, destacado por um contorno vermelho`}
              loading="lazy"
              className="max-h-72 w-fit max-w-full rounded-md border border-border bg-muted object-contain"
            />
          </div>
        </details>
      ) : null}
      <div className="flex flex-col gap-1">
        <p className="text-label font-medium text-text">Código do elemento</p>
        <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2.5 font-mono text-code break-all whitespace-pre-wrap text-text">
          {marker.htmlSnippet}
        </pre>
        <p className="text-label text-text-muted">
          Seletor: <code className="font-mono text-code break-all">{marker.selector}</code>
        </p>
      </div>
      <a
        href={marker.helpUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="w-fit text-label text-accent-text underline underline-offset-2 hover:decoration-2"
      >
        como corrigir (documentação do axe, em inglês; abre em nova aba)
      </a>
      {actions}
      <div className="flex flex-wrap gap-2 border-t border-border pt-3">
        <Button
          variant="secondary"
          className="min-h-9 px-3"
          disabled={marker.number === 1}
          onClick={() => onStep(-1)}
        >
          <ArrowLeft aria-hidden="true" size={16} strokeWidth={1.75} /> Problema anterior
        </Button>
        <Button
          variant="secondary"
          className="min-h-9 px-3"
          disabled={marker.number === total}
          onClick={() => onStep(1)}
        >
          Próximo problema <ArrowRight aria-hidden="true" size={16} strokeWidth={1.75} />
        </Button>
      </div>
    </section>
  );
}

/** Quadro com a página salva, em escala para caber na largura (ou no tamanho real). */
function PageFrame({
  viewer,
  page,
  previewUrl,
  onResolved,
  onFrameSelect,
  fullscreen,
  onToggleFullscreen,
  passSelectors,
  onPassesResolved,
  items,
  selectedId,
  modeControl,
  focusSelector,
}: {
  /** Caixas a desenhar (achados da página, ou os reprovados no modo alto contraste). */
  items: FrameItem[];
  selectedId: number | null;
  /** Item do leitor de tela simulado a destacar em azul (`null`: nenhum). */
  focusSelector: string | null;
  /** Escolha entre a página padrão e a do modo alto contraste, na barra do quadro. */
  modeControl?: ReactNode;
  /** Elementos aprovados a marcar em verde (`null`: nenhum). */
  passSelectors: string[] | null;
  onPassesResolved: (shown: number) => void;
  fullscreen: boolean;
  /** Ausente quando o navegador não permite tela cheia. */
  onToggleFullscreen?: () => void;
  viewer: PageViewerData;
  page: PageViewerPage;
  previewUrl: string;
  onResolved: (statuses: Record<number, LocateStatus>) => void;
  onFrameSelect: (findingId: number) => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [fit, setFit] = useState(true);
  const [showAll, setShowAll] = useState(true);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const zoomName = useId();
  const showAllId = useId();
  const { width: vw } = viewer.viewport;
  const scale = fit && size.width > 0 ? Math.min(1, size.width / vw) : 1;

  const post = useCallback((message: Record<string, unknown>) => {
    frameRef.current?.contentWindow?.postMessage({ source: TO_FRAME, ...message }, '*');
  }, []);

  useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  // O quadro não tem origem (sandbox): só se confia em mensagens vindas da janela dele.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const data = event.data as { source?: string; type?: string; [key: string]: unknown };
      if (data?.source !== FROM_FRAME) return;
      if (data.type === 'ready') {
        setReady(true);
        post({ type: 'markers', items });
      } else if (data.type === 'resolved' && Array.isArray(data.results)) {
        const statuses: Record<number, LocateStatus> = {};
        for (const r of data.results as { id: number; status: LocateStatus }[]) {
          statuses[r.id] = r.status;
        }
        onResolved(statuses);
      } else if (data.type === 'select' && typeof data.id === 'number') {
        onFrameSelect(data.id);
      } else if (data.type === 'passes-resolved' && typeof data.shown === 'number') {
        onPassesResolved(data.shown);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [items, post, onResolved, onFrameSelect, onPassesResolved]);

  useEffect(() => {
    if (ready)
      post({ type: 'passes', items: (passSelectors ?? []).map((selector) => ({ selector })) });
  }, [ready, passSelectors, post]);

  useEffect(() => {
    if (ready) post({ type: 'select', id: selectedId });
  }, [ready, selectedId, post]);

  useEffect(() => {
    if (ready) post({ type: 'focus', selector: focusSelector });
  }, [ready, focusSelector, post]);

  useEffect(() => {
    if (ready) post({ type: 'show', all: showAll });
  }, [ready, showAll, post]);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {modeControl}
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <legend className="float-left mr-2 text-label font-medium text-text">Tamanho</legend>
          {[
            { value: true, label: 'Caber na largura' },
            { value: false, label: 'Tamanho real' },
          ].map((option) => (
            <label
              key={option.label}
              className="inline-flex min-h-6 items-center gap-1.5 text-label text-text"
            >
              <input
                type="radio"
                name={zoomName}
                checked={fit === option.value}
                onChange={() => setFit(option.value)}
                className="size-4 accent-accent"
              />
              {option.label}
            </label>
          ))}
        </fieldset>
        <label
          htmlFor={showAllId}
          className="inline-flex min-h-6 items-center gap-1.5 text-label text-text"
        >
          <input
            id={showAllId}
            type="checkbox"
            checked={showAll}
            onChange={(e) => setShowAll(e.target.checked)}
            className="size-4 accent-accent"
          />
          Mostrar as caixas de todos os problemas
        </label>
        {onToggleFullscreen ? (
          <Button variant="secondary" className="min-h-9 px-3" onClick={onToggleFullscreen}>
            {fullscreen ? (
              <>
                <Minimize2 aria-hidden="true" size={16} strokeWidth={1.75} /> Sair da tela cheia
              </>
            ) : (
              <>
                <Maximize2 aria-hidden="true" size={16} strokeWidth={1.75} /> Tela cheia
              </>
            )}
          </Button>
        ) : null}
        <p className="flex items-center gap-3 text-label text-text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block size-3 border-2 border-critical" />
            borda contínua: crítico
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block size-3 border-2 border-dashed border-warn"
            />
            tracejada: moderado
          </span>
          {passSelectors ? (
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block size-3 border-2 border-dashed border-ok"
              />
              verde: aprovado
            </span>
          ) : null}
        </p>
      </div>
      <div
        ref={boxRef}
        // Em tamanho real a página passa da largura: a área rola e precisa receber o foco.
        tabIndex={fit ? undefined : 0}
        role={fit ? undefined : 'region'}
        aria-label={fit ? undefined : 'Página salva em tamanho real (role para os lados)'}
        className={cn(
          'relative min-h-105 rounded-md border border-border bg-muted',
          fullscreen ? 'h-[calc(100vh-7rem)]' : 'h-[55vh] lg:h-[70vh]',
          fit ? 'overflow-hidden' : 'overflow-auto',
        )}
      >
        {size.height > 0 ? (
          <iframe
            ref={frameRef}
            src={previewUrl}
            // Sem allow-same-origin: o documento fica sem origem, longe dos cookies e da API.
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            title={`Página salva: ${pageLabel(page)}, com caixas sobre os problemas. A lista de problemas ao lado tem o mesmo conteúdo.`}
            // A página do portal não é para ser navegada aqui: a lista ao lado é o caminho.
            tabIndex={-1}
            style={{
              width: vw,
              height: size.height / scale,
              transform: `scale(${scale})`,
              transformOrigin: '0 0',
            }}
            className="block border-0 bg-white"
          />
        ) : null}
        {!ready ? (
          <p className="absolute inset-0 flex items-center justify-center text-body text-text-muted">
            Carregando a página salva…
          </p>
        ) : null}
      </div>
      <p className="text-label text-text-muted">
        O código da página é o salvo na coleta; estilos, imagens e fontes são buscados no portal
        agora e podem ter mudado. Nada da página roda aqui: links e formulários ficam parados.
      </p>
    </div>
  );
}
