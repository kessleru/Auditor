import { canBeFalsePositive, type FindingValidation } from '@auditoria-rf/contracts';
import { Check } from 'lucide-react';
import { useId, useState } from 'react';
import { Badge, Button } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { useValidateFinding } from './api';

export const validationBadge = {
  confirmed: { label: 'Confirmado', variant: 'good' },
  false_positive: { label: 'Falso positivo', variant: 'neutral' },
  pending: { label: 'Pendente', variant: 'moderate' },
} as const;

/**
 * Situação de um achado e as ações de validação (confirmar, ou falso positivo com justificativa).
 * A decisão vale para o problema inteiro (mesmo fingerprint), e o falso positivo é definitivo.
 */
export function ValidationActions({
  collectionId,
  institutionId,
  findingId,
  validation,
  validationNote,
  validatedInBatch = false,
  validatedAutomatically = false,
  label,
  ruleId,
  onValidated,
}: {
  collectionId: number;
  institutionId: number;
  findingId: number;
  validation: FindingValidation;
  validationNote: string | null;
  validatedInBatch?: boolean;
  /** Regra objetiva confirmada pelo sistema na coleta: sem ações (ADR 0026). */
  validatedAutomatically?: boolean;
  /** Complemento do nome acessível dos botões (ex.: título e seletor do problema). */
  label: string;
  /** Regra do axe: nas objetivas não há botão de falso positivo (ADR 0025). */
  ruleId: string;
  onValidated?: () => void;
}) {
  const validate = useValidateFinding(collectionId, institutionId);
  const [justifying, setJustifying] = useState(false);
  const [note, setNote] = useState('');
  const noteId = useId();
  const status = validationBadge[validation];
  const disputable = canBeFalsePositive(ruleId);

  if (validatedAutomatically && validation === 'confirmed') {
    return (
      <div className="flex w-full flex-col gap-2 border-t border-border pt-3">
        <div>
          <Badge variant="good">Confirmado automaticamente</Badge>
        </div>
        <p className="text-label text-text-muted">
          Regra objetiva (atributo ausente ou inválido, nome vazio): o sistema confirmou na coleta,
          sem precisar de validação manual.
        </p>
      </div>
    );
  }
  return (
    <div className="flex w-full flex-col gap-2 border-t border-border pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={status.variant}>
          {validation === 'confirmed' && validatedInBatch ? 'Confirmado em lote' : status.label}
        </Badge>
        {validation !== 'false_positive' ? (
          <>
            {validation !== 'confirmed' ? (
              <Button
                className="min-h-9"
                disabled={validate.isPending}
                aria-label={`Confirmar: ${label}`}
                onClick={() =>
                  validate.mutate(
                    { findingId: findingId, validation: 'confirmed' },
                    { onSuccess: onValidated },
                  )
                }
              >
                <Check aria-hidden="true" size={16} strokeWidth={1.75} /> Confirmar
              </Button>
            ) : null}
            {disputable ? (
              <Button
                variant="secondary"
                className="min-h-9"
                aria-expanded={justifying}
                aria-controls={noteId}
                aria-label={`Marcar como falso positivo: ${label}`}
                onClick={() => setJustifying((j) => !j)}
              >
                Falso positivo
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
      {!disputable && validation !== 'false_positive' ? (
        <p className="text-label text-text-muted">
          Verificação objetiva do código (atributo ausente ou inválido, nome vazio): o resultado não
          depende de interpretação, por isso não há opção de falso positivo.
        </p>
      ) : null}
      {validationNote ? (
        <p className="text-label text-text-muted">Justificativa: {validationNote}</p>
      ) : null}
      <form
        id={noteId}
        hidden={!justifying || !disputable || validation === 'false_positive'}
        className="motion-safe:animate-enter flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          validate.mutate(
            { findingId: findingId, validation: 'false_positive', note },
            { onSuccess: onValidated },
          );
        }}
      >
        <label className="flex flex-col gap-1.5 text-label font-medium">
          Justificativa (obrigatória, ao menos 10 caracteres; o falso positivo fica registrado e não
          pode ser desfeito)
          <textarea
            value={note}
            maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 font-normal"
          />
        </label>
        <div>
          <Button
            type="submit"
            variant="secondary"
            disabled={note.trim().length < 10 || validate.isPending}
          >
            Registrar falso positivo
          </Button>
        </div>
      </form>
      {validate.error ? (
        <p role="alert" className="text-label text-critical-text">
          {validate.error instanceof ApiError ? validate.error.message : 'Não foi possível salvar.'}
        </p>
      ) : null}
    </div>
  );
}
