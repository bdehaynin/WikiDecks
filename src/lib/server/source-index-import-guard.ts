/** Fail closed before any migration, index upload or card calibration write. */
export function assertSourceIndexTarget(
  environment: Record<string, string | undefined>,
  expectedDirectHost: string,
  target: 'preview' | 'production',
): string {
  const expectedBranch = target === 'preview' ? 'vercel-preview' : 'production';
  if (
    (target === 'preview' && environment.VERCEL_ENV === 'production') ||
    (target === 'production' &&
      environment.VERCEL_ENV !== undefined &&
      environment.VERCEL_ENV !== 'production') ||
    environment.NEON_BRANCH !== expectedBranch ||
    !expectedDirectHost ||
    expectedDirectHost.includes('-pooler.')
  ) {
    throw new Error(`Source index writes require an explicitly verified ${expectedBranch} target.`);
  }
  let direct: URL;
  let pooled: URL;
  try {
    direct = new URL(environment.DATABASE_URL_UNPOOLED ?? '');
    pooled = new URL(environment.DATABASE_URL ?? '');
  } catch {
    throw new Error('Both pooled and direct database connection variables are required.');
  }
  if (
    !['postgres:', 'postgresql:'].includes(direct.protocol) ||
    !['postgres:', 'postgresql:'].includes(pooled.protocol) ||
    direct.hostname !== expectedDirectHost ||
    pooled.hostname.replace('-pooler.', '.') !== expectedDirectHost ||
    pooled.pathname !== direct.pathname
  ) {
    throw new Error(
      `Database endpoint does not match the independently verified ${expectedBranch} host.`,
    );
  }
  return direct.toString();
}

export function assertPreviewSourceIndexTarget(
  environment: Record<string, string | undefined>,
  expectedDirectHost: string,
): string {
  return assertSourceIndexTarget(environment, expectedDirectHost, 'preview');
}

export function assertProductionSourceIndexTarget(
  environment: Record<string, string | undefined>,
  expectedDirectHost: string,
): string {
  return assertSourceIndexTarget(environment, expectedDirectHost, 'production');
}
