import { NextResponse } from 'next/server';
import { get, run } from '../../../../lib/db';
import {
  getSessionUser,
  unauthorized,
  visibleRepoArgs,
  VISIBLE_REPO_SQL,
} from '../../../../lib/authz';
import { mapRepo, normalizeGatePathRules, RepoRow } from '../../../../lib/repo-shape';
import { CONTRACT_HEADERS } from '../../../../lib/analysis-contract';

export const dynamic = 'force-dynamic';

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const user = getSessionUser(req);
  if (!user) return unauthorized();

  const id = parseId(params.id);
  if (!id) return NextResponse.json({ message: 'Repository not found' }, { status: 404 });

  const row = await get<RepoRow>(
    `SELECT * FROM repos WHERE id = ? AND ${VISIBLE_REPO_SQL}`,
    [id, ...visibleRepoArgs(user)]
  );
  if (!row) return NextResponse.json({ message: 'Repository not found' }, { status: 404 });

  return NextResponse.json(mapRepo(row), { headers: CONTRACT_HEADERS });
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const user = getSessionUser(req);
  if (!user) return unauthorized();

  const id = parseId(params.id);
  if (!id) return NextResponse.json({ message: 'Repository not found' }, { status: 404 });

  const existing = await get<RepoRow>(
    `SELECT * FROM repos WHERE id = ? AND ${VISIBLE_REPO_SQL}`,
    [id, ...visibleRepoArgs(user)]
  );
  if (!existing) return NextResponse.json({ message: 'Repository not found' }, { status: 404 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 });
  }

  let planTier = existing.plan_tier ?? 'free';
  if (body.plan_tier !== undefined) {
    if (
      body.plan_tier !== 'free' &&
      body.plan_tier !== 'hobby' &&
      body.plan_tier !== 'team' &&
      body.plan_tier !== 'pro' &&
      body.plan_tier !== 'enterprise'
    ) {
      return NextResponse.json(
        { message: 'plan_tier must be one of: free, hobby, team, pro, enterprise' },
        { status: 400 }
      );
    }
    planTier = body.plan_tier;
  }

  let gateThreshold =
    typeof existing.gate_threshold === 'number' && Number.isFinite(existing.gate_threshold)
      ? existing.gate_threshold
      : 75;
  if (body.gate_threshold !== undefined) {
    const parsed = Number(body.gate_threshold);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
      return NextResponse.json(
        { message: 'gate_threshold must be an integer between 1 and 100' },
        { status: 400 }
      );
    }
    gateThreshold = parsed;
  }

  const gateEnabled =
    body.gate_enabled !== undefined
      ? body.gate_enabled === true || body.gate_enabled === 1
        ? 1
        : 0
      : existing.gate_enabled
        ? 1
        : 0;

  let gatePathRulesJson = existing.gate_path_rules ?? null;
  if (body.gate_path_rules !== undefined) {
    if (!Array.isArray(body.gate_path_rules)) {
      return NextResponse.json(
        { message: 'gate_path_rules must be an array of { pattern, threshold }' },
        { status: 400 }
      );
    }
    const normalized = normalizeGatePathRules(body.gate_path_rules);
    if (normalized.length !== body.gate_path_rules.length) {
      return NextResponse.json(
        { message: 'Each gate_path_rules entry requires a non-empty pattern and numeric threshold (1-100)' },
        { status: 400 }
      );
    }
    gatePathRulesJson = JSON.stringify(normalized);
  }

  await run(
    `UPDATE repos
        SET plan_tier = ?,
            gate_enabled = ?,
            gate_threshold = ?,
            gate_path_rules = ?
      WHERE id = ? AND ${VISIBLE_REPO_SQL}`,
    [planTier, gateEnabled, gateThreshold, gatePathRulesJson, id, ...visibleRepoArgs(user)]
  );

  const updated = await get<RepoRow>(
    `SELECT * FROM repos WHERE id = ? AND ${VISIBLE_REPO_SQL}`,
    [id, ...visibleRepoArgs(user)]
  );
  return NextResponse.json(mapRepo(updated ?? existing), { headers: CONTRACT_HEADERS });
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const user = getSessionUser(req);
  if (!user) return unauthorized();

  const id = parseId(params.id);
  if (!id) return NextResponse.json({ message: 'Repository not found' }, { status: 404 });

  const result = await run(
    `DELETE FROM repos WHERE id = ? AND ${VISIBLE_REPO_SQL}`,
    [id, ...visibleRepoArgs(user)]
  );
  if (result.rowsAffected === 0) {
    return NextResponse.json({ message: 'Repository not found' }, { status: 404 });
  }
  return NextResponse.json({ ok: true, id });
}
