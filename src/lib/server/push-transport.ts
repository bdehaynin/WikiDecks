import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from 'node:crypto';

/** Single-record aes128gcm Web Push (RFC 8291 / RFC 8188). Node owns all primitives. */
export function encryptPush(
  payload: string,
  publicKey: string,
  authSecret: string,
  privateKey?: Buffer,
  salt = randomBytes(16),
): Buffer {
  const receiver = Buffer.from(publicKey, 'base64url');
  const auth = Buffer.from(authSecret, 'base64url');
  if (receiver.length !== 65 || receiver[0] !== 4 || auth.length !== 16)
    throw new Error('Invalid push keys.');
  const sender = createECDH('prime256v1');
  if (privateKey) sender.setPrivateKey(privateKey);
  else sender.generateKeys();
  const senderPublic = sender.getPublicKey();
  // computeSecret validates that the subscriber point lies on P-256.
  const secret = sender.computeSecret(receiver);
  const ikm = Buffer.from(
    hkdfSync(
      'sha256',
      secret,
      auth,
      Buffer.concat([Buffer.from('WebPush: info\0'), receiver, senderPublic]),
      32,
    ),
  );
  const key = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
  );
  const nonce = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
  );
  const plain = Buffer.concat([Buffer.from(payload), Buffer.from([2])]);
  if (plain.length + 16 > 3993) throw new Error('Push payload is too large.');
  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096);
  return Buffer.concat([salt, recordSize, Buffer.from([65]), senderPublic, encrypted]);
}

/** ES256 VAPID token, scoped to the push service origin (RFC 8292). */
export function vapidAuthorization(
  endpoint: string,
  subject: string,
  publicKey: string,
  privateKey: string,
): string {
  const publicBytes = Buffer.from(publicKey, 'base64url');
  if (publicBytes.length !== 65 || publicBytes[0] !== 4 || !/^(mailto:|https:\/\/)/.test(subject))
    throw new Error('Invalid VAPID configuration.');
  const key = createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: privateKey,
      x: publicBytes.subarray(1, 33).toString('base64url'),
      y: publicBytes.subarray(33).toString('base64url'),
    },
  });
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 3600, sub: subject })}`;
  const signature = sign('sha256', Buffer.from(unsigned), {
    key,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  return `vapid t=${unsigned}.${signature}, k=${publicKey}`;
}

export async function deliverPush(
  subscription: { endpoint: string; p256dh: string; auth: string },
  payload: string,
  /** Seconds the push service keeps it for a device that is off. */
  keepSeconds: number,
): Promise<number> {
  const body = encryptPush(payload, subscription.p256dh, subscription.auth);
  const authorization = vapidAuthorization(
    subscription.endpoint,
    process.env.WEB_PUSH_SUBJECT!,
    process.env.WEB_PUSH_PUBLIC_KEY!,
    process.env.WEB_PUSH_PRIVATE_KEY!,
  );
  const response = await fetch(subscription.endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
    headers: {
      Authorization: authorization,
      TTL: String(keepSeconds),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
    },
    body: new Uint8Array(body),
  });
  await response.body?.cancel();
  return response.status;
}
