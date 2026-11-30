import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/session';
import { getDb, hashPassword, verifyPassword, recordAuditLog } from '@/lib/db';
import { getPlayerPreferences, upsertPlayerPreferences } from '@/lib/dashboard-data';
import { usernameSchema } from '@/lib/validators';

const AVATAR_DATA_RE = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized.' }, { status: 401 });
  }
  return NextResponse.json({
    success: true,
    username: user.username,
    preferences: await getPlayerPreferences(user.id),
  });
}

export async function PATCH(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized.' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON body.' }, { status: 400 });
  }

  const db = getDb();

  // 1. Optional avatar & notification preferences
  const prefPatch: {
    avatarId?: string;
    avatarData?: string | null;
    notifyMatch?: boolean;
    notifyAlerts?: boolean;
  } = {};

  if (typeof body.avatarId === 'string' && body.avatarId.trim().length > 0) {
    prefPatch.avatarId = body.avatarId.trim().slice(0, 40);
  }
  if (body.avatarData === null) {
    prefPatch.avatarData = null;
  } else if (typeof body.avatarData === 'string') {
    if (!AVATAR_DATA_RE.test(body.avatarData) || body.avatarData.length > 85_000) {
      return NextResponse.json(
        { success: false, error: 'Avatar image must be a PNG, JPEG, WebP, or SVG under 64 KB.' },
        { status: 400 },
      );
    }
    prefPatch.avatarData = body.avatarData;
  }
  if (typeof body.notifyMatch === 'boolean') prefPatch.notifyMatch = body.notifyMatch;
  if (typeof body.notifyAlerts === 'boolean') prefPatch.notifyAlerts = body.notifyAlerts;

  const preferences = await upsertPlayerPreferences(user.id, prefPatch);

  // 2. Optional username change
  let updatedUsername = user.username;
  if (typeof body.newUsername === 'string' && body.newUsername.trim() !== '' && body.newUsername.trim() !== user.username) {
    const parsed = usernameSchema.safeParse(body.newUsername.trim().toLowerCase());
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'Username must be 3–20 lowercase letters, numbers, underscores, or hyphens.' },
        { status: 400 },
      );
    }
    const existing = await db.prepare('SELECT id FROM users WHERE username = ? AND id <> ?').get(parsed.data, user.id);
    if (existing) {
      return NextResponse.json({ success: false, error: 'That username is already taken.' }, { status: 409 });
    }
    await db.prepare('UPDATE users SET username = ? WHERE id = ?').run(parsed.data, user.id);
    updatedUsername = parsed.data;
    await recordAuditLog({
      userId: user.id,
      action: 'USERNAME_UPDATED',
      details: `Handle updated to ${parsed.data}`,
    });
  }

  // 3. Optional password change
  if (typeof body.newPassword === 'string' && body.newPassword.length > 0) {
    if (typeof body.currentPassword !== 'string' || body.currentPassword.length === 0) {
      return NextResponse.json({ success: false, error: 'Current password is required.' }, { status: 400 });
    }
    if (body.newPassword.length < 8 || body.newPassword.length > 128) {
      return NextResponse.json(
        { success: false, error: 'New password must be between 8 and 128 characters.' },
        { status: 400 },
      );
    }
    const row = (await db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id)) as
      | { password_hash: string }
      | undefined;
    if (!row || !verifyPassword(body.currentPassword, row.password_hash)) {
      return NextResponse.json({ success: false, error: 'Current password is incorrect.' }, { status: 403 });
    }
    const nextHash = hashPassword(body.newPassword);
    await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, user.id);
    await recordAuditLog({
      userId: user.id,
      action: 'PASSWORD_UPDATED',
      details: 'Password updated from settings',
    });
  }

  return NextResponse.json({
    success: true,
    username: updatedUsername,
    preferences,
  });
}

export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized.' }, { status: 401 });
  }

  let body: { confirmUsername?: string } = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON body.' }, { status: 400 });
  }

  if (body.confirmUsername !== user.username) {
    return NextResponse.json(
      { success: false, error: 'Confirmation username does not match your handle.' },
      { status: 400 },
    );
  }

  const db = getDb();
  const activeMatch = await db
    .prepare(
      `SELECT ms.id FROM match_sessions ms
       LEFT JOIN team_members tm ON (tm.team_id = ms.red_team_id OR tm.team_id = ms.blue_team_id)
       WHERE ms.status = 'ACTIVE' AND (ms.user_id = ? OR tm.user_id = ?)
       LIMIT 1`,
    )
    .get(user.id, user.id);

  if (activeMatch) {
    return NextResponse.json(
      { success: false, error: 'Cannot delete account while in an active match.' },
      { status: 409 },
    );
  }

  await db.prepare('DELETE FROM player_preferences WHERE user_id = ?').run(user.id);
  await db.prepare('DELETE FROM team_members WHERE user_id = ?').run(user.id);
  await db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(user.id);
  await db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
  await recordAuditLog({
    userId: 'ANONYMOUS',
    action: 'ACCOUNT_DELETED',
    details: 'Operator deleted their own zero-PII account',
  });

  const res = NextResponse.json({ success: true });
  res.cookies.set('cynchor_session', '', { path: '/', maxAge: 0 });
  return res;
}
