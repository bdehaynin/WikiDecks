// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detachWebPushBeforeSignOut, enableWebPush, getWebPushState } from './web-push';

const unsubscribe = vi.fn(async () => true);
const sub = {
  endpoint: 'https://fcm.googleapis.com/push/test',
  unsubscribe,
  toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/push/test', keys: {} }),
};
const subscribe = vi.fn(async () => sub);
const getSubscription = vi.fn(async () => sub as typeof sub | null);
const registration = { pushManager: { subscribe, getSubscription } };
const requestPermission = vi.fn(async () => 'granted');
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { permission: 'granted', requestPermission });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { register: vi.fn(async () => registration), ready: Promise.resolve(registration) },
  });
  getSubscription.mockResolvedValue(sub);
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (_url, options?: RequestInit) =>
        new Response(
          JSON.stringify(
            options?.method === 'GET' ? { publicKey: 'B'.repeat(87) } : { registered: true },
          ),
        ),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('device notification lifecycle', () => {
  it('checks the account binding rather than treating permission alone as enabled', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ publicKey: 'B'.repeat(87) })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ registered: false })));
    expect(await getWebPushState()).toBe('disabled');
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/push/web-subscription',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'state', endpoint: sub.endpoint }),
      }),
    );
  });
  it('requests permission from the click and rolls back a failed subscription write', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ publicKey: 'B'.repeat(87) })))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Session expired' }), { status: 401 }),
      );
    await expect(enableWebPush()).rejects.toThrow('Session expired');
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
  it('unsubscribes the device before logout even when server detach fails', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('offline'));
    await detachWebPushBeforeSignOut();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
  it('distinguishes blocked and unsupported browsers', async () => {
    vi.stubGlobal('Notification', { permission: 'denied' });
    expect(await getWebPushState()).toBe('denied');
    expect(fetch).not.toHaveBeenCalled();
    vi.stubGlobal('isSecureContext', false);
    expect(await getWebPushState()).toBe('unsupported');
  });
});
