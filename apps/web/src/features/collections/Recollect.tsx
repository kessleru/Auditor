import type { CollectionScope } from '@auditoria-rf/contracts';
import { RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router';
import { Button } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { useCreateCollection } from './api';

/**
 * Coleta de novo um portal, com as mesmas funções e as rotas confirmadas de hoje. A coleta
 * anterior fica guardada; a visão pública passa a usar a mais recente terminada (ADR 0006).
 */
export function RecollectButton({
  institution,
  scope,
}: {
  institution: { id: number; acronym: string };
  /** Sem escopo, entram todas as rotas confirmadas do portal. */
  scope?: CollectionScope;
}) {
  const create = useCreateCollection();
  const navigate = useNavigate();
  return (
    <span className="flex flex-col items-start gap-1">
      <Button
        variant="secondary"
        className="min-h-9 px-3"
        disabled={create.isPending}
        aria-label={`Coletar ${institution.acronym} de novo`}
        onClick={() =>
          create.mutate(
            {
              institutionIds: [institution.id],
              ...(scope?.functions ? { functions: scope.functions } : {}),
            },
            { onSuccess: ({ collection }) => void navigate(`/coletas/${collection.id}`) },
          )
        }
      >
        <RefreshCw aria-hidden="true" size={16} strokeWidth={1.75} />
        {create.isPending ? 'Iniciando…' : 'Coletar de novo'}
      </Button>
      {create.isError ? (
        <span role="alert" className="text-label text-critical-text">
          {create.error instanceof ApiError
            ? create.error.message
            : 'Não foi possível iniciar. Tente de novo.'}
        </span>
      ) : null}
    </span>
  );
}
