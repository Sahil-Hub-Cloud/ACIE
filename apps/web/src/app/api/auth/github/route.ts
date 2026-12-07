import { NextResponse } from 'next/server';
import jwt from 'jsonwebtoken';
import { run, get } from '../../../../lib/db';
import { readCookie, setSessionCookie } from '../../../../lib/session';
import type { User } from '../../../../lib/types';

const GITHUB_CLIENT_ID =
  process.env.GITHUB_CLIENT_ID || process.env.NEXT_PUBLIC_GITHUB_CLIENT_ID;
const GITHUB_CLIENT_SECRET = process.env.GITHUB_CLIENT_SECRET;

const OAUTH_STATE_COOKIE = 'acie_oauth_state';

function clearStateCookie(res: NextResponse) {
  res.cookies.set(OAUTH_STATE_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

function fail(message: string, status = 400) {
  const res = NextResponse.json({ message }, { status });
  clearStateCookie(res);
  return res;
}

export async function POST(req: Request) {
  try {
    const { code, state } = await req.json().catch(() => ({ code: undefined, state: undefined }));

    if (!code) {
      return fail('Missing authorization code from GitHub.');
    }

    if (!GITHUB_CLIENT_ID || !GITHUB_CLIENT_SECRET) {
      return fail(
        'GitHub OAuth is not configured. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET.',
        503
      );
    }

    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      return fail('Server is missing JWT_SECRET. Sessions cannot be signed.', 503);
    }

    // Verify the CSRF state we issued when starting the OAuth flow.
    // The cookie holds only the nonce; GitHub returns the full state
    // (nonce:destination) URL-encoded, so compare the nonce segment.
    const expectedNonce = readCookie(req, OAUTH_STATE_COOKIE);
    if (!expectedNonce) {
      return fail('OAuth session expired or cookies are blocked. Please try signing in again.');
    }
    const receivedNonce = state?.split(':')[0];
    if (!receivedNonce || receivedNonce !== expectedNonce) {
      return fail('OAuth state mismatch — sign-in request could not be verified.');
    }

    // 1. Exchange code for access token
    const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        client_id: GITHUB_CLIENT_ID,
        client_secret: GITHUB_CLIENT_SECRET,
        code,
      }),
    });

    const tokenData = await tokenResponse.json();
    if (tokenData.error) {
      return fail(tokenData.error_description || 'GitHub rejected the authorization code.');
    }

    const accessToken = tokenData.access_token as string;

    // 2. Fetch user profile from GitHub
    const userResponse = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github+json',
      },
    });

    const githubUser = await userResponse.json();

    if (!githubUser?.id) {
      return fail('Could not read your GitHub profile. Please try again.');
    }

    // 3. Upsert user in database (best-effort; DB may be unconfigured)
    // Never select `access_token` into the response payload returned to the browser.
    interface DbUserRow {
      id: number;
      github_id: number;
      username: string;
      email: string | null;
      avatar_url: string | null;
      role: User['role'];
      created_at: string;
    }
    const USER_COLS = 'id, github_id, username, email, avatar_url, role, created_at';
    const toPublicUser = (row: DbUserRow): User => ({
      id: Number(row.id),
      githubId: Number(row.github_id),
      username: row.username,
      email: row.email ?? null,
      avatarUrl: row.avatar_url ?? null,
      role: row.role ?? 'developer',
      createdAt: row.created_at ?? '',
    });

    let user: User | undefined;
    try {
      let row = await get<DbUserRow>(
        `SELECT ${USER_COLS} FROM users WHERE github_id = ?`,
        [githubUser.id]
      );

      if (!row) {
        await run(
          `INSERT INTO users (github_id, username, email, avatar_url, role, access_token)
           VALUES (?, ?, ?, ?, 'developer', ?)`,
          [githubUser.id, githubUser.login, githubUser.email, githubUser.avatar_url, accessToken]
        );
        row = await get<DbUserRow>(
          `SELECT ${USER_COLS} FROM users WHERE github_id = ?`,
          [githubUser.id]
        );
      } else {
        // Refresh the stored OAuth token and profile fields on every sign-in.
        try {
          await run(
            `UPDATE users
                SET username = ?, email = ?, avatar_url = ?, access_token = ?
              WHERE github_id = ?`,
            [githubUser.login, githubUser.email, githubUser.avatar_url, accessToken, githubUser.id]
          );
          row = (await get<DbUserRow>(
            `SELECT ${USER_COLS} FROM users WHERE github_id = ?`,
            [githubUser.id]
          )) ?? row;
        } catch {
          /* best-effort */
        }
      }

      if (row) user = toPublicUser(row);
    } catch (dbError) {
      console.warn('[ACIE] User persistence skipped:', (dbError as Error).message);
    }

    // If the DB is unconfigured, fall back to the GitHub identity.
    if (!user) {
      user = {
        id: githubUser.id,
        githubId: githubUser.id,
        username: githubUser.login,
        email: githubUser.email,
        avatarUrl: githubUser.avatar_url,
        role: 'developer',
        createdAt: new Date().toISOString(),
      } as User;
    }

    // 4. Generate the session JWT and hand it over as an httpOnly cookie so
    //    client-side script can never read or exfiltrate it.
    const token = jwt.sign(
      { userId: user.id, username: user.username, role: user.role },
      jwtSecret,
      { expiresIn: '7d' }
    );

    const response = NextResponse.json({ user });
    setSessionCookie(response, token);
    clearStateCookie(response);
    return response;
  } catch (error) {
    console.error('GitHub Auth Error:', error);
    return fail('Internal server error during authentication', 500);
  }
}
