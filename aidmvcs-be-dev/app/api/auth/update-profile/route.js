import dbConnect from "@lib/mongodb"; //  Correct Relative Import
import User from "@models/User";
import { requestUsers, denied } from "@lib/apiGuard";
import { parseDeskExtension, parseDeskPhone } from "@lib/deskPhone";

export async function PUT(req) {
  try {
    await dbConnect();
    const { userId, name, email, phone, website, desk_phone, desk_extension } = await req.json();
    // Only the signed-in user changes their own account; a super admin may change anyone's. These routes used to
    // trust the userId in the body (abused on 9 Nov 2026).
    const callers = await requestUsers(req);
    if (!callers.length) return denied(401);
    if (!callers.some((u) => String(u._id) === String(userId) || u.type === "admin")) return denied(403);

    const user = await User.findById(userId);
    if (!user) {
      return new Response(JSON.stringify({ message: "User not found" }), { status: 404 });
    }
    if (phone) {
      const phoneExists = await User.findOne({ phone });
      if (phoneExists) {
        return new Response(JSON.stringify({ message: "Phone number already in use by another vendor." }), { status: 400 });
      }
    }

    // Check for unique website (if provided)
    if (website) {
      const websiteExists = await User.findOne({ website });
      if (websiteExists) {
        return new Response(JSON.stringify({ message: "Website URL already in use by another vendor." }), { status: 400 });
      }
    }

    if (desk_phone !== undefined) {
      const parsed = parseDeskPhone(desk_phone);
      if (parsed.error) return new Response(JSON.stringify({ message: parsed.error }), { status: 400 });
      user.desk_phone = parsed.value;
    }
    if (desk_extension !== undefined) {
      const parsed = parseDeskExtension(desk_extension);
      if (parsed.error) return new Response(JSON.stringify({ message: parsed.error }), { status: 400 });
      user.desk_extension = parsed.value;
    }
    user.name = name || user.name;
    user.email = email || user.email;
    user.website = website || user.website;
    user.phone = phone || user.phone;
    await user.save();

    return new Response(JSON.stringify({ message: "Profile updated successfully", user }), { status: 200 });

  } catch (error) {
    return new Response(JSON.stringify({ message: error.message }), { status: 500 });
  }
}
