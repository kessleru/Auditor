import { describe, expect, it } from 'vitest';
import { createHttpClient, FetchFailedError, parseRetryAfter } from './http.js';
import { type Clock, HostThrottle } from './throttle.js';

function fakeClock() {
  let time = 0;
  const sleeps: number[] = [];
  const clock: Clock = {
    now: () => time,
    sleep: async (ms) => {
      sleeps.push(ms);
      time += ms;
    },
  };
  return { clock, sleeps, advance: (ms: number) => (time += ms), now: () => time };
}

function fakeFetch(routes: Record<string, () => Response>) {
  const calls: { url: string; at: number; headers: Headers }[] = [];
  const make = (now: () => number): typeof fetch =>
    (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, at: now(), headers: new Headers(init?.headers) });
      const route = routes[url];
      if (!route) throw new TypeError('fetch failed');
      return route();
    }) as typeof fetch;
  return { calls, make };
}

describe('createHttpClient', () => {
  it('espera 1,5 s entre requisições ao mesmo host, mas não entre hosts diferentes', async () => {
    const { clock, now } = fakeClock();
    const { calls, make } = fakeFetch({
      'https://a.edu.br/1': () => new Response('ok'),
      'https://a.edu.br/2': () => new Response('ok'),
      'https://b.edu.br/1': () => new Response('ok'),
    });
    const client = createHttpClient({
      userAgent: 'UA',
      fetch: make(now),
      throttle: new HostThrottle(clock),
    });

    await client.get('https://a.edu.br/1');
    await client.get('https://b.edu.br/1');
    await client.get('https://a.edu.br/2');

    expect(calls.map((c) => [c.url, c.at])).toEqual([
      ['https://a.edu.br/1', 0],
      ['https://b.edu.br/1', 0],
      ['https://a.edu.br/2', 1500],
    ]);
  });

  it('serializa chamadas concorrentes ao mesmo host', async () => {
    const { clock, now } = fakeClock();
    const { calls, make } = fakeFetch({
      'https://a.edu.br/1': () => new Response('ok'),
      'https://a.edu.br/2': () => new Response('ok'),
      'https://a.edu.br/3': () => new Response('ok'),
    });
    const client = createHttpClient({
      userAgent: 'UA',
      fetch: make(now),
      throttle: new HostThrottle(clock),
    });

    await Promise.all(['1', '2', '3'].map((p) => client.get(`https://a.edu.br/${p}`)));
    expect(calls.map((c) => c.at)).toEqual([0, 1500, 3000]);
  });

  it('nunca usa intervalo menor que o mínimo, mas aceita um maior (crawl-delay)', async () => {
    const { clock, now } = fakeClock();
    const { calls, make } = fakeFetch({
      'https://a.edu.br/1': () => new Response('ok'),
      'https://a.edu.br/2': () => new Response('ok'),
      'https://a.edu.br/3': () => new Response('ok'),
    });
    const client = createHttpClient({
      userAgent: 'UA',
      fetch: make(now),
      throttle: new HostThrottle(clock),
    });

    await client.get('https://a.edu.br/1');
    await client.get('https://a.edu.br/2', { intervalMs: 100 });
    await client.get('https://a.edu.br/3', { intervalMs: 5000 });
    expect(calls.map((c) => c.at)).toEqual([0, 1500, 6500]);
  });

  it('segue redirecionamentos respeitando o intervalo em cada salto', async () => {
    const { clock, now } = fakeClock();
    const { calls, make } = fakeFetch({
      'https://if.edu.br/': () =>
        new Response(null, { status: 301, headers: { location: 'https://www.if.edu.br/' } }),
      'https://www.if.edu.br/': () =>
        new Response(null, { status: 302, headers: { location: '/inicio' } }),
      'https://www.if.edu.br/inicio': () =>
        new Response('<html></html>', { headers: { 'content-type': 'text/html' } }),
    });
    const client = createHttpClient({
      userAgent: 'UA',
      fetch: make(now),
      throttle: new HostThrottle(clock),
    });

    const res = await client.get('https://if.edu.br/');
    expect(res).toMatchObject({
      requestedUrl: 'https://if.edu.br/',
      url: 'https://www.if.edu.br/inicio',
      status: 200,
      redirected: true,
      redirects: [
        { url: 'https://if.edu.br/', status: 301 },
        { url: 'https://www.if.edu.br/', status: 302 },
      ],
      contentType: 'text/html',
    });
    expect(calls.map((c) => c.at)).toEqual([0, 0, 1500]);
  });

  it('envia o user-agent identificável', async () => {
    const { clock, now } = fakeClock();
    const { calls, make } = fakeFetch({ 'https://a.edu.br/': () => new Response('ok') });
    const client = createHttpClient({
      userAgent: 'AuditoriaRF/1.0',
      fetch: make(now),
      throttle: new HostThrottle(clock),
    });
    await client.get('https://a.edu.br/');
    expect(calls[0]?.headers.get('user-agent')).toBe('AuditoriaRF/1.0');
  });

  it('converte falha de rede em FetchFailedError, depois de uma nova tentativa', async () => {
    const { clock, now, sleeps } = fakeClock();
    const { calls, make } = fakeFetch({});
    const client = createHttpClient({
      userAgent: 'UA',
      fetch: make(now),
      throttle: new HostThrottle(clock),
      sleep: clock.sleep,
    });
    await expect(client.get('https://fora.edu.br/')).rejects.toBeInstanceOf(FetchFailedError);
    expect(calls).toHaveLength(2);
    expect(sleeps).toContain(3000);
  });

  it('tempo esgotado lendo o corpo vira FetchFailedError (falha da página, não da descoberta)', async () => {
    const { clock, now } = fakeClock();
    const slowBody = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(
              new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
            );
          },
        }),
      );
    const { calls, make } = fakeFetch({ 'https://a.edu.br/lenta': slowBody });
    const client = createHttpClient({
      userAgent: 'UA',
      fetch: make(now),
      throttle: new HostThrottle(clock),
      sleep: clock.sleep,
    });
    const error = await client.get('https://a.edu.br/lenta').catch((err: unknown) => err);
    expect(error).toBeInstanceOf(FetchFailedError);
    expect((error as FetchFailedError).message).toMatch(/não respondeu em 40 s.*\[timeout\]/);
    // É passageira: conta com a nova tentativa, que espera o dobro (20 s → 40 s).
    expect(calls).toHaveLength(2);
  });

  it('falha passageira de rede passa na nova tentativa', async () => {
    const { clock, now } = fakeClock();
    let first = true;
    const { calls, make } = fakeFetch({
      'https://a.edu.br/': () => {
        if (first) {
          first = false;
          throw new TypeError('fetch failed');
        }
        return new Response('ok');
      },
    });
    const client = createHttpClient({
      userAgent: 'UA',
      fetch: make(now),
      throttle: new HostThrottle(clock),
      sleep: clock.sleep,
    });
    expect((await client.get('https://a.edu.br/')).status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  it.each([
    ['UND_ERR_CONNECT_TIMEOUT', 'Connect Timeout Error', /não aceitou a conexão a tempo/],
    ['ETIMEDOUT', 'connect ETIMEDOUT', /não aceitou a conexão a tempo/],
    ['ENOTFOUND', 'getaddrinfo ENOTFOUND a.edu.br', /endereço não foi encontrado \(DNS\)/],
    ['ECONNREFUSED', 'connect ECONNREFUSED', /recusou a conexão/],
    ['ECONNRESET', 'read ECONNRESET', /conexão caiu no meio/],
  ])(
    'falha de rede %s vira motivo em português, com o código no fim',
    async (code, detail, text) => {
      const { clock, now } = fakeClock();
      const { make } = fakeFetch({
        'https://a.edu.br/': () => {
          throw Object.assign(new TypeError('fetch failed'), {
            cause: Object.assign(new Error(detail), { code }),
          });
        },
      });
      const client = createHttpClient({
        userAgent: 'UA',
        fetch: make(now),
        throttle: new HostThrottle(clock),
        sleep: clock.sleep,
      });
      const error = (await client.get('https://a.edu.br/').catch((err: unknown) => err)) as Error;
      expect(error.message).toMatch(text);
      // O código fica para quem precisa investigar (e para classificar a falha).
      expect(error.message).toContain(`[${code}]`);
      expect(error.message).not.toContain('fetch failed');
    },
  );

  it('em 503 ou 429, espera o Retry-After e tenta de novo', async () => {
    const { clock, now, sleeps } = fakeClock();
    let n = 0;
    const { calls, make } = fakeFetch({
      'https://a.edu.br/': () =>
        n++ === 0
          ? new Response('ocupado', { status: 503, headers: { 'retry-after': '7' } })
          : new Response('ok'),
    });
    const client = createHttpClient({
      userAgent: 'UA',
      fetch: make(now),
      throttle: new HostThrottle(clock),
      sleep: clock.sleep,
    });
    expect((await client.get('https://a.edu.br/')).status).toBe(200);
    expect(sleeps).toContain(7000);
    expect(calls).toHaveLength(2);
  });

  it('não espera um Retry-After longo demais: devolve a resposta como veio', async () => {
    const { clock, now } = fakeClock();
    const { calls, make } = fakeFetch({
      'https://a.edu.br/': () =>
        new Response('devagar', { status: 429, headers: { 'retry-after': '3600' } }),
    });
    const client = createHttpClient({
      userAgent: 'UA',
      fetch: make(now),
      throttle: new HostThrottle(clock),
      sleep: clock.sleep,
    });
    expect((await client.get('https://a.edu.br/')).status).toBe(429);
    expect(calls).toHaveLength(1);
  });

  it('interrompe laços de redirecionamento', async () => {
    const { clock, now } = fakeClock();
    const { make } = fakeFetch({
      'https://a.edu.br/x': () => new Response(null, { status: 302, headers: { location: '/x' } }),
    });
    const client = createHttpClient({
      userAgent: 'UA',
      fetch: make(now),
      throttle: new HostThrottle(clock),
    });
    await expect(client.get('https://a.edu.br/x')).rejects.toThrow(/redirecionamentos demais/);
  });

  it('Location malformado vira FetchFailedError, sem nova tentativa', async () => {
    const { clock, now } = fakeClock();
    const { calls, make } = fakeFetch({
      'https://a.edu.br/x': () =>
        new Response(null, { status: 302, headers: { location: 'http://[::1' } }),
    });
    const client = createHttpClient({
      userAgent: 'UA',
      fetch: make(now),
      throttle: new HostThrottle(clock),
    });
    const error = await client.get('https://a.edu.br/x').catch((err: unknown) => err);
    expect(error).toBeInstanceOf(FetchFailedError);
    expect(String(error)).toMatch(/redirecionamento para endereço inválido/);
    expect(calls).toHaveLength(1);
  });

  it('não segue o redirecionamento que followRedirect recusa', async () => {
    const { clock, now } = fakeClock();
    const { calls, make } = fakeFetch({
      'https://a.edu.br/x': () =>
        new Response(null, { status: 302, headers: { location: '/proibido' } }),
      'https://a.edu.br/proibido': () => new Response('segredo'),
    });
    const client = createHttpClient({
      userAgent: 'UA',
      fetch: make(now),
      throttle: new HostThrottle(clock),
    });
    const res = await client.get('https://a.edu.br/x', {
      followRedirect: (next) => !next.includes('/proibido'),
    });
    expect(res).toMatchObject({
      url: 'https://a.edu.br/x',
      status: 302,
      redirected: false,
      blockedRedirect: 'https://a.edu.br/proibido',
    });
    expect(res.body).toHaveLength(0);
    expect(calls.map((c) => c.url)).toEqual(['https://a.edu.br/x']);
  });
});

describe('parseRetryAfter', () => {
  it('lê segundos e datas HTTP', () => {
    expect(parseRetryAfter('12')).toBe(12_000);
    expect(
      parseRetryAfter('Thu, 24 Sep 2026 12:00:10 GMT', Date.parse('2026-09-24T12:00:00Z')),
    ).toBe(10_000);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter('amanhã')).toBeNull();
  });
});
