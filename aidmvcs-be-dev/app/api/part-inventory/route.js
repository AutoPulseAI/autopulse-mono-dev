import { NextResponse } from "next/server";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import dbConnect from "@lib/mongodb";
import PartInventory from "@models/PartInventory";
import User from "@models/User";
import { isAuthorizedForDealer, parseBoundedInteger } from "@lib/customerListing";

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

  return User.findById(decoded.userId).select("_id type parent_id vendor_id");
}

export async function GET(req) {
  try {
    await dbConnect();
    const currentUser = await loadAuthenticatedUser(req);
    if (!currentUser) return jsonError("Unauthorized", 401);

    const url = new URL(req.url);
    const dealerId = url.searchParams.get("dealer_id")?.trim();
    if (!dealerId) return jsonError("dealer_id is required", 400);

    if (!(await isAuthorizedForDealer(currentUser, dealerId))) {
      return jsonError("Forbidden", 403);
    }

    const page = parseBoundedInteger(url.searchParams.get("page"), 1, 1, Number.MAX_SAFE_INTEGER);
    const limit = parseBoundedInteger(url.searchParams.get("limit"), 10, 1, 100);
    if (page === null || limit === null) {
      return jsonError("page must be at least 1 and limit must be between 1 and 100", 400);
    }

    const query = { dealer_id: dealerId };
    // Filters (29 Nov 2026 Service workspace mockup), on the DMS parts file's own columns (DealerTrack PTINV):
    //   q: part number, description or BIN#; stocking_status: as the DMS sends it; stock: in / out / on_order.
    const q = url.searchParams.get("q")?.trim().slice(0, 60);
    if (q) {
      const rx = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
      query.$or = [{ part_number: rx }, { "Part Description": rx }, { "BIN#": rx }];
    }
    const stocking = url.searchParams.get("stocking_status");
    if (stocking) query["Stocking Status"] = stocking;
    const stock = url.searchParams.get("stock");
    // Quantities arrive as text ("12", "0", "1,200"); "0" / "" / missing count as none.
    const none = { $in: [null, "", "0", "0.00", "0.0"] };
    if (stock === "in") query["Quantity On Hand"] = { $nin: none.$in, $exists: true };
    if (stock === "out") query["Quantity On Hand"] = none;
    if (stock === "on_order") query["Quantity On Order"] = { $nin: none.$in, $exists: true };
    if (url.searchParams.get("options") === "1") {
      const statuses = (await PartInventory.distinct("Stocking Status", { dealer_id: dealerId })).filter(Boolean).sort();
      return NextResponse.json({ stocking_statuses: statuses });
    }
    const skip = (page - 1) * limit;
    const [parts, totalItems] = await Promise.all([
      PartInventory.find(query)
        .select({ part_number: 1, "Part Description": 1, Make: 1, "BIN#": 1, "Quantity On Hand": 1, "Quantity On Order": 1,
          "Part Cost": 1, "Part Price": 1, "Stocking Status": 1, "Last Sale Date": 1, "Last Received Date": 1 })
        .sort({ updatedAt: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      PartInventory.countDocuments(query),
    ]);

    const totalPages = Math.ceil(totalItems / limit);
    return NextResponse.json({
      data: parts,
      pagination: {
        currentPage: page,
        totalPages,
        totalItems,
        itemsPerPage: limit,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    });
  } catch (error) {
    console.error("Part inventory listing failed:", error);
    return jsonError("Internal server error", 500);
  }
}
