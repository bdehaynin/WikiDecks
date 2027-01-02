/**
 * lib/email-typo.ts
 * ---------------------------------------------------------------------------
 * A mistyped address is an account whose emails never arrive, and whose
 * password cannot be recovered. This spots a slip in the big mailboxes' names
 * ("gmial.com", "hotmail.con") to offer the right one. Only ever a suggestion:
 * the address as typed stays valid.
 */

/** Mailbox names, and whether they exist under `.com` only. */
const MAILBOXES: ReadonlyArray<{ name: string; comOnly: boolean }> = [
  { name: 'gmail', comOnly: true },
  { name: 'icloud', comOnly: true },
  { name: 'protonmail', comOnly: false },
  { name: 'hotmail', comOnly: false },
  { name: 'outlook', comOnly: false },
  { name: 'yahoo', comOnly: false },
];
/** Real names one letter away from those. */
const REAL_NEIGHBOURS = new Set(['mail', 'ymail', 'email', 'gmx', 'hotmails']);
/** `.com` with a slip. `.co` and `.cm` are countries, so they count for a big mailbox only. */
const COM_SLIPS = new Set(['con', 'cmo', 'ocm', 'comm', 'coom', 'vom', 'xom', 'cpm', 'cim']);
const COM_SHORTENED = new Set(['co', 'cm', 'om']);

/** True when one letter missing, added, changed or swapped with the next makes `a` into `b`. */
function oneSlipApart(a: string, b: string): boolean {
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  const restA = a.slice(start);
  const restB = b.slice(start);
  return (
    restA.slice(1) === restB ||
    restA === restB.slice(1) ||
    restA.slice(1) === restB.slice(1) ||
    (restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2))
  );
}

/** The address the player most likely meant, or null when nothing looks wrong. */
export function likelyEmail(typed: string): string | null {
  const [, person, name, ending] =
    /^([^\s@]+)@([a-z0-9-]+)\.([a-z.]+)$/.exec(typed.trim().toLowerCase()) ?? [];
  if (!person || !name || !ending) return null;
  const mailbox = MAILBOXES.find(
    (known) =>
      known.name === name || (!REAL_NEIGHBOURS.has(name) && oneSlipApart(name, known.name)),
  );
  const isCom = mailbox?.comOnly || COM_SLIPS.has(ending) || (mailbox && COM_SHORTENED.has(ending));
  const meant = `${mailbox?.name ?? name}.${isCom ? 'com' : ending}`;
  return meant === `${name}.${ending}` ? null : `${person}@${meant}`;
}
