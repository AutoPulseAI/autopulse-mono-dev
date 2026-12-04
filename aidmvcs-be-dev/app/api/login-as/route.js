import dbConnect from "@lib/mongodb";
import { getToken } from "next-auth/jwt";
import User from "@models/User";
import jwt from "jsonwebtoken";
import { cookies } from 'next/headers';
import { canActAs, loadCaller } from "@lib/teamAccess";

export async function POST(req) {
  try {
    await dbConnect();
    
    

    const { userId } = await req.json();
    let currentUser = null;

    const authHeader = req.headers.get("Authorization");
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.split(" ")[1];
      let decoded;
      try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
      } catch {
        return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
      }
      currentUser = await User.findById(decoded.userId).select('_id name email type parent_id role')
        .populate({ path: 'role', populate: { path: 'permissions' } });
      if (!currentUser) {
        return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
      }
    }else{
      return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
    }
    
    const user = await User.findById(userId).select("-password -otp -otpExpiresAt -otpAttempts -resetToken -resetTokenExpires")
      .populate({ path: "role", populate: { path: "base_role", select: "level department job_role name" } });
    if (!user ) {
      return new Response(JSON.stringify({ message: "Dealer not found" }), {
        status: 404,
      });
    }

    const isAdmin = currentUser.type === 'admin';
    const isOwnAgency = currentUser.type === 'vendor' && String(user.vendor_id || '') === String(currentUser._id);
    const viewAs = !isAdmin && !isOwnAgency && currentUser.type === 'dealer' && canActAs(await loadCaller(currentUser), user);
    if (!isAdmin && !isOwnAgency && !viewAs) {
      return new Response(JSON.stringify({ message: "Not allowed to sign in as this account" }), { status: 403 });
    }

    const token = jwt.sign(
      { 
        userId: user._id, 
        role: user?.role?.name, 
        type: user.type,
        ...(viewAs
          ? { view_as: true, viewed_by: String(currentUser._id), viewer_name: currentUser.name || null }
          : { impersonated_by: String(currentUser._id), impersonator_type: currentUser.type, impersonator_name: currentUser.name || null }),
      },
      process.env.JWT_SECRET,
      { expiresIn: "24h" }
    );

    if (viewAs) {
      return new Response(JSON.stringify({ token, view_as: true, user: { _id: user._id, name: user.name } }), { status: 200 });
    }

    const cookiename= user.type+'token';
    const cookieStore = await cookies();
    cookieStore.set({
      name: cookiename,
      value: token,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      maxAge: 3600,
      path: '/',
    });

    return new Response(JSON.stringify({ 
      token, 
      user: user,
      impersonatedBy: String(currentUser._id)
    }), { status: 200 });
  } catch (error) {
    return new Response(JSON.stringify({ message: error.message }), {
      status: 500,
    });
  }
}