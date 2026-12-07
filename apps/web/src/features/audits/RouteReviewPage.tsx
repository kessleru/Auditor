import {
  isDiscoveryActive,
  type PageFunctionKey,
  pageFunctionKeys,
  pageFunctionLabels,
  type RouteReplacement,
} from '@auditoria-rf/contracts';
import { type ReactNode, useId, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  Button,
  ButtonLink,
  EmptyState,
  ErrorState,
  Note,
  PageTitle,
  Stepper,
} from '../../components/ui';
import { ApiError } from '../../lib/api';
import { useThrottledAnnouncement } from '../../lib/useThrottledAnnouncement';
import { QueryState } from '../results/QueryState';
import {
  useAuditDraft,
  useDiscovery,
  useInstitutions,
  useRememberDraftPosition,
  useReplaceRoute,
  useRoutes,
  useStartDiscovery,
  useStartInstitutionCollection,
} from './api';
import { ConfirmStrongSuggestions } from './ConfirmStrongSuggestions';
import { DiscoveredRoutes } from './DiscoveredRoutes';
import { progressText, retryText } from './draftParts';
import { FunctionReviewItem } from './FunctionReviewItem';
import { displayUrl } from './routeLabels';

const errorMessage = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : 'Não foi possível concluir. Tente de novo em instantes.';

function Replacements({
  items,
  institutionId,
}: {
  items: RouteReplacement[];
  institutionId: number;
}) {
  const replace = useReplaceRoute(institutionId);
  if (items.length === 0) return null;
  return (
    <section
      aria-labelledby="substituicoes"
      className="flex flex-col gap-3 rounded-lg border border-border bg-warn-soft p-5"
    >
      <h2 id="substituicoes" className="text-card text-warn-text">
        Possíveis substituições de rota
      </h2>
      <p className="text-body text-text">
        Estas rotas confirmadas mudaram desde a última revisão. A troca só acontece com a sua
        confirmação; a rota antiga fica registrada e o histórico da função continua.
      </p>
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <li key={item.routeId} className="flex flex-col gap-2 rounded-md bg-surface p-4">
            <p className="text-body">
              <span className="font-medium">
                {item.functionKey ? pageFunctionLabels[item.functionKey] : 'Rota'}
              </span>
              : <span className="font-mono text-code break-all">{displayUrl(item.url)}</span>{' '}
              {item.reason === 'moved'
                ? `mudou de endereço (HTTP ${item.httpStatus}).`
                : `não responde mais (HTTP ${item.httpStatus}).`}
            </p>
            {item.candidateRouteId !== null && item.candidateUrl ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-body">
                  Nova URL sugerida:{' '}
                  <span className="font-mono text-code break-all">
                    {displayUrl(item.candidateUrl)}
                  </span>
                </p>
                <Button
                  className="min-h-8 px-3"
                  disabled={replace.isPending}
                  onClick={() =>
                    replace.mutate({
                      routeId: item.routeId,
                      newRouteId: item.candidateRouteId as number,
                    })
                  }
                  aria-label={`Confirmar substituição de ${displayUrl(item.url)} por ${displayUrl(item.candidateUrl)}`}
                >
                  Confirmar substituição
                </Button>
              </div>
            ) : (
              <p className="text-body text-text-muted">
                Nenhuma candidata encontrada: escolha outra URL para a função na tabela abaixo.
              </p>
            )}
          </li>
        ))}
      </ul>
      {replace.error ? (
        <p role="alert" className="text-label text-critical-text">
          {errorMessage(replace.error)}
        </p>
      ) : null}
    </section>
  );
}

/** Grupo de funções ("Para revisar" ou "Revisadas"), numa lista com divisórias. */
function FunctionGroup({
  title,
  functions,
  children,
}: {
  title: string;
  functions: PageFunctionKey[];
  children: (key: PageFunctionKey) => ReactNode;
}) {
  const headingId = useId();
  if (functions.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-section text-text">
        {title} ({functions.length})
      </h2>
      <ul className="flex flex-col divide-y divide-border rounded-lg bg-surface shadow-card">
        {functions.map((key) => children(key))}
      </ul>
    </section>
  );
}

/** Tela 1.2: revisão das rotas de uma instituição, uma função por linha. */
export function RouteReviewPage() {
  const params = useParams();
  const institutionId = Number(params.institutionId);
  // Dentro da auditoria em montagem, valem as funções do escopo salvo e a posição fica salva
  // (ADR 0017); fora dela (vindo da gestão de instituições), todas as funções.
  const draft = useAuditDraft();
  const scope =
    draft.data && draft.data.scope.institutionIds.includes(institutionId) ? draft.data.scope : null;
  useRememberDraftPosition(scope ? draft.data : null, { step: 'routes', institutionId });
  const functions: PageFunctionKey[] =
    scope && scope.functions.length > 0 ? scope.functions : [...pageFunctionKeys];
  const institutions = useInstitutions();
  const routes = useRoutes(institutionId);
  const discovery = useDiscovery(institutionId);
  const start = useStartDiscovery(institutionId);
  const startOne = useStartInstitutionCollection();
  const navigate = useNavigate();
  const institution = institutions.data?.find((i) => i.id === institutionId);
  const acronym = institution?.acronym ?? '';
  const position = scope ? scope.institutionIds.indexOf(institutionId) : -1;
  const nextId = scope && position >= 0 ? scope.institutionIds[position + 1] : undefined;
  const nextAcronym = institutions.data?.find((i) => i.id === nextId)?.acronym;
  // Na fila ou lendo o portal: a descoberta roda em segundo plano, mesmo fora desta tela.
  const running = discovery.data ? isDiscoveryActive(discovery.data.status) : false;
  const summary = discovery.data?.summary;
  const progressRef = useRef<HTMLParagraphElement>(null);
  // A função decidida sai de uma lista e entra na outra: o botão que tinha o foco some.
  const focusProgress = () => requestAnimationFrame(() => progressRef.current?.focus());

  // Nova tentativa agendada: o botão pede para rodar já.
  const scheduled = Boolean(discovery.data?.retryAt);
  const runningText = scheduled
    ? null
    : running
      ? discovery.data?.status === 'queued'
        ? 'Descoberta na fila: começa quando outra instituição terminar.'
        : progressText(discovery.data?.progress ?? null)
      : null;
  const discoveryText = runningText
    ? `${runningText} Há um intervalo de 1,5 s entre requisições; pode levar alguns minutos, e dá para sair desta tela.`
    : summary
      ? `Última descoberta: ${summary.found} URLs, ${summary.withSuggestion} com função sugerida.${
          summary.stoppedEarly === 'failures'
            ? summary.offDomainHost
              ? ` Parou antes do fim: o portal passou a mandar a ferramenta para ${summary.offDomainHost} (provável proteção contra robôs). Informe as URLs à mão ou peça à TI a liberação do user-agent AuditoriaRF.`
              : ' Parou antes do fim: o portal deixou de responder.'
            : summary.stoppedEarly === 'deadline'
              ? ' Parou no tempo máximo.'
              : summary.found <= 1
                ? ' Só a página inicial foi achada: o portal pode montar os links por script ou apontá-los para outro endereço. Informe as URLs à mão em "Resolver".'
                : ''
        }`
      : null;

  // Anuncia só a descoberta acompanhada nesta visita: abrir a página não lê o resumo antigo. A
  // contagem muda a cada consulta (3 s); o leitor de tela ouve no máximo uma vez a cada 10 s.
  const [watched, setWatched] = useState(false);
  if (running && !watched) setWatched(true);
  const announcement = useThrottledAnnouncement(
    runningText ?? (watched ? (discoveryText ?? '') : ''),
  );

  return (
    <div className="flex flex-col gap-6">
      {scope ? <Stepper current={1} /> : null}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <nav aria-label="Trilha de navegação">
        <ol className="flex flex-wrap items-center gap-2 text-label">
          {scope ? (
            <>
              <li>
                <Link
                  to="/auditorias/nova/escopo"
                  className="text-accent-text underline underline-offset-2 hover:decoration-2"
                >
                  Nova auditoria
                </Link>
              </li>
              <li aria-hidden="true" className="text-text-muted">
                ›
              </li>
              <li>
                <Link
                  to="/auditorias/nova/rotas"
                  className="text-accent-text underline underline-offset-2 hover:decoration-2"
                >
                  Revisão de rotas
                </Link>
              </li>
            </>
          ) : (
            <li>
              <Link
                to="/gestao/instituicoes"
                className="text-accent-text underline underline-offset-2 hover:decoration-2"
              >
                Instituições
              </Link>
            </li>
          )}
          <li aria-hidden="true" className="text-text-muted">
            ›
          </li>
          <li aria-current="page">{acronym}</li>
        </ol>
      </nav>

      <div className="flex flex-col gap-1">
        <PageTitle
          documentTitle={`Revisão de rotas — ${acronym}`}
        >{`Revisão de rotas — ${acronym}`}</PageTitle>
        <p className="text-body text-text-muted">
          Confirme a página de cada função em {institution?.domain ?? 'portal'} ou registre que o
          portal não a tem. A descoberta só sugere; quem decide é você.
        </p>
      </div>

      {discovery.data?.retryAt ? (
        <Note title="O portal não respondeu; o sistema vai tentar de novo sozinho">
          {retryText(discovery.data)} Pode sair desta tela. Última falha: {discovery.data.error}
        </Note>
      ) : null}
      {discovery.data?.status === 'failed' ? (
        <div role="alert">
          <ErrorState title="A descoberta falhou" description={discovery.data.error ?? undefined} />
        </div>
      ) : null}
      {start.error ? (
        <div role="alert">
          <ErrorState
            title="Não foi possível iniciar a descoberta"
            description={errorMessage(start.error)}
          />
        </div>
      ) : null}

      <Replacements items={discovery.data?.replacements ?? []} institutionId={institutionId} />

      <QueryState
        query={routes}
        loadingText="Carregando rotas…"
        errorTitle="Não foi possível carregar as rotas"
      >
        {({ routes: list, absences }) => {
          const authenticated = list.filter((r) => r.status === 'authenticated');
          const isReviewed = (key: PageFunctionKey) =>
            list.some((r) => r.status === 'confirmed' && r.functionKey === key) ||
            absences.some((a) => a.functionKey === key);
          const toReview = functions.filter((key) => !isReviewed(key));
          const reviewed = functions.filter(isReviewed);
          const item = (key: PageFunctionKey) => (
            <FunctionReviewItem
              key={key}
              functionKey={key}
              routes={list}
              absence={absences.find((a) => a.functionKey === key)}
              institutionId={institutionId}
              onDecided={focusProgress}
            />
          );

          if (list.length === 0 && absences.length === 0 && !running) {
            return (
              <EmptyState
                title="Nenhuma rota descoberta ainda"
                description="A descoberta lê o robots.txt, o sitemap e o menu da página inicial e sugere a página de cada função."
                action={
                  <Button onClick={() => start.mutate()} disabled={start.isPending}>
                    Descobrir rotas
                  </Button>
                }
              />
            );
          }

          return (
            <>
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg bg-surface p-5 shadow-card">
                <div className="flex min-w-0 flex-1 basis-64 flex-col gap-2">
                  <p ref={progressRef} tabIndex={-1} className="text-card text-text">
                    {reviewed.length} de {functions.length} funções revisadas
                  </p>
                  <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-accent motion-safe:transition-[width] motion-safe:duration-300"
                      style={{ width: `${(reviewed.length / functions.length) * 100}%` }}
                    />
                  </div>
                  {discoveryText ? (
                    <p className="text-label text-text-muted">{discoveryText}</p>
                  ) : null}
                </div>
                <Button
                  variant="secondary"
                  onClick={() => start.mutate()}
                  disabled={(running && !scheduled) || start.isPending}
                >
                  {scheduled
                    ? 'Tentar agora'
                    : running
                      ? discovery.data?.status === 'queued'
                        ? 'Na fila…'
                        : 'Descobrindo…'
                      : 'Descobrir de novo'}
                </Button>
              </div>

              <ConfirmStrongSuggestions
                institutionId={institutionId}
                routes={list}
                functions={toReview}
                onDone={focusProgress}
              />
              <FunctionGroup title="Para revisar" functions={toReview}>
                {item}
              </FunctionGroup>
              <FunctionGroup title="Revisadas" functions={reviewed}>
                {item}
              </FunctionGroup>

              <div className="flex flex-col gap-3">
                <DiscoveredRoutes
                  routes={list}
                  functions={functions}
                  institutionId={institutionId}
                />
                <details className="rounded-lg bg-surface shadow-card">
                  <summary className="cursor-pointer p-5 text-card text-text">
                    Áreas que exigem login ({authenticated.length})
                  </summary>
                  <div className="flex flex-col gap-2 px-5 pb-5">
                    <p className="text-body text-text-muted">
                      Ficam fora da coleta: a ferramenta avalia só a página pública de login.
                    </p>
                    {authenticated.length > 0 ? (
                      <ul className="flex flex-col gap-1">
                        {authenticated.map((r) => (
                          <li key={r.id} className="font-mono text-code break-all">
                            {displayUrl(r.url)}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </details>
              </div>

              {scope && toReview.length === 0 && scope.institutionIds.length > 1 ? (
                <div className="flex flex-col gap-2 rounded-lg bg-surface p-5 shadow-card">
                  <p className="text-body text-text">
                    Todas as funções de {acronym} estão revisadas. Dá para coletar só {acronym}{' '}
                    agora, sem esperar as outras instituições; elas continuam nesta auditoria.
                  </p>
                  <div>
                    <Button
                      disabled={startOne.isPending}
                      onClick={() =>
                        startOne.mutate(institutionId, {
                          onSuccess: ({ collection }) => void navigate(`/coletas/${collection.id}`),
                        })
                      }
                    >
                      {startOne.isPending ? 'Iniciando…' : `Coletar só ${acronym} agora`}
                    </Button>
                  </div>
                  {startOne.error ? (
                    <p role="alert" className="text-label text-critical-text">
                      {errorMessage(startOne.error)}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-3">
                {!scope ? (
                  <ButtonLink to="/gestao/instituicoes">Voltar às instituições</ButtonLink>
                ) : nextId !== undefined ? (
                  <ButtonLink to={`/auditorias/nova/rotas/${nextId}`}>
                    Próxima instituição{nextAcronym ? `: ${nextAcronym}` : ''}
                  </ButtonLink>
                ) : (
                  <ButtonLink to="/auditorias/nova/rotas">Voltar à visão geral</ButtonLink>
                )}
                {toReview.length > 0 ? (
                  <p className="text-label text-text-muted">
                    Faltam {toReview.length} {toReview.length === 1 ? 'função' : 'funções'}; dá para
                    voltar depois.
                  </p>
                ) : null}
              </div>
            </>
          );
        }}
      </QueryState>
    </div>
  );
}
