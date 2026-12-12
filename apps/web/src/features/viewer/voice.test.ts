import { describe, expect, it } from 'vitest';
import { voiceScore } from './voice';

const v = (name: string, lang: string) => ({ name, lang, localService: true });

describe('escolha da voz do leitor simulado', () => {
  it('prefere voz neural ou do Google em pt-BR; eSpeak e outras línguas ficam por último', () => {
    const voices = [
      v('eSpeak Portuguese (Brazil)', 'pt-BR'),
      v('Google português do Brasil', 'pt-BR'),
      v('Microsoft Francisca Online (Natural) - Portuguese (Brazil)', 'pt-BR'),
      v('Joana', 'pt-PT'),
      v('Google US English', 'en-US'),
    ];
    const ranked = voices
      .filter((x) => voiceScore(x) >= 0)
      .sort((a, b) => voiceScore(b) - voiceScore(a))
      .map((x) => x.name);
    expect(ranked[0]).toMatch(/Francisca|Google português/);
    expect(ranked.at(-1)).toBe('eSpeak Portuguese (Brazil)');
    expect(ranked).not.toContain('Google US English');
  });
});
