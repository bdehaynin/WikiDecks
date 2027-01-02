/**
 * lib/discord-report.ts
 * ---------------------------------------------------------------------------
 * The private report form on Discord: a button opens it, and what a player
 * writes goes to the moderators' channel only, never to the other members.
 */

import { createPublicKey, verify } from 'node:crypto';

import { visibleText } from '@/lib/visible-text';

export type ReportKind = 'bug' | 'idea';

export const REPORT_LIMITS = { title: 100, details: 1500, device: 100 } as const;

const ED25519_DER_PREFIX = '302a300506032b6570032100';

/** True when Discord signed this exact body with the application's key. */
export function signedByDiscord(
  publicKeyHex: string,
  signatureHex: string,
  timestamp: string,
  body: string,
): boolean {
  if (!/^[0-9a-f]{64}$/i.test(publicKeyHex) || !/^[0-9a-f]{128}$/i.test(signatureHex)) return false;
  const key = createPublicKey({
    key: Buffer.from(ED25519_DER_PREFIX + publicKeyHex, 'hex'),
    format: 'der',
    type: 'spki',
  });
  return verify(null, Buffer.from(timestamp + body), key, Buffer.from(signatureHex, 'hex'));
}

const field = (id: keyof typeof REPORT_LIMITS, label: string, long = false, required = true) => ({
  type: 18,
  label,
  component: {
    type: 4,
    custom_id: id,
    style: long ? 2 : 1,
    max_length: REPORT_LIMITS[id],
    required,
  },
});

/** The window Discord opens for a report. */
export function reportForm(kind: ReportKind) {
  return {
    custom_id: `report:${kind}`,
    title: kind === 'bug' ? 'Report a bug' : 'Suggest an idea',
    components:
      kind === 'bug'
        ? [
            field('title', 'What is wrong, in a few words?'),
            field('details', 'What did you do, and what happened?', true),
            field('device', 'Phone or computer, and browser', false, false),
          ]
        : [field('title', 'Your idea, in a few words'), field('details', 'Tell us more', true)],
  };
}

export function reportKind(customId: unknown): ReportKind | null {
  return customId === 'report:bug' ? 'bug' : customId === 'report:idea' ? 'idea' : null;
}

/** What each field of a sent form holds, wherever Discord nests it. */
function formValues(node: unknown, into: Record<string, string> = {}): Record<string, string> {
  if (Array.isArray(node)) node.forEach((child) => formValues(child, into));
  else if (node && typeof node === 'object') {
    const { custom_id: id, value } = node as { custom_id?: unknown; value?: unknown };
    if (typeof id === 'string' && typeof value === 'string') into[id] = visibleText(value);
    Object.values(node).forEach((child) => formValues(child, into));
  }
  return into;
}

/** The message for the moderators, or null when the title or the details are empty. */
export function reportMessage(
  kind: ReportKind,
  components: unknown,
  author: { id: string; username: string },
): string | null {
  const values = formValues(components);
  const title = values.title?.slice(0, REPORT_LIMITS.title);
  const details = values.details?.slice(0, REPORT_LIMITS.details);
  if (!title || !details) return null;
  const device = values.device?.slice(0, REPORT_LIMITS.device);
  return [
    `**New ${kind === 'bug' ? 'bug report' : 'idea'}** from <@${author.id}> (${author.username})`,
    `**${title}**`,
    details,
    device ? `Device: ${device}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
