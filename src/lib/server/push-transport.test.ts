import { createECDH, createPublicKey, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encryptPush, vapidAuthorization } from './push-transport';

describe('Web Push protocol', () => {
  it('matches the complete RFC 8291 section 5 ciphertext vector', () => {
    const receiver =
      'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
    const body = encryptPush(
      'When I grow up, I want to be a watermelon',
      receiver,
      'BTBZMqHH6r4Tts7J_aSIgg',
      Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'),
      Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'),
    );
    expect(body.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });
  it('creates a verifiable ES256 VAPID token scoped to the push origin', () => {
    const pair = createECDH('prime256v1');
    pair.generateKeys();
    const publicKey = pair.getPublicKey().toString('base64url');
    const header = vapidAuthorization(
      'https://fcm.googleapis.com/push/test',
      'mailto:ops@example.com',
      publicKey,
      pair.getPrivateKey().toString('base64url'),
    );
    const token = header.match(/t=([^,]+)/)![1]!;
    const [head, body, signature] = token.split('.');
    expect(JSON.parse(Buffer.from(body!, 'base64url').toString())).toMatchObject({
      aud: 'https://fcm.googleapis.com',
      sub: 'mailto:ops@example.com',
    });
    const bytes = pair.getPublicKey();
    const key = createPublicKey({
      format: 'jwk',
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: bytes.subarray(1, 33).toString('base64url'),
        y: bytes.subarray(33).toString('base64url'),
      },
    });
    expect(
      verify(
        'sha256',
        Buffer.from(`${head}.${body}`),
        { key, dsaEncoding: 'ieee-p1363' },
        Buffer.from(signature!, 'base64url'),
      ),
    ).toBe(true);
  });
  it('rejects invalid receiver keys and oversized payloads', () => {
    expect(() => encryptPush('test', 'bad', 'bad')).toThrow('Invalid push keys');
    const pair = createECDH('prime256v1');
    pair.generateKeys();
    expect(() =>
      encryptPush(
        'x'.repeat(5000),
        pair.getPublicKey().toString('base64url'),
        Buffer.alloc(16).toString('base64url'),
      ),
    ).toThrow('too large');
  });
});
