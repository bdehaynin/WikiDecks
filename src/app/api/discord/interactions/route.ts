/**
 * app/api/discord/interactions/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/discord/interactions` - what Discord calls when a member presses
 * "Report a bug" or "Suggest an idea", and when they send the form (see
 * `lib/discord-report.ts`). Only requests signed by Discord are answered.
 * The report goes to a private team channel through its webhook, which can
 * write there and nowhere else; ideas have their own channel when one is set.
 * Nothing is stored here.
 */

import {
  reportForm,
  reportKind,
  reportMessage,
  signedByDiscord,
  type ReportKind,
} from '@/lib/discord-report';
import { SlidingWindowLimiter } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PING = 1;
const BUTTON = 3;
const FORM_SENT = 5;

const perMember = new SlidingWindowLimiter(5, 10 * 60 * 1000);

interface Interaction {
  type?: number;
  data?: { custom_id?: unknown; components?: unknown };
  member?: { user?: { id: string; username: string } };
}

/** A message only the member who pressed the button can see. */
const onlyThem = (content: string) => Response.json({ type: 4, data: { content, flags: 64 } });

const NOT_SENT = 'That did not go through. Please use "Send feedback" in the game instead.';

/** Discord waits 3 seconds for the answer. */
async function tellModerators(kind: ReportKind, content: string): Promise<boolean> {
  const url =
    (kind === 'idea' && process.env.DISCORD_IDEA_WEBHOOK_URL) ||
    process.env.DISCORD_REPORT_WEBHOOK_URL;
  if (!url?.startsWith('https://discord.com/api/webhooks/')) return false;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // No pings and no link previews from what a player typed.
      body: JSON.stringify({ content, flags: 4, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(2000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  const body = await request.text();
  const signed = signedByDiscord(
    process.env.DISCORD_PUBLIC_KEY ?? '',
    request.headers.get('x-signature-ed25519') ?? '',
    request.headers.get('x-signature-timestamp') ?? '',
    body,
  );
  if (!signed) return new Response('Bad signature', { status: 401 });

  const interaction = JSON.parse(body) as Interaction;
  if (interaction.type === PING) return Response.json({ type: 1 });

  const kind = reportKind(interaction.data?.custom_id);
  const author = interaction.member?.user;
  if (!kind || !author) return new Response('Unknown interaction', { status: 400 });

  if (interaction.type === BUTTON) return Response.json({ type: 9, data: reportForm(kind) });
  if (interaction.type !== FORM_SENT) {
    return new Response('Unknown interaction', { status: 400 });
  }

  if (!perMember.attempt(author.id).allowed) {
    return onlyThem('You sent several reports just now. Please wait a few minutes.');
  }
  const message = reportMessage(kind, interaction.data?.components, author);
  if (!message || !(await tellModerators(kind, message))) {
    console.error('[discord] a report could not be passed on');
    return onlyThem(NOT_SENT);
  }
  return onlyThem('Thank you! The team will read it before it is shared.');
}
