import { NextResponse } from 'next/server';
import { run, get, getDb } from '../../../../../lib/db';
import { getRequestOrigin } from '../../../../../lib/origin';
import { getInstallationToken, listUserInstallations } from '../../../../../lib/github-app';
import { getSessionUser } from '../../../../../lib/authz';

export const dynamic = 'force-dynamic';

/**
 * GitHub App "Setup URL" handler.
 *
 * After a user installs or reconfigures the app, GitHub redirects here with
 * `installation_id` and `setup_action`. We record the installation so the
 * webhook can map incoming PRs back to a workspace.
 *
 * Tenancy security: the installation is bound to the authenticated caller.
 * Before claiming it we verify — using the caller's own GitHub OAuth token —
 * that their identity actually has access to `installation_id` (GET
 * /user/installations). Minting an app installation token only proves the *app*
 * can reach the installation, not that *this user* may. We also never
 * overwrite a non-null `setup_user_id`, so an installation already claimed by
 * another tenant cannot be hijacked.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = getRequestOrigin(req);
  const installationId = Number(url.searchParams.get('installation_id'));
  const setupAction = url.searchParams.get('setup_action') ?? 'install';

  const destination = new URL('/repos', origin);

  // Installation setup is bound to an authenticated user: whoever completes
  // setup claims the installation (and therefore every repo under it) for
  // their session. Unauthenticated arrivals bounce through login first; the
  // login flow returns them to this exact URL via the same-origin `next`.
  const user = getSessionUser(req);
  if (!user) {
    const loginUrl = new URL('/login', origin);
    loginUrl.searchParams.set('next', `${url.pathname}${url.search}`);
    return NextResponse.redirect(loginUrl.toString());
  }

  if (!Number.isFinite(installationId) || installationId <= 0) {
    destination.searchParams.set('setup', 'missing_installation');
    return NextResponse.redirect(destination.toString());
  }

  let verified = false;
  let accountLogin: string | null = null;
  let accountType: string | null = null;
  let repositoryCount = 0;

  try {
    // 1. The app must be able to mint an installation token — proves the
    //    installation exists and the app is installed on it.
    const token = await getInstallationToken(installationId);
    verified = true;

    const response = await fetch(`https://api.github.com/installation/repositories`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (response.ok) {
      const data = (await response.json()) as {
        total_count?: number;
        repositories?: Array<{ owner?: { login?: string; type?: string } }>;
      };
      repositoryCount = data.total_count ?? 0;
      accountLogin = data.repositories?.[0]?.owner?.login ?? null;
      accountType = data.repositories?.[0]?.owner?.type ?? null;
    }

    // 2. The *caller's* GitHub OAuth identity must have access to this
    //    installation. Without this, any logged-in user could pass another
    //    organisation's numeric installation_id and claim it.
    let callerCanAccess = false;
    const dbConfigured = Boolean(getDb());
    if (dbConfigured) {
      try {
        const caller = await get<{ access_token: string | null }>(
          'SELECT access_token FROM users WHERE id = ?',
          [user.userId]
        );
        if (caller?.access_token) {
          const installations = await listUserInstallations(caller.access_token);
          callerCanAccess = installations.includes(installationId);
        }
      } catch (error) {
        console.warn('[ACIE] Could not verify caller installation access:', (error as Error).message);
      }

      // Fail closed whenever a database backs the session: if we cannot prove
      // via the caller's GitHub OAuth token that they belong to this
      // installation (including missing/expired stored token), refuse to claim it.
      if (!callerCanAccess) {
        destination.searchParams.set('setup', 'unauthorized');
        destination.searchParams.set('installation_id', String(installationId));
        return NextResponse.redirect(destination.toString());
      }
    }
  } catch (error) {
    console.warn('[ACIE] Could not read installation details:', (error as Error).message);
    destination.searchParams.set('setup', 'unverified');
    destination.searchParams.set('installation_id', String(installationId));
    return NextResponse.redirect(destination.toString());
  }

  if (!verified) {
    destination.searchParams.set('setup', 'unverified');
    destination.searchParams.set('installation_id', String(installationId));
    return NextResponse.redirect(destination.toString());
  }

  // Best-effort persistence. Claim the installation only when it is unclaimed
  // (setup_user_id IS NULL); never overwrite a non-null setup_user_id, which
  // would hijack another tenant's installation.
  try {
    await run(
      `INSERT INTO installations (installation_id, account_login, account_type, repository_count, setup_action, setup_user_id)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(installation_id) DO UPDATE SET
         account_login = excluded.account_login,
         account_type = excluded.account_type,
         repository_count = excluded.repository_count,
         setup_action = excluded.setup_action,
         setup_user_id = COALESCE(installations.setup_user_id, excluded.setup_user_id),
         updated_at = CURRENT_TIMESTAMP`,
      [installationId, accountLogin, accountType, repositoryCount, setupAction, user.userId]
    );
  } catch (error) {
    console.warn('[ACIE] Installation not persisted:', (error as Error).message);
  }

  destination.searchParams.set('setup', 'ok');
  destination.searchParams.set('installation_id', String(installationId));
  destination.searchParams.set('repos', String(repositoryCount));
  return NextResponse.redirect(destination.toString());
}
