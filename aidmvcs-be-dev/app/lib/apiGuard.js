
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { ipBlocked, ipBlockedResponse } from "./ipRestriction.js";
import mongoose from "mongoose";
import dbConnect from "./mongodb.js";
import User from "../models/User.js";
import { isAuthorizedForDealer } from "./customerListing.js";
import { isReadOnly } from "./standardRoles.js";

const SESSION_COOKIES = ["admintoken", "dealertoken", "vendortoken"];
const USER_FIELDS = "_id name email type parent_id vendor_id role";

export function denied(status, message = status === 401 ? "Unauthorized" : "Forbidden") {
  return new Response(JSON.stringify({ message }), { status, headers: { "Content-Type": "application/json" } });
}

function bearerToken(req) {
  const header = req.headers.get("authorization");
  if (!header || !/^Bearer\s+\S+$/.test(header)) return null;
  return header.replace(/^Bearer\s+/, "");
}

function cookieTokens(req) {
  const raw = req.headers.get("cookie");
  if (!raw) return [];
  const jar = {};
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    if (SESSION_COOKIES.includes(name) && !jar[name]) {
      try { jar[name] = decodeURIComponent(part.slice(i + 1).trim()); } catch { jar[name] = part.slice(i + 1).trim(); }
    }
  }
  return SESSION_COOKIES.map((n) => jar[n]).filter(Boolean);
}

async function userFromToken(token) {
  if (!token || !process.env.JWT_SECRET) return null;
  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return null;
  }
  if (!decoded?.userId || !mongoose.isValidObjectId(decoded.userId)) return null;
  await dbConnect();
  const user = await User.findById(decoded.userId).select(USER_FIELDS);
  if (user && decoded.impersonated_by) user.$locals.impersonated = true;
  if (user && decoded.view_as === true) user.$locals.viewAs = true;
  return user || null;
}

export async function requestUsers(req) {
  const users = await signedInUsers(req);
  if (users[0]) await backFromAwayOnAction(req, users[0]);
  return users;
}

async function signedInUsers(req) {
  const bearer = await userFromToken(bearerToken(req));
  if (bearer) return [bearer];
  const users = [];
  for (const token of cookieTokens(req)) {
    const user = await userFromToken(token);
    if (user && !users.some((u) => String(u._id) === String(user._id))) users.push(user);
  }
  return users;
}

export async function requireUser(req) {
  const [user] = await requestUsers(req);
  return user ? { user } : { response: denied(401) };
}

export async function requireSuperAdmin(req) {
  const users = await requestUsers(req);
  if (!users.length) return { response: denied(401) };
  const admin = users.find((u) => u.type === "admin");
  return admin ? { user: admin } : { response: denied(403) };
}

async function readOnlyStaffWrite(req, user) {
  const method = String(req?.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return false;
  if (user?.$locals?.viewAs) return true;
  if (!user?.parent_id || user.type !== 'dealer' || !user.role) return false;
  const full = await User.findById(user._id).select('role').populate({ path: 'role', populate: { path: 'permissions' } }).lean();
  return isReadOnly((full?.role?.permissions || []).map((p) => p?.permission_name).filter(Boolean));
}

async function backFromAwayOnAction(req, user) {
  try {
    const method = String(req?.method || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD' || user?.$locals?.viewAs || user?.$locals?.impersonated || !user?.parent_id) return;
    const path = (() => { try { return new URL(req.url).pathname; } catch { return ''; } })();
    if (/^\/api\/(auth|team|topbar|conversations\/(translate|detect-language))(\/|$)/.test(path)) return;
    if (!(await User.exists({ _id: user._id, 'away.kind': { $exists: true }, $or: [{ 'away.return_at': null }, { 'away.return_at': { $lte: new Date() } }] }))) return;
    const { endCurrent } = await import('./timeOff.js');
    await endCurrent(user._id, 'action', user.name || null);
  } catch (error) {
    console.error('[away] could not mark back', error?.message);
  }
}

export async function requireDealerAccess(req, dealerId) {
  const users = await requestUsers(req);
  if (!users.length) return { response: denied(401) };
  if (dealerId === null || dealerId === undefined || String(dealerId) === "") return { response: denied(403) };
  for (const user of users) {
    if (await isAuthorizedForDealer(user, String(dealerId))) {
      if (await ipBlocked(req, user)) return { response: ipBlockedResponse() };
      if (await readOnlyStaffWrite(req, user)) return { response: Response.json({ error: "Your role is read-only: it can't change anything", message: "Your role is read-only: it can't change anything" }, { status: 403 }) };
      return { user };
    }
    if (user.type === "vendor" && String(user.parent_id || user._id) === String(dealerId)) return { user };
  }
  return { response: denied(403) };
}

export async function requireDealerOrSuperAdmin(req, dealerId) {
  if (dealerId === null || dealerId === undefined || String(dealerId) === "") return requireSuperAdmin(req);
  return requireDealerAccess(req, dealerId);
}

export async function requireAgencyAccess(req, vendorId, dealerId) {
  const users = await requestUsers(req);
  if (!users.length) return { response: denied(401) };
  for (const user of users) {
    if (user.type === "admin") return { user };
    if (user.type !== "vendor" || !vendorId) continue;
    const own = [String(user._id), String(user.parent_id || "")].includes(String(vendorId));
    if (!own) continue;
    if (dealerId && !(await isAuthorizedForDealer(user, String(dealerId)))) continue;
    return { user };
  }
  return { response: denied(403) };
}

export async function requireActingFor(req, accountId) {
  const users = await requestUsers(req);
  if (!users.length) return { response: denied(401) };
  if (accountId === null || accountId === undefined || String(accountId) === "") return { response: denied(403) };
  const self = users.find((u) => String(u._id) === String(accountId));
  if (self) return { user: self };
  return requireDealerAccess(req, accountId);
}

export function ownDealerId(user) {
  if (!user || user.type !== "dealer") return null;
  return String(user.parent_id || user._id);
}

function constantTimeEquals(a, b) {
  const da = crypto.createHash("sha256").update(String(a)).digest();
  const db = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(da, db);
}

export function hasCronSecret(req) {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const given = req.headers.get("x-cron-secret") || bearerToken(req);
  return Boolean(given) && constantTimeEquals(given, expected);
}

export async function requireCronCaller(req, { openUntilSecretSet = false } = {}) {
  if (hasCronSecret(req)) return { user: null, cron: true };
  const users = await requestUsers(req);
  const admin = users.find((u) => u.type === "admin");
  if (admin) return { user: admin };
  if (openUntilSecretSet && !process.env.CRON_SECRET) {
    console.warn(`[cron] ${new URL(req.url).pathname} called without the cron secret; allowed until CRON_SECRET is set`);
    return { user: null, cron: true };
  }
  return { response: denied(users.length ? 403 : 401) };
}
