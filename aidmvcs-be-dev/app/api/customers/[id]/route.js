import { NextResponse } from "next/server";
import { syncLeadsFromCustomer } from "@lib/customerSync";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import dbConnect from "@lib/mongodb";
import Customer from "@models/Customer";
import Lead from "@models/Lead";
import User from "@models/User";
import { isAuthorizedForDealer } from "@lib/customerListing";
import { logActivity } from "@lib/activityLog";
import { NAME_PART_FIELDS, cleanPart, joinName, splitFullName } from "@lib/personName";
import { CO_BUYER_FIELDS, CO_BUYER_LABELS, coBuyerProblem } from "@lib/coBuyer";

function jsonError(message, status) {
  return NextResponse.json({ message }, { status });
}

async function loadAuthenticatedUser(req) {
  const authHeader = req.headers.get("authorization");
  if (!authHeader || !/^Bearer\s+\S+$/.test(authHeader)) return null;

  const token = authHeader.replace(/^Bearer\s+/, "");
  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return null;
  }
  if (!decoded?.userId || !mongoose.isValidObjectId(decoded.userId)) return null;

  return User.findById(decoded.userId).select("_id name type parent_id vendor_id");
}

export async function GET(req, { params }) {
  try {
    await dbConnect();
    const currentUser = await loadAuthenticatedUser(req);
    if (!currentUser) return jsonError("Unauthorized", 401);

    const { id } = await params;
    if (!mongoose.isValidObjectId(id)) return jsonError("Invalid customer id", 400);

    const url = new URL(req.url);
    const dealerId = url.searchParams.get("dealer_id")?.trim();
    if (!dealerId) return jsonError("dealer_id is required", 400);

    if (!(await isAuthorizedForDealer(currentUser, dealerId))) {
      return jsonError("Forbidden", 403);
    }

    const customer = await Customer.findOne({ _id: id, dealer_id: dealerId }).lean();
    if (!customer) return jsonError("Customer not found", 404);

    const leadCount = await Lead.countDocuments({ customer_id: customer._id });

    return NextResponse.json({ data: { ...customer, lead_count: leadCount } });
  } catch (error) {
    console.error("Customer detail fetch failed:", error);
    return jsonError("Internal server error", 500);
  }
}

export async function PUT(req, { params }) {
  try {
    await dbConnect();
    const currentUser = await loadAuthenticatedUser(req);
    if (!currentUser) return jsonError("Unauthorized", 401);

    const { id } = await params;
    if (!mongoose.isValidObjectId(id)) return jsonError("Invalid customer id", 400);

    const body = await req.json();
    const dealerId = body.dealer_id?.toString().trim();
    if (!dealerId) return jsonError("dealer_id is required", 400);

    if (!(await isAuthorizedForDealer(currentUser, dealerId))) {
      return jsonError("Forbidden", 403);
    }

    const existingCustomer = await Customer.findOne({ _id: id, dealer_id: dealerId })
      .select("assigned_to name first_name middle_name last_name suffix name_parts_from followup_preference preferred_communication_mode user_language details tier")
      .lean();
    if (!existingCustomer) return jsonError("Customer not found", 404);

    const updates = {};
    const unsets = {};
    if (NAME_PART_FIELDS.some((f) => body[f] !== undefined)) {
      const parts = Object.fromEntries(NAME_PART_FIELDS.map((f) => [f, cleanPart(body[f] ?? existingCustomer[f])]));
      if (!parts.first_name && !parts.last_name) return jsonError("The customer needs a first or last name", 400);
      for (const f of NAME_PART_FIELDS) { if (parts[f]) updates[f] = parts[f]; else unsets[f] = ""; }
      updates.name_parts_from = "staff";
      updates.name = joinName(parts).slice(0, 120);
    } else if (body.name !== undefined) {
      updates.name = body.name?.toString().replace(/\s+/g, " ").trim().slice(0, 120) || "";
      if (!updates.name) return jsonError("The customer needs a name", 400);
      const parts = splitFullName(updates.name);
      for (const f of NAME_PART_FIELDS) { if (parts[f]) updates[f] = parts[f]; else unsets[f] = ""; }
      updates.name_parts_from = "guess";
    }
    if (body.followup_preference !== undefined) updates.followup_preference = body.followup_preference;
    if (body.user_language !== undefined) updates.user_language = body.user_language;
    if (body.tier !== undefined) {
      const tier = String(body.tier || "").toLowerCase();
      if (tier && !["platinum", "gold", "silver", "bronze"].includes(tier)) return jsonError("tier must be platinum, gold, silver or bronze", 400);
      if (tier) updates.tier = tier; else unsets.tier = "";
    }
    if (body.preferred_communication_mode !== undefined) {
      updates.preferred_communication_mode = body.preferred_communication_mode;
      updates.preferred_communication_mode_selected = true;
    }

    const DETAIL_FIELDS = { title: 20, nickname: 60, gender: 20, marital_status: 20, birthday: 10, anniversary: 10,
      spouse_name: 120, note: 1000, dl_number: 30, dl_state: 20, ...Object.fromEntries(CO_BUYER_FIELDS.map(([k, , max]) => [k, max])) };
    const detailChanges = [];
    if (body.details && typeof body.details === "object") {
      for (const [f, raw] of Object.entries(body.details)) {
        if (!DETAIL_FIELDS[f]) return jsonError(`${f} cannot be changed here`, 400);
        const v = String(raw ?? "").replace(f === "note" ? /[ \t]+/g : /\s+/g, " ").trim().slice(0, DETAIL_FIELDS[f]);
        if (["birthday", "anniversary"].includes(f) && v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return jsonError(`The ${f} is not a date`, 422);
        if (v) updates[`details.${f}`] = v; else unsets[`details.${f}`] = "";
        detailChanges.push({ f, from: existingCustomer.details?.[f] ?? null, to: v || null });
      }
      const problem = coBuyerProblem(Object.fromEntries(detailChanges.map((c) => [c.f, c.to])));
      if (problem) return jsonError(problem, 422);
    }

    let assignedTo;
    let assigneeUser = null;
    const isAssigning = body.assigned_to !== undefined;
    if (isAssigning) {
      assignedTo = body.assigned_to?.toString().trim() || null;
      if (assignedTo) {
        if (!mongoose.isValidObjectId(assignedTo)) {
          return jsonError("assigned_to is invalid", 400);
        }
        assigneeUser = await User.findOne({ _id: assignedTo, parent_id: dealerId, type: "dealer" })
          .select("_id name");
        if (!assigneeUser) {
          return jsonError("assigned_to must be a staff member of this dealer", 400);
        }
      }
      updates.assigned_to = assignedTo;
    }

    const customer = await Customer.findOneAndUpdate(
      { _id: id, dealer_id: dealerId },
      { ...(Object.keys(updates).length ? { $set: updates } : {}), ...(Object.keys(unsets).length ? { $unset: unsets } : {}) },
      { new: true }
    ).lean();
    if (!customer) return jsonError("Customer not found", 404);

    const fieldNames = { name: "name", followup_preference: "follow-up preference",
      preferred_communication_mode: "preferred contact", user_language: "language", tier: "tier" };
    for (const [f, label] of Object.entries(fieldNames)) {
      if (f === "tier" && body.tier !== undefined && !updates.tier && existingCustomer.tier) {
        await logActivity({ dealer_id: dealerId, customer_id: id, actor_type: "staff", actor_id: currentUser._id,
          actor_name: currentUser.name || null, action: "customer_edited", from: existingCustomer.tier, to: null, detail: label });
        continue;
      }
      if (updates[f] === undefined || String(existingCustomer[f] ?? "") === String(updates[f] ?? "")) continue;
      await logActivity({ dealer_id: dealerId, customer_id: id, actor_type: "staff", actor_id: currentUser._id,
        actor_name: currentUser.name || null, action: "customer_edited", from: existingCustomer[f] ?? null,
        to: updates[f] ?? null, detail: label });
    }
    if (updates.name_parts_from === "staff" && updates.name === (existingCustomer.name || "")) {
      const show = (c) => [c.first_name, c.middle_name, c.last_name, c.suffix].map((v) => v || "-").join(" / ");
      const before = show(existingCustomer);
      const after = show(updates);
      if (before !== after) {
        await logActivity({ dealer_id: dealerId, customer_id: id, actor_type: "staff", actor_id: currentUser._id,
          actor_name: currentUser.name || null, action: "customer_edited", from: before, to: after,
          detail: "name (first / middle / last / suffix)" });
      }
    }
    const DETAIL_LABELS = { title: "title", nickname: "nickname", gender: "gender", marital_status: "marital status",
      birthday: "birthday", anniversary: "anniversary", spouse_name: "spouse", note: "customer note", ...CO_BUYER_LABELS };
    for (const c of detailChanges) {
      if (String(c.from ?? "") === String(c.to ?? "")) continue;
      await logActivity({ dealer_id: dealerId, customer_id: id, actor_type: "staff", actor_id: currentUser._id,
        actor_name: currentUser.name || null, action: "customer_edited", from: c.f === "note" ? null : c.from,
        to: c.f === "note" ? (c.to ? "a new note" : null) : c.to, detail: DETAIL_LABELS[c.f] });
    }
    if (updates.name && updates.name !== (existingCustomer.name || "")) {
      const oldName = (existingCustomer.name || "").trim();
      const sameName = oldName ? new RegExp(`^\\s*${oldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i") : null;
      await Lead.updateMany({ customer_id: id, dealer_id: dealerId,
        $or: [{ name: { $in: [null, ""] } }, { name: { $exists: false } }, ...(sameName ? [{ name: sameName }] : [])] },
      { $set: { name: updates.name, updatedAt: new Date(), first_name: updates.first_name || null,
        middle_name: updates.middle_name || null, last_name: updates.last_name || null } });
    }

    const previousAssignedTo = existingCustomer.assigned_to ? String(existingCustomer.assigned_to) : null;
    const hasAssignmentChanged = isAssigning && previousAssignedTo !== (assignedTo || null);

    if (hasAssignmentChanged) {
      const logContext = {
        event: "customer_assignment",
        dealer_id: dealerId,
        customer_id: id,
        previous_assigned_to: previousAssignedTo,
        new_assigned_to: assignedTo,
        assigned_by: String(currentUser._id),
      };

      try {
        const leadResult = await Lead.updateMany(
          { customer_id: id, dealer_id: dealerId },
          { $set: { assigned_to: assignedTo } }
        );

        await Customer.updateOne(
          { _id: id },
          {
            $push: {
              assignment_history: {
                assigned_to: assignedTo,
                assigned_to_name: assigneeUser?.name || null,
                assigned_by: currentUser._id,
                assigned_by_name: currentUser.name || null,
                assigned_at: new Date(),
              },
            },
          }
        );

        console.info(JSON.stringify({ ...logContext, leads_updated: leadResult.modifiedCount, outcome: "success" }));
      } catch (cascadeError) {
        await Customer.updateOne({ _id: id, dealer_id: dealerId }, { $set: { assigned_to: previousAssignedTo } });
        console.error(JSON.stringify({ ...logContext, outcome: "failed", error: cascadeError.message }));
        return jsonError("Failed to reassign this customer's leads; the assignment was rolled back", 500);
      }
    }

    await syncLeadsFromCustomer(id);
    return NextResponse.json({ data: customer });
  } catch (error) {
    console.error("Customer update failed:", error);
    return jsonError("Internal server error", 500);
  }
}
