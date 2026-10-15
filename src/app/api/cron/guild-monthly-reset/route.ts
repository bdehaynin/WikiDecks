/** Compatibility endpoint: old schedulers settle the weekly ledger too. */
export { GET, GET as POST } from '../guild-weekly-reset/route';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
