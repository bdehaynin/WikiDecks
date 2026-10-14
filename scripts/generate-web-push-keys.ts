/** Print a new VAPID pair for a deployment secret store; never commits or sends it. */
import { createECDH } from 'node:crypto';
const pair = createECDH('prime256v1');
pair.generateKeys();
process.stdout.write(
  `WEB_PUSH_PUBLIC_KEY=${pair.getPublicKey().toString('base64url')}\nWEB_PUSH_PRIVATE_KEY=${pair.getPrivateKey().toString('base64url')}\n`,
);
