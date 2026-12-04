import jwt from "jsonwebtoken";
import dbConnect from "@lib/mongodb";
import User from "@models/User";
import { connectSsoUrl, connectToken, signedInPersonId } from "@lib/connectSso";

export const dynamic = "force-dynamic";

const json = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function dealerHasConnect(user) {
  const dealerId = user.parent_id || user._id;
  const dealer = await User.findOne({ _id: dealerId, type: "dealer" }).select("connect_enabled").lean();
  return dealer?.connect_enabled === true;
}

export async function POST(req) {
  const header = req.headers.get("authorization") || "";
  const raw = /^Bearer\s+\S+$/.test(header) ? header.replace(/^Bearer\s+/, "") : null;
  if (!raw || !process.env.JWT_SECRET) return json({ message: "Please sign in again." }, 401);
  let decoded;
  try {
    decoded = jwt.verify(raw, process.env.JWT_SECRET);
  } catch {
    return json({ message: "Please sign in again." }, 401);
  }
  const personId = signedInPersonId(decoded);
  if (!personId) return json({ message: "Please sign in again." }, 401);

  const secret = process.env.CONNECT_SSO_SECRET;
  if (!secret) return json({ message: "AutoPulse Connect isn't set up yet. Please contact AutoPulse." }, 503);

  await dbConnect();
  const person = await User.findById(personId).select("_id email type parent_id").lean();
  if (!person?.email) return json({ message: "Please sign in again." }, 401);
  if (person.type === "dealer" && !(await dealerHasConnect(person))) {
    return json({ message: "AutoPulse Connect isn't turned on for this dealership." }, 403);
  }
  if (!["admin", "vendor", "dealer"].includes(person.type)) return json({ message: "Forbidden" }, 403);

  return json({ url: connectSsoUrl(connectToken(person, secret)) });
}
