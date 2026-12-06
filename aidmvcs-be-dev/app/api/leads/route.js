import { oneBoxConditions } from "@lib/leadSearch";
import { UNREAD_REPLY } from '@lib/unreadReply';
import { attachInboxPreview } from "@lib/leadInbox";
import { REPLY_AGE_GROUPS, contactedLeadIds, repliedLeadIds, replyAgeGroup, replySplitGroup } from '@lib/contactedLeads';
import { contactTypeLabel, validContactType } from '@lib/leadContactType';
import { namePartsOf } from '@lib/personName';
import { bookingDetailsForLeads } from "@lib/bookingCreator";
import { funnelLeadIds } from "@lib/appointmentFunnel";
import { stoppedLeadIds } from "@lib/ai/stopLabels";
import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { customerFamily } from "@lib/customerFamily";
import dbConnect from "@lib/mongodb";
import Lead from "@models/Lead";
import Booking from "@models/Booking";
import Customer from "@models/Customer";
import Email from "@models/Email";
import Vehicle from "@models/Vehicle";
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import User from '@models/User';
import { sendSubscriptionExpiryNotification } from '@lib/emailservice';
import { isPackageExpiryValid } from '@lib/isPackageExpiryValid';
import EmailAccount from '@models/EmailAccount.js';
import jwt from 'jsonwebtoken';
import Role from '@models/Role';
import Permission from '@models/Permission';
import moment from 'moment-timezone';
import { isAuthorizedForDealer } from '@lib/customerListing';
import { requireUser, requireDealerAccess } from '@lib/apiGuard';
import { attachAiStages, attachAiAdminLabels } from '@lib/ai/aiStage';
import { loadSettingsEditor } from '@lib/apiAuth';
import { replyCohorts } from '@lib/reporting/replyCohorts';
import { attributeAppointments } from '@lib/reporting/appointmentAttribution';
import { getDealerTimezone } from '@lib/reporting/time';
import { APPT_ATTRIBUTION, REPLY_COHORTS, apptAttributionLeads, apptDrillNote, replyCohortLeads, replyDrillNote,
  reportDrillNote, reportKpiLeads } from '@lib/reporting/drillLeads';
import { evaluateKpi, getKpi, isLeadLinked } from '@lib/reporting/registry';
import { CARD_KPIS } from '@lib/deskLog/cards';
import { REPORTS, parseFilterSpec } from '@lib/reporting/filters';
import { callerSeesFeature, localRange } from '../reports/reply-cohorts/reportAccess.js';
import { departmentMatch } from '@lib/departmentNames';
import { leadScopeLevel } from '@lib/jobRoles';
import { contactMatches } from '@lib/leadDuplicates';
import { nextOpening } from '@lib/aiHold';

function normalizePhoneForSearch(phone) {
  if (!phone) return '';
  return phone.replace(/\D/g, '');
}

export async function GET(req) {
  try {
    await dbConnect();
    const url = new URL(req.url);
    const format = url.searchParams.get("format");

    let currentUser = null;
    let userPermissions = [];
    try {
      const authHeader = req.headers.get("Authorization");
      if (authHeader && authHeader.startsWith("Bearer ")) {
        const token = authHeader.split(" ")[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        currentUser = await User.findById(decoded.userId).populate({
          path: "role",
          populate: { path: "permissions" }
        });
        if (currentUser) {
          userPermissions = currentUser?.role?.permissions?.map(p => p.permission_name) || [];
        }else{
          return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
        }

      }else{
        return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
      }
    } catch (err) {
      console.warn("Token verification failed in leads API:", err.message);
      return new Response(JSON.stringify({ message: "Unauthorized" }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    let dealerId = url.searchParams.get("dealer_id");
    if (dealerId && !(await isAuthorizedForDealer(currentUser, dealerId))) {
      return new Response(JSON.stringify({ message: "Forbidden" }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (!dealerId && currentUser) {
      dealerId = currentUser.type === "dealer"
        ? currentUser._id.toString()
        : (currentUser.parent_id ? currentUser.parent_id.toString() : null);
    }
    const customerId = url.searchParams.get("customer_id");
    const assignmentFilter = url.searchParams.get("assignment");
    const name = url.searchParams.get("name");
    const email = url.searchParams.get("email");
    const phone = url.searchParams.get("phone");
    const q = String(url.searchParams.get("q") || "").trim().slice(0, 100);
    const status = url.searchParams.get("fe_lead_status");
    const leadSources = url.searchParams.getAll("lead_source");
    const department = departmentMatch(url.searchParams.get("department"));
    const source = url.searchParams.get("source");
    const responseMode = url.searchParams.getAll("response_mode");
    const followupPreference = url.searchParams.getAll("followup_preference");
    const startDate = url.searchParams.get("startDate");
    const endDate = url.searchParams.get("endDate");
    const bookingStartDate = url.searchParams.get("bookingStartDate");
    const bookingEndDate = url.searchParams.get("bookingEndDate");
    const madeStartDate = url.searchParams.get("madeStartDate");
    const madeEndDate = url.searchParams.get("madeEndDate");
    const funnelStep = ['made', 'scheduled', 'showed', 'sold'].includes(url.searchParams.get("funnel")) ? url.searchParams.get("funnel") : null;
    const funnelStartDate = url.searchParams.get("funnelStartDate");
    const funnelEndDate = url.searchParams.get("funnelEndDate");
    const messageFilter = url.searchParams.get("message_filter");
    const vehicleMakes = url.searchParams.getAll("make");
    const vehicleModels = url.searchParams.getAll("model").concat(url.searchParams.getAll("vehicle_model"));
    const vehicleYears = url.searchParams.getAll("year").concat(url.searchParams.getAll("vehicle_year"));
    const vehicleCondition = url.searchParams.get("condition") || url.searchParams.get("car_type");
    const stocks = url.searchParams.getAll("stock")
      .concat(url.searchParams.getAll("stockNumber"))
      .concat(url.searchParams.getAll("stocknumber"));

    let customerFilter = null;
    if (customerId !== null) {
      if (!dealerId || !mongoose.isValidObjectId(customerId)) {
        return new Response(JSON.stringify({ message: "A valid dealer_id and customer_id are required" }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      if (!(await isAuthorizedForDealer(currentUser, dealerId))) {
        return new Response(JSON.stringify({ message: "Forbidden" }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      customerFilter = await Customer.findOne({
        _id: customerId,
        dealer_id: String(dealerId),
      }).select("_id").lean();

      if (!customerFilter) {
        return new Response(JSON.stringify({ message: "Customer not found" }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' }
        });
      }
    }

    let query = { dealer_id: dealerId, merged_into: { $in: [null] } };
    if (customerFilter) query.customer_id = { $in: await customerFamily(customerFilter._id, dealerId) };
    let unassignedFilter = null;
    let orConditions = [];

    if (assignmentFilter === 'my' && currentUser) {
      query.assigned_to = currentUser._id;
    } else if (assignmentFilter === 'unassigned') {
      unassignedFilter = [
        { assigned_to: null },
        { assigned_to: { $exists: false } }
      ];
    } else if (assignmentFilter === 'all') {
      if (currentUser && currentUser.parent_id) {
        const hasManageLeads = userPermissions.includes("Manage Leads") || userPermissions.includes("View All Leads (Read Only)");
        if (!hasManageLeads) {
          query.assigned_to = currentUser._id;
        }
      }
    } else {
      if (currentUser && currentUser.parent_id) {
        const hasManageLeads = userPermissions.includes("Manage Leads") || userPermissions.includes("View All Leads (Read Only)");
        const hasViewAssigned = userPermissions.includes("View Assigned Leads");

        if (!hasManageLeads && hasViewAssigned) {
          query.assigned_to = currentUser._id;
        }
      }
    }

    if (currentUser?.parent_id && currentUser.role) {
      const shape = currentUser.role.base_role
        ? await Role.findById(currentUser.role.base_role).select('level department lead_scope').lean()
        : currentUser.role;
      const jobScope = leadScopeLevel(shape);
      if (jobScope && (q || customerFilter)) {
        if (jobScope !== 'none' && assignmentFilter !== 'my' && String(query.assigned_to || '') === String(currentUser._id)) delete query.assigned_to;
      } else if (jobScope === 'own' && assignmentFilter === 'unassigned') {
        const depts = currentUser.departments?.length ? currentUser.departments : (shape.department ? [shape.department] : []);
        const matches = depts.map((d) => departmentMatch(d)).filter(Boolean);
        if (matches.length) orConditions.push(matches);
      } else if (jobScope === 'none') {
        query._id = null;
      } else if (jobScope === 'department') {
        if (assignmentFilter !== 'my' && String(query.assigned_to || '') === String(currentUser._id)) delete query.assigned_to;
        const depts = currentUser.departments?.length ? currentUser.departments : (shape.department ? [shape.department] : []);
        const matches = depts.map((d) => departmentMatch(d)).filter(Boolean);
        if (matches.length) orConditions.push([...matches, { assigned_to: currentUser._id }]);
      }
    }

    const ownerParam = url.searchParams.get("owner");
    if (ownerParam === "unassigned" && !query.assigned_to && !unassignedFilter) {
      unassignedFilter = [{ assigned_to: null }, { assigned_to: { $exists: false } }];
    } else if (ownerParam && !query.assigned_to && !unassignedFilter && mongoose.isValidObjectId(ownerParam)) {
      query.assigned_to = new mongoose.Types.ObjectId(ownerParam);
    }
    if (query.assigned_to && mongoose.isValidObjectId(String(query.assigned_to))) {
      const person = new mongoose.Types.ObjectId(String(query.assigned_to));
      delete query.assigned_to;
      orConditions.push([{ assigned_to: person }, { bdc_agent: person }, { salesperson: person }]);
    }

    if (name) query.name = { $regex: name, $options: "i" };
    if (email) query.email = { $regex: email, $options: "i" };
    if (phone) {
      const normalizedSearchPhone = normalizePhoneForSearch(phone);

      if (normalizedSearchPhone) {
        let searchDigits = normalizedSearchPhone;
        if (searchDigits.startsWith('1') && searchDigits.length > 10) {
          searchDigits = searchDigits.substring(1);
        }

        const escapedDigits = searchDigits.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        query.phone = {
          $regex: `(\\+?1[^0-9]*)?${escapedDigits.split('').join('[^0-9]*')}`,
          $options: "i"
        };
      }
    }
    if (q) orConditions.push(await oneBoxConditions(q, dealerId));
    if (status && status !== 'Contacted') query.fe_lead_status = status;
    if (leadSources && leadSources.length > 0) {
      const knownSources = leadSources.filter((s) => s && s.toLowerCase() !== 'unknown');
      const includeUnknown = leadSources.some((s) => s && s.toLowerCase() === 'unknown');

      const sourceMatchConditions = [];
      if (knownSources.length > 0) {
        sourceMatchConditions.push({
          lead_source: { $in: knownSources.map((s) => new RegExp(`^${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')) }
        });
      }
      if (includeUnknown) {
        sourceMatchConditions.push(
          { lead_source: null },
          { lead_source: { $exists: false } },
          { lead_source: '' },
          { lead_source: { $regex: '^unknown$', $options: 'i' } }
        );
      }
      if (sourceMatchConditions.length === 1) {
        Object.assign(query, sourceMatchConditions[0]);
      } else if (sourceMatchConditions.length > 1) {
        orConditions.push(sourceMatchConditions);
      }
    }
    if (department) Object.assign(query, department);
    if (source && source.startsWith('up:')) {
      const untyped = { contact_type: { $nin: ['internet', 'phone', 'walk_in'] } };
      const manualSource = { $or: [{ source: null }, { source: { $exists: false } }, { source: { $regex: '^\\s*(email|sms|manual)?\\s*$', $options: 'i' } }] };
      const want = source.slice(3);
      const cond = want === 'phone' || want === 'walk_in' ? { contact_type: want }
        : want === 'internet' ? { $or: [{ contact_type: 'internet' }, { $and: [untyped, { $nor: manualSource.$or }] }] }
          : want === 'not_set' ? { $and: [untyped, manualSource] } : null;
      if (!cond) return NextResponse.json({ message: 'Unknown source type' }, { status: 400 });
      query.$and = [...(query.$and || []), cond];
    } else if (source) {
      if (source.toLowerCase() === 'unknown') {
        orConditions.push([
          { source: null },
          { source: { $exists: false } },
          { source: '' },
          { source: { $regex: `^${source}$`, $options: "i" } }
        ]);
      } else {
        query.source = { $regex: `^${source}$`, $options: "i" };
      }
    }
    if (responseMode && responseMode.length > 0) {
      query.response_mode = { $in: responseMode.map(mode => new RegExp(`^${mode}$`, 'i')) };
    }
    if (followupPreference && followupPreference.length > 0) {
      query.followup_preference = { $in: followupPreference.map(pref => new RegExp(`^${pref}$`, 'i')) };
    }

    const hasInventoryFilter =
      vehicleMakes.length > 0 ||
      vehicleModels.length > 0 ||
      vehicleYears.length > 0 ||
      vehicleCondition ||
      stocks.length > 0;

    if (hasInventoryFilter) {
      const vehicleFilter = { dealerId: dealerId };
      const andClauses = [];

      if (vehicleMakes.length > 0) {
        andClauses.push({
          $or: vehicleMakes.map((make) => ({
            make: { $regex: make.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: "i" }
          }))
        });
      }
      if (vehicleModels.length > 0) {
        andClauses.push({
          $or: vehicleModels.map((model) => ({
            model: { $regex: model.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: "i" }
          }))
        });
      }
      if (vehicleYears.length > 0) {
        const yearValues = [];
        vehicleYears.forEach((year) => {
          yearValues.push(year);
          const yearNum = Number(year);
          if (!Number.isNaN(yearNum)) yearValues.push(yearNum);
        });
        andClauses.push({ year: { $in: [...new Set(yearValues)] } });
      }
      if (vehicleCondition) {
        const escapedCondition = vehicleCondition.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        andClauses.push({
          condition: {
            $regex: `^${escapedCondition}$`,
            $options: "i"
          }
        });
      }
      if (stocks.length > 0) {
        andClauses.push({
          $or: stocks.map((stock) => ({
            stocknumber: { $regex: stock.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: "i" }
          }))
        });
      }

      if (andClauses.length === 1) {
        Object.assign(vehicleFilter, andClauses[0]);
      } else if (andClauses.length > 1) {
        vehicleFilter.$and = andClauses;
      }

      const vehicles = await Vehicle.find(vehicleFilter).select("vin").lean();
      const vins = [...new Set(
        vehicles
          .map((v) => v.vin)
          .filter((vin) => vin && String(vin).trim() !== "")
      )];

      query.vin = vins.length > 0 ? { $in: vins } : { $in: [] };
    }

    let dealerTimezone = 'America/New_York';
    if (dealerId) {
      const dealer = await User.findById(dealerId);
      dealerTimezone = dealer?.dealer_account_information?.time_zone || 'America/New_York';
    }

    if (startDate && endDate) {
      const startMomentInDealer = moment.utc(startDate).tz(dealerTimezone);
      const endMomentInDealer = moment.utc(endDate).tz(dealerTimezone);

      const startDateStr = startMomentInDealer.format('YYYY-MM-DD');
      const endDateStr = endMomentInDealer.format('YYYY-MM-DD');

      const startMoment = moment.tz(startDateStr, 'YYYY-MM-DD', dealerTimezone).startOf('day');
      const endMoment = moment.tz(endDateStr, 'YYYY-MM-DD', dealerTimezone).endOf('day');

      query.createdAt = {
        $gte: startMoment.utc().toDate(),
        $lte: endMoment.utc().toDate()
      };
    }
    console.log(query);

    const bookingStatus = url.searchParams.get("booking_status");
    if (bookingStatus && !(madeStartDate && madeEndDate) && !funnelStep) {
        query.booking_status = bookingStatus === "1";
    }

    if (bookingStartDate && bookingEndDate) {
        const bookingStartMomentInDealer = moment.utc(bookingStartDate).tz(dealerTimezone);
        const bookingEndMomentInDealer = moment.utc(bookingEndDate).tz(dealerTimezone);

        const bookingStartDateStr = bookingStartMomentInDealer.format('YYYY-MM-DD');
        const bookingEndDateStr = bookingEndMomentInDealer.format('YYYY-MM-DD');

        const bookingStartMoment = moment.tz(bookingStartDateStr, 'YYYY-MM-DD', dealerTimezone).startOf('day');
        const bookingEndMoment = moment.tz(bookingEndDateStr, 'YYYY-MM-DD', dealerTimezone).endOf('day');

        query["booking.booking_date"] = {
            $gte: bookingStartMoment.utc().toDate(),
            $lte: bookingEndMoment.utc().toDate()
        };
    }

    const apptType = url.searchParams.get("appointment_type");
    if (bookingStatus && (apptType === "sales" || apptType === "service")) {
        const latest = await Booking.aggregate([
            { $match: { dealer_id: String(dealerId) } },
            { $sort: { createdAt: -1 } },
            { $group: { _id: "$lead_id", type: { $first: "$appointment_type" } } },
            { $match: apptType === "service" ? { type: "service" } : { type: { $ne: "service" } } },
        ]);
        const typed = latest.map((b) => String(b._id)).filter((id) => mongoose.isValidObjectId(id))
            .map((id) => new mongoose.Types.ObjectId(id));
        (query.$and = query.$and || []).push({ _id: { $in: typed } });
    }

    if (madeStartDate && madeEndDate) {
        const madeFrom = moment.tz(moment.utc(madeStartDate).tz(dealerTimezone).format('YYYY-MM-DD'), 'YYYY-MM-DD',
          dealerTimezone).startOf('day').utc().toDate();
        const madeTo = moment.tz(moment.utc(madeEndDate).tz(dealerTimezone).format('YYYY-MM-DD'), 'YYYY-MM-DD',
          dealerTimezone).endOf('day').utc().toDate();
        const made = await Booking.find({ dealer_id: String(dealerId),
          createdAt: { $gte: madeFrom, $lte: madeTo } }).select('lead_id').lean();
        const ids = [...new Set(made.map((b) => String(b.lead_id)))].filter((id) => mongoose.isValidObjectId(id));
        query._id = { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) };
    }

    if (url.searchParams.get("stopped") === "1") {
        const stopped = (await stoppedLeadIds(dealerId)).filter((id) => mongoose.isValidObjectId(id));
        query._id = { $in: stopped.map((id) => new mongoose.Types.ObjectId(id)) };
    }

    if (funnelStep) {
        const day = (v, edge) => v ? moment.tz(moment.utc(v).tz(dealerTimezone).format('YYYY-MM-DD'), 'YYYY-MM-DD',
          dealerTimezone)[edge]('day').utc().toDate() : null;
        const ids = (await funnelLeadIds({ dealerId, step: funnelStep, start: day(funnelStartDate, 'startOf'),
          end: day(funnelEndDate, 'endOf') })).filter((id) => mongoose.isValidObjectId(id));
        query._id = { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) };
    }

    const drill = await drillFilter({ req, url, currentUser, dealerId, startDate, endDate });
    let replyDrillOrder = null;
    if (drill) {
        const replyWindow = query.createdAt;
        delete query.createdAt;
        const allowed = query._id?.$in ? new Set(query._id.$in.map(String)) : null;
        const ids = drill.lead_ids.filter((id) => mongoose.isValidObjectId(id) && (!allowed || allowed.has(String(id))));
        query._id = { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) };
        if (url.searchParams.get("reply_cohort") && replyWindow) {
          const order = await repliedLeadIds(query._id.$in, replyWindow.$gte, replyWindow.$lte);
          const seen = new Set(order.map((r) => String(r._id)));
          replyDrillOrder = [...order, ...query._id.$in.filter((id) => !seen.has(String(id)))
            .map((id) => ({ _id: id, last_reply_at: null }))];
        }
    }

    if (unassignedFilter) {
      orConditions.push(unassignedFilter);
    }

    if (orConditions.length > 0) {
      if (orConditions.length === 1) {
        query.$or = orConditions[0];
      } else {
        query.$and = orConditions.map(orArray => ({ $or: orArray }));
      }
      console.log('Combined query with OR conditions:', JSON.stringify(query, null, 2));
    }

    if (messageFilter && (messageFilter === 'unread' || messageFilter === 'read')) {
      const messageQuery = {
        dealer_id: dealerId,
        lead_id: { $exists: true, $ne: null },
        status: { $in: ['received', 'incoming'] }
      };
      const unreadChannel = url.searchParams.get("channel");
      if (['email', 'sms'].includes(unreadChannel)) messageQuery.communication_type = unreadChannel;
      const leadsWithUnread = await Email.distinct('lead_id', { ...UNREAD_REPLY, ...messageQuery });
      let ids = leadsWithUnread;
      if (messageFilter === 'read') {
        const unread = new Set(leadsWithUnread.map(String));
        ids = (await Email.distinct('lead_id', messageQuery)).filter((id) => !unread.has(String(id)));
      }
      if (query._id?.$in) {
        const allowed = new Set(query._id.$in.map(String));
        ids = ids.filter((id) => allowed.has(String(id)));
      }
      query._id = { $in: ids };
    }

    let repliedOrder = replyDrillOrder;
    const messagesSent = url.searchParams.get("messages") === "sent";
    if ((status === 'Contacted' && query.createdAt) || messagesSent) {
      const { $gte: from, $lte: to } = query.createdAt || {};
      delete query.createdAt;
      const candidates = (await Lead.find(query).select('_id').lean()).map((l) => l._id);
      const repliedBy = { sms: 'text', email: 'email' }[url.searchParams.get("replied_by")] || null;
      repliedOrder = await repliedLeadIds(candidates, from, to, { direction: messagesSent ? 'sent' : 'received',
        channel: messagesSent ? url.searchParams.get("channel") : repliedBy });
      const replyAge = messagesSent ? null : url.searchParams.get("reply_age");
      if (replyAge && (replyAge === 'new' || replyAge === 'older' || REPLY_AGE_GROUPS.some(([k]) => k === replyAge))) {
        const created = new Map((await Lead.find({ _id: { $in: repliedOrder.map((r) => r._id) } }).select('createdAt').lean())
          .map((l) => [String(l._id), l.createdAt]));
        repliedOrder = repliedOrder.filter((r) => {
          const at = created.get(String(r._id));
          if (replyAge === 'new' || replyAge === 'older') return replySplitGroup(at, from, to) === replyAge;
          return replyAgeGroup(at, r.first_reply_at, dealerTimezone) === replyAge;
        });
      }
      query._id = { $in: repliedOrder.map((r) => r._id) };
    } else if (status === 'Contacted') {
      const candidates = (await Lead.find(query).select('_id').lean()).map((l) => l._id);
      let contacted = await contactedLeadIds(candidates);
      const repliedBy = { sms: 'text', email: 'email' }[url.searchParams.get("replied_by")] || null;
      if (repliedBy) {
        const by = new Set((await repliedLeadIds(contacted, null, null, { channel: repliedBy })).map((r) => String(r._id)));
        contacted = contacted.filter((id) => by.has(String(id)));
      }
      const replyAge = url.searchParams.get("reply_age");
      if (replyAge && REPLY_AGE_GROUPS.some(([k]) => k === replyAge)) {
        const replies = await repliedLeadIds(contacted, null, null);
        const created = new Map((await Lead.find({ _id: { $in: replies.map((r) => r._id) } }).select('createdAt').lean())
          .map((l) => [String(l._id), l.createdAt]));
        const keep = new Set(replies.filter((r) => replyAgeGroup(created.get(String(r._id)), r.first_reply_at, dealerTimezone) === replyAge)
          .map((r) => String(r._id)));
        contacted = contacted.filter((id) => keep.has(String(id)));
      }
      query._id = { $in: contacted };
    }

    const onlyIds = (url.searchParams.get('lead_ids') || '').split(',').filter((v) => mongoose.isValidObjectId(v));
    if (onlyIds.length) query._id = query._id ? { $in: onlyIds.filter((v) => (query._id.$in || []).map(String).includes(v)) } : { $in: onlyIds };

    if (format === 'ids') {
      const BULK_IDS_MAX = 2000;
      const sort = url.searchParams.get("sort");
      let ordered;
      if (repliedOrder && sort !== 'created_desc' && sort !== 'created_asc') {
        ordered = repliedOrder.slice(0, BULK_IDS_MAX).map((r) => r._id);
      }
      const rows = await Lead.find(ordered ? { ...query, _id: { $in: ordered } } : query)
        .select('_id name assigned_to fe_lead_status department lead_source sub_source contact_type campaign createdAt')
        .populate({ path: 'assigned_to', select: 'name', strictPopulate: false })
        .sort({ createdAt: sort === 'created_asc' ? 1 : -1 })
        .limit(BULK_IDS_MAX + 1)
        .lean();
      if (ordered) {
        const byId = new Map(rows.map((l) => [String(l._id), l]));
        rows.splice(0, rows.length, ...ordered.map((id) => byId.get(String(id))).filter(Boolean));
      }
      const total = ordered ? repliedOrder.length : await Lead.countDocuments(query);
      return Response.json({
        total,
        capped: total > BULK_IDS_MAX,
        leads: rows.slice(0, BULK_IDS_MAX).map((l) => ({ _id: String(l._id), name: l.name || null,
          owner: l.assigned_to?.name || null, status: l.fe_lead_status || null, department: l.department || null,
          lead_source: l.lead_source || null, campaign: l.campaign || null })),
      });
    }

    if (format === 'csv') {
      const leads = await Lead.find(query)
        .select("name first_name middle_name last_name email phone source lead_source sub_source contact_type campaign fe_lead_status vin booking booking_status createdAt")
        .lean();

      const csvData = leads.map(lead => {
        let bookingDate = 'N/A';
        if (lead.booking?.booking_date) {
          const date = new Date(lead.booking.booking_date);
          bookingDate = date.toLocaleDateString('en-US', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
          });
        }

        let appointmentTime = 'N/A';
        if (lead.booking?.booking_time) {
          appointmentTime = lead.booking.booking_time;
        } else if (lead.booking?.booking_at) {
          const bookingAt = new Date(lead.booking.booking_at);
          appointmentTime = bookingAt.toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: true
          });
        }

        const hasAppointment = lead.booking_status === true || lead.booking?.booking_date ? 'Yes' : 'No';

        const parts = namePartsOf(lead);
        return {
          Name: lead.name || 'N/A',
          'First Name': parts.first_name || '',
          'Middle Name': parts.middle_name || '',
          'Last Name': parts.last_name || '',
          Email: lead.email || 'N/A',
          Phone: lead.phone || 'N/A',
          VIN: lead.vin || 'N/A',
          'Source Type': lead.source || 'N/A',
          'Lead Source': lead.lead_source || 'N/A',
          'Lead Type': contactTypeLabel(lead),
          'Sub-source': lead.sub_source || '',
          Campaign: lead.campaign || '',
          Status: lead.fe_lead_status || 'N/A',
          'Booking Date': bookingDate,
          'Appointment Time': appointmentTime,
          'Has Appointment': hasAppointment,
          'Created At': lead.createdAt ? new Date(lead.createdAt).toLocaleString() : 'N/A'
        };
      });

      const csvHeaders = Object.keys(csvData[0] || {}).join(',');
      const csvRows = csvData.map(row =>
        Object.values(row).map(field =>
          `"${String(field).replace(/"/g, '""')}"`
        ).join(',')
      ).join('\n');

      const csvContent = [csvHeaders, csvRows].join('\n');

      return new Response(csvContent, {
        headers: {
          'Content-Type': 'text/csv',
          'Content-Disposition': 'attachment; filename=leads_export.csv'
        },
        status: 200
      });
    } else {
      const page = parseInt(url.searchParams.get("page")) || 1;
      const limit = parseInt(url.searchParams.get("limit")) || 10;

      const totalLeads = await Lead.countDocuments(query);
      const sort = url.searchParams.get("sort");
      if (repliedOrder && (sort === 'created_desc' || sort === 'created_asc')) {
        const created = new Map((await Lead.find({ _id: { $in: repliedOrder.map((r) => r._id) } }).select('createdAt')
          .lean()).map((l) => [String(l._id), new Date(l.createdAt || 0).getTime()]));
        const sign = sort === 'created_asc' ? 1 : -1;
        repliedOrder.sort((a, b) => sign * ((created.get(String(a._id)) || 0) - (created.get(String(b._id)) || 0)));
      }
      let leads;
      if (repliedOrder) {
        const lastReply = new Map(repliedOrder.map((r) => [String(r._id), r.last_reply_at]));
        const pageIds = repliedOrder.slice((page - 1) * limit, page * limit).map((r) => r._id);
        const rows = await Lead.find({ ...query, _id: { $in: pageIds } })
          .populate({ path: 'assigned_to', select: 'name email', strictPopulate: false }).lean();
        const byId = new Map(rows.map((l) => [String(l._id), l]));
        leads = pageIds.map((id) => byId.get(String(id))).filter(Boolean)
          .map((l) => ({ ...l, [messagesSent ? 'last_sent_at' : 'last_reply_at']: lastReply.get(String(l._id)) || null }));
      } else {
        leads = await Lead.find(query)
          .populate({ path: 'assigned_to', select: 'name email', strictPopulate: false })
          .sort({ createdAt: sort === 'created_asc' ? 1 : -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean();
      }
      await attachAiStages(leads);
      if (url.searchParams.get("preview") === "1") await attachInboxPreview(leads).catch(() => null);
      if ((await loadSettingsEditor(req)).superAdmin) await attachAiAdminLabels(leads);
      if (bookingStatus) {
        const details = await bookingDetailsForLeads(leads.map((l) => l._id));
        for (const lead of leads) Object.assign(lead, details.get(String(lead._id)) || {});
      }

      return new Response(JSON.stringify({
        data: leads,
        ...(drill ? { drill: drill.meta } : {}),
        pagination: {
          currentPage: page,
          totalPages: Math.ceil(totalLeads / limit),
          totalItems: totalLeads,
          itemsPerPage: limit,
          hasNextPage: page < Math.ceil(totalLeads / limit),
          hasPreviousPage: page > 1
        }
      }), { status: 200 });
    }
  } catch (error) {
    return new Response(JSON.stringify({ message: error.message }), { status: 500 });
  }
}

async function drillFilter({ req, url, currentUser, dealerId, startDate, endDate }) {
  const cohort = url.searchParams.get("reply_cohort");
  const appt = url.searchParams.get("appt_attribution");
  const wantCohort = cohort && Object.hasOwn(REPLY_COHORTS, cohort);
  const wantAppt = appt && Object.hasOwn(APPT_ATTRIBUTION, appt);
  const reportDef = getKpi(url.searchParams.get("report_kpi") || "");
  const wantReport = isLeadLinked(reportDef);
  if (!dealerId || (!wantCohort && !wantAppt && !wantReport)) return null;
  const seeCohort = wantCohort && await callerSeesFeature(req, currentUser, dealerId, "reply_cohorts");
  const seeAppt = wantAppt && await callerSeesFeature(req, currentUser, dealerId, "appointment_attribution");
  const seeReport = wantReport && (await callerSeesFeature(req, currentUser, dealerId, "reports_page")
    || (CARD_KPIS.has(reportDef.id) && await callerSeesFeature(req, currentUser, dealerId, "desk_log")));
  if (!seeCohort && !seeAppt && !seeReport) return null;
  if (seeReport && !seeCohort && !seeAppt) return reportDrill({ url, dealerId, def: reportDef, startDate, endDate });

  const tz = await getDealerTimezone(dealerId);
  const range = localRange(startDate, endDate, tz);
  const meta = { range: range.error ? null : range, filters: [] };
  if (range.error) {
    meta.filters.push({ param: seeCohort ? "reply_cohort" : "appt_attribution",
      label: seeCohort ? REPLY_COHORTS[cohort].label : APPT_ATTRIBUTION[appt], note: `Pick a date range (${range.error})` });
    return { lead_ids: [], meta };
  }
  let ids = null;
  const intersect = (next) => { ids = ids ? next.filter((id) => ids.includes(id)) : next; };
  if (seeCohort) {
    const report = await replyCohorts({ dealerId: String(dealerId), from: range.from, to: range.to, tz });
    const got = replyCohortLeads(report, cohort);
    intersect(got.lead_ids);
    meta.filters.push({ param: "reply_cohort", value: cohort, label: REPLY_COHORTS[cohort].label,
      card_count: got.card_count, lead_count: got.lead_ids.length, not_listed: got.needs_review,
      note: replyDrillNote(got) });
  }
  if (seeAppt) {
    const report = await attributeAppointments({ dealerId: String(dealerId), from: range.from, to: range.to,
      basis: "created", tz });
    const got = apptAttributionLeads(report, appt);
    const oids = got.lead_ids.filter((id) => mongoose.isValidObjectId(id));
    const found = new Set((oids.length ? await Lead.find({ _id: { $in: oids }, dealer_id: dealerId }).select("_id").lean()
      : []).map((l) => String(l._id)));
    const missing = report.rows.filter((r) => r.category === appt && !found.has(String(r.lead_id))).length;
    intersect([...found]);
    meta.filters.push({ param: "appt_attribution", value: appt, label: APPT_ATTRIBUTION[appt],
      card_count: got.card_count, lead_count: found.size, not_listed: missing,
      note: apptDrillNote({ card_count: got.card_count, listed: found.size, missing }) });
  }
  return { lead_ids: ids, meta };
}

async function reportDrill({ url, dealerId, def, startDate, endDate }) {
  const p = url.searchParams;
  const tz = await getDealerTimezone(dealerId);
  const input = new URLSearchParams(p.get("report_filters") || "");
  for (const k of ["from", "to", "basis", "dealer_id"]) input.delete(k);
  if (startDate) input.set("from", startDate);
  if (endDate) input.set("to", endDate);
  const parsed = parseFilterSpec(input, { report: REPORTS.KPI_REPORTS, tz });
  const part = p.get("report_part") === "denominator" && def.kind === "rate" ? "denominator" : "numerator";
  const by = p.get("report_by") && (def.breakdowns || []).includes(p.get("report_by")) ? p.get("report_by") : null;
  const group = by ? (p.get("report_group") ?? "") : null;
  const label = `Report: ${def.label}${part === "denominator" ? ` (out of: ${def.denominatorLabel || "all"})` : ""}`
    + `${by ? ` · ${group}` : ""}`;
  if (!parsed.ok) {
    return { lead_ids: [], meta: { range: null, filters: [{ param: "report_kpi", value: def.id, label,
      note: `Pick a date range (${parsed.errors.join("; ")})` }] } };
  }
  const { spec } = parsed;
  const ev = await evaluateKpi(def.id, { dealerId: String(dealerId), from: spec.from, to: spec.to, tz, spec });
  let rows = part === "denominator" ? ev.denominatorRows || [] : ev.rows;
  if (by) rows = rows.filter((r) => String(r._g?.[by] ?? "Unknown") === group);
  const got = reportKpiLeads(rows);
  const oids = got.lead_ids.filter((id) => mongoose.isValidObjectId(id));
  const found = new Set((oids.length ? await Lead.find({ _id: { $in: oids }, dealer_id: dealerId }).select("_id").lean()
    : []).map((l) => String(l._id)));
  const missing = rows.filter((r) => {
    const own = r.lead_id ? [String(r.lead_id)] : String(r.lead_ids || "").split(/\s+/).filter(Boolean);
    return !own.some((id) => found.has(id));
  }).length;
  const note = reportDrillNote({ grain: def.grain, card_count: got.card_count, listed: found.size, missing });
  return { lead_ids: [...found], meta: { range: { from: spec.from, to: spec.to }, filters: [{ param: "report_kpi",
    value: def.id, label, where: "report", card_count: got.card_count, lead_count: found.size, not_listed: missing,
    note }] } };
}

export async function POST(req) {
    try {
      let data = await req.json();
      await dbConnect();

      if (!data.dealer_id) {
        throw new Error('Dealer ID is required');
      }
      if (!data.name) {
        throw new Error('Name is required');
      }
      if (!data.email && !data.phone) {
        throw new Error('Either email or phone is required');
      }

      const dealer = await User.findById(data.dealer_id);
      if (!dealer) {
        throw new Error('Dealer not found');
      }
      const dealerGuard = await requireDealerAccess(req, String(dealer._id));
      if (dealerGuard.response) return dealerGuard.response;
      let currentUser = null;
      let userPermissions = [];
      try {
        const authHeader = req.headers.get("Authorization");
        if (authHeader && authHeader.startsWith("Bearer ")) {
          const token = authHeader.split(" ")[1];
          const decoded = jwt.verify(token, process.env.JWT_SECRET);
          currentUser = await User.findById(decoded.userId).populate({
            path: "role",
            populate: { path: "permissions" }
          });
          if (currentUser) {
            userPermissions = currentUser?.role?.permissions?.map(p => p.permission_name) || [];
          }else{
            return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
          }

        }else{
          return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
        }
      } catch (err) {
        console.warn("Token verification failed in leads API:", err.message);
      }
      const dealerEmailAccount = await EmailAccount.findOne({ dealer_id: dealer._id });

      let subscriptionValid = false;
      if (dealer.vendor_id) {
        const agency = await User.findById(dealer.vendor_id);

        subscriptionValid = Boolean(agency && isPackageExpiryValid(agency.package_expiry));
      } else {
        subscriptionValid = isPackageExpiryValid(dealer.package_expiry);
      }

      if (!subscriptionValid) {
        await sendSubscriptionExpiryNotification({
          account: dealer.vendor_id ? await User.findById(dealer.vendor_id) : dealer,
          dealer: dealer.vendor_id ? dealer : null
        });
        return new Response(JSON.stringify({
          message: 'Subscription expired or invalid',
          error: 'Payment Required'
        }), {
          status: 402,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const choice = String(data.customer_choice || '').trim();
      if (choice && choice !== 'new') {
        if (!mongoose.isValidObjectId(choice) || !(await Customer.exists({ _id: choice, dealer_id: String(dealer._id) }))) {
          return NextResponse.json({ error: 'That customer was not found' }, { status: 400 });
        }
      }
      if (!choice) {
        const found = await contactMatches(String(dealer._id), { phone: data.phone, email: data.email });
        if (found.matches.length) return NextResponse.json({ error: 'possible_match', ...found }, { status: 409 });
      }

      if (data.phone && data.phone.length >= 10) {
        data.followup_preference = 'sms';
      } else if (!data.followup_preference) {
        data.followup_preference = 'email';
      }

      const sender = data.followup_preference === 'sms'
      ? dealer.dealer_account_information?.sms_conversion_phone
      : dealerEmailAccount?.email_address;
      const recipient = data.followup_preference === 'sms' ? data.phone : data.email;

      const leadData = {
        name: data.name,
        email: data.email || null,
        phone: data.phone ? formatPhoneForTwilio(data.phone) : null,
        followup_preference: data.followup_preference || 'email',
        vehicle_make: data.vehicle_make,
        vehicle_model: data.vehicle_model,
        vehicle_year: data.vehicle_year,
        vin: data.vin,
        comments: data.comments,
        dealer_id: data.dealer_id,
        source: data.source || data.followup_preference || 'email',
        contact_type: validContactType(data.contact_type),
        ...(String(data.lead_source || '').trim() ? { lead_source: String(data.lead_source).trim().slice(0, 60) } : {}),
        added_manually: true,
        ...(data.suppress_ai === true ? { ai_hold_until: nextOpening(dealer), ai_hold_kind: 'new',
          ai_hold_by_name: currentUser?.name || currentUser?.email || null } : {}),
      };

      const jobData = {

        currentSMS:{
          contact_type: validContactType(data.contact_type),
          message_id: null,
          parent_conversation: null,
          sender,
          recipient,
          subject:null,
          name: data.name,
          email: data.email,
          phone: data.phone ? formatPhoneForTwilio(data.phone) : null,
          date: new Date(),
          mail_content:data.comments,
          vehicle_make: data.vehicle_make,
          vehicle_model: data.vehicle_model,
          vehicle_year: data.vehicle_year,
          vin: data.vin,
          followup_preference: data.followup_preference || '',
          dealer_id: data.dealer_id,
          communication_type: data.followup_preference || '',
        }

      };

      const redis = new Redis({
        host: process.env.REDIS_HOST || 'localhost',
        port: process.env.REDIS_PORT || 6379,
        db: Number(process.env.REDIS_DB || 0),
        password: process.env.REDIS_PASSWORD || undefined,
        maxRetriesPerRequest: null,
      });

      const leadQueue = new Queue('leadProcessingQueue', { connection: redis });

      const contactExtra = Object.fromEntries(['work_phone', 'street', 'city', 'state', 'zip']
        .map((f) => [f, String(data[f] ?? '').replace(/\s+/g, ' ').trim()]).filter(([, v]) => v));

      await leadQueue.add('processLead', {
        leadData,
        ...(Object.keys(contactExtra).length ? { contactExtra, contactBy: currentUser ? { id: String(currentUser._id), name: currentUser.name || null } : null } : {}),
        action: 'create',
        dealer: dealer,
        jobData,
        customerChoice: choice || null
      }, {
        attempts: 1,
        backoff: {
          type: 'exponential',
          delay: 5000
        }
      });

      return new Response(JSON.stringify({
        message: 'Lead processing started',
        status: 'queued'
      }), {
        status: 202,
        headers: { 'Content-Type': 'application/json' },
      });

    } catch (error) {
      console.error('Error processing lead:', error);
      return new Response(JSON.stringify({
        message: 'Internal Server Error',
        error: error.message
      }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
}

export async function DELETE(req) {
    const signedIn = await requireUser(req);
    if (signedIn.response) return signedIn.response;
    try {
        await dbConnect();
        const { id } = await req.json();
        if (!mongoose.isValidObjectId(id)) return NextResponse.json({ error: "Invalid lead id" }, { status: 400 });
        const lead = await Lead.findById(id).select("dealer_id").lean();
        if (!lead) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
        const guard = await requireDealerAccess(req, String(lead.dealer_id));
        if (guard.response) return guard.response;
        await Lead.findByIdAndDelete(id);
        return NextResponse.json({ message: "Lead deleted successfully" }, { status: 200 });
    } catch (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}

function formatPhoneForTwilio(phone) {
  if (!phone || !phone.toString().trim()) {
    return null;
  }

  const cleaned = phone.replace(/\D/g, '');

  if (!cleaned || cleaned.length === 0) {
    return null;
  }

  if (cleaned.length > 10 && cleaned.startsWith('1')) {
    return `+${cleaned}`;
  } else if (cleaned.length > 10 && !cleaned.startsWith('1')) {
    return `+${cleaned}`;
  } else if (cleaned.length === 10) {
    return `+1${cleaned}`;
  } else {
    throw new Error('Invalid phone number format');
  }
}
