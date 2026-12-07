import { NextResponse } from 'next/server';
import { validateEnv } from '../../../lib/env';

export const dynamic = 'force-dynamic';

export async function GET() {
  const status = validateEnv();
  const httpStatus = status.mode === 'production' && !status.ok ? 503 : 200;

  return NextResponse.json(
    {
      ok: status.ok,
      mode: status.mode,
      missingRequired: status.missingRequired,
      warnings: status.warnings,
      timestamp: new Date().toISOString(),
    },
    { status: httpStatus }
  );
}
