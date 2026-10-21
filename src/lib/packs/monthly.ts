/** Completed calendar months available as limited monthly booster editions. */
export interface MonthlyEdition {
  month: string;
  name: string;
  start: string;
  end: string;
}

/** Editions contain articles created in the preceding month, with three releases retained. */
export function getMonthlyEditions(now: Date = new Date()): MonthlyEdition[] {
  const currentMonth = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  return Array.from({ length: 3 }, (_, index) => {
    const startDate = new Date(currentMonth);
    startDate.setUTCMonth(startDate.getUTCMonth() - index - 1);
    const endDate = new Date(startDate);
    endDate.setUTCMonth(endDate.getUTCMonth() + 1);
    const month = startDate.toISOString().slice(0, 7);
    return {
      month,
      name: new Intl.DateTimeFormat('en', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(startDate),
      start: startDate.toISOString(),
      end: endDate.toISOString(),
    };
  });
}

export function getMonthlyEdition(month: string, now: Date = new Date()): MonthlyEdition | null {
  return getMonthlyEditions(now).find((edition) => edition.month === month) ?? null;
}

export const MONTHLY_PACK_COST = 100;
export const MONTHLY_PACK_CARD_COUNT = 5;
