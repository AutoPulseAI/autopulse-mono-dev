import dbConnect from "@lib/mongodb";
import Email from "@models/Email";
import jwt from "jsonwebtoken";
import Lead from "@models/Lead";
import mongoose from "mongoose";
import { requireDealerAccess } from "@lib/apiGuard";
import Customer from "@models/Customer";
import { customerFamily } from "@lib/customerFamily";

export const dynamic = 'force-dynamic';

/**
 * Mark all messages in a lead's conversation as read
 * POST /api/conversations/mark-read
 * Body: { lead_id: string }
 */
export async function POST(req) {
  try {
    await dbConnect();
    
    // Extract and verify JWT token from Authorization header
    const authHeader = req.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return Response.json(
        { success: false, message: 'No authorization token provided' },
        { status: 401 }
      );
    }
    
    const token = authHeader.split(" ")[1];
    let userId, userType;
    
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      userId = decoded.userId;
      userType = decoded.type; // 'admin', 'dealer', or 'vendor'
    } catch (err) {
      return Response.json(
        { success: false, message: 'Invalid or expired token' },
        { status: 401 }
      );
    }
    
    const { lead_id, customer_id } = await req.json();

    if (!lead_id && customer_id && mongoose.isValidObjectId(customer_id)) {
      const customer = await Customer.findById(customer_id).select('dealer_id').lean();
      if (!customer) return Response.json({ success: false, message: 'Customer not found' }, { status: 404 });
      const access = await requireDealerAccess(req, String(customer.dealer_id));
      if (access.response) return access.response;
      const family = await customerFamily(customer._id, String(customer.dealer_id));
      const leadIds = await Lead.distinct('_id', { customer_id: { $in: family } });
      const done = leadIds.length ? await Email.updateMany({ lead_id: { $in: leadIds }, read: { $ne: true } },
        { $set: { read: true, read_by: userId, read_at: new Date() } }) : { modifiedCount: 0 };
      return Response.json({ success: true, modified_count: done.modifiedCount });
    }

    if (!lead_id) {
      return Response.json(
        { success: false, message: 'lead_id is required' },
        { status: 400 }
      );
    }
    // Security fix (Nov 2026): any signed-in user could mark any lead's messages read; now the lead's dealer, its
    // agency or a super admin.
    const lead = mongoose.isValidObjectId(lead_id) ? await Lead.findById(lead_id).select('dealer_id').lean() : null;
    if (!lead) {
      return Response.json({ success: false, message: 'Lead not found' }, { status: 404 });
    }
    const guard = await requireDealerAccess(req, String(lead.dealer_id));
    if (guard.response) return guard.response;
    
    // Mark all messages for this lead as read
    const result = await Email.updateMany(
      { 
        lead_id: lead_id,
        read: { $ne: true } // Only update unread messages
      },
      { 
        $set: { 
          read: true,
          read_by: userId,
          read_at: new Date()
        } 
      }
    );
    
    return Response.json({ 
      success: true, 
      message: 'Messages marked as read',
      modified_count: result.modifiedCount
    });
  } catch (error) {
    console.error('Error marking messages as read:', error);
    return Response.json(
      { success: false, message: error.message },
      { status: 500 }
    );
  }
}
