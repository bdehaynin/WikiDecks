import { NextResponse } from 'next/server';
import { runScheduledCatalogueEnrichment } from '@/lib/server/scheduled-catalogue-enrichment';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: 'Cron is not configured.' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${secret}`)
    return NextResponse.json({ error: 'Not authorized.' }, { status: 401 });
  try {
    const result = await runScheduledCatalogueEnrichment();
    process.stdout.write(JSON.stringify({ event: 'catalogue-enrichment', ...result }) + '\n');
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error(
      '[cron/catalogue-enrich] failed',
      error instanceof Error ? error.name : 'Unknown error',
    );
    return NextResponse.json(
      { error: 'Enrichment paused; inspect the job state and server logs.' },
      { status: 500 },
    );
  }
}
