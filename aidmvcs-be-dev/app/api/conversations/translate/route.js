import { NextResponse } from "next/server";
import { normalizeMessage, translateMessages, translationConfigured } from "@lib/translateMessages";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req) {
  try {
    const body = await req.json();
    const targetLanguage = String(body?.targetLanguage || "").trim();
    const sourceHint = typeof body?.sourceHint === "string" ? body.sourceHint.trim() : "";
    const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
    const messages = rawMessages.map(normalizeMessage).filter(Boolean);
    if (!targetLanguage) return NextResponse.json({ error: "targetLanguage is required." }, { status: 400 });
    if (!messages.length) return NextResponse.json({ translations: {}, failedIds: [] }, { status: 200 });
    if (!translationConfigured()) return NextResponse.json({ error: "OpenAI API key is not configured." }, { status: 500 });
    return NextResponse.json(await translateMessages(messages, targetLanguage, sourceHint), { status: 200 });
  } catch (error) {
    console.error("POST /api/conversations/translate error:", error);
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}
