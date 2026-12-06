export const LEAD_FILE = /<\?xml|<\?adf|<adf[\s>]|<prospect[\s>]/i;
const LEAD_FILE_SOURCE = '<\\?xml|<\\?adf|<adf[\\s>]|<prospect[\\s>]';

export const UNREAD_REPLY = Object.freeze({
  status: { $in: ['received', 'incoming'] }, read: { $ne: true }, is_note: { $ne: true }, is_lead_email: { $ne: true },
  communication_type: { $in: ['sms', 'email'] }, mail_content: { $not: LEAD_FILE },
});

export const unreadReplyExpr = (statuses = ['received', 'incoming']) => ({ $and: [
  { $in: ['$status', statuses] }, { $ne: ['$read', true] }, { $ne: ['$is_note', true] }, { $ne: ['$is_lead_email', true] },
  { $not: [{ $regexMatch: { input: { $cond: [{ $eq: [{ $type: '$mail_content' }, 'string'] }, '$mail_content', ''] },
    regex: LEAD_FILE_SOURCE, options: 'i' } }] }] });
