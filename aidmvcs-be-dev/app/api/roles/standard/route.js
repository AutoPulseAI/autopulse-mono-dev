import dbConnect from '@lib/mongodb';
import { requireUser } from '@lib/apiGuard';
import { hasPermission } from '@lib/staffPermission';
import { consolidateRoles, ensureJobPermissions, seedJobRoles } from '@lib/teamAccess';

export const runtime = 'nodejs';

export async function POST(req) {
  await dbConnect();
  const signedIn = await requireUser(req);
  if (signedIn.response) return signedIn.response;
  const user = signedIn.user;
  if (user.type !== 'dealer') return Response.json({ message: 'Only a dealership can add these roles' }, { status: 403 });
  if (!(await hasPermission(user, "Manage Employee's  Role"))) {
    return Response.json({ message: 'You do not have permission to manage roles' }, { status: 403 });
  }
  const dealerId = user.parent_id || user._id;
  await ensureJobPermissions();
  const created = await seedJobRoles(dealerId);
  const merged = await consolidateRoles(dealerId);
  const skipped = merged.map((m) => `${m.from} → ${m.to}`);
  return Response.json({ created, skipped });
}
