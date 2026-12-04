import { NextResponse } from "next/server";
import dbConnect from "@lib/mongodb";
import User from "@models/User";
import Permission from "@models/Permission";
import Role from "@models/Role";
import { requireDealerAccess } from "@lib/apiGuard";

export async function GET(req) {
  try {
    await dbConnect();

    const { searchParams } = new URL(req.url);
    const dealerId = searchParams.get("dealer_id");

    if (!dealerId) {
      return NextResponse.json(
        { error: "dealer_id is required" },
        { status: 400 }
      );
    }
    const guard = await requireDealerAccess(req, String(dealerId));
    if (guard.response) return guard.response;

    const allStaff = await User.find({ is_deleted: { $ne: true },
      parent_id: dealerId,
      type: "dealer"
    })
      .select("_id name email role departments")
      .populate({
        path: "role",
        select: "name",
        populate: {
          path: "permissions",
          select: "permission_name"
        }
      })
      .lean();

    const staff = allStaff.filter(user => {
      if (!user.role || !user.role.permissions) return false;
      const permissions = user.role.permissions.map(p => p.permission_name || p);
      return permissions.includes("Manage Leads") || permissions.includes("View Assigned Leads");
    });

    return NextResponse.json({ staff }, { status: 200 });

  } catch (error) {
    console.error("Error fetching staff:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

