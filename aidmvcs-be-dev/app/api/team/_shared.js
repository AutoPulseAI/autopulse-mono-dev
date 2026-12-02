import dbConnect from '@lib/mongodb';
import { requireUser, denied } from '@lib/apiGuard';
import { loadCaller, ensureJobPermissions } from '@lib/teamAccess';

export async function teamCaller(req, { manage = true } = {}) {
  await dbConnect();
  const signedIn = await requireUser(req);
  if (signedIn.response) return { response: signedIn.response };
  const user = signedIn.user;
  if (user.type !== 'dealer') return { response: denied(403, 'Open this from a dealership sign-in') };
  if (user.$locals?.viewAs && req.method !== 'GET') return { response: denied(403, 'View as changes nothing') };
  await ensureJobPermissions();
  const caller = await loadCaller(user);
  if (!caller) return { response: denied(401) };
  const dealerId = String(user.parent_id || user._id);
  if (manage && !caller.isTop && !caller.names?.includes('Manage Employee') && !caller.names?.includes("Manage Employee's  Role")) {
    return { response: denied(403, 'You do not have access to Employees') };
  }
  return { user, caller, dealerId };
}
