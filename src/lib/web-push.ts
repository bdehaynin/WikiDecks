import { request } from '@/lib/api-client';

export type WebPushState = 'unsupported' | 'denied' | 'unconfigured' | 'disabled' | 'enabled';

export function supportsWebPush(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

async function worker(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register('/sw.js');
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Notifications are not ready. Please try again.')), 5000),
    ),
  ]);
}

/** A slow phone on a cold server needs more than a moment to turn notifications on. */
const PATIENT_MS = 15_000;
/** Signing out never waits long for this. */
const HURRIED_MS = 3_000;

function subscriptionRequest(method: string, body?: unknown, patience = PATIENT_MS) {
  return request<{ publicKey?: string | null; registered?: boolean }>(
    '/api/push/web-subscription',
    {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
      // Browsers from before 2022 have no such clock: they wait as long as it takes.
      signal: AbortSignal.timeout?.(patience),
    },
  );
}

function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const raw = atob(
    key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (key.length % 4)) % 4),
  );
  return Uint8Array.from(raw, (letter) => letter.charCodeAt(0));
}

export async function getWebPushState(): Promise<WebPushState> {
  if (!supportsWebPush()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const config = await subscriptionRequest('GET');
  if (!config.publicKey) return 'unconfigured';
  const sub = await (await worker()).pushManager.getSubscription();
  if (!sub) return 'disabled';
  const response = await subscriptionRequest('POST', { action: 'state', endpoint: sub.endpoint });
  return response.registered ? 'enabled' : 'disabled';
}

export async function enableWebPush(): Promise<void> {
  if (!supportsWebPush()) throw new Error('This browser does not support push notifications.');
  // Request permission directly in the click gesture, before asynchronous work.
  const permission = await Notification.requestPermission();
  if (permission !== 'granted')
    throw new Error('Notifications are blocked. Allow them in your browser settings.');
  const { publicKey } = await subscriptionRequest('GET');
  if (!publicKey) throw new Error('Notifications are not configured for this deployment.');
  const registration = await worker();
  const sub =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager
      .subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) })
      .catch(() => {
        // The browser's own words ("Registration failed - push service error") help nobody.
        throw new Error('Your browser could not turn on notifications. Try again later.');
      }));
  try {
    await subscriptionRequest('POST', { subscription: sub.toJSON() });
  } catch (error) {
    await sub.unsubscribe();
    throw error;
  }
}

export async function disableWebPush(): Promise<void> {
  if (!supportsWebPush()) return;
  const sub = await (await worker()).pushManager.getSubscription();
  if (!sub) return;
  await subscriptionRequest('DELETE', { endpoint: sub.endpoint });
  await sub.unsubscribe();
}

export async function syncWebPushSubscription(): Promise<void> {
  if (!supportsWebPush() || Notification.permission !== 'granted') return;
  try {
    const sub = await (await worker()).pushManager.getSubscription();
    if (sub) await subscriptionRequest('POST', { subscription: sub.toJSON() });
  } catch {
    /* Synchronization never prompts or blocks login. */
  }
}

export async function detachWebPushBeforeSignOut(): Promise<void> {
  if (!supportsWebPush()) return;
  try {
    const sub = await (await worker()).pushManager.getSubscription();
    if (!sub) return;
    try {
      await subscriptionRequest('DELETE', { endpoint: sub.endpoint }, HURRIED_MS);
    } finally {
      await sub.unsubscribe();
    }
  } catch {
    /* A disabled browser endpoint cannot receive further pushes. */
  }
}
