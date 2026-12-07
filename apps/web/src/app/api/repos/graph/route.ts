import { NextResponse } from 'next/server';
import { get, run } from '../../../../lib/db';
import {
  getSessionUser,
  isCiTokenAuthorized,
  unauthorized,
  visibleRepoArgs,
  VISIBLE_REPO_SQL,
} from '../../../../lib/authz';

export const dynamic = 'force-dynamic';

/**
 * CI graph ingestion: `POST /api/repos/graph`.
 *
 * The indexing workflow runs `acie index` and posts the resulting graph here,
 * keyed by repository full name (CI has no dashboard repo id). Authenticated
 * either by the CI shared secret (`ACIE_API_TOKEN`) or by a user session, in
 * which case the repo must be visible to that user.
 */
export async function POST(req: Request) {
  const user = getSessionUser(req);
  const ciAuthorized = isCiTokenAuthorized(req);
  if (!user && !ciAuthorized) return unauthorized();

  let body: {
    repo?: unknown;
    sha?: unknown;
    nodes?: unknown;
    edges?: unknown;
  };
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 });
    }
    body = parsed as typeof body;
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 });
  }

  const repoFullName = typeof body.repo === 'string' ? body.repo.trim() : '';
  const sha = typeof body.sha === 'string' ? body.sha.trim() : '';
  if (!repoFullName || !sha || !Array.isArray(body.nodes) || !Array.isArray(body.edges)) {
    return NextResponse.json(
      { message: 'Body must include repo, sha, nodes[], and edges[]' },
      { status: 400 }
    );
  }

  const repo = user && !ciAuthorized
    ? await get<{ id: number; full_name: string }>(
        `SELECT id, full_name FROM repos WHERE full_name = ? AND ${VISIBLE_REPO_SQL}`,
        [repoFullName, ...visibleRepoArgs(user)]
      )
    : await get<{ id: number; full_name: string }>(
        'SELECT id, full_name FROM repos WHERE full_name = ?',
        [repoFullName]
      );

  if (!repo) {
    return NextResponse.json({ message: 'Repository not found' }, { status: 404 });
  }

  try {
    await run(
      `INSERT INTO repo_graphs (repo_id, repo_full_name, sha, nodes, edges)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(repo_full_name, sha) DO UPDATE SET
         repo_id = excluded.repo_id,
         nodes = excluded.nodes,
         edges = excluded.edges,
         indexed_at = CURRENT_TIMESTAMP`,
      [repo.id, repo.full_name, sha, JSON.stringify(body.nodes), JSON.stringify(body.edges)]
    );
    return NextResponse.json({ ok: true, repo: repo.full_name, sha }, { status: 200 });
  } catch (error) {
    console.error('[ACIE] Graph store failed:', (error as Error).message);
    return NextResponse.json({ message: 'Could not store graph' }, { status: 500 });
  }
}
