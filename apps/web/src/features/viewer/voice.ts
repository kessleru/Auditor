import { useCallback, useEffect, useRef, useState } from 'react';

// Voz do leitor de tela simulado (ADR 0024). A voz padrão do navegador costuma ser a pior (às
// vezes nem é em português): escolhe a melhor voz pt-BR instalada e guarda a escolha da pessoa.

const VOICE_KEY = 'auditoria-rf:voz';
const RATE_KEY = 'auditoria-rf:velocidade';

/** Vozes neurais/online primeiro; depois pt-BR; depois qualquer português. */
export function voiceScore(voice: Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'localService'>) {
  const lang = voice.lang.toLowerCase().replace('_', '-');
  if (!lang.startsWith('pt')) return -1;
  let score = lang === 'pt-br' ? 100 : 50;
  if (/natural|neural|online|premium|enhanced|aprimorad/i.test(voice.name)) score += 40;
  if (/google/i.test(voice.name)) score += 30;
  if (/francisca|thalita|antonio|luciana|felipe|fernanda/i.test(voice.name)) score += 20;
  if (/espeak|mbrola/i.test(voice.name)) score -= 60;
  return score;
}

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* modo privado: só não lembra */
  }
};

export function useVoice() {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceName, setVoiceName] = useState<string | null>(() => read(VOICE_KEY));
  const [rate, setRate] = useState(() => Number(read(RATE_KEY)) || 1.1);
  const ended = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!synth) return;
    const load = () =>
      setVoices(
        synth
          .getVoices()
          .filter((v) => voiceScore(v) >= 0)
          .sort((a, b) => voiceScore(b) - voiceScore(a) || a.name.localeCompare(b.name)),
      );
    load();
    synth.addEventListener?.('voiceschanged', load);
    return () => {
      synth.removeEventListener?.('voiceschanged', load);
      synth.cancel();
    };
  }, [synth]);

  const voice = voices.find((v) => v.name === voiceName) ?? voices[0] ?? null;

  const stop = useCallback(() => {
    ended.current = null;
    synth?.cancel();
  }, [synth]);

  /** Fala o texto (interrompe o anterior); `onEnd` só roda se terminar sem ser interrompido. */
  const say = useCallback(
    (text: string, onEnd?: () => void) => {
      if (!synth) return;
      ended.current = null;
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = voice?.lang ?? 'pt-BR';
      if (voice) utterance.voice = voice;
      utterance.rate = rate;
      const mine = () => {
        if (ended.current === mine) {
          ended.current = null;
          onEnd?.();
        }
      };
      ended.current = mine;
      utterance.onend = mine;
      synth.speak(utterance);
    },
    [synth, voice, rate],
  );

  return {
    available: !!synth,
    voices,
    voice,
    rate,
    chooseVoice: (name: string) => {
      setVoiceName(name);
      write(VOICE_KEY, name);
    },
    chooseRate: (value: number) => {
      setRate(value);
      write(RATE_KEY, String(value));
    },
    say,
    stop,
  };
}
