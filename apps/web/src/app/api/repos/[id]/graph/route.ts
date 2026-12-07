import { NextResponse } from 'next/server';
import { get, run } from '../../../../../lib/db';
import {
  getSessionUser,
  unauthorized,
  visibleRepoArgs,
  VISIBLE_REPO_SQL,
} from '../../../../../lib/authz';
import { RepoRow } from '../../../../../lib/repo-shape';
import { CONTRACT_HEADERS } from '../../../../../lib/analysis-contract';

export const dynamic = 'force-dynamic';

/**
 * GET: Return the stored graph for a repo (honest empty state when none exists).
 * POST: Store a CI-indexed graph for a repo at a given SHA (called by acie-index
 * GitHub Action). This is what lets the webhook query a stored graph instead of
 * GitHub code search.
 */
export async function GET(req: Request, { params }: { params: { id: string } }) {
  const user = getSessionUser(req);
  if (!user) return unauthorized();

  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ message: 'Repository not found' }, { status: 404 });
  }

  const row = await get<RepoRow>(
    `SELECT id FROM repos WHERE id = ? AND ${VISIBLE_REPO_SQL}`,
    [id, ...visibleRepoArgs(user)]
  );
  if (!row) return NextResponse.json({ message: 'Repository not found' }, { status: 404 });

  // Return the most recent indexed graph for this repo
  const graph = await get<{ nodes: string; edges: string; sha: string; indexed_at: string }>(
    `SELECT nodes, edges, sha, indexed_at FROM repo_graphs
     WHERE repo_id = ?
     ORDER BY indexed_at DESC LIMIT 1`,
    [id]
  );

  // Only a row that actually carries serialized graph columns counts as an
  // indexed graph; anything else degrades to the honest empty state.
  if (
    !graph ||
    typeof graph.nodes !== 'string' ||
    typeof graph.edges !== 'string'
  ) {
    return NextResponse.json(
      {
        nodes: [],
        edges: [],
        services: [],
        source: 'none',
        note: 'No graph indexed yet. Run the ACIE CI action (`acie index`) to index this repository.',
      },
      { headers: CONTRACT_HEADERS }
    );
  }

  // Stored rows are the CI indexer's SQLite shape. A corrupt/legacy row must
  // degrade to an empty graph, not a 500 that breaks the repo page.
  let nodes: unknown = [];
  let edges: unknown = [];
  try {
    const parsedNodes = JSON.parse(graph.nodes);
    if (Array.isArray(parsedNodes)) nodes = parsedNodes;
  } catch {
    /* keep empty */
  }
  try {
    const parsedEdges = JSON.parse(graph.edges);
    if (Array.isArray(parsedEdges)) edges = parsedEdges;
  } catch {
    /* keep empty */
  }

  return NextResponse.json(
    {
      nodes,
      edges,
      services: [],
      source: 'ci-index',
      sha: graph.sha,
      indexed_at: graph.indexed_at,
      note: 'Graph indexed by ACIE CI action.',
    },
    { headers: CONTRACT_HEADERS }
  );
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const user = getSessionUser(req);
  if (!user) return unauthorized();

  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ message: 'Repository not found' }, { status: 404 });
  }

  const row = await get<RepoRow>(
    `SELECT id, full_name FROM repos WHERE id = ? AND ${VISIBLE_REPO_SQL}`,
    [id, ...visibleRepoArgs(user)]
  );
  if (!row) return NextResponse.json({ message: 'Repository not found' }, { status: 404 });

  let body: { sha?: string; nodes?: unknown[]; edges?: unknown[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body.sha || !Array.isArray(body.nodes) || !Array.isArray(body.edges)) {
    return NextResponse.json(
      { message: 'Body must include sha, nodes[], and edges[]' },
      { status: 400 }
    );
  }

  try {
    await run(
      `INSERT INTO repo_graphs (repo_id, repo_full_name, sha, nodes, edges)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(repo_full_name, sha) DO UPDATE SET
         nodes = excluded.nodes,
         edges = excluded.edges,
         indexed_at = CURRENT_TIMESTAMP`,
      [
        row.id,
        row.full_name,
        body.sha,
        JSON.stringify(body.nodes),
        JSON.stringify(body.edges),
      ]
    );
    return NextResponse.json({ ok: true, sha: body.sha }, { status: 200 });
  } catch (error) {
    console.error('[ACIE] Graph store failed:', (error as Error).message);
    return NextResponse.json(
      { message: 'Could not store graph' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const user = getSessionUser(req);
  if (!user) return unauthorized();

  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ message: 'Repository not found' }, { status: 404 });
  }

  const row = await get<RepoRow>(
    `SELECT id FROM repos WHERE id = ? AND ${VISIBLE_REPO_SQL}`,
    [id, ...visibleRepoArgs(user)]
  );
  if (!row) return NextResponse.json({ message: 'Repository not found' }, { status: 404 });

  const result = await run(
    `DELETE FROM repo_graphs WHERE repo_id = ?`,
    [id]
  );
  return NextResponse.json({ ok: true, id, removedGraphs: result.rowsAffected });
}
