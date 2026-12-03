import dbConnect from "@lib/mongodb";
import User from "@models/User";
import { ipBlocked, ipBlockedResponse } from "@lib/ipRestriction";
import Role from "@models/Role";
import Permission from "@models/Permission";
import jwt from "jsonwebtoken";
import { renewedToken, SESSION_DAYS } from "@lib/session";
import Subscription from "@models/Subscription";
import Package from "@models/Package";
import { DISMISS_TASKS, ensureDismissPermission } from "@lib/taskPermission";
import { dealershipBlockedMessage } from "@lib/dealerAccountStatus";
import { BULK_REASSIGN, ensureBulkReassignPermission } from "@lib/bulkPermission";
import { TOP_DEFAULTS, NEW_PERMISSIONS, permissionsWithLegacyPages, awayLabel, dueBack } from "@lib/jobRoles";
import { ensureDealerJobRoles, ensureJobPermissions } from "@lib/teamAccess";
import { syncDealerTimeOff } from "@lib/timeOff";

export async function GET(req) {
  try {
    await dbConnect();

    const authHeader = req.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ message: "Unauthorized: No token provided" }),
        { status: 401 }
      );
    }

    const token = authHeader.split(" ")[1];

    if (!process.env.JWT_SECRET) {
      return new Response(
        JSON.stringify({ message: "JWT secret is missing" }),
        { status: 500 }
      );
    }

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (error) {
      console.error("JWT Verification Error:", error);
      return new Response(
        JSON.stringify({ message: "Invalid or expired token" }),
        { status: 401 }
      );
    }

    const user = await User.findById(decoded.userId)
      .select("-password")
      .populate({
        path: "role",
        populate: [{ path: "permissions" }, { path: "base_role", select: "name level department job_role lead_scope" }],
      })
      .populate({
        path: "current_subscription",
        populate: {
          path: "package_id",
          select: "name price duration max_dealers features"
        }
      })

    if (!user) {
      return new Response(
        JSON.stringify({ message: "User not found" }),
        { status: 404 }
      );
    }
    if (await ipBlocked(req, user, { impersonated: Boolean(decoded.impersonated_by), where: "page" })) return ipBlockedResponse();
    if (!decoded.impersonated_by) {
      const pausedMessage = await dealershipBlockedMessage(user);
      if (pausedMessage) {
        return new Response(JSON.stringify({ message: pausedMessage, code: "dealership_paused" }), { status: 403 });
      }
    }

    await ensureJobPermissions().catch(() => null);
    if (user.type === "dealer") {
      await ensureDealerJobRoles(String(user.parent_id || user._id)).catch(() => null);
      const fresh = user.role ? await User.findById(user._id).select("role").populate({ path: "role",
        populate: [{ path: "permissions" }, { path: "base_role", select: "name level department job_role lead_scope" }] }) : null;
      if (fresh?.role) user.role = fresh.role;
    }
    if (user.type === "dealer" && user.parent_id && await syncDealerTimeOff(String(user.parent_id)).catch(() => 0)) {
      user.away = (await User.findById(user._id).select("away").lean())?.away || undefined;
    }
    const roleShape = user.role?.base_role || user.role;
    const permissions = user.type === "dealer"
      ? (user.parent_id ? permissionsWithLegacyPages(user.role?.permissions?.map((p) => p.permission_name) || [], roleShape)
        : [...new Set([...(user.role?.permissions?.map((p) => p.permission_name) || []), ...NEW_PERMISSIONS, ...TOP_DEFAULTS])])
      : user.role?.permissions?.map((p) => p.permission_name) || [];
    await ensureDismissPermission().catch(() => null);
    if (user.type === "dealer" && !user.parent_id && !permissions.includes(DISMISS_TASKS)) permissions.push(DISMISS_TASKS);
    await ensureBulkReassignPermission().catch(() => null);
    if (user.type === "dealer" && !user.parent_id && !permissions.includes(BULK_REASSIGN)) permissions.push(BULK_REASSIGN);

    let subscriptionData = null;
    if (user.current_subscription) {
      subscriptionData = {
        id: user.current_subscription._id,
        package: {
          id: user.current_subscription.package_id._id,
          name: user.current_subscription.package_id.name,
          price: user.current_subscription.package_id.price,
          duration: user.current_subscription.package_id.duration,
          max_dealers: user.current_subscription.package_id.max_dealers,
          features: user.current_subscription.package_id.features || []
        },
        status: user.current_subscription.status,
        start_date: user.current_subscription.start_date,
        end_date: user.current_subscription.end_date,
        is_manual: user.current_subscription.is_manual || false
      };
    }

    const connectEnabled = user.type === "dealer"
      ? (user.parent_id ? (await User.findById(user.parent_id).select("connect_enabled").lean())?.connect_enabled === true : user.connect_enabled === true)
      : false;
    const renewed = renewedToken(decoded, process.env.JWT_SECRET);

    return new Response(
      JSON.stringify({
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        desk_phone: user.desk_phone || "",
        desk_extension: user.desk_extension || "",
        website: user.website,
        type: user.type,
        role: roleShape?.name || "Guest",
        job_role: roleShape?.job_role || null,
        impersonated: Boolean(decoded.impersonated_by || decoded.view_as),
        role_level: roleShape?.level || null,
        role_department: roleShape?.department || null,
        away: user.away?.kind ? { ...user.away.toObject?.() ?? user.away, label: awayLabel(user), due_back: dueBack(user) } : null,
        permissions,
        lead_menu: user.type === "admin" || (user.type === "dealer" && !user.parent_id) || decoded.impersonator_type === "admin",
        connect_enabled: connectEnabled,
        subscription: subscriptionData,
        parent_id:user.parent_id||null,
        vendor_id:user.vendor_id||null,
        departments: user.departments || [],
        dealer_account_information: user.dealer_account_information || null,
        setting: user.setting || null,
        package_expiry: user.package_expiry,
        package_dealers_allowed: user.package_dealers_allowed || 0,
        package_dealers_used: user.package_dealers_used || 0,
        branding_information: user.branding_information || null,
        ...(renewed ? { refreshed_token: renewed } : {}),
      }),
      { status: 200, headers: renewed ? { "Set-Cookie": `${user.type}token=${renewed}; Path=/; HttpOnly; Max-Age=${
        SESSION_DAYS * 86400}; SameSite=Lax${process.env.NODE_ENV === "production" ? "; Secure" : ""}` } : {} }
    );
  } catch (error) {
    console.error("Error in /api/auth/me:", error);
    return new Response(
      JSON.stringify({ message: "Server error" }),
      { status: 500 }
    );
  }
}