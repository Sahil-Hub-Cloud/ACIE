import { NextResponse } from 'next/server';
import jwt from 'jsonwebtoken';
import { get } from '../../../../lib/db';
import { readCookie, SESSION_COOKIE } from '../../../../lib/session';
import type { User } from '../../../../lib/types';

interface DbUserRow {
  id: number;
  github_id: number;
  username: string;
  email: string | null;
  avatar_url: string | null;
  role: User['role'];
  created_at: string;
}

function toPublicUser(row: DbUserRow): User {
  return {
    id: Number(row.id),
    githubId: Number(row.github_id),
    username: row.username,
    email: row.email ?? null,
    avatarUrl: row.avatar_url ?? null,
    role: row.role ?? 'developer',
    createdAt: row.created_at ?? '',
  };
}

export async function GET(req: Request) {
  try {
    const authHeader = req.headers.get('Authorization');
    const bearerToken = authHeader?.startsWith('Bearer ')
      ? authHeader.substring(7)
      : undefined;
    // The session normally arrives as an httpOnly cookie; Bearer stays
    // supported for non-browser clients.
    const token = bearerToken ?? readCookie(req, SESSION_COOKIE);

    if (!token) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) return NextResponse.json({ message: 'Server configuration error' }, { status: 500 });
    const decoded = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] }) as any;

    const row = await get<DbUserRow>(
      'SELECT id, github_id, username, email, avatar_url, role, created_at FROM users WHERE id = ?',
      [decoded.userId]
    );

    if (!row) {
        // If DB is missing/mocked, just return the decoded info
        return NextResponse.json({
            id: decoded.userId,
            username: decoded.username,
            role: decoded.role,
            avatarUrl: null
        });
    }

    return NextResponse.json(toPublicUser(row));
  } catch (error) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }
}
