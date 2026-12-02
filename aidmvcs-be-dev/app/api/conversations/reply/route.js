import mongoose from 'mongoose';
import { NextResponse } from 'next/server';
import Email from '@models/Email';
import User from '@models/User';
import Lead from '@models/Lead';
import { checkLeadByIdentifiers } from '@lib/dealersocket-worknote.js';
import FollowUpJob from '@models/FollowUpJob';
import dbConnect from '@lib/mongodb';
import { sendEmail } from '@lib/email';
import { sendSMS } from '@lib/sms';
import {  onFollowUpEvent} from '@lib/followupService.js';
import { notifyAiOfStaffReply } from '@lib/ai/aiStaff';
import jwt from 'jsonwebtoken';
import { requireUser, requireDealerAccess } from "@lib/apiGuard";
import { claimIfUnassigned, othersLeadMessage } from "@lib/leadClaim";
import { DEPARTMENT_NAMES, canReplyInDepartment, leadDepartment } from '@lib/departmentNames';
import { cleanStaffMedia, emailWithPhotoLinks } from '@lib/staffMedia';
import { mediaAttachments } from '@lib/ai/aiMessageRecord';

function normalizeUserLanguage(raw) {
  const v = raw == null ? '' : String(raw).trim();
  return v ? v.toLowerCase() : 'english';
}

function toDisplayLanguageName(rawLower) {
  const s = normalizeUserLanguage(rawLower);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

async function translateOutgoing({ translateUrl, targetLanguage, sourceHint, subject, content, authHeader }) {
  const messages = [{ id: 'body', text: content }];
  if (subject) messages.push({ id: 'subject', text: subject });

  const headers = { 'Content-Type': 'application/json' };
  if (authHeader) headers.Authorization = authHeader;

  const res = await fetch(translateUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ targetLanguage, sourceHint, messages }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to translate outgoing message.');
  }
  if (!data?.translations?.body) throw new Error('No translation came back.');
  return {
    subject: data?.translations?.subject || subject,
    content: data.translations.body,
  };
}

export async function POST(request) {
  try {
    await dbConnect();
    const translateUrl = new URL('/api/conversations/translate', request.url).toString();

    let currentUser = null;
    let messageBy = null;
    let authHeaderForDownstream = null;

    const signedIn = await requireUser(request);
    if (signedIn.response) return signedIn.response;
    currentUser = signedIn.user;
    messageBy = currentUser._id;
    authHeaderForDownstream = request.headers.get("Authorization") || null;

    const {
        leadId,
        parent_message_id,
      content,
      subject,
      communicationType,
      originalMessage,
      media_urls: rawMediaUrls,
    } = await request.json();
    const mediaUrls = cleanStaffMedia(rawMediaUrls);

    if ((!parent_message_id && !leadId) || !content || !communicationType) {
      return NextResponse.json(
        { message: 'Missing required fields' },
        { status: 400 }
      );
    }

    const notNote = { $or: [{ is_note: { $exists: false } }, { is_note: false }] };
    let parentMessage = parent_message_id
      ? await Email.findOne({ message_id: parent_message_id, ...notNote }) : null;
    if (!parentMessage && leadId && mongoose.Types.ObjectId.isValid(leadId)) {
      const onLead = { lead_id: new mongoose.Types.ObjectId(leadId), message_id: { $exists: true, $ne: null }, ...notNote };
      parentMessage = await Email.findOne({ ...onLead, communication_type: communicationType }).sort({ _id: -1 })
        || await Email.findOne(onLead).sort({ _id: -1 });
    }
    if (!parentMessage) {
      return NextResponse.json(
        { message: 'Parent message not found' },
        { status: 404 }
      );
    }
    let conversationDealerId = parentMessage.dealer_id;
    if (!conversationDealerId && parentMessage.lead_id) {
      conversationDealerId = (await Lead.findById(parentMessage.lead_id).select('dealer_id').lean())?.dealer_id;
    }
    const dealerGuard = await requireDealerAccess(request, conversationDealerId ? String(conversationDealerId) : null);
    if (dealerGuard.response) return dealerGuard.response;
    if (parentMessage.lead_id) {
      const notYours = await othersLeadMessage(currentUser, parentMessage.lead_id);
      if (notYours) return new Response(JSON.stringify({ message: notYours }), { status: 403, headers: { 'Content-Type': 'application/json' } });
      const replyLead = await Lead.findById(parentMessage.lead_id).select('department').lean();
      if (replyLead && !canReplyInDepartment(currentUser, replyLead)) {
        return new Response(JSON.stringify({ message: `This is a ${DEPARTMENT_NAMES[leadDepartment(replyLead)]} lead: `
          + `${DEPARTMENT_NAMES[leadDepartment(replyLead)]} staff answer it.` }), { status: 403, headers: { 'Content-Type': 'application/json' } });
      }
    }

     const dealer = await User.findOne({
            '_id': parentMessage.dealer_id
        });

    const latestReply = await Email.findOne({
      parent_message_id: parentMessage.message_id,
      $or: [
        { is_note: { $exists: false } },
        { is_note: false }
      ]
    })
      .sort({ timestamp: -1 })
      .limit(1);

    const referenceMessage = latestReply || parentMessage;
    const latestMessageId = referenceMessage.message_id;

    let from, to;
    console.log(referenceMessage);
    if (referenceMessage.status === 'incoming' || referenceMessage.status === 'received') {
      to = referenceMessage.sender;
      from = referenceMessage.recipient;
    } else {
      from = referenceMessage.sender;
      to = referenceMessage.recipient;
    }

    const leadContact = parentMessage.lead_id
      ? await Lead.findById(parentMessage.lead_id).select('email phone').lean() : null;
    if (communicationType === 'sms' && String(leadContact?.phone || '').replace(/\D/g, '').length >= 10) {
      to = leadContact.phone;
    }
    if (communicationType === 'sms') {
      const digits = String(to || '').replace(/\D/g, '');
      const e164 = digits.length === 10 ? `+1${digits}` : `+${digits}`;
      const who = [{ address: e164 }];
      if (parentMessage.lead_id) who.push({ lead_id: String(parentMessage.lead_id) });
      const latest = await mongoose.connection.db.collection('ai_consent')
        .find({ $or: who, channel: 'sms', consent_type: 'opt_out' }).sort({ _id: -1 }).limit(1).next();
      if (latest?.consent_status === 'opted_out') {
        return NextResponse.json(
          { message: 'This customer texted STOP, so texting is off. Please reply by email or call instead.' },
          { status: 403 });
      }
      from = dealer?.dealer_account_information?.sms_conversion_phone || process.env.TWILIO_PHONE_NUMBER || from;
    }
    const customerEmail = String(leadContact?.email || '').trim();
    const addressOf = (v) => (String(v || '').match(/[^\s<>"]+@[^\s<>"]+/) || [''])[0].toLowerCase();
    const isRelay = /^(no-?reply|do-?not-?reply|donotreply|dealer-?leads?|dealerdirect|leads?)[+.@_-]/i;
    if (communicationType !== 'sms' && /@/.test(customerEmail) && !isRelay.test(customerEmail) && String(to || '').includes('@')
        && addressOf(to) !== customerEmail.toLowerCase()) {
      to = customerEmail;
    }
    if (communicationType === 'email') {
      const who = [];
      if (addressOf(to)) who.push({ address: addressOf(to) });
      if (parentMessage.lead_id) who.push({ lead_id: String(parentMessage.lead_id) });
      const latest = who.length ? await mongoose.connection.db.collection('ai_consent')
        .find({ $or: who, channel: 'email', consent_type: 'opt_out' }).sort({ _id: -1 }).limit(1).next() : null;
      if (latest?.consent_status === 'opted_out') {
        return NextResponse.json(
          { message: 'This customer unsubscribed from email, so email is off. Please text or call instead.' },
          { status: 403 });
      }
    }

    if (parentMessage.lead_id) {
      const optLead = await Lead.findById(parentMessage.lead_id).select('fe_lead_status status_source').lean();
      if (optLead?.fe_lead_status === 'Opted Out' && optLead?.status_source === 'staff') {
        return NextResponse.json({ message: 'This lead was set to Opted Out by staff, so nothing is sent to this customer. '
          + 'Change the status first if they asked to be contacted again.' }, { status: 403 });
      }
    }

    if (parentMessage.lead_id && ['sms', 'email'].includes(communicationType)) {
      const state = await mongoose.connection.db.collection('ai_lead_state')
        .findOne({ lead_id: String(parentMessage.lead_id) }, { projection: { inquiry_opt_out: 1 } });
      if (state?.inquiry_opt_out?.[communicationType]) {
        return NextResponse.json({ message: `This customer asked us to stop ${communicationType === 'sms' ? 'texting' : 'emailing'} them about this lead.` },
          { status: 403 });
      }
    }

    let sentMessageId = null;
    let status = 'sent';

    const leadDoc = parentMessage.lead_id ? await Lead.findById(parentMessage.lead_id).select('user_language') : null;
    let leadUserLanguageRaw = normalizeUserLanguage(leadDoc?.user_language || latestReply?.user_language);
    if (parentMessage.lead_id) {
      try {
        const aiState = await mongoose.connection.db.collection('ai_lead_state')
          .findOne({ lead_id: String(parentMessage.lead_id) }, { projection: { customer_language: 1 } });
        const spoken = String(aiState?.customer_language || '').trim();
        if (spoken) {
          leadUserLanguageRaw = normalizeUserLanguage(spoken.toLowerCase());
          if (leadDoc && String(leadDoc.user_language || '').toLowerCase() !== spoken.toLowerCase()) {
            await Lead.updateOne({ _id: parentMessage.lead_id }, { $set: { user_language: spoken.toLowerCase() } });
          }
        }
      } catch { /* keep the lead's own language */ }
    }
    const leadUserLanguageDisplay = toDisplayLanguageName(leadUserLanguageRaw);
    const sourceHint = '';

    let contentToSend = content;
    let subjectToSend = subject;
    const needsTranslation = leadUserLanguageRaw !== 'english';
    try {
      if (!needsTranslation) {
      } else if (communicationType === 'email') {
        const translated = await translateOutgoing({
          translateUrl,
          targetLanguage: leadUserLanguageDisplay,
          sourceHint,
          subject: subjectToSend,
          content: contentToSend,
          authHeader: authHeaderForDownstream,
        });
        subjectToSend = translated.subject;
        contentToSend = translated.content;
      } else if (communicationType === 'sms') {
        const translated = await translateOutgoing({
          translateUrl,
          targetLanguage: leadUserLanguageDisplay,
          sourceHint,
          subject: null,
          content: contentToSend,
          authHeader: authHeaderForDownstream,
        });
        contentToSend = translated.content;
      }
    } catch (trErr) {
      console.warn('Outgoing translation failed, message not sent:', trErr?.message || trErr);
      return NextResponse.json({ message: `Couldn't put this message into the customer's language (${leadUserLanguageDisplay}), so it was not sent. Please try again.` },
        { status: 422 });
    }

    try {
      if (communicationType === 'email') {
        sentMessageId = await sendEmail(
          to,
          subjectToSend,
          emailWithPhotoLinks(contentToSend, mediaUrls),
          from,
          latestMessageId,
          dealer,
          [],
          { eligibility: { origin: 'staff', leadId: parentMessage?.lead_id || leadId || null } }
        );
        console.log('Email sent successfully. Message ID:', sentMessageId);
      } else if (communicationType === 'sms') {
        sentMessageId = await sendSMS(to, contentToSend, dealer, mediaUrls,
          { origin: 'staff', leadId: parentMessage?.lead_id || leadId || null });
        console.log('SMS sent successfully. Message ID:', sentMessageId);
      }
    } catch (error) {
      status = 'failed';
      console.error(`Error sending ${communicationType}:`, error);
    }

    const conversationRecord = new Email({
      message_id: sentMessageId || `local-${Date.now()}`,
      parent_message_id: parentMessage.message_id,
      parent_conversation: latestMessageId,
      sender: from,
      recipient: to,
      subject: communicationType === 'email' ? subjectToSend : undefined,
      mail_content: communicationType === 'email' ? emailWithPhotoLinks(contentToSend, mediaUrls) : contentToSend,
      ...(mediaUrls.length ? { has_attachments: true, attachments: mediaAttachments(mediaUrls) } : {}),

      communication_type: communicationType,
      message_by: messageBy,
      status,
      dealer_id: parentMessage.dealer_id,
      lead_id: parentMessage.lead_id,
      user_language: leadUserLanguageRaw,
      date:new Date(),
      timestamp: new Date(),
    });
    if(parentMessage.lead_id){
      const leadId = parentMessage.lead_id;
      const job = await FollowUpJob.findOne({ leadId });
          if (job) {

            await onFollowUpEvent(job);
          }
    }

    await conversationRecord.save();
    if (parentMessage.lead_id) await claimIfUnassigned(parentMessage.lead_id, currentUser, communicationType === 'email' ? 'email' : 'text');

    if (parentMessage.lead_id) {
      await notifyAiOfStaffReply({
        leadId: parentMessage.lead_id,
        dealerId: parentMessage.dealer_id,
        emailRecordId: conversationRecord._id,
        staffName: currentUser?.name,
      });
    }

    try {
      const leadId = parentMessage.lead_id;
      const updatedLead = leadId ? await Lead.findById(leadId) : null;
      const updatedDealer = await User.findById(parentMessage.dealer_id);
      if (
        updatedLead &&
        updatedDealer?.dealer_account_information?.dealersocket_dealerid
      ) {
        const workNoteCriteria = {
          lead_id: leadId?.toString(),
          dealer_id: updatedDealer.dealer_account_information.dealersocket_dealerid,
          frenchise_id: updatedDealer.dealer_account_information.dealersocket_frenchiseid,
          entity_email: updatedLead.email || from,
          entity_phone: updatedLead.phone || to,
          vin: updatedLead.vin || null,
          auto_insert_work_note: true,
          vendor_name: 'AutoPulse'
        };
        console.log('DealerSocket work note criteria (reply):', workNoteCriteria);
        const workNoteResult = await checkLeadByIdentifiers(workNoteCriteria);
        if (workNoteResult.success && workNoteResult.found) {
          console.log('DealerSocket work note inserted (reply):', workNoteResult.work_notes);
        } else {
          console.log('DealerSocket work note not inserted (reply)');
        }
      }
    } catch (dsErr) {
      console.warn('DealerSocket work note insert failed (reply):', dsErr?.message || dsErr);
    }

    return NextResponse.json(
      {
        success: status === 'sent',
        message: `${communicationType} ${status === 'sent' ? 'sent' : 'failed to send'}`,
        data: conversationRecord
      },
      { status: status === 'sent' ? 201 : 500 }
    );

  } catch (error) {
    console.error('Error in conversation reply:', error);
    return NextResponse.json(
      {
        success: false,
        message: 'Failed to process reply',
        error: error.message
      },
      { status: 500 }
    );
  }
}