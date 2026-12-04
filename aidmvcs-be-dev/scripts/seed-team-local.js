import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import Role from '../app/models/Role.js';
import User from '../app/models/User.js';
import { seedJobRoles } from '../app/lib/teamAccess.js';

const URI = process.env.MONGODB_URI || 'mongodb://localhost:27018/autopulse_local';
const DEALER = '66f00000000000000000d0a1';
const PASSWORD = 'AutopulseDemo#1';
const TAG = { team_local_seed: true };

const PEOPLE = [
  ['general_manager', 'Gina Grant', 'gm'],
  ['sales_manager', 'Mercy Carill', 'sales.manager'],
  ['bdc_agent', 'Jason Reed', 'bdc'],
  ['salesperson', 'Elena Torres', 'sales'],
  ['fi_manager', 'David Williams', 'fi'],
  ['salesperson', 'Sofia Alvarez', 'sales2'],
  ['service_manager', 'Ryan Kim', 'service.manager'],
  ['service_advisor', 'Jessica Morales', 'advisor'],
  ['service_bdc_agent', 'Peter Brooks', 'service.bdc'],
  ['technician', 'Alex Thompson', 'tech'],
  ['dispatcher', 'Carlos Diaz', 'dispatch'],
];

const host = new URL(URI.replace('mongodb://', 'http://')).hostname;
if (!['localhost', '127.0.0.1'].includes(host)) throw new Error(`Refusing to seed a non-local database (${host})`);

await mongoose.connect(URI);
await seedJobRoles(DEALER);
const roles = await Role.find({ entity: 'dealer', entity_id: DEALER, job_role: { $exists: true }, is_deleted: { $ne: true } }).lean();
const roleOf = new Map(roles.map((r) => [r.job_role, r]));
const password = await bcrypt.hash(PASSWORD, 10);
const made = new Map();
for (const [key, name, slug] of PEOPLE) {
  const role = roleOf.get(key);
  const email = `${slug}@team.local`;
  const fields = { name, type: 'dealer', parent_id: new mongoose.Types.ObjectId(DEALER), role: role._id,
    departments: role.department ? [role.department] : [], ...TAG };
  const doc = await User.findOneAndUpdate({ email }, { $set: fields, $setOnInsert: { email, password } }, { upsert: true, new: true, strict: false });
  made.set(key + name, doc);
  console.log(`${role.name.padEnd(18)} ${email} / ${PASSWORD}`);
}
const by = (k) => [...made.entries()].find(([x]) => x.startsWith(k))[1]._id;
for (const [key, name] of PEOPLE) {
  const boss = key === 'general_manager' ? null : ['sales_manager', 'service_manager'].includes(key) ? by('general_manager')
    : roleOf.get(key).department === 'service' ? by('service_manager') : by('sales_manager');
  await User.updateOne({ _id: made.get(key + name)._id }, boss ? { $set: { reports_to: boss } } : { $unset: { reports_to: 1 } });
}
await User.updateOne({ email: 'service.bdc@team.local' }, { $set: { away: { kind: 'vacation', since: new Date(), return_at: new Date(Date.now() + 3 * 86400000), set_by_name: 'Seed' } } });
await User.updateOne({ email: 'sales2@team.local' }, { $set: { work_schedule: {
  monday: { active: false, start: '', end: '' }, tuesday: { active: true, start: '10:00 AM', end: '7:00 PM' },
  wednesday: { active: true, start: '10:00 AM', end: '7:00 PM' }, thursday: { active: true, start: '10:00 AM', end: '7:00 PM' },
  friday: { active: true, start: '10:00 AM', end: '7:00 PM' }, saturday: { active: true, start: '10:00 AM', end: '7:00 PM' },
  sunday: { active: false, start: '', end: '' } } } });
await mongoose.disconnect();
