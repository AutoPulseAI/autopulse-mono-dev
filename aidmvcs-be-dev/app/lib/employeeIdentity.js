import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import User from '@models/User';
import { normalizeUserEmail } from '@utils/userEmail';
import { sendPasswordResetEmail, sendStaffAccountEmail } from '@lib/emailservice';

const lastTen = (p) => String(p || '').replace(/\D/g, '').slice(-10);

export const deadEmail = (id, email) => `deleted-${id}-${email}`;

export async function retireEmail(user) {
  if (!user?.email || String(user.email).startsWith(`deleted-${user._id}-`)) return;
  await User.updateOne({ _id: user._id }, { $set: { email: deadEmail(user._id, user.email), deleted_email: user.email } });
}

export async function freeDeletedEmail(email) {
  if (!email) return;
  const gone = await User.find({ email, is_deleted: true }).select('_id email').lean();
  for (const u of gone) await retireEmail(u);
}

export async function employeeClash({ dealerId, email, phone, exceptId }) {
  const notMe = exceptId ? { _id: { $ne: exceptId } } : {};
  const mail = normalizeUserEmail(email);
  if (mail) {
    await freeDeletedEmail(mail);
    const holder = await User.findOne({ email: mail, is_deleted: { $ne: true }, ...notMe }).select('name type parent_id').lean();
    if (holder) {
      const sameDealer = String(holder.parent_id || holder._id) === String(dealerId);
      if (sameDealer) return `This employee already exists: ${holder.name}`;
      return holder.type === 'dealer' ? 'This email is already used at another dealership' : 'This email is already used by another account';
    }
  }
  const digits = lastTen(phone);
  if (digits.length === 10 && dealerId) {
    const people = await User.find({ parent_id: dealerId, type: 'dealer', is_deleted: { $ne: true }, phone: { $nin: [null, ''] }, ...notMe })
      .select('name phone').lean();
    const same = people.find((p) => lastTen(p.phone) === digits);
    if (same) return `This employee already exists: ${same.name}`;
  }
  return null;
}

export async function sendSignInDetails(person, { owner = null, purpose = 'resend' } = {}) {
  const password = crypto.randomBytes(6).toString('base64url');
  person.password = await bcrypt.hash(password, 10);
  await person.save();
  await sendStaffAccountEmail({ email: person.email, name: person.name, password, type: 'dealer', createdBy: owner,
    loginUrl: `${process.env.NEXT_PUBLIC_BASE_URL}/dealer`, purpose });
}

export async function sendResetLink(person) {
  const token = crypto.randomBytes(32).toString('hex');
  person.resetToken = token;
  person.resetTokenExpires = Date.now() + 3600000;
  await person.save();
  await sendPasswordResetEmail({ email: person.email, name: person.name,
    resetLink: `${process.env.NEXT_PUBLIC_BASE_URL}/dealer/reset?token=${token}&email=${encodeURIComponent(person.email)}` });
}
