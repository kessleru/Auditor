import {
  type AssistiveCheck,
  assistiveCheckTexts,
  type AssistiveCheckState,
  pageFunctionLabels,
  type Severity,
} from '@auditoria-rf/contracts';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router';
import { Badge, type BadgeVariant, Button, Choice, EmptyState } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { QueryState } from '../results/QueryState';
import { usePortalAssistive, useSaveAssistiveCheck } from './api';
import type { PortalContext } from './context';

const stateLabels: Record<AssistiveCheckState, { label: string; variant: BadgeVariant }> = {
  pass: { label: 'Conforme', variant: 'good' },
  barrier: { label: 'Barreira', variant: 'critical' },
  not_applicable: { label: 'Não se aplica', variant: 'neutral' },
  pending: { label: 'Pendente', variant: 'neutral' },
};

const AUTOSAVE_DELAY_MS = 700;

function CheckItem({ pageId, check }: { pageId: number; check: AssistiveCheck }) {
  const { collectionId, institutionId } = useOutletContext<PortalContext>();
  const save = useSaveAssistiveCheck(collectionId, institutionId);
  const [state, setState] = useState<AssistiveCheckState>(check.state);
  const [severity, setSeverity] = useState<Severity | null>(check.severity);
  const [note, setNote] = useState(check.note ?? '');
  const [noting, setNoting] = useState(false);
  const text = assistiveCheckTexts[check.kind];
  const titleId = useId();
  const noteFormId = useId();
  const barrier = state === 'barrier';

  const pendingSave = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => clearTimeout(pendingSave.current ?? undefined), []);

  /**
   * Conforme e "não se aplica" salvam ao escolher; barreira espera severidade e descrição. A
   * espera curta faz as setas do teclado, que mudam a opção ao passar por ela, salvarem só a
   * escolha final.
   */
  const choose = (next: AssistiveCheckState) => {
    setState(next);
    clearTimeout(pendingSave.current ?? undefined);
    if (next === 'barrier') return;
    pendingSave.current = setTimeout(
      () => save.mutate({ pageId, kind: check.kind, state: next, severity: null, note }),
      AUTOSAVE_DELAY_MS,
    );
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(
      { pageId, kind: check.kind, state, severity: barrier ? severity : null, note },
      { onSuccess: () => setNoting(false) },
    );
  };

  return (
    <li aria-labelledby={titleId} className="flex flex-col gap-3 px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
          <h2 id={titleId} className="text-card text-text">
            {text.title}
          </h2>
          <p className="text-label text-text-muted">
            {text.description} {text.nature}.
          </p>
        </div>
        {check.state === 'pending' ? null : (
          <Badge variant={stateLabels[check.state].variant}>{stateLabels[check.state].label}</Badge>
        )}
      </div>

      <fieldset className="flex flex-wrap items-center gap-x-5">
        <legend className="sr-only">Resultado: {text.title}</legend>
        {(['pass', 'barrier', 'not_applicable'] as const).map((s) => (
          <Choice
            key={s}
            type="radio"
            name={`${pageId}-${check.kind}`}
            checked={state === s}
            onChange={() => choose(s)}
            label={stateLabels[s].label}
          />
        ))}
        <span role="status" className="text-label text-text-muted">
          {save.isPending ? 'Salvando…' : save.isSuccess ? 'Salvo' : ''}
        </span>
      </fieldset>

      {barrier ? (
        <form
          onSubmit={submit}
          className="motion-safe:animate-enter flex flex-col gap-3 rounded-md border border-border bg-canvas p-4"
        >
          <fieldset className="flex flex-wrap gap-x-5">
            <legend className="mb-1 text-label font-medium">Severidade da barreira</legend>
            <Choice
              type="radio"
              name={`${pageId}-${check.kind}-sev`}
              checked={severity === 'critical'}
              onChange={() => setSeverity('critical')}
              label="Crítico"
            />
            <Choice
              type="radio"
              name={`${pageId}-${check.kind}-sev`}
              checked={severity === 'moderate'}
              onChange={() => setSeverity('moderate')}
              label="Moderado"
            />
            <p className="w-full text-label text-text-muted">
              Crítico: impede, ou dificulta muito, algo importante e não há outro caminho. Moderado:
              atrapalha, mas dá para seguir.
            </p>
          </fieldset>
          <label className="flex flex-col gap-1.5 text-label font-medium">
            Descreva a barreira (obrigatório)
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
            />
          </label>
          <div>
            <Button
              type="submit"
              variant="secondary"
              className="min-h-9"
              disabled={!severity || note.trim().length < 3 || save.isPending}
            >
              Salvar barreira
            </Button>
          </div>
        </form>
      ) : state !== 'pending' ? (
        <div className="flex flex-col gap-2">
          {check.note && !noting ? (
            <p className="text-label text-text-muted">Observação: {check.note}</p>
          ) : null}
          <button
            type="button"
            aria-expanded={noting}
            aria-controls={noteFormId}
            onClick={() => setNoting((n) => !n)}
            className="min-h-6 w-fit text-label text-accent-text underline underline-offset-2 hover:decoration-2"
          >
            {check.note ? 'Editar observação' : 'Adicionar observação'}
          </button>
          <form id={noteFormId} hidden={!noting} onSubmit={submit} className="flex flex-col gap-2">
            <label className="flex flex-col gap-1.5 text-label font-medium">
              Observação ({text.title})
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={2}
                className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
              />
            </label>
            <div>
              <Button
                type="submit"
                variant="secondary"
                className="min-h-9"
                disabled={save.isPending}
              >
                Salvar observação
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {save.error ? (
        <p role="alert" className="text-label text-critical-text">
          {save.error instanceof ApiError ? save.error.message : 'Não foi possível salvar.'}
        </p>
      ) : null}
    </li>
  );
}

/** Tela 3.2: checklist de verificação assistiva, uma página por vez. */
export function AssistiveTab() {
  const { collectionId, institutionId } = useOutletContext<PortalContext>();
  const pages = usePortalAssistive(collectionId, institutionId);
  const [params, setParams] = useSearchParams();
  const selectId = useId();

  return (
    <QueryState
      query={pages}
      loadingText="Carregando páginas…"
      errorTitle="Não foi possível carregar as páginas"
    >
      {(list) => {
        if (list.length === 0) return <EmptyState title="Nenhuma página avaliada" />;
        const current = list.find((p) => p.id === Number(params.get('pagina'))) ?? list[0]!;
        const index = list.indexOf(current);
        const done = current.checks.filter((c) => c.state !== 'pending').length;
        const total = current.checks.length;
        return (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <form
                hidden={list.length < 2}
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const value = (e.currentTarget.elements.namedItem('pagina') as HTMLSelectElement)
                    .value;
                  setParams({ pagina: value });
                }}
              >
                <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1.5">
                  <label htmlFor={selectId} className="text-label font-medium">
                    Página em verificação
                  </label>
                  <select
                    id={selectId}
                    name="pagina"
                    defaultValue={current.id}
                    key={current.id}
                    className="min-h-10 w-full min-w-0 rounded-md border border-border-strong bg-surface px-2 text-label"
                  >
                    {list.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.functionKey ? pageFunctionLabels[p.functionKey] : 'Página'} —{' '}
                        {p.url.replace(/^https?:\/\//, '')}
                      </option>
                    ))}
                  </select>
                </div>
                <Button type="submit" variant="secondary" className="min-h-10 px-4">
                  Ir
                </Button>
              </form>
              <p className="text-label text-text-muted">
                {list.length > 1
                  ? `Página ${index + 1} de ${list.length} · `
                  : `${current.functionKey ? pageFunctionLabels[current.functionKey] : 'Página'} · `}
                {done} de {total} verificações registradas ·{' '}
                <a
                  href={current.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent-text underline underline-offset-2 hover:decoration-2"
                >
                  Abrir a página em verificação (nova janela)
                </a>
              </p>
            </div>
            <ul
              key={current.id}
              className="flex flex-col divide-y divide-border rounded-lg bg-surface shadow-card"
            >
              {current.checks.map((check) => (
                <CheckItem key={check.kind} pageId={current.id} check={check} />
              ))}
            </ul>
          </div>
        );
      }}
    </QueryState>
  );
}
