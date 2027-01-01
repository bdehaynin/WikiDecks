import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');
const origin = 'https://wikidecks.example';

function worker() {
  const handlers = new Map<string, (event: unknown) => void>();
  const networkFetch = vi.fn();
  const self = {
    addEventListener: (type: string, handler: (event: unknown) => void) =>
      handlers.set(type, handler),
    skipWaiting: vi.fn(async () => {}),
    location: { origin },
    // Not every browser can mark the app's icon.
    navigator: {} as { setAppBadge?: () => Promise<void> },
    registration: { showNotification: vi.fn(async () => {}) },
    clients: {
      claim: vi.fn(async () => {}),
      matchAll: vi.fn(
        async () =>
          [] as Array<{
            url: string;
            navigate: (url: string) => Promise<void>;
            focus: () => Promise<void>;
          }>,
      ),
      openWindow: vi.fn(async (_url: string) => {}),
    },
  };
  runInNewContext(source, { self, URL, fetch: networkFetch });
  async function dispatch(type: string, payload: Record<string, unknown> = {}) {
    const tasks: Promise<unknown>[] = [];
    handlers.get(type)?.({
      ...payload,
      waitUntil: (task: Promise<unknown>) => tasks.push(task),
    });
    await Promise.all(tasks);
  }
  return { self, handlers, networkFetch, dispatch };
}

describe('notification service worker', () => {
  it('activates promptly and claims clients without intercepting network requests', async () => {
    const { self, handlers, networkFetch, dispatch } = worker();
    await dispatch('install');
    await dispatch('activate');
    expect(self.skipWaiting).toHaveBeenCalledOnce();
    expect(self.clients.claim).toHaveBeenCalledOnce();

    const respondWith = vi.fn();
    await dispatch('fetch', { request: new Request(`${origin}/auctions`), respondWith });
    expect(handlers.has('fetch')).toBe(false);
    expect(respondWith).not.toHaveBeenCalled();
    expect(networkFetch).not.toHaveBeenCalled();
  });

  it('continues to display push notifications with their safe destination', async () => {
    const { self, dispatch } = worker();
    await dispatch('push', {
      data: {
        json: () => ({ title: 'Trade accepted', body: 'Your cards arrived.', url: '/trades' }),
      },
    });
    expect(self.registration.showNotification).toHaveBeenCalledWith('Trade accepted', {
      body: 'Your cards arrived.',
      tag: undefined,
      renotify: false,
      icon: '/icons/icon-192.png?v=2',
      badge: '/icons/badge-96.png',
      data: { url: '/trades' },
    });
  });

  it('rings again when news takes the place of an older notice', async () => {
    const { self, dispatch } = worker();
    await dispatch('push', {
      data: { json: () => ({ title: 'Your turn against Anna', tag: 'battle:b1' }) },
    });
    expect(self.registration.showNotification).toHaveBeenCalledWith(
      'Your turn against Anna',
      expect.objectContaining({ tag: 'battle:b1', renotify: true }),
    );
  });

  it('marks the icon of the installed app, and still shows the message when it cannot', async () => {
    const { self, dispatch } = worker();
    const setAppBadge = vi.fn(async () => Promise.reject(new Error('not allowed')));
    self.navigator.setAppBadge = setAppBadge;
    await dispatch('push', { data: { json: () => ({ title: 'Your turn' }) } });
    expect(setAppBadge).toHaveBeenCalledOnce();
    expect(self.registration.showNotification).toHaveBeenCalledOnce();
  });

  it('ignores malformed push payloads and replaces external destinations', async () => {
    const { self, dispatch } = worker();
    await dispatch('push', {
      data: {
        json: () => {
          throw new Error('Invalid JSON');
        },
      },
    });
    await dispatch('push', { data: { json: () => ({ body: 'Missing title' }) } });
    expect(self.registration.showNotification).not.toHaveBeenCalled();
    await dispatch('push', {
      data: { json: () => ({ title: 'Battle ready', url: '//other.example/battle' }) },
    });
    expect(self.registration.showNotification).toHaveBeenCalledWith(
      'Battle ready',
      expect.objectContaining({ data: { url: '/battle' } }),
    );
  });

  it('navigates and focuses an existing app window when a notification is clicked', async () => {
    const { self, dispatch } = worker();
    const app = {
      url: `${origin}/collection`,
      navigate: vi.fn(async () => {}),
      focus: vi.fn(async () => {}),
    };
    self.clients.matchAll.mockResolvedValue([app]);
    const close = vi.fn();
    await dispatch('notificationclick', { notification: { data: { url: '/messages' }, close } });
    expect(close).toHaveBeenCalledOnce();
    expect(app.navigate).toHaveBeenCalledWith(`${origin}/messages`);
    expect(app.focus).toHaveBeenCalledOnce();
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });

  it('opens a new window when the open one refuses to be moved', async () => {
    const { self, dispatch } = worker();
    self.clients.matchAll.mockResolvedValue([
      {
        url: `${origin}/collection`,
        navigate: vi.fn(async () => {
          throw new TypeError('This service worker is not the client’s active service worker.');
        }),
        focus: vi.fn(async () => {}),
      },
    ]);
    await dispatch('notificationclick', {
      notification: { data: { url: '/messages' }, close: vi.fn() },
    });
    expect(self.clients.openWindow).toHaveBeenCalledWith(`${origin}/messages`);
  });

  it('opens a new app window when none is available and refuses external click targets', async () => {
    const { self, dispatch } = worker();
    await dispatch('notificationclick', {
      notification: { data: { url: '/battle' }, close: vi.fn() },
    });
    expect(self.clients.openWindow).toHaveBeenCalledWith(`${origin}/battle`);
    self.clients.openWindow.mockClear();
    await dispatch('notificationclick', {
      notification: { data: { url: 'https://other.example/' }, close: vi.fn() },
    });
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });
});
