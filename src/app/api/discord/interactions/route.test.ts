import { generateKeyPairSync, sign } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { POST } from './route';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const publicHex = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
const webhook = 'https://discord.com/api/webhooks/1/test';

function post(payload: unknown, signedBody?: string) {
  const body = JSON.stringify(payload);
  const signature = sign(null, Buffer.from(`1${signedBody ?? body}`), privateKey).toString('hex');
  return POST(
    new Request('http://localhost/api/discord/interactions', {
      method: 'POST',
      body,
      headers: { 'x-signature-ed25519': signature, 'x-signature-timestamp': '1' },
    }),
  );
}

const member = (id: string) => ({ user: { id, username: 'ada' } });
const sent = (id: string, title: string) => ({
  type: 5,
  member: member(id),
  data: {
    custom_id: 'report:bug',
    components: [
      { type: 18, component: { type: 4, custom_id: 'title', value: title } },
      { type: 18, component: { type: 4, custom_id: 'details', value: 'It froze @everyone' } },
    ],
  },
});

function setUp() {
  vi.stubEnv('DISCORD_PUBLIC_KEY', publicHex);
  vi.stubEnv('DISCORD_REPORT_WEBHOOK_URL', webhook);
  const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('POST /api/discord/interactions', () => {
  it('refuses what Discord did not sign, and everything when no key is set', async () => {
    setUp();
    expect((await post({ type: 1 }, 'another body')).status).toBe(401);
    vi.stubEnv('DISCORD_PUBLIC_KEY', '');
    expect((await post({ type: 1 })).status).toBe(401);
  });

  it('answers the ping and opens the form', async () => {
    setUp();
    expect(await (await post({ type: 1 })).json()).toEqual({ type: 1 });
    const form = await (
      await post({ type: 3, member: member('1'), data: { custom_id: 'report:idea' } })
    ).json();
    expect(form.type).toBe(9);
    expect(form.data.custom_id).toBe('report:idea');
  });

  it('passes a report to the moderators without pinging anyone', async () => {
    const fetchMock = setUp();
    const answer = await (await post(sent('2', 'Pack froze'))).json();
    expect(answer.data.flags).toBe(64);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(webhook);
    const message = JSON.parse(init.body as string);
    expect(message.content).toContain('**Pack froze**');
    expect(message.allowed_mentions).toEqual({ parse: [] });
  });

  it('sorts ideas into their own channel when it has one', async () => {
    const fetchMock = setUp();
    vi.stubEnv('DISCORD_IDEA_WEBHOOK_URL', `${webhook}-ideas`);
    await post({
      ...sent('5', 'A wish'),
      data: { ...sent('5', 'A wish').data, custom_id: 'report:idea' },
    });
    await post(sent('5', 'A bug'));
    expect(fetchMock.mock.calls.map((call) => (call as unknown as [string])[0])).toEqual([
      `${webhook}-ideas`,
      webhook,
    ]);
  });

  it('says so when the report cannot be passed on', async () => {
    setUp();
    vi.stubEnv('DISCORD_REPORT_WEBHOOK_URL', '');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const answer = await (await post(sent('3', 'Pack froze'))).json();
    expect(answer.data.content).toContain('Send feedback');
  });

  it('slows down one member after five reports', async () => {
    const fetchMock = setUp();
    for (let i = 0; i < 7; i += 1) await post(sent('4', 'Again'));
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});
