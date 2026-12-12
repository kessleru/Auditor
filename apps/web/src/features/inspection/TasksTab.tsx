import {
  type Heuristic,
  contentReasons,
  heuristicHelp,
  heuristicLabels,
  otherHeuristics,
  priorityHeuristics,
  type Severity,
  TASK_LIMITS,
  type TaskResult,
} from '@auditoria-rf/contracts';
import { Pause, Play, Plus, RotateCcw } from 'lucide-react';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router';
import { Badge, Button, Choice, cn, EmptyState, TextField } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { QueryState } from '../results/QueryState';
import {
  usePortalTasks,
  useSaveTaskInspection,
  useTaskRecording,
  useTaskRecordingActions,
} from './api';
import type { PortalContext } from './context';
import { useStopwatch } from './useStopwatch';

const resultLabels: Record<TaskResult, string> = {
  completed: 'Concluída sem dificuldade',
  completed_with_difficulty: 'Concluída com dificuldade',
  interrupted: 'Interrompida — o objetivo não foi alcançado',
};

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

type Task = NonNullable<ReturnType<typeof usePortalTasks>['data']>[number];

/** Formulário de uma tarefa-alvo: cronômetro, interações, caminho, resultado e heurística. */
function TaskForm({
  item,
  onSaved,
  nextLabel,
  position,
}: {
  item: Task;
  onSaved: () => void;
  nextLabel: string | null;
  /** "Tarefa 2 de 5": diz onde o auditor está sem depender só da lista acima. */
  position: string;
}) {
  const { collectionId, institutionId, portal } = useOutletContext<PortalContext>();
  const save = useSaveTaskInspection(collectionId, institutionId);
  const [briefing, setBriefing] = useState(false);
  const briefingRef = useRef<HTMLDivElement>(null);
  const home = `https://${portal.domain}`;
  const previous = item.inspection;
  const stopwatch = useStopwatch(previous?.durationSeconds ?? 0, TASK_LIMITS.maxSeconds);
  const { seconds, running } = stopwatch;
  const [interactions, setInteractions] = useState(previous?.interactions ?? 0);
  // Texto do campo como digitado; o número enviado é inteiro de 0 a 50, como a API aceita.
  const [depthText, setDepthText] = useState(String(previous?.depth ?? 0));
  const depth = Math.min(50, Math.max(0, Math.trunc(Number(depthText) || 0)));
  const [path, setPath] = useState<string[]>(previous?.path ?? []);
  const [step, setStep] = useState('');
  const [result, setResult] = useState<TaskResult | null>(previous?.result ?? null);
  const [heuristic, setHeuristic] = useState<Heuristic | null>(previous?.heuristic ?? null);
  const [severity, setSeverity] = useState<Severity | null>(previous?.severity ?? null);
  const [note, setNote] = useState(previous?.note ?? '');
  const ids = { result: useId(), heuristic: useId(), severity: useId() };

  const interactionsReached = interactions >= TASK_LIMITS.maxInteractions;
  const limitReached = stopwatch.limitReached || interactionsReached;

  const needsHeuristic = result !== null && result !== 'completed';

  // Gravação automática (ADR 0027): o navegador do sistema conta tudo e a tela acompanha.
  const recording = useTaskRecording();
  const recorder = useTaskRecordingActions();
  const rec = recording.data?.taskId === item.task.id ? recording.data : null;
  const recordingLive = rec?.running === true;
  // Ao terminar (Cheguei, Desisti, limite ou janela fechada), os números da gravação ficam na tela.
  const [ended, setEnded] = useState<typeof rec>(null);
  if (rec && !rec.running && rec !== ended) {
    setEnded(rec);
    setInteractions(rec.interactions);
    setDepthText(String(rec.depth));
    setPath(rec.path.map((p) => (p.title || p.url).slice(0, 200)));
    stopwatch.set(rec.seconds);
    if (rec.endedReason === 'limit') setResult('interrupted');
  }
  const { mutate: discardRecording } = recorder.discard;
  useEffect(() => {
    if (rec && !rec.running) discardRecording();
  }, [rec, discardRecording]);
  const live = recordingLive ? rec : null;
  const startRecording = () =>
    recorder.start.mutate(
      { collectionId, institutionId, taskId: item.task.id },
      { onSuccess: () => setBriefing(false) },
    );
  const currentPage = rec?.path.at(-1);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!result) return;
    stopwatch.pause();
    save.mutate(
      {
        collectionId,
        institutionId,
        taskId: item.task.id,
        result,
        interactions,
        durationSeconds: seconds,
        depth,
        path,
        heuristic: needsHeuristic ? heuristic : null,
        severity: needsHeuristic ? severity : null,
        note,
      },
      { onSuccess: onSaved },
    );
  };

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-5"
      aria-labelledby={`tarefa-${item.task.id}`}
    >
      <section className="flex flex-col gap-4 rounded-lg bg-surface p-5 shadow-card">
        <div className="flex flex-col gap-1">
          <p className="text-label text-text-muted">{position}</p>
          <h2 id={`tarefa-${item.task.id}`} className="text-section text-text">
            {item.task.description}
          </h2>
        </div>
        <div
          ref={briefingRef}
          tabIndex={-1}
          hidden={!briefing}
          aria-labelledby={`resumo-${item.task.id}`}
          role="group"
          className="motion-safe:animate-enter flex flex-col gap-3 rounded-lg border border-accent bg-accent-soft p-4 outline-none"
        >
          <p id={`resumo-${item.task.id}`} className="text-card text-text">
            Como fazer
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-body text-text">
            <li>Um navegador do sistema abre o portal na página inicial e começa a contar.</li>
            <li>
              Faça a tarefa nele. Cliques, tempo, caminho e profundidade são anotados sozinhos.
            </li>
            <li>
              Ao chegar
              {item.targetUrl && item.targetUrl.replace(/\/$/, '') !== home ? (
                <>
                  {' '}
                  a <code className="font-mono text-code break-all">{item.targetUrl}</code> (ou
                  equivalente)
                </>
              ) : (
                ' ao objetivo'
              )}
              , aperte <strong className="font-medium">Cheguei</strong>; no limite, ele para
              sozinho.
            </li>
          </ol>
          {recorder.start.error ? (
            <p role="alert" className="text-body text-critical-text">
              {recorder.start.error.message}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              className="min-h-9 px-3"
              disabled={recorder.start.isPending}
              onClick={startRecording}
            >
              <Play aria-hidden="true" size={16} strokeWidth={1.75} />{' '}
              {recorder.start.isPending ? 'Abrindo o navegador…' : 'Começar gravando'}
            </Button>
            <Button
              variant="secondary"
              className="min-h-9 px-3"
              onClick={() => {
                window.open(home, 'auditoria-rf-portal');
                setBriefing(false);
                stopwatch.start();
              }}
            >
              Contar à mão
            </Button>
            <Button variant="secondary" className="min-h-9 px-3" onClick={() => setBriefing(false)}>
              Agora não
            </Button>
          </div>
        </div>
        {recordingLive ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-accent bg-accent-soft p-4">
            <p className="flex flex-col text-body text-text">
              <span className="font-medium">Gravando no navegador do sistema</span>
              <span className="text-label break-all text-text-muted">
                {currentPage ? currentPage.title || currentPage.url : 'Abrindo a página inicial…'}
              </span>
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                className="min-h-9 px-3"
                disabled={recorder.stop.isPending}
                onClick={() => recorder.stop.mutate()}
              >
                Cheguei
              </Button>
              <Button
                variant="secondary"
                className="min-h-9 px-3"
                disabled={recorder.stop.isPending}
                onClick={() =>
                  recorder.stop.mutate(undefined, { onSuccess: () => setResult('interrupted') })
                }
              >
                Desisti
              </Button>
            </div>
          </div>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="flex flex-col gap-2 rounded-lg bg-muted p-4">
            <p className="text-label text-text-muted">Tempo decorrido</p>
            <p className="text-metric" aria-live="off">
              {clock(live ? live.seconds : seconds)}
              <span className="text-body text-text-muted"> de {clock(TASK_LIMITS.maxSeconds)}</span>
            </p>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                className="min-h-9 px-3"
                disabled={recordingLive || (!running && limitReached)}
                onClick={() => {
                  if (running) return stopwatch.pause();
                  // Primeira vez: antes do cronômetro, o resumo do que fazer.
                  if (seconds === 0) {
                    setBriefing(true);
                    requestAnimationFrame(() => briefingRef.current?.focus());
                    return;
                  }
                  stopwatch.start();
                }}
              >
                {running ? (
                  <Pause aria-hidden="true" size={16} strokeWidth={1.75} />
                ) : (
                  <Play aria-hidden="true" size={16} strokeWidth={1.75} />
                )}
                {running ? 'Pausar' : seconds > 0 ? 'Retomar' : 'Iniciar'}
              </Button>
              <Button
                variant="secondary"
                className="min-h-9 px-3"
                aria-label="Zerar cronômetro"
                disabled={recordingLive}
                onClick={stopwatch.reset}
              >
                <RotateCcw aria-hidden="true" size={16} strokeWidth={1.75} /> Zerar
              </Button>
            </div>
          </div>
          <div className="flex flex-col gap-2 rounded-lg bg-muted p-4">
            <p className="text-label text-text-muted">Interações</p>
            <p className="text-metric">
              {live ? live.interactions : interactions}
              <span className="text-body text-text-muted"> de {TASK_LIMITS.maxInteractions}</span>
            </p>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                className="min-h-9 px-3"
                aria-label="Registrar uma interação"
                disabled={recordingLive || interactionsReached}
                onClick={() => {
                  const next = Math.min(TASK_LIMITS.maxInteractions, interactions + 1);
                  setInteractions(next);
                  // No limite de interações o tempo também para: a tarefa terminou ali.
                  if (next >= TASK_LIMITS.maxInteractions) stopwatch.pause();
                }}
              >
                +1 clique
              </Button>
              <Button
                variant="secondary"
                className="min-h-9 px-3"
                aria-label="Desfazer uma interação"
                disabled={recordingLive || interactions === 0}
                onClick={() => setInteractions((n) => Math.max(0, n - 1))}
              >
                −1
              </Button>
            </div>
          </div>
          <div className="rounded-lg bg-muted p-4">
            <TextField
              label="Profundidade (níveis a partir do início)"
              type="number"
              min={0}
              max={50}
              step={1}
              value={live ? String(live.depth) : depthText}
              disabled={recordingLive}
              onChange={(e) => setDepthText(e.target.value)}
              onBlur={() => setDepthText(String(depth))}
            />
          </div>
        </div>
        <p
          role="status"
          className={cn(
            'text-label',
            limitReached ? 'font-medium text-warn-text' : 'text-text-muted',
          )}
        >
          {limitReached
            ? `Limite atingido (${TASK_LIMITS.maxSeconds / 60} min ou ${TASK_LIMITS.maxInteractions} interações): registre a tarefa como interrompida.`
            : ''}
        </p>
      </section>

      <div className="flex flex-col divide-y divide-border rounded-lg bg-surface shadow-card">
        <section className="flex flex-col gap-3 p-5">
          <h3 className="text-card text-text">Caminho percorrido</h3>
          {live ? (
            <ol className="list-decimal space-y-1 pl-6 font-mono text-code">
              {live.path.map((p, i) => (
                <li key={`${i}-${p.url}`}>{p.title || p.url}</li>
              ))}
            </ol>
          ) : path.length > 0 ? (
            <ol className="list-decimal space-y-1 pl-6 font-mono text-code">
              {path.map((p, i) => (
                <li key={`${i}-${p}`}>
                  <span className="flex items-center gap-3">
                    <span className="flex-1">{p}</span>
                    <button
                      type="button"
                      className="min-h-6 text-label text-accent-text underline"
                      aria-label={`Remover passo ${i + 1}: ${p}`}
                      onClick={() => setPath((list) => list.filter((_, j) => j !== i))}
                    >
                      remover
                    </button>
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-body text-text-muted">Nenhum passo registrado.</p>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <TextField
              label="Próximo passo"
              placeholder="Ex.: Institucional"
              value={step}
              onChange={(e) => setStep(e.target.value)}
              className="min-w-64 flex-1"
            />
            <Button
              variant="secondary"
              disabled={step.trim() === ''}
              onClick={() => {
                setPath((list) => [...list, step.trim()]);
                setStep('');
              }}
            >
              <Plus aria-hidden="true" size={16} strokeWidth={1.75} /> Registrar passo
            </Button>
          </div>
        </section>

        <div className="p-5">
          <fieldset aria-labelledby={ids.result} className="flex flex-col gap-1">
            <legend id={ids.result} className="mb-2 text-card text-text">
              Resultado da tarefa
            </legend>
            {(Object.keys(resultLabels) as TaskResult[]).map((key) => (
              <Choice
                key={key}
                type="radio"
                name={`resultado-${item.task.id}`}
                checked={result === key}
                onChange={() => setResult(key)}
                label={resultLabels[key]}
              />
            ))}
          </fieldset>
        </div>

        {needsHeuristic ? (
          <section className="flex flex-col gap-4 p-5">
            <fieldset aria-labelledby={ids.heuristic} className="flex flex-col gap-4">
              <legend id={ids.heuristic} className="mb-2 text-card text-text">
                Motivo da dificuldade
              </legend>
              {(
                [
                  ['Heurísticas mais comuns em portais', priorityHeuristics],
                  ['Outras heurísticas de Nielsen', otherHeuristics],
                  ['Não é problema de usabilidade: é o conteúdo', contentReasons],
                ] as const
              ).map(([title, group]) => (
                <div key={title} className="flex flex-col gap-2">
                  <p className="text-label font-medium text-text-muted">{title}</p>
                  {group.map((h) => (
                    <Choice
                      key={h}
                      type="radio"
                      className="items-start"
                      name={`heuristica-${item.task.id}`}
                      checked={heuristic === h}
                      onChange={() => setHeuristic(h)}
                      label={
                        <span className="flex flex-col">
                          <span>{heuristicLabels[h]}</span>
                          <span className="text-label text-text-muted">
                            {heuristicHelp[h].help}
                          </span>
                          {heuristic === h ? (
                            <span className="text-label text-text">
                              Ex.: {heuristicHelp[h].example}
                            </span>
                          ) : null}
                        </span>
                      }
                    />
                  ))}
                </div>
              ))}
            </fieldset>
            <fieldset aria-labelledby={ids.severity} className="flex flex-col gap-1">
              <legend id={ids.severity} className="mb-2 text-card text-text">
                Severidade atribuída
              </legend>
              <Choice
                type="radio"
                name={`severidade-${item.task.id}`}
                checked={severity === 'critical'}
                onChange={() => setSeverity('critical')}
                label="Crítico"
              />
              <Choice
                type="radio"
                name={`severidade-${item.task.id}`}
                checked={severity === 'moderate'}
                onChange={() => setSeverity('moderate')}
                label="Moderado"
              />
              <p className="w-full text-label text-text-muted">
                Crítico: impede, ou dificulta muito, algo importante e não há outro caminho.
                Moderado: atrapalha, mas dá para seguir.
              </p>
            </fieldset>
          </section>
        ) : null}

        <section className="p-5">
          <label className="flex flex-col gap-1.5 text-card text-text">
            Observação do avaliador{needsHeuristic ? ' (obrigatória)' : ''}
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
            />
          </label>
        </section>
      </div>

      {save.error ? (
        <p role="alert" className="text-body text-critical-text">
          {save.error instanceof ApiError ? save.error.message : 'Não foi possível salvar.'}
        </p>
      ) : null}
      <div>
        <Button
          type="submit"
          disabled={
            !result ||
            (needsHeuristic && (!heuristic || !severity || note.trim().length < 3)) ||
            save.isPending
          }
        >
          {nextLabel ? `Salvar e ir para: ${nextLabel}` : 'Salvar tarefa'}
        </Button>
      </div>
    </form>
  );
}

/** Tela 3.1: tarefas-alvo do portal, uma por vez. */
export function TasksTab() {
  const { collectionId, institutionId } = useOutletContext<PortalContext>();
  const tasks = usePortalTasks(collectionId, institutionId);
  const [params, setParams] = useSearchParams();

  return (
    <QueryState
      query={tasks}
      loadingText="Carregando tarefas…"
      errorTitle="Não foi possível carregar as tarefas"
    >
      {(list) => {
        if (list.length === 0)
          return <EmptyState title="Nenhuma tarefa-alvo para as funções desta coleta" />;
        const requested = Number(params.get('tarefa'));
        const current =
          list.find((t) => t.task.id === requested) ?? list.find((t) => !t.inspection) ?? list[0]!;
        const index = list.indexOf(current);
        const next =
          list.slice(index + 1).find((t) => !t.inspection) ??
          list.find((t) => !t.inspection && t !== current);
        return (
          <div className="flex flex-col gap-6">
            <nav aria-label="Tarefas do portal">
              <ol className="flex flex-wrap gap-2">
                {list.map((t, i) => (
                  <li key={t.task.id}>
                    <button
                      type="button"
                      aria-current={t === current ? 'step' : undefined}
                      onClick={() => setParams({ tarefa: String(t.task.id) })}
                      className={cn(
                        'inline-flex min-h-9 items-center gap-2 rounded-md border px-3 text-label transition-colors duration-150',
                        t === current
                          ? 'border-accent bg-accent-soft font-medium text-accent-text'
                          : 'border-border-strong bg-surface',
                      )}
                    >
                      {i + 1}. {t.task.title}
                      <Badge variant={t.inspection ? 'good' : 'neutral'}>
                        {t.inspection ? 'registrada' : 'pendente'}
                      </Badge>
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
            <TaskForm
              key={current.task.id}
              item={current}
              position={`Tarefa ${index + 1} de ${list.length}`}
              nextLabel={next ? next.task.title : null}
              onSaved={() => next && setParams({ tarefa: String(next.task.id) })}
            />
          </div>
        );
      }}
    </QueryState>
  );
}
