/**
 * lib/neutral-username.ts
 * ---------------------------------------------------------------------------
 * The name a player gets when they join with Google: "Player" and a number.
 * Google shares the real name, which must not become public on its own. The
 * welcome bubble invites them to pick another (`components/welcome-name-bubble`).
 */

const PREFIX = 'Player';

export function isNeutralUsername(username: string): boolean {
  return /^Player\d{5,8}$/.test(username);
}

/** Names to try in turn: five digits, then eight in case the short ones are taken. */
export function neutralUsernames(random = Math.random): string[] {
  const name = (digits: number) => {
    const first = 10 ** (digits - 1);
    return `${PREFIX}${first + Math.floor(random() * 9 * first)}`;
  };
  return [...Array.from({ length: 6 }, () => name(5)), ...Array.from({ length: 6 }, () => name(8))];
}
