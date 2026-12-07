import { NextResponse } from 'next/server';
import { computeCalibrationMetrics, type OutcomeKind } from '@acie/engine/scoring';
import { all, get, run } from '../../../lib/db';
import {
  getSessionUser,
  unauthorized,
  visibleRepoArgs,
  VISIBLE_REPO_SQL,
} from '../../../lib/authz';
import { CONTRACT_HEADERS } from '../../../lib/analysis-contract';

export const dynamic = 'force-dynamic';

const VALID_KINDS = new Set<OutcomeKind>([
  'clean',
  'ci_failed',
  'rollback',
  'incident',
  'hotfix',
]);

interface OutcomeRow {
  id: number;
  repo_id: number | null;
  repo_full_name: string;
  analysis_id: number | null;
  pr_number: number | null;
  commit_sha: string | null;
  kind: OutcomeKind;
  source: string;
  risk_score: number | null;
  notes: string | null;
  created_at: string;
}

export async function GET(req: Request) {
  const user = getSessionUser(req);
  if (!user) return unauthorized();

  const url = new URL(req.url);
  const rawThreshold = Number(url.searchParams.get('threshold') ?? 70);
  const threshold = Number.isFinite(rawThreshold)
    ? Math.max(1, Math.min(100, Math.round(rawThreshold)))
    : 70;

  const repoFilter = url.searchParams.get('repo')?.trim() || null;
  const repoArgs = visibleRepoArgs(user);

  const whereRepo = repoFilter ? ' AND o.repo_full_name = ?' : '';
  const queryArgs = repoFilter ? [...repoArgs, repoFilter] : repoArgs;

  const outcomes = await all<OutcomeRow>(
    `SELECT o.id, o.repo_id, o.repo_full_name, o.analysis_id, o.pr_number,
            o.commit_sha, o.kind, o.source,
            COALESCE(o.risk_score, a.risk_score) AS risk_score,
            o.notes, o.created_at
       FROM outcomes o
       LEFT JOIN analyses a ON a.id = o.analysis_id
      WHERE o.repo_full_name IN (SELECT full_name FROM repos WHERE ${VISIBLE_REPO_SQL})${whereRepo}
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT 500`,
    queryArgs
  );

  const scoredSamples = outcomes
    .filter((o) => typeof o.risk_score === 'number' && Number.isFinite(o.risk_score))
    .map((o) => ({
      riskScore: Number(o.risk_score),
      outcome: VALID_KINDS.has(o.kind) ? o.kind : ('incident' as OutcomeKind),
    }));

  const metrics = computeCalibrationMetrics(scoredSamples, threshold);

  const runs = await all<Record<string, unknown>>(
    `SELECT id, repo_full_name, sample_size, threshold, true_positives,
            false_positives, false_negatives, true_negatives, precision, recall, created_at
       FROM calibration_runs
      WHERE repo_full_name IN (SELECT full_name FROM repos WHERE ${VISIBLE_REPO_SQL})
      ORDER BY created_at DESC, id DESC
      LIMIT 25`,
    repoArgs
  );

  return NextResponse.json(
    {
      metrics,
      outcomes: outcomes.slice(0, 100),
      runs,
    },
    { headers: CONTRACT_HEADERS }
  );
}

export async function POST(req: Request) {
  const user = getSessionUser(req);
  if (!user) return unauthorized();

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 });
  }

  const kind = typeof body.kind === 'string' ? (body.kind.trim() as OutcomeKind) : null;
  if (!kind || !VALID_KINDS.has(kind)) {
    return NextResponse.json(
      { message: 'kind must be one of: clean, ci_failed, rollback, incident, hotfix' },
      { status: 400 }
    );
  }

  let repoFullName = typeof body.repo_full_name === 'string' ? body.repo_full_name.trim() : '';
  let repoId: number | null = null;
  let analysisId: number | null = null;
  let prNumber: number | null =
    body.pr_number !== undefined && body.pr_number !== null ? Number(body.pr_number) : null;
  let riskScore: number | null =
    body.risk_score !== undefined && body.risk_score !== null ? Number(body.risk_score) : null;
  const commitSha =
    typeof body.commit_sha === 'string' && body.commit_sha.trim() ? body.commit_sha.trim() : null;
  const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null;

  if (body.analysis_id !== undefined && body.analysis_id !== null) {
    const parsedAnalysisId = Number(body.analysis_id);
    if (!Number.isInteger(parsedAnalysisId) || parsedAnalysisId <= 0) {
      return NextResponse.json({ message: 'Invalid analysis_id' }, { status: 400 });
    }
    const analysis = await get<{
      id: number;
      repo_id: number | null;
      repo_full_name: string;
      pr_number: number;
      risk_score: number;
      head_sha: string | null;
    }>(
      `SELECT a.id, a.repo_id, a.repo_full_name, a.pr_number, a.risk_score, a.head_sha
         FROM analyses a
        WHERE a.id = ?
          AND a.repo_full_name IN (SELECT full_name FROM repos WHERE ${VISIBLE_REPO_SQL})`,
      [parsedAnalysisId, ...visibleRepoArgs(user)]
    );
    if (!analysis) {
      return NextResponse.json({ message: 'Analysis not found' }, { status: 404 });
    }
    analysisId = analysis.id;
    repoId = analysis.repo_id;
    repoFullName = analysis.repo_full_name;
    prNumber = prNumber ?? analysis.pr_number;
    riskScore = riskScore ?? analysis.risk_score;
  } else {
    if (!repoFullName) {
      return NextResponse.json(
        { message: 'Either analysis_id or repo_full_name is required' },
        { status: 400 }
      );
    }
    const visibleRepo = await get<{ id: number }>(
      `SELECT id FROM repos WHERE full_name = ? AND ${VISIBLE_REPO_SQL}`,
      [repoFullName, ...visibleRepoArgs(user)]
    );
    if (!visibleRepo) {
      return NextResponse.json({ message: 'Repository not found' }, { status: 404 });
    }
    repoId = visibleRepo.id;
  }

  if (riskScore !== null && (!Number.isFinite(riskScore) || riskScore < 0 || riskScore > 100)) {
    return NextResponse.json(
      { message: 'risk_score must be between 0 and 100' },
      { status: 400 }
    );
  }

  const inserted = await run(
    `INSERT INTO outcomes (
       repo_id, repo_full_name, analysis_id, pr_number, commit_sha,
       kind, source, risk_score, notes, created_by_user_id
     ) VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?)`,
    [
      repoId,
      repoFullName,
      analysisId,
      prNumber,
      commitSha,
      kind,
      riskScore !== null ? Math.round(riskScore) : null,
      notes,
      user.userId,
    ]
  );

  return NextResponse.json(
    {
      ok: true,
      id: inserted.lastInsertRowid !== undefined ? Number(inserted.lastInsertRowid) : null,
      repo_full_name: repoFullName,
      analysis_id: analysisId,
      kind,
      risk_score: riskScore,
    },
    { status: 201, headers: CONTRACT_HEADERS }
  );
}
