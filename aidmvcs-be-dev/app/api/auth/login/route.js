import dbConnect from "@lib/mongodb";
import User from "@models/User";
import { IP_BLOCKED_MESSAGE, ipBlocked } from "@lib/ipRestriction";
import { dealershipBlockedMessage } from "@lib/dealerAccountStatus";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { cookies } from "next/headers";
import { SESSION_DAYS } from "@lib/session";
import { NextResponse } from "next/server";
import { randomInt } from "node:crypto";
import { sendOtpEmail } from "@lib/emailservice";

// 4 digits, as the sign-in screens expect; from a secure random source.
const generateOtp = () => String(randomInt(1000, 10000));
// Wrong codes allowed before the code stops working and a new one must be requested.
const MAX_OTP_ATTEMPTS = 5;
// Local runs stub every email (PROVIDER_SEND_STUB), so only there the code comes back for the screen to fill in.
const returnOtpInResponse = () => ['true', '1', 'yes'].includes(String(process.env.PROVIDER_SEND_STUB || '').toLowerCase());

function json(data, status = 200) {
  return NextResponse.json(data, { status });
}

export async function POST(req) {
  try {
    await dbConnect();
    const { email, password, otp, type, rememberDevice } = await req.json();

    if (!email || !type) {
      return json({ message: "Email and type are required." }, 400);
    }

    const emailNormalized = String(email).trim().toLowerCase();
    const typeNormalized = String(type).trim().toLowerCase();

    // Email match is case-insensitive (local-part/domain casing should not block login).
    const user = await User.findOne({
      $expr: { $eq: [{ $toLower: "$email" }, emailNormalized] },
      is_deleted: { $ne: true },
    });
    if (!user || user.type !== typeNormalized) {
      return json({ message: "Invalid credentials." }, 401);
    }
    // IP restriction (lib/ipRestriction.js): a dealership that lists its networks lets its users sign in only from them.
    if (await ipBlocked(req, user, { impersonated: false, where: "sign-in" })) {
      return json({ message: IP_BLOCKED_MESSAGE, code: "ip_blocked" }, 403);
    }
    // A paused / deactivated dealership (Admin > Dealers): nobody of it signs in.
    const pausedMessage = await dealershipBlockedMessage(user);
    if (pausedMessage) return json({ message: pausedMessage, code: "dealership_paused" }, 403);

    // === CASE 1: OTP verification ===
    if (otp) {
      // Admins sign in with their password only (CASE 2); a code never signs an admin in.
      if (typeNormalized === "admin") {
        return json({ message: "Invalid request." }, 400);
      }

      // Normal OTP verification for non-admin users
      if (!user.otp || new Date() > new Date(user.otpExpiresAt)) {
        return json({ message: "Invalid or expired OTP." }, 401);
      }
      if (user.otp !== String(otp)) {
        const attempts = (user.otpAttempts || 0) + 1;
        if (attempts >= MAX_OTP_ATTEMPTS) {
          await User.updateOne({ _id: user._id }, { $set: { otp: null, otpExpiresAt: null, otpAttempts: 0 } });
        } else {
          await User.updateOne({ _id: user._id }, { $set: { otpAttempts: attempts } });
        }
        return json({ message: "Invalid or expired OTP." }, 401);
      }

      // Clear OTP after successful verification
      user.otp = null;
      user.otpExpiresAt = null;
      user.otpAttempts = 0;
      await user.save();

      const token = jwt.sign(
        { 
          userId: user._id, 
          role: user?.role?.name, 
          type: user.type,
          rememberDevice
        }, 
        process.env.JWT_SECRET, 
        { expiresIn: rememberDevice ? "60d" : SESSION_DAYS + "d" }
      );
      const cookiename = `${user.type}token`;
      const cookieStore = await cookies();
      cookieStore.set({

      
        name: cookiename,
        value: token,
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        maxAge: rememberDevice ? 60 * 24 * 60 * 60 : SESSION_DAYS * 86400,
        path: "/",
      });

      return json({
        token,
        user: {
          _id: user._id,
          email: user.email,
          name: user.name,
          type: user.type,
          role: user.role
        }
      });
    }

    // === CASE 2: Password verification ===
    if (password) {
      const isPasswordValid = await bcrypt.compare(password, user.password);
      if (!isPasswordValid) {
        return json({ message: "Invalid password." }, 401);
      }

      // Skip OTP for admin users - issue token directly
      if (typeNormalized === "admin") {
        const token = jwt.sign(
          { 
            userId: user._id, 
            role: user?.role?.name, 
            type: user.type,
            rememberDevice
          }, 
          process.env.JWT_SECRET, 
          { expiresIn: rememberDevice ? "60d" : SESSION_DAYS + "d" }
        );

        const cookiename = `${user.type}token`;
        const cookieStore = await cookies();
        cookieStore.set({
            name: cookiename,
            value: token,
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            maxAge: rememberDevice ? 60 * 24 * 60 * 60 : SESSION_DAYS * 86400,
            path: "/",
          });

        return json({
          token,
          user: {
            _id: user._id,
            email: user.email,
            name: user.name,
            type: user.type,
            role: user.role
          }
        });
      }

      // Generate OTP and send it for non-admin users
      const newOtp = generateOtp();
      user.otp = newOtp;
      user.otpExpiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes from now
      user.otpAttempts = 0;

      const updatedUser = await user.save({ new: true });
      
      if (!updatedUser.otp || !updatedUser.otpExpiresAt) {
        throw new Error("Failed to save OTP to database");
      } 

      await sendOtpEmail({
        email: user.email,
        name: user.name,
        otp: newOtp,
        userType: user.type,
        purpose: 'login'
      });

      return json({
        otp_sent: true,
        message: "OTP sent to your email.",
        ...(returnOtpInResponse() ? { otp: newOtp } : {}),
        rememberDevice
      });
    }

    // === CASE 3: Invalid request ===
    return json({ message: "Invalid request." }, 400);

  } catch (error) {
    console.error("Login Error:", error);
    return json({ message: error.message }, 500);
  }
}