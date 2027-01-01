/** On its own: every page's menu asks, and must not carry the recap's own code (4 kB). */

/** The recap is offered from December 1st through January 15th (UTC). */
export function isRecapSeason(now: Date): boolean {
  const month = now.getUTCMonth();
  return month === 11 || (month === 0 && now.getUTCDate() <= 15);
}
