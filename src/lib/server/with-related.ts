/**
 * Prisma reads a list first and the rows it points to just after, in a second
 * query. When a player deletes their account (or a card copy goes) between the
 * two, that relation comes back as `null` although its type says it cannot,
 * and one vanished row made the whole page fail. Lists of other people's rows
 * go through this: what is gone is simply not listed.
 */
export function withRelated<Row, Key extends keyof Row>(
  rows: readonly Row[],
  ...relations: readonly Key[]
): Row[] {
  return rows.filter((row) => relations.every((relation) => row[relation] !== null));
}
