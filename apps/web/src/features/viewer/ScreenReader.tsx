import type { ScreenReaderItem } from '@auditoria-rf/contracts';
import { ArrowDown, ArrowUp, ChevronRight, Play, Square } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, cn } from '../../components/ui';
import { useVoice } from './voice';

// Leitor de tela simulado (ADR 0024): o que um leitor recebe de cada parte da página (papel,
// nome, estado), na ordem do documento. É aproximação: cada leitor (NVDA, JAWS, VoiceOver) fala
// do seu jeito; a verificação assistiva com leitor real continua na inspeção manual.

const ROLE_LABELS: Record<string, string> = {
  link: 'link',
  button: 'botão',
  checkbox: 'caixa de seleção',
  radio: 'botão de opção',
  textbox: 'campo de edição',
  searchbox: 'campo de pesquisa',
  combobox: 'caixa de combinação',
  listbox: 'lista de opções',
  switch: 'interruptor',
  slider: 'controle deslizante',
  spinbutton: 'campo numérico',
  tab: 'aba',
  menuitem: 'item de menu',
  menuitemcheckbox: 'item de menu',
  menuitemradio: 'item de menu',
  option: 'opção',
  banner: 'região de cabeçalho',
  navigation: 'navegação',
  main: 'conteúdo principal',
  contentinfo: 'rodapé',
  complementary: 'conteúdo complementar',
  search: 'pesquisa',
  form: 'formulário',
  region: 'região',
};

/** O que precisa de nome e ficou sem: o leitor anuncia só o papel. */
export const lacksName = (item: ScreenReaderItem) =>
  !item.name && (item.kind === 'control' || item.kind === 'image' || item.kind === 'frame');

/** A frase que o leitor de tela anunciaria, em português. */
export function spoken(item: ScreenReaderItem): string {
  const join = (...parts: (string | undefined | false)[]) => parts.filter(Boolean).join(', ');
  switch (item.kind) {
    case 'heading':
      return join(`título nível ${item.level ?? 2}`, item.name);
    case 'image':
      return item.name ? join('imagem', item.name) : 'imagem';
    case 'list':
      return `lista com ${item.count ?? 0} ${item.count === 1 ? 'item' : 'itens'}`;
    case 'table':
      return `tabela com ${item.count ?? 0} ${item.count === 1 ? 'linha' : 'linhas'}`;
    case 'frame':
      return join('quadro', item.name);
    case 'text':
      return item.name;
    default:
      return join(ROLE_LABELS[item.role] ?? item.role, item.name, ...(item.states ?? []));
  }
}

/** Linha "O leitor de tela diz" no detalhe de um achado. */
export function ScreenReaderSays({ item }: { item: ScreenReaderItem | undefined }) {
  // Problema da página inteira (idioma, viewport): não há um elemento que o leitor anuncie.
  if (!item || (item.kind === 'text' && !item.name)) return null;
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border p-3">
      <p className="text-label font-medium text-text">O leitor de tela diz (simulação)</p>
      <p className="text-body text-text">
        <q>{spoken(item) || '(nada)'}</q>
      </p>
      {item.hidden ? (
        <p className="text-label text-text-muted">
          O elemento está escondido do leitor de tela: quem usa leitor não passa por ele.
        </p>
      ) : lacksName(item) ? (
        <p className="text-label text-text-muted">
          Só o papel, sem nome: a pessoa sabe que há um {spoken(item)}, mas não o que ele faz ou
          para onde leva.
        </p>
      ) : null}
    </div>
  );
}

const FILTERS = [
  { key: 'all', label: 'Tudo', match: () => true },
  { key: 'headings', label: 'Títulos', match: (i: ScreenReaderItem) => i.kind === 'heading' },
  { key: 'links', label: 'Links', match: (i: ScreenReaderItem) => i.role === 'link' },
  {
    key: 'controls',
    label: 'Botões e campos',
    match: (i: ScreenReaderItem) => i.kind === 'control' && i.role !== 'link',
  },
  { key: 'images', label: 'Imagens', match: (i: ScreenReaderItem) => i.kind === 'image' },
  { key: 'landmarks', label: 'Regiões', match: (i: ScreenReaderItem) => i.kind === 'landmark' },
  { key: 'unnamed', label: 'Sem nome', match: lacksName },
] as const;
type FilterKey = (typeof FILTERS)[number]['key'];

/**
 * Painel "Leitor de tela (simulação)": percorre a página item a item, com filtros como os atalhos
 * de um leitor real (só títulos, só links...). O item atual ganha uma caixa azul na página e pode
 * ser lido em voz alta pela voz do navegador.
 */
export function ScreenReaderPanel({
  items,
  truncated,
  onFocus,
  onAnnounce,
}: {
  items: ScreenReaderItem[];
  truncated: boolean;
  onFocus: (selector: string | null) => void;
  onAnnounce: (text: string) => void;
}) {
  const [filter, setFilter] = useState<FilterKey>('all');
  const [current, setCurrent] = useState<number | null>(null);
  const voice = useVoice();
  const canSpeak = voice.available && voice.voices.length > 0;
  const [speak, setSpeak] = useState(false);
  const [playing, setPlaying] = useState(false);
  const voiceId = useId();
  const rateId = useId();
  const listRef = useRef<HTMLOListElement>(null);
  const shown = useMemo(() => {
    const match = FILTERS.find((f) => f.key === filter)!.match;
    return items.map((item, index) => ({ item, index })).filter(({ item }) => match(item));
  }, [items, filter]);

  useEffect(() => () => onFocus(null), [onFocus]);
  const go = (
    position: number,
    {
      focusButton = false,
      continuous = false,
    }: { focusButton?: boolean; continuous?: boolean } = {},
  ) => {
    const entry = shown[position];
    if (!entry) {
      setPlaying(false);
      return;
    }
    setCurrent(entry.index);
    onFocus(entry.item.selector);
    const text = spoken(entry.item) || '(sem texto)';
    if ((speak || continuous) && canSpeak) {
      // Lendo em sequência: ao terminar a frase, passa para o próximo item, como o "ler tudo"
      // de um leitor de tela.
      voice.say(text, continuous ? () => go(position + 1, { continuous: true }) : undefined);
    } else {
      onAnnounce(`${position + 1} de ${shown.length}: ${text}`);
    }
    if (focusButton) {
      listRef.current?.querySelectorAll('button')[position]?.focus();
    }
  };
  const position = shown.findIndex((e) => e.index === current);
  const stopReading = () => {
    setPlaying(false);
    voice.stop();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    if (playing) stopReading();
    const from = position < 0 ? -1 : position;
    go(Math.max(0, Math.min(shown.length - 1, from + (event.key === 'ArrowDown' ? 1 : -1))), {
      focusButton: true,
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-label text-text-muted">
        Aproximação do que um leitor de tela anuncia, na ordem da página: o papel (link, botão,
        título), o nome e o estado. Cada leitor real fala do seu jeito; o teste com leitor de
        verdade fica na inspeção manual. Use as setas para cima e para baixo na lista.
      </p>
      <div role="group" aria-label="Mostrar" className="flex flex-wrap gap-1.5">
        {FILTERS.map((f) => {
          const count = items.filter(f.match).length;
          return (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => {
                setFilter(f.key);
                setCurrent(null);
                onFocus(null);
              }}
              className={cn(
                'min-h-8 rounded-md border px-2.5 text-label',
                filter === f.key
                  ? 'border-accent bg-accent text-white'
                  : 'border-border-strong text-text hover:bg-muted',
              )}
            >
              {f.label} ({count})
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          className="min-h-9 px-3"
          disabled={position <= 0}
          onClick={() => go(position - 1)}
        >
          <ArrowUp aria-hidden="true" size={16} strokeWidth={1.75} /> Anterior
        </Button>
        <Button
          variant="secondary"
          className="min-h-9 px-3"
          disabled={shown.length === 0 || position >= shown.length - 1}
          onClick={() => go(position + 1)}
        >
          <ArrowDown aria-hidden="true" size={16} strokeWidth={1.75} /> Próximo
        </Button>
        {canSpeak ? (
          <Button
            variant="secondary"
            className="min-h-9 px-3"
            disabled={shown.length === 0}
            onClick={() => {
              if (playing) return stopReading();
              setPlaying(true);
              go(position < 0 || position >= shown.length - 1 ? 0 : position + 1, {
                continuous: true,
              });
            }}
          >
            {playing ? (
              <>
                <Square aria-hidden="true" size={16} strokeWidth={1.75} /> Parar leitura
              </>
            ) : (
              <>
                <Play aria-hidden="true" size={16} strokeWidth={1.75} /> Ler em sequência
              </>
            )}
          </Button>
        ) : null}
      </div>
      {canSpeak ? (
        <div className="flex flex-wrap items-end gap-3">
          <label className="inline-flex min-h-6 items-center gap-1.5 text-label text-text">
            <input
              type="checkbox"
              checked={speak}
              onChange={(e) => {
                setSpeak(e.target.checked);
                if (!e.target.checked) stopReading();
              }}
              className="size-4 accent-accent"
            />
            Falar ao escolher um item
          </label>
          <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
            <label htmlFor={voiceId} className="text-label font-medium text-text">
              Voz
            </label>
            <select
              id={voiceId}
              value={voice.voice?.name ?? ''}
              onChange={(e) => voice.chooseVoice(e.target.value)}
              className="min-h-9 rounded-md border border-border-strong bg-surface px-2 text-label text-text"
            >
              {voice.voices.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={rateId} className="text-label font-medium text-text">
              Velocidade
            </label>
            <select
              id={rateId}
              value={String(voice.rate)}
              onChange={(e) => voice.chooseRate(Number(e.target.value))}
              className="min-h-9 rounded-md border border-border-strong bg-surface px-2 text-label text-text"
            >
              {[0.8, 1, 1.1, 1.3, 1.6, 2].map((r) => (
                <option key={r} value={String(r)}>
                  {r.toLocaleString('pt-BR')}×
                </option>
              ))}
            </select>
          </div>
        </div>
      ) : voice.available ? (
        <p className="text-label text-text-muted">
          Este navegador não tem voz em português. No Chrome, a voz &ldquo;Google português do
          Brasil&rdquo; já vem instalada; no Edge, as vozes &ldquo;Natural&rdquo; da Microsoft.
        </p>
      ) : null}
      {shown.length === 0 ? (
        <p className="text-body text-text-muted">Nada deste tipo na página.</p>
      ) : (
        <ol
          ref={listRef}
          aria-label="Itens lidos pelo leitor de tela"
          className="flex max-h-96 flex-col gap-0.5 overflow-y-auto rounded-md border border-border p-1"
        >
          {shown.map(({ item, index }, i) => (
            <li key={`${item.selector}-${index}`}>
              <button
                type="button"
                aria-current={current === index ? 'true' : undefined}
                onClick={() => go(i)}
                onKeyDown={onKeyDown}
                className={cn(
                  'flex w-full items-start gap-2 rounded-sm px-2 py-1 text-left text-label',
                  current === index ? 'bg-accent-soft text-text' : 'text-text hover:bg-muted',
                )}
              >
                <span className="min-w-0 flex-1 break-words">{spoken(item) || '(sem texto)'}</span>
                {lacksName(item) ? (
                  <span className="shrink-0 rounded-sm bg-critical-soft px-1.5 text-badge text-critical-text">
                    sem nome
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ol>
      )}
      {truncated ? (
        <p className="text-label text-text-muted">
          A página é muito grande: a leitura gravada na coleta parou antes do fim.
        </p>
      ) : null}
    </div>
  );
}

/** Painel recolhido "Leitor de tela (simulação)" do visualizador. */
export function ScreenReaderSection({
  children,
  onClose,
}: {
  children: React.ReactNode;
  onClose: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="group rounded-md border border-border"
      onToggle={(e) => {
        const now = (e.currentTarget as HTMLDetailsElement).open;
        setOpen(now);
        if (!now) onClose();
      }}
    >
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 px-3 py-2 text-body font-medium text-text [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden="true"
          size={16}
          className="shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        Leitor de tela (simulação)
      </summary>
      {open ? <div className="border-t border-border p-3">{children}</div> : null}
    </details>
  );
}
