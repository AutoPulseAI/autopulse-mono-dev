import { NextResponse } from "next/server";
import { syncCustomerOwner } from '@lib/customerOwner';
import { syncLeadsFromCustomer } from '@lib/customerSync';
import { clearWrongNumberIfChanged } from '@lib/wrongNumber';
import Lead from "@models/Lead";
import DeskLogEntry from "@models/DeskLogEntry";
import { getServerSession } from "next-auth";
import dbConnect from "@lib/mongodb";
import { authOptions } from "@lib/auth";
import User from "@models/User";
import jwt from 'jsonwebtoken';
import { validContactType } from '@lib/leadContactType';
import mongoose from 'mongoose';
import { requireDealerAccess } from '@lib/apiGuard';
import { syncVisitPeople } from '@lib/deskLog/people';
import { logActivity } from '@lib/activityLog';

export async function GET(request, { params }) {
  try {
    await dbConnect();

    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const lead= await Lead.findOne({
      _id: id,

    }).lean();

    return NextResponse.json(
      { lead },
      { status: 200 }
    );

  } catch (error) {
    console.error("Error fetching lead:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function PUT(request, { params }) {
  let currentUser = null;
  try {
    await dbConnect();
      const authHeader = request.headers.get("Authorization");
      if (authHeader && authHeader.startsWith("Bearer ")) {
        const token = authHeader.split(" ")[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        currentUser = await User.findById(decoded.userId);
        if (currentUser) {
        }else{
          return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
        }
      }else{
        return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
      }
    const { id } = await params;
    const target = mongoose.isValidObjectId(id) ? await Lead.findById(id).select('dealer_id assigned_to bdc_agent salesperson customer_id updatedAt').lean() : null;
    if (!target) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    const access = await requireDealerAccess(request, target.dealer_id);
    if (access.response) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    const body = await request.json();
    console.log('Updating lead:', id, 'with data:', body);
    if (body.if_updated_at && target.updatedAt
      && new Date(body.if_updated_at).getTime() !== new Date(target.updatedAt).getTime()) {
      return NextResponse.json({ error: 'Someone else changed this lead after you opened it. Reload it and make your change again.',
        conflict: true }, { status: 409 });
    }
    const updateData = {};
    if (body.name !== undefined) updateData.name = body.name;
    if (body.email !== undefined) updateData.email = body.email;
    if (body.phone !== undefined) updateData.phone = body.phone;
    if (body.vin !== undefined) updateData.vin = body.vin;
    if (body.contact_type !== undefined) updateData.contact_type = validContactType(body.contact_type);
    if (body.vehicle_make !== undefined) updateData.vehicle_make = body.vehicle_make;
    if (body.vehicle_model !== undefined) updateData.vehicle_model = body.vehicle_model;
    if (body.vehicle_year !== undefined) updateData.vehicle_year = body.vehicle_year;
    if (body.lead_source !== undefined) updateData.lead_source = body.lead_source;
    if (body.comments !== undefined) updateData.comments = body.comments;
    if (body.assigned_to !== undefined) updateData.assigned_to = body.assigned_to;
    for (const f of ['bdc_agent', 'salesperson', 'manager']) {
      if (body[f] === undefined) continue;
      if (body[f] && !mongoose.isValidObjectId(String(body[f]))) return NextResponse.json({ error: `${f} is not a user` }, { status: 400 });
      updateData[f] = body[f] || null;
    }
    const slotChanged = body.assigned_to === undefined && (body.bdc_agent !== undefined || body.salesperson !== undefined);
    if (slotChanged) {
      const bdc = body.bdc_agent !== undefined ? body.bdc_agent : target.bdc_agent;
      const sales = body.salesperson !== undefined ? body.salesperson : target.salesperson;
      const visited = await DeskLogEntry.exists({ lead_id: target._id, is_deleted: { $ne: true } });
      updateData.assigned_to = (visited ? sales || bdc : bdc || sales) || null;
    }
    const ownerTouched = body.assigned_to !== undefined || slotChanged;

    updateData.updatedAt = new Date();
    const updatedLead = await Lead.findByIdAndUpdate(
      id,
      updateData,
      { new: true, runValidators: true }
    );
    if (!updatedLead) {
      return NextResponse.json(
        { error: "Lead not found" },
        { status: 404 }
      );
    }
    if (body.phone !== undefined) await clearWrongNumberIfChanged(updatedLead._id, currentUser.name || null);
    if (body.name !== undefined && body.name && updatedLead.customer_id) {
      const Customer = (await import('@models/Customer')).default;
      const doc = await Customer.findById(updatedLead.customer_id);
      if (doc && doc.name !== body.name) { doc.set('name', body.name); await doc.save(); }
      if (body.phone === undefined && body.email === undefined) await syncLeadsFromCustomer(updatedLead.customer_id);
    }
    if (['assigned_to', 'bdc_agent', 'salesperson', 'manager'].some((f) => body[f] !== undefined)) await syncVisitPeople(updatedLead);
    for (const f of ['bdc_agent', 'salesperson']) {
      const was = target[f] ? String(target[f]) : null;
      const now = updatedLead[f] ? String(updatedLead[f]) : null;
      if (body[f] === undefined || !was || !now || was === now) continue;
      await mongoose.connection.db.collection('ai_call_tasks').updateMany(
        { lead_id: String(updatedLead._id), status: 'open', assigned_to: was },
        { $set: { assigned_to: now, moved_from: was, moved_at: new Date(), moved_by: currentUser.name || null } }).catch(() => null);
    }
    const before = target.assigned_to ? String(target.assigned_to) : null;
    const after = updatedLead.assigned_to ? String(updatedLead.assigned_to) : null;
    if (ownerTouched) await syncCustomerOwner(updatedLead._id);
    if (ownerTouched && before !== after) {
      const ids = [before, after].filter((x) => x && mongoose.isValidObjectId(x));
      const names = new Map((await User.find({ _id: { $in: ids } }).select('name').lean())
        .map((u) => [String(u._id), u.name]));
      await logActivity({
        dealer_id: target.dealer_id, lead_id: updatedLead._id, customer_id: target.customer_id || null,
        actor_type: 'staff', actor_id: currentUser._id, actor_name: currentUser.name || null,
        action: 'lead_reassigned', from: before ? (names.get(before) || 'a removed user') : null,
        to: after ? (names.get(after) || 'a removed user') : null,
        ...(before && mongoose.isValidObjectId(before) ? { from_id: before } : {}),
        ...(after && mongoose.isValidObjectId(after) ? { to_id: after } : {}),
      });
    }

    console.log('Lead updated successfully:', updatedLead);
    return NextResponse.json(
      {
        success: true,
        message: "Lead updated successfully",
        lead: updatedLead
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("Error updating lead:", error);
    return NextResponse.json(
      { error: error.message || "Internal server error" },
      { status: 500 }
    );
  }
}