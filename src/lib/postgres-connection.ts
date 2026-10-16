/** Preserve the pg driver's current certificate checks across its next major release. */
export function explicitPostgresTls(connectionString: string): string {
  const url = new URL(connectionString);
  const mode = url.searchParams.get('sslmode');
  if (!['prefer', 'require', 'verify-ca'].includes(mode ?? '')) return connectionString;
  url.searchParams.set('sslmode', 'verify-full');
  return url.toString();
}
