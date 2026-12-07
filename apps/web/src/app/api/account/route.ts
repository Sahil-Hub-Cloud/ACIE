import { NextResponse } from 'next/server';
import { run } from '../../../lib/db';
import { getSessionUser, unauthorized } from '../../../lib/authz';
import { clearSessionCookie } from '../../../lib/session';

export const dynamic = 'force-dynamic';

/**
 * Self-serve account & tenant data deletion (DPDP Act / GDPR compliance).
 *
 * Removes outcomes created by the user, manually registered repositories,
 * unclaimed/owned installations, subscriptions, and the user row itself, then
 * clears the httpOnly session cookie.
 */
export async function DELETE(req: Request) {
  const user = getSessionUser(req);
  if (!user) return unauthorized();

  try {
    await run('DELETE FROM outcomes WHERE created_by_user_id = ?', [user.userId]);
    await run('DELETE FROM calibration_runs WHERE created_by_user_id = ?', [user.userId]);
    await run('DELETE FROM subscriptions WHERE user_id = ?', [user.userId]);
    await run('DELETE FROM repos WHERE created_by_user_id = ?', [user.userId]);
    await run('UPDATE installations SET setup_user_id = NULL WHERE setup_user_id = ?', [
      user.userId,
    ]);
    await run('DELETE FROM users WHERE id = ?', [user.userId]);

    const response = NextResponse.json({ ok: true, deletedUserId: user.userId });
    clearSessionCookie(response);
    return response;
  } catch (error) {
    console.error('[ACIE] Account deletion failed:', (error as Error).message);
    return NextResponse.json(
      { message: 'Could not delete account data' },
      { status: 500 }
    );
  }
}
