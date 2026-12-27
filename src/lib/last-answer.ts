/**
 * lib/last-answer.ts
 * ---------------------------------------------------------------------------
 * What the server last said, shown while it is asked again: a page the player
 * comes back to starts as they left it, not empty. In memory only, for one
 * player at a time, and never in place of asking.
 */

const answers = new Map<string, unknown>();
let owner: string | null = null;

export function lastAnswer<T>(key: string, userId: string | null | undefined): T | null {
  // Empty on the server and on a first load, so both draw the same page.
  if (!userId || userId !== owner) return null;
  return (answers.get(key) as T | undefined) ?? null;
}

export function keepAnswer(key: string, userId: string | null | undefined, answer: unknown): void {
  if (!userId || typeof window === 'undefined') return;
  if (userId !== owner) answers.clear();
  owner = userId;
  answers.set(key, answer);
}
