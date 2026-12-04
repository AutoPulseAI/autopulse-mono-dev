import crypto from "crypto";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";

export const CONNECT_TOKEN_SECONDS = 60;

export function connectBaseUrl() {
  return (process.env.CONNECT_URL || "https://connect.autopulse.ai").replace(/\/+$/, "");
}

export function signedInPersonId(decoded) {
  const id = decoded?.impersonated_by || decoded?.viewed_by || decoded?.userId;
  return id && mongoose.isValidObjectId(String(id)) ? String(id) : null;
}

export function connectToken(user, secret, nowS = Math.floor(Date.now() / 1000)) {
  return jwt.sign(
    { email: user.email, jti: crypto.randomUUID(), iat: nowS },
    secret,
    { algorithm: "HS256", issuer: "autopulse-crm", audience: "autopulse-connect", subject: String(user._id), expiresIn: CONNECT_TOKEN_SECONDS },
  );
}

export function connectSsoUrl(token) {
  return `${connectBaseUrl()}/sso/crm?token=${encodeURIComponent(token)}`;
}
