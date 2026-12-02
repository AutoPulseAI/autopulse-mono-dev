import dbConnect from '@lib/mongodb';
import { requireUser, denied } from '@lib/apiGuard';
import { loadCaller, ensureJobPermissions, ensureDealerJobRoles } from '@lib/teamAccess';

export const ASSIGN_PERM = 'Lead assignment rules';

export async function assignCaller(req) {
  await dbConnect();
  const signedIn = await requireUser(req);
  if (signedIn.response) return { response: signedIn.response };
  const user = signedIn.user;
  if (user.type !== 'dealer') return { response: denied(403, 'Open this from a dealership sign-in') };
  if (user.$locals?.viewAs && req.method !== 'GET') return { response: denied(403, 'View as changes nothing') };
  await ensureJobPermissions();
  const dealerId = String(user.parent_id || user._id);
  await ensureDealerJobRoles(dealerId);
  const caller = await loadCaller(user);
  if (!caller) return { response: denied(401) };
  if (!caller.isTop && !caller.names?.includes(ASSIGN_PERM)) return { response: denied(403, 'You do not have access to Lead Assignment') };
  const depts = caller.isTop ? ['sales', 'service'] : (caller.departments || []).filter((d) => ['sales', 'service'].includes(d));
  return { user, caller, dealerId, depts, canDept: (d) => depts.includes(d) };
}

export const bad = (message, status = 400) => Response.json({ message }, { status });
