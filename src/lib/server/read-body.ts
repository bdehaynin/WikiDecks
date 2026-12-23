/**
 * The JSON body of a request, for routes that read its fields.
 *
 * Throws, as `request.json()` does on broken JSON, for what no field can be read
 * from (`null`, a number, a text) and for text the database cannot store: a null
 * character or half an emoji. Every route already answers 400 to that.
 */
export async function readBody(request: Request): ReturnType<Request['json']> {
  const body = await request.json();
  if (typeof body !== 'object' || body === null) throw new SyntaxError('Expected a JSON object.');
  if (holdsUnstorableText(body)) throw new SyntaxError('Unreadable characters.');
  return body;
}

const UNSTORABLE = /[\0\p{Cs}]/u;

function holdsUnstorableText(value: unknown): boolean {
  if (typeof value === 'string') return UNSTORABLE.test(value);
  if (typeof value !== 'object' || value === null) return false;
  return Object.values(value).some(holdsUnstorableText);
}
