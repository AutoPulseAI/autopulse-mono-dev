import { Worker } from 'bullmq';
import { legacyAutoReplyOn, withoutLegacyStatus } from '../lib/legacyAutoReply.js';

import dbConnect from '../lib/mongodb.js';
import { sendEmail } from '../lib/email.js';
import { sendSMS } from '../lib/sms.js';

import Lead from '../models/Lead.js';
import User from '../models/User.js';
import Email from '../models/Email.js';
import EmailAccount from '../models/EmailAccount.js';
import FollowUpJob from '../models/FollowUpJob.js';
import { onLeadStatusChange ,onFollowUpEvent} from '../lib/followupService.js';
import { checkLeadByIdentifiers } from '../lib/dealersocket-worknote.js';
import { cancelAllRemindersForLead } from '../lib/appointmentReminderService.js';
import { linkCustomerToLead } from '../lib/customerResolver.js';
import { CONTACT_FIELDS, parseContactField, saveContactFields } from '../lib/customerContactFields.js';
import { aiRouting, getDealerAiMode } from '../lib/ai/aiMode.js';
import { leadChannel, notifyAiOfNewLead } from '../lib/ai/aiDispatch.js';
import { releaseAiHold, scheduleAiRelease } from '../lib/ai/aiHoldRelease.js';
import { holdActive } from '../lib/aiHold.js';

export const processLead = async (job) => {
  const { leadData, action, dealer, jobData, customerChoice, note, contactExtra, contactBy } = job.data;
  await dbConnect();
  if (action === 'ai_release') return releaseAiHold({ leadId: job.data.leadId, until: job.data.until, reason: 'time' });
  
  try {
    let leadId = null;
    let lead;
    let statusJustChanged = false;
    let autoReplyEnabled = true;
    if (action === 'create') {
      if (!leadData.import_id && !leadData.name) throw new Error('Name is required');
      if (!leadData.import_id && !leadData.email && !leadData.phone) throw new Error('Email or phone is required');
      if (leadData.import_id && leadData._id && await Lead.exists({ _id: leadData._id })) return { skipped: 'already imported' };

      
      if(dealer?.setting){
          if(dealer?.setting?.autoReplyEnabled ===false ){
            autoReplyEnabled =false;
          }
      }
     
      
      const dealerEmailAccount = await EmailAccount.findOne({ dealer_id: dealer._id });
      console.log(leadData)
      
      const aiMode = await getDealerAiMode(dealer._id);
      const routing = aiRouting(aiMode);

      const ollamaResponse = routing.callN8n && legacyAutoReplyOn()
        ? withoutLegacyStatus(await callOllama(jobData))
        : { response: null, response_mode: leadChannel(leadData), user_language: leadData.user_language || 'english' };
      const { 
        response,
        response_mode,
        fe_lead_status,
        lead_status,
        booking_status,
        booking_date,
        booking_time,
        appointment_cancellation_requested = false,
        user_language = 'english'
      } = ollamaResponse;
      
      lead = new Lead({
        ...leadData,
        lead_status: 'New',
        fe_lead_status: 'Lead',
        status: 'New',
        user_language: (user_language || leadData.user_language || 'english').toLowerCase()
      });

      const savedLead = await lead.save();
      leadId = savedLead._id;

      await linkCustomerToLead(savedLead, customerChoice ? { choice: customerChoice } : {});
      if (contactExtra) {
        const linked = await Lead.findById(savedLead._id).select('customer_id').lean();
        const values = {};
        for (const f of CONTACT_FIELDS) {
          const parsed = contactExtra[f] ? parseContactField(f, contactExtra[f]) : null;
          if (parsed && !parsed.error && parsed.value) values[f] = parsed.value;
        }
        if (linked?.customer_id && Object.keys(values).length) {
          await saveContactFields(linked.customer_id, values, { by: contactBy?.id || null, byName: contactBy?.name || null })
            .catch((e) => console.error('[lead] contact fields not saved', e?.message));
        }
      }
      if (note?.text) {
        await Email.create({ sender: note.by || 'Staff', recipient: 'staff', subject: 'Lead Note', mail_content: note.text, dealer_id: String(dealer._id),
          lead_id: savedLead._id, status: 'sent', communication_type: 'note', timestamp: new Date(), is_note: true, internal_use: true,
          message_by: note.by_id || undefined, message_id: `note_import_${savedLead._id}` }).catch((e) => console.error('[import] note not saved', e?.message));
      }
      const held = holdActive(savedLead);
      if (held) await scheduleAiRelease(savedLead._id, savedLead.ai_hold_until);

      const updates = {};
      if (fe_lead_status) {
        updates.fe_lead_status = fe_lead_status;
        updates.lead_status = lead_status || 'New';
        statusJustChanged = true;
      }
      
      if (user_language) {
        updates.user_language = user_language.toLowerCase();
      }

      if (appointment_cancellation_requested === true) {
        try {
          await cancelAllRemindersForLead(lead._id);
          console.log('Appointment reminders cancelled for lead:', lead._id);
        } catch (cancelError) {
          console.error('Error cancelling appointment reminders:', cancelError);
        }
        
        updates.booking = {
          booking_date: null,
          booking_time: null
        };
        if (booking_status !== undefined) {
          updates.booking_status = booking_status;
        }
      } else if (booking_status !== undefined) {
        updates.booking_status = booking_status;
        updates.booking = {
          ...(booking_date && { booking_date: new Date(booking_date) }),
          ...(booking_time && { booking_time: formatBookingTime(booking_time) })
        };
      }

      if (Object.keys(updates).length > 0) {
        await Lead.findByIdAndUpdate(lead._id, updates);
      }

      let communicationRecord;
      
        const communicationType =response_mode;
        const sender = communicationType === 'sms' 
          ? dealer.dealer_account_information?.sms_conversion_phone 
          : dealerEmailAccount?.email_address;

        const recipient = communicationType === 'sms' ? leadData.phone : leadData.email;
        const content = response ? await stripTagsRegex(response): 'Thank you for contacting us. We will get back to you soon.';
        let status = 'sent';
        if (routing.aiReplies) {
          await new Email({
            message_id: `lead-${lead._id}`,
            recipient: sender,
            parent_message_id: null,
            parent_conversation: null,
            sender: recipient,
            subject: '',
            mail_content: leadData.comments,
            status: 'incoming',
            dealer_id: dealer._id,
            lead_id: lead._id,
            date: new Date(),
            communication_type: communicationType,
            user_language: user_language.toLowerCase()
          }).save();
        } else try {
          let messageId;
          if (autoReplyEnabled && legacyAutoReplyOn()) {
            try {
              if (communicationType === 'sms') {
                messageId = await sendSMS(recipient, content, dealer);
              } else {
                messageId = await sendEmail(
                  recipient,
                  'Thank you for your interest',
                  content,
                  sender,
                  null,
                  dealer
                );
              }
              status = 'sent';
            } catch (sendError) {
              console.error('Error sending communication:', sendError);
              status = 'failed';
              messageId = `msg-${Date.now()}`;
            }
          } else {
            messageId = `msg-${Date.now()}`;
            status = 'draft';
          }
          const baserecord = new Email({
            message_id: messageId || `msg-${Date.now()}`,
          
            recipient: sender,
            parent_message_id:null, 
            parent_conversation:null , 
            sender: recipient,
            subject: '',
            mail_content: leadData.comments,
            status: 'incoming',
            dealer_id: dealer._id,
            lead_id: lead._id,
            date: new Date(),
            communication_type: communicationType,
            user_language: user_language.toLowerCase()
          });
          if (baserecord) {
            await baserecord.save();
          }

          const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
          await delay(1000);
          
          communicationRecord = new Email({
            message_id: messageId || `msg-${Date.now()}`,
            sender: sender,
            recipient: recipient,
            parent_message_id:messageId, 
            parent_conversation:messageId , 
            subject: 'Thank you for your interest',
            mail_content: content,
            status: status,
            dealer_id: dealer._id,
            lead_id: lead._id,
            date: new Date(),
            communication_type: communicationType,
            user_language: user_language.toLowerCase()
          });

        } catch (error) {
          console.error('Error sending communication:', error);
          let messageId = `msg-${Date.now()}`;
          const baserecord = new Email({
            message_id: messageId || `msg-${Date.now()}`,
            sender,
            recipient: recipient,
            parent_message_id:null, 
            parent_conversation:null , 
            sender: recipient,
            subject: 'Thank you for your interest',
            mail_content: leadData.comments,
            status: 'incoming',
            dealer_id: dealer._id,
            lead_id: lead._id,
            date: new Date(),
            communication_type: communicationType,
            user_language: user_language.toLowerCase()
          });
          if (baserecord) {
            await baserecord.save();
          }
          
          communicationRecord = new Email({
            message_id: `msg-${Date.now()}`,
            sender: sender,
            recipient: recipient,
            parent_message_id:messageId,
            subject: 'Thank you for your interest',
            mail_content: content,
            status: 'failed',
            dealer_id: dealer._id,
            lead_id: lead._id,
            date: new Date(),
            communication_type: communicationType,
            user_language: user_language.toLowerCase()
          });
        }
      

      if (communicationRecord) {
        await communicationRecord.save();
      }

      try {
        const updatedLead = await Lead.findById(lead._id);
        const updatedDealer = await User.findById(dealer._id);
        if (
          updatedLead &&
          updatedDealer?.dealer_account_information?.dealersocket_dealerid
        ) {
          const workNoteCriteria = {
            lead_id: updatedLead._id?.toString(),
            dealer_id: updatedDealer.dealer_account_information.dealersocket_dealerid,
            frenchise_id: updatedDealer.dealer_account_information.dealersocket_frenchiseid,
            entity_email: updatedLead.email || (communicationRecord ? communicationRecord.sender : null),
            entity_phone: updatedLead.phone || (communicationRecord ? communicationRecord.recipient : null),
            vin: updatedLead.vin || null,
            auto_insert_work_note: true,
            vendor_name: 'AutoPulse'
          };
          console.log('DealerSocket work note criteria (leadworker):', workNoteCriteria);
          const workNoteResult = await checkLeadByIdentifiers(workNoteCriteria);
          if (workNoteResult.success && workNoteResult.found) {
            console.log('DealerSocket work note inserted (leadworker):', workNoteResult.work_notes);
          } else {
            console.log('DealerSocket work note not inserted (leadworker)');
          }
        }
      } catch (dsErr) {
        console.warn('DealerSocket work note insert failed (leadworker):', dsErr?.message || dsErr);
      }

      if (routing.sendEvent && !held) {
        await notifyAiOfNewLead({
          lead: savedLead,
          dealerId: dealer._id,
          channel: response_mode || leadChannel(leadData),
          mode: aiMode,
        });
      }

      if(autoReplyEnabled && !routing.aiReplies && !held){
        if (statusJustChanged) {
          await onLeadStatusChange(lead._id);
        } else {
          const job = await FollowUpJob.findOne({ leadId: lead._id });
          if (job) {
            await onFollowUpEvent(job);
          } else {
            await onLeadStatusChange(lead._id);
          }
        }
      }

      return { success: true, leadId: lead._id };
    }
  } catch (error) {
    console.error('Lead processing error:', error);
    throw error;
  }
};

async function callsmsOllama(leadData) {
    const url = process.env.N8N_SMS_API
  
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          leadData,
          timestamp: new Date().toISOString()
        })
      });
  
      if (!response.ok) {
        console.error('Ollama API Error:', {
          status: response.status,
          statusText: response.statusText,
          url: response.url
        });
        const errorBody = await response.text();
        console.error('Error response body:', errorBody);
        throw new Error(`HTTP error! status: ${response.status}`);
      }
  
      return await response.json();
    } catch (error) {
      console.error('Full error calling Ollama API:', {
        error: error.message,
        stack: error.stack,
        endpoint: url,
        payload: leadData
      });
      return {
        response: 'Thank you for contacting us. We will get back to you soon.',
        fe_lead_status: 'Lead'
      };
    }
}

async function callOllama( currentEmail) {
 
  const url =  process.env.N8N_LEAD_API;
  const payload = {
    conversationThread: [currentEmail.currentSMS],
    currentEmail: currentEmail.currentSMS
  };

  console.log('Sending payload:', payload);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const result = await response.json();
    return result;
  } catch (error) {
    console.error('Error calling Ollama API:', error);
    throw error;
  }
}

function formatBookingTime(timeStr) {
  if (!timeStr) return null;
  
  if (timeStr.match(/^\d{1,2}\s?(AM|PM)$/i)) {
    const [hour, period] = timeStr.split(/(?=[AP]M)/i);
    let hours = parseInt(hour);
    const isPM = period.trim().toUpperCase() === 'PM';
    
    if (isPM && hours < 12) hours += 12;
    if (!isPM && hours === 12) hours = 0;
    
    return `${hours.toString().padStart(2, '0')}:00`;
  }
  
  return timeStr;
}
async function stripTagsRegex(html) {
  if (typeof html !== 'string') return '';
  return html.replace(/<\/?[^>]+(>|$)/g, '');
}

export const setupLeadWorker = (redis) => {
  const worker = new Worker('leadProcessingQueue', processLead, { 
    connection: redis,
    concurrency: 5
  });

  worker.on('completed', (job) => {
    console.log(`[leadProcessingQueue] Job ${job.id} completed`);
  });

  worker.on('failed', (job, err) => {
    console.error(`[leadProcessingQueue] Job ${job.id} failed:`, err);
  });

  return worker;
};
