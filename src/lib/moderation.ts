/**
 * lib/moderation.ts
 * ---------------------------------------------------------------------------
 * The rules of reports and suspensions, without the database: what a player
 * can report and why, how long a suspension lasts, and what a suspended player
 * reads at sign-in.
 */

import { visibleText } from './visible-text';

/** Kept short on purpose: seven choices fit a phone without scrolling. */
export const REPORT_REASONS = [
  { id: 'insults', label: 'Insults or harassment' },
  { id: 'hate', label: 'Hate or threats' },
  { id: 'sexual', label: 'Sexual or shocking content' },
  { id: 'name', label: 'Offensive name or profile' },
  { id: 'cheating', label: 'Cheating' },
  { id: 'money', label: 'Selling for real money, or a scam' },
  { id: 'other', label: 'Something else' },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]['id'];

export function isReportReason(value: unknown): value is ReportReason {
  return REPORT_REASONS.some(({ id }) => id === value);
}

export function reasonLabel(reason: string | null | undefined): string {
  return REPORT_REASONS.find(({ id }) => id === reason)?.label ?? 'Something else';
}

/** The words a suspended player reads after "for": never the note of whoever reported them. */
const SUSPENDED_FOR: Record<ReportReason, string> = {
  insults: 'insults or harassment',
  hate: 'hate or threats',
  sexual: 'sexual or shocking content',
  name: 'an offensive name or profile',
  cheating: 'cheating',
  money: 'scamming or selling for real money',
  other: 'breaking the rules in the terms of use',
};

export const REPORT_NOTE_MAX = 500;

/** Where a report starts from. The server finds the player and copies the text itself. */
export type ReportTarget =
  | { context: 'profile'; userId: string }
  | { context: 'message'; userId: string }
  | { context: 'guild_message'; messageId: string }
  | { context: 'guild'; guildId: string };

export type ReportInput = { target: ReportTarget; reason: ReportReason; note: string | null };

function id(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= 64 ? value : null;
}

function parseTarget(body: Record<string, unknown>): ReportTarget | null {
  switch (body.context) {
    case 'profile':
    case 'message': {
      const userId = id(body.userId);
      return userId === null ? null : { context: body.context, userId };
    }
    case 'guild_message': {
      const messageId = id(body.messageId);
      return messageId === null ? null : { context: 'guild_message', messageId };
    }
    case 'guild': {
      const guildId = id(body.guildId);
      return guildId === null ? null : { context: 'guild', guildId };
    }
    default:
      return null;
  }
}

export function parseReport(
  body: unknown,
): { ok: true; input: ReportInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Nothing to report.' };
  const fields = body as Record<string, unknown>;
  const target = parseTarget(fields);
  if (!target) return { ok: false, error: 'Nothing to report.' };
  if (!isReportReason(fields.reason)) return { ok: false, error: 'Choose a reason.' };
  const note = typeof fields.note === 'string' ? visibleText(fields.note) : '';
  if (note.length > REPORT_NOTE_MAX) {
    return { ok: false, error: `Use ${REPORT_NOTE_MAX} characters or fewer.` };
  }
  // "Something else" alone says nothing a moderator could act on.
  if (fields.reason === 'other' && !note) return { ok: false, error: 'Tell us what happened.' };
  return { ok: true, input: { target, reason: fields.reason, note: note || null } };
}

const DAY_MS = 24 * 60 * 60 * 1000;

export const SUSPENSION_LENGTHS = [
  { id: 'day', label: '1 day', ms: DAY_MS },
  { id: 'week', label: '1 week', ms: 7 * DAY_MS },
  { id: 'lifted', label: 'Until I end it', ms: null },
] as const;

export type SuspensionLength = (typeof SUSPENSION_LENGTHS)[number]['id'];

/** The end of a suspension starting now, null for one that lasts until it is lifted. */
export function suspensionEnd(length: SuspensionLength, now: Date): Date | null {
  const ms = SUSPENSION_LENGTHS.find((choice) => choice.id === length)?.ms;
  return ms ? new Date(now.getTime() + ms) : null;
}

export interface SuspensionFields {
  suspendedAt?: Date | null;
  suspendedUntil?: Date | null;
}

/** A suspension ends by itself: once its date is past, the account works again. */
export function isSuspended(user: SuspensionFields, now = new Date()): boolean {
  return Boolean(user.suspendedAt) && (!user.suspendedUntil || user.suspendedUntil > now);
}

// ---------------------------------------------------------------------------
// What a suspended player reads
// ---------------------------------------------------------------------------

const CODE = 'SUSPENDED';

/**
 * NextAuth hands the form nothing but the text of the error, so the reason and
 * the end date travel inside it: `SUSPENDED.insults.1767225600000`.
 */
export function suspensionCode(user: {
  suspensionReason?: string | null;
  suspendedUntil?: Date | null;
}): string {
  const reason = isReportReason(user.suspensionReason) ? user.suspensionReason : 'other';
  return `${CODE}.${reason}.${user.suspendedUntil?.getTime() ?? 0}`;
}

function until(date: Date): string {
  // In UTC and saying so: the server draws this line too, before the browser's clock is known.
  const text = date.toLocaleString('en-US', {
    timeZone: 'UTC',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${text} UTC`;
}

/** The sentence for the player, or null when `code` is something else. */
export function suspensionMessage(
  code: string | null | undefined,
  account = 'This account',
): string | null {
  const [kind, reason, end] = (code ?? '').split('.');
  if (kind !== CODE || !isReportReason(reason)) return null;
  const endsAt = Number(end);
  const when =
    Number.isInteger(endsAt) && endsAt > 0 && endsAt < 8.64e15
      ? ` until ${until(new Date(endsAt))}`
      : '';
  return `${account} is suspended${when} for ${SUSPENDED_FOR[reason]}.`;
}
