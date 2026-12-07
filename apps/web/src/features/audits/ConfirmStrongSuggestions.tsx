import { pageFunctionLabels, type PageFunctionKey, type Route } from '@auditoria-rf/contracts';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { useUpdateRoute } from './api';
import { candidatesFor } from './candidates';
import { displayUrl } from './routeLabels';

/** Relevância "Alta" (mesma faixa do selo em `relevanceBadge`). */
const HIGH = 70;

/**
 * Sugestões sem dúvida: a primeira tem relevância alta e nenhuma outra da mesma função tem. Só
 * estas entram no lote; as demais seguem para a revisão uma a uma.
 */
export function strongSuggestions(
  routes: Route[],
  functions: readonly PageFunctionKey[],
): { functionKey: PageFunctionKey; route: Route }[] {
  return functions.flatMap((functionKey) => {
    const [first, second] = candidatesFor(routes, functionKey);
    if (!first || (first.relevance ?? 0) < HIGH) return [];
    if (second && (second.relevance ?? 0) >= HIGH) return [];
    return [{ functionKey, route: first }];
  });
}

/**
 * Confirmação em lote das sugestões de alta relevância (um clique em vez de um por função). A
 * sugestão continua só sendo aplicada com a confirmação do auditor, que vê a lista antes.
 */
export function ConfirmStrongSuggestions({
  institutionId,
  routes,
  functions,
  onDone,
}: {
  institutionId: number;
  routes: Route[];
  functions: readonly PageFunctionKey[];
  onDone: () => void;
}) {
  const update = useUpdateRoute(institutionId);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLParagraphElement>(null);
  // A pergunta substitui o botão: o foco vai para ela assim que aparece.
  useEffect(() => {
    if (asking) listRef.current?.focus();
  }, [asking]);
  const strong = strongSuggestions(routes, functions);
  if (strong.length < 2) return null;

  const confirmAll = async () => {
    setSaving(true);
    setError(null);
    try {
      for (const { functionKey, route } of strong) {
        await update.mutateAsync({
          id: route.id,
          status: 'confirmed',
          functionKey,
          replaceConfirmed: true,
        });
      }
      setAsking(false);
      onDone();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Não foi possível confirmar todas. Tente de novo.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-lg bg-surface p-5 shadow-card">
      {asking ? (
        <>
          <p ref={listRef} tabIndex={-1} className="text-body text-text">
            Confirmar estas {strong.length} páginas? Confira se cada uma é mesmo a página da função;
            dá para alterar depois.
          </p>
          <ul className="flex flex-col gap-1">
            {strong.map(({ functionKey, route }) => (
              <li key={functionKey} className="text-body">
                <span className="font-medium">{pageFunctionLabels[functionKey]}:</span>{' '}
                <a
                  href={route.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${displayUrl(route.url)} (abre em nova aba)`}
                  className="font-mono text-code break-all text-accent-text underline underline-offset-2"
                >
                  {displayUrl(route.url)}
                </a>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button disabled={saving} onClick={() => void confirmAll()}>
              {saving ? 'Confirmando…' : `Sim, confirmar ${strong.length}`}
            </Button>
            <Button variant="secondary" disabled={saving} onClick={() => setAsking(false)}>
              Cancelar
            </Button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 basis-64 text-body text-text">
            {strong.length} funções têm uma sugestão de relevância alta, sem outra concorrendo.
          </p>
          <Button variant="secondary" onClick={() => setAsking(true)}>
            Revisar e confirmar as {strong.length}
          </Button>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-label text-critical-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
