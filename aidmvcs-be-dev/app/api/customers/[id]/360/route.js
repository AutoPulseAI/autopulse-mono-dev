import { NextResponse } from "next/server";
import { withoutCoveredCrmSales } from '@lib/crmSale';
import mongoose from "mongoose";
import dbConnect from "@lib/mongodb";
import Customer from "@models/Customer";
import Lead from "@models/Lead";
import Deal from "@models/Deal";
import RepairOrder from "@models/RepairOrder";
import ServiceAppointment from "@models/ServiceAppointment";
import Vehicle from "@models/Vehicle";
import TradeIn from "@models/TradeIn";
import ActivityLog from "@models/ActivityLog";
import { buildActivity } from "./activity";
import { customerFamily, survivorOf } from "@lib/customerFamily";
import { isAuthorizedForDealer } from "@lib/customerListing";
import { resolveRequestAuthorization } from "@lib/apiAuth";
import {
  getDealDate,
  getDealPrice,
  getDealSalesperson,
  getRepairOrderDate,
  getRepairOrderTotals,
  getAppointmentDate,
  dedupeServiceTimeline,
  deriveVehicleOwners,
  buildOverviewFeed,
  buildValueSnapshot,
  getOriginBadge,
} from "./assemble.js";
import { dmsProfile } from "@lib/dmsProfile";
import { openTasks } from "@lib/customerTasks";
import Booking from "@models/Booking";
import User from "@models/User";
import { applyOwnership, overridesByVin } from "@lib/ownership";
import { vehicleFacts } from "@lib/vehicleFacts";

// Caps how many of this customer's own records feed the Overview feed / value
// snapshot. Not full history pagination (there is none on this endpoint,
// per spec §5) - just a sane ceiling for a single dealer-customer relationship.
const RECORD_LIMIT = 500;

function jsonError(message, status) {
  return NextResponse.json({ message }, { status });
}

function uniqueVins(...recordLists) {
  const vins = recordLists.flatMap((records) => records.map((record) => record.vin));
  return [...new Set(vins.filter(Boolean))];
}

// Current owner of each referenced VIN is resolved dealer-wide (not scoped to
// this customer), so a VIN that has changed hands or was only ever serviced
// here (never sold here) still resolves correctly. See assemble.js
// deriveVehicleOwners for why this can't be limited to this customer's deals.
async function loadVehicleOwnership(dealerId, vins) {
  if (!vins.length) return new Map();
  const [deals, repairOrders, appointments] = await Promise.all([
    Deal.find({ dealer_id: dealerId, vin: { $in: vins }, is_deleted: { $ne: true } })
      .select({ vin: 1, customer_id: 1, "Contract Date": 1 })
      .lean(),
    RepairOrder.find({ dealer_id: dealerId, vin: { $in: vins } })
      .select({ vin: 1, customer_id: 1, "Open Date": 1, "Close Date": 1 })
      .lean(),
    ServiceAppointment.find({ dealer_id: dealerId, vin: { $in: vins } })
      .select({ vin: 1, customer_id: 1, "Appointment Date": 1, "Appointment Time": 1 })
      .lean(),
  ]);
  return deriveVehicleOwners({ deals, repairOrders, appointments });
}

function hydrateVehicle(vin, vehicleDoc, fallbackSource) {
  return {
    vin,
    year: vehicleDoc?.year ?? fallbackSource?.["Year"] ?? null,
    make: vehicleDoc?.make ?? fallbackSource?.["Make"] ?? null,
    model: vehicleDoc?.model ?? fallbackSource?.["Model"] ?? null,
    // No inventory record exists for every VIN a customer's history touches
    // (e.g. a trade-in or a vehicle bought elsewhere and only serviced here) -
    // vehicle_id is null in that case rather than treated as an error.
    vehicle_id: vehicleDoc?._id ?? null,
  };
}

export async function GET(req, { params }) {
  try {
    await dbConnect();
    const auth = await resolveRequestAuthorization(req);
    if (!auth) return jsonError("Unauthorized", 401);

    const { id } = await params;
    if (!mongoose.isValidObjectId(id)) return jsonError("Invalid customer id", 400);

    const url = new URL(req.url);
    const dealerId = url.searchParams.get("dealer_id")?.trim();
    if (!dealerId) return jsonError("dealer_id is required", 400);

    // A trusted internal service (see ../../../../agentic-upsell/INTEGRATION.md) is
    // authorized by possession of the shared secret, not by a human user's dealer
    // relationship - it has no `currentUser` to check isAuthorizedForDealer against,
    // and the dealer_id it presents was already verified against a real dealer
    // session one hop earlier, in POST /api/upsell/recommend.
    if (auth.mode === "user" && !(await isAuthorizedForDealer(auth.currentUser, dealerId))) {
      return jsonError("Forbidden", 403);
    }

    const requested = await Customer.findOne({ _id: id, dealer_id: dealerId }).select("_id merged_into").lean();
    if (!requested) return jsonError("Customer not found", 404);
    // A merged customer opens as the customer it was merged into (G-008); its records are part of that one.
    const keptId = requested.merged_into ? await survivorOf(requested._id, dealerId) : String(requested._id);
    const customer = await Customer.findOne({ _id: keptId, dealer_id: dealerId }).lean();
    if (!customer) return jsonError("Customer not found", 404);
    const family = await customerFamily(customer._id, dealerId);
    const inFamily = { $in: family };

    const [leads, deals, repairOrdersRaw, appointmentsRaw, tradeIns] = await Promise.all([
      Lead.find({ customer_id: inFamily, dealer_id: dealerId, merged_into: { $in: [null] } })
        .sort({ createdAt: -1 })
        .limit(RECORD_LIMIT)
        .lean(),
      Deal.find({ dealer_id: dealerId, customer_id: inFamily, is_deleted: { $ne: true } }).limit(RECORD_LIMIT).lean().then(withoutCoveredCrmSales),
      RepairOrder.find({ dealer_id: dealerId, customer_id: inFamily }).limit(RECORD_LIMIT).lean(),
      ServiceAppointment.find({ dealer_id: dealerId, customer_id: inFamily }).limit(RECORD_LIMIT).lean(),
      // Trade-ins the customer has brought to this dealer (manual or from ADF
      // leads). Added for the AI service's slot pre-fill (agentic-upsell
      // MASTER_PLAN_1 Stage 6); newest first, like leads.
      TradeIn.find({ dealer_id: dealerId, customer_id: inFamily })
        .sort({ createdAt: -1 })
        .limit(RECORD_LIMIT)
        .lean(),
    ]);

    const { repairOrders, appointments } = dedupeServiceTimeline(repairOrdersRaw, appointmentsRaw);

    const vins = uniqueVins(deals, repairOrdersRaw, appointmentsRaw);
    const [vehicleDocs, ownerByVin] = await Promise.all([
      vins.length ? Vehicle.find({ dealerId, vin: { $in: vins } }).lean() : [],
      loadVehicleOwnership(dealerId, vins),
    ]);
    const vehicleDocByVin = new Map(vehicleDocs.map((doc) => [doc.vin, doc]));
    // Prefer a fallback record with real Year/Make/Model when no inventory
    // Vehicle document exists for this VIN.
    const fallbackByVin = new Map(
      [...deals, ...repairOrdersRaw, ...appointmentsRaw]
        .filter((record) => record.vin && (record["Year"] || record["Make"] || record["Model"]))
        .map((record) => [record.vin, record])
    );
    // SOW G-085: the customer's own "no longer owns" (or a staff mark) is kept over older DMS records.
    const familyDocs = await Customer.find({ _id: { $in: family }, dealer_id: dealerId }).select("ownership_overrides").lean();
    const marks = overridesByVin(familyDocs);
    const vehicles = vins.map((vin) => applyOwnership({
      ...hydrateVehicle(vin, vehicleDocByVin.get(vin), fallbackByVin.get(vin)),
      current_owner_customer_id: ownerByVin.get(vin)?.customer_id ?? null,
      is_current_owner: family.some((f) => String(f) === String(ownerByVin.get(vin)?.customer_id ?? "")),
      owner_at: ownerByVin.get(vin)?.at ?? null,
    }, marks.get(String(vin).toUpperCase().replace(/[^A-Z0-9]/g, ""))));
    // The vehicle card on the PulseLoop360 profile (Betsy's mock-up, 29 Nov 2026): photo, stock number, last visit, where
    // it came from (a sale here or service only) and when its records last changed. Added fields only; the existing
    // ones (which the AI service also reads) are unchanged.
    for (const v of vehicles) {
      const facts = vehicleFacts(vehicleDocByVin.get(v.vin) || {});
      const sold = deals.filter((d) => d.vin === v.vin);
      const ros = repairOrdersRaw.filter((r) => r.vin === v.vin);
      const appts = appointmentsRaw.filter((a) => a.vin === v.vin);
      const time = (d) => (d ? new Date(d).getTime() || 0 : 0);
      const lastVisit = Math.max(0, ...ros.map((r) => time(getRepairOrderDate(r))));
      const lastRecord = Math.max(lastVisit, ...sold.map((d) => time(getDealDate(d))), ...appts.map((a) => time(getAppointmentDate(a))));
      v.photo = facts.photos?.[0] || null;
      v.stock = facts.facts.find((f) => f.key === "stock")?.value || sold.map((d) => d["Stock Number"] || d["Stock #"] || d.StockNumber).find(Boolean) || null;
      v.source = sold.length ? "Sales" : ros.length || appts.length ? "Service" : null;
      v.has_sale = sold.length > 0;
      v.has_service = ros.length + appts.length > 0;
      const crm = sold.find((d) => d.source === "crm");
      if (crm) {
        v.sold_here = { at: getDealDate(crm), by: crm["Salesman 1 Name"] || null, price: getDealPrice(crm), price_is_listed: Boolean(crm.price_is_listed) };
        if (String(v.vin).startsWith("NOVIN-")) v.vin_missing = true;
      }
      v.last_visit_at = lastVisit ? new Date(lastVisit) : null;
      v.last_updated_at = lastRecord ? new Date(lastRecord) : null;
    }

    const overviewFeed = buildOverviewFeed({
      leads,
      deals,
      repairOrders,
      appointments,
      assignments: customer.assignment_history,
    });
    const valueSnapshot = buildValueSnapshot({ leads, deals, repairOrders, appointments });
    // Client, 10 Oct 2026: every staff and AI action on the timeline. Kept apart from `overview`, which the AI
    // service also reads, so its contract doesn't change; the customer page shows both together.
    let activity = [];
    try {
      activity = await buildActivity({ dealerId, customerId: customer._id, customerIds: family, leadIds: leads.map((l) => l._id) }, { ActivityLog });
    } catch (error) {
      console.error("[activity] timeline build failed", { customer_id: String(customer._id), error: error?.message });
    }

    let reassigned = {};
    try {
      const rows = await ActivityLog.aggregate([
        { $match: { lead_id: { $in: leads.map((l) => new mongoose.Types.ObjectId(String(l._id))) }, action: "lead_reassigned" } },
        { $group: { _id: "$lead_id", n: { $sum: 1 } } }]);
      reassigned = Object.fromEntries(rows.map((r) => [String(r._id), r.n]));
    } catch (error) {
      console.error("[customer360] reassignment count failed", { customer_id: String(customer._id), error: error?.message });
    }

    // Sales and service bookings of this customer's leads, for the Appointments tab (SOW D2).
    let bookings = [];
    try {
      const rows = await Booking.find({ lead_id: { $in: leads.map((l) => String(l._id)) } })
        .select("lead_id bookingDate bookingTime booking_status showed appointment_type created_by created_by_name").sort({ bookingDate: -1 }).limit(200).lean();
      const ownerIds = [...new Set(leads.map((l) => l.assigned_to?._id || l.assigned_to).filter(Boolean).map(String))];
      const names = new Map((ownerIds.length ? await User.find({ _id: { $in: ownerIds } }).select("name").lean() : []).map((u) => [String(u._id), u.name]));
      const byLead = new Map(leads.map((l) => [String(l._id), l]));
      bookings = rows.map((b) => {
        const lead = byLead.get(String(b.lead_id)) || {};
        return { _id: String(b._id), lead_id: String(b.lead_id), at: b.bookingDate, time: b.bookingTime, type: b.appointment_type || "sales",
          status: b.showed === true ? "Shown" : b.showed === false ? "No show" : b.booking_status === "cancelled" ? "Cancelled" : b.booking_status === "confirmed" ? "Confirmed" : b.booking_status === "completed" ? "Completed" : "Scheduled",
          set_by: b.created_by === "ai" ? "AI" : b.created_by_name || (b.created_by === "customer" ? "Customer" : "Staff"),
          vehicle: [lead.vehicle_year, lead.vehicle_make, lead.vehicle_model].filter(Boolean).join(" ") || null,
          owner: names.get(String(lead.assigned_to?._id || lead.assigned_to)) || null };
      });
    } catch (error) {
      console.error("[customer360] bookings failed", { customer_id: String(customer._id), error: error?.message });
    }

    return NextResponse.json({
      data: {
        bookings,
        customer: { ...customer, origin_badge: getOriginBadge(customer, { hasLinkedLeads: leads.length > 0 }) },
        value_snapshot: valueSnapshot,
        overview: overviewFeed,
        activity,
        reassigned,
        leads,
        deals: deals.map((deal) => ({
          ...deal,
          computed_date: getDealDate(deal),
          computed_price: getDealPrice(deal),
          computed_salesperson: getDealSalesperson(deal),
        })),
        repair_orders: repairOrders.map((ro) => ({
          ...ro,
          computed_date: getRepairOrderDate(ro),
          computed_totals: getRepairOrderTotals(ro),
        })),
        appointments: appointments.map((appointment) => ({
          ...appointment,
          computed_date: getAppointmentDate(appointment),
        })),
        // Full appointment history for the Appointments tab - unlike
        // `appointments` above, not de-duplicated against converted repair
        // orders, since a converted appointment is still one the customer had.
        all_appointments: appointmentsRaw.map((appointment) => ({
          ...appointment,
          computed_date: getAppointmentDate(appointment),
        })),
        vehicles,
        trade_ins: tradeIns,
        // The DMS sales file's details for the profile (birthday, co-buyer, finance / lease, DMS do-not flags).
        dms: dmsProfile(deals, customer.extra?.dealervault?.customer_numbers || []),
        // What is open now: call tasks, upcoming appointments, the AI's next message (top of the profile).
        open_tasks: await openTasks({ leadIds: leads.map((l) => l._id), dealerId }).catch(() => []),
      },
    });
  } catch (error) {
    console.error("Customer 360 fetch failed:", error);
    return jsonError("Internal server error", 500);
  }
}
