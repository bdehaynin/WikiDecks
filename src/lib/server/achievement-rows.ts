import type { Prisma } from '@/generated/prisma/client';
import type { AchievementDefinition } from '@/lib/achievements';

/**
 * The ids of these achievements' catalogue rows, in the same order. A row is
 * written only when it is missing or its text changed in the code.
 *
 * Every player reaching the same goal shares its row. Writing it each time
 * locked it until the transaction ended, so on a busy evening new players
 * waited in line for "first pack", up to 20 seconds.
 */
export async function catalogueRowIds(
  tx: Prisma.TransactionClient,
  defs: readonly AchievementDefinition[],
): Promise<string[]> {
  const rows = await tx.achievement.findMany({
    where: { code: { in: defs.map((def) => def.code) } },
    select: { id: true, code: true, name: true, description: true },
  });
  const known = new Map(rows.map((row) => [row.code, row]));
  const ids: string[] = [];
  for (const def of defs) {
    const row = known.get(def.code);
    if (row && row.name === def.name && row.description === def.description) {
      ids.push(row.id);
      continue;
    }
    const text = { name: def.name, description: def.description };
    const written = await tx.achievement.upsert({
      where: { code: def.code },
      create: { code: def.code, ...text },
      update: text,
      select: { id: true },
    });
    ids.push(written.id);
  }
  return ids;
}
