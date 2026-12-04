const MAX_TEXT_LENGTH = 4000;
const OPENAI_API_URL = "https://api.openai.com/v1/chat/completions";
const MODEL = process.env.OPENAI_TRANSLATION_MODEL || "gpt-4o-mini";
const BATCH_SIZE = Number.parseInt(process.env.OPENAI_TRANSLATION_BATCH_SIZE || "8", 10);

function getOpenAiKey() {
  return process.env.OPENAI_API_KEY || process.env.OPENAPI_KEY || "";
}


function translationsArrayToMap(rows) {
  const map = {};
  if (!Array.isArray(rows)) return map;
  rows.forEach((row) => {
    const id = String(row?.id || "").trim();
    const translatedText =
      typeof row?.translatedText === "string" ? row.translatedText.trim() : "";
    if (id && translatedText) map[id] = translatedText;
  });
  return map;
}

async function translateBatch(messages, targetLanguage, sourceHint) {
  const systemPrompt = [
    "You are a translation engine for CRM conversations.",
    `Translate each message to ${targetLanguage}.`,
    "Keep names, phone numbers, links, and dealer names unchanged.",
    "Do not add any explanation.",
    "Return strict JSON only in this shape:",
    '{"translations":[{"id":"<id>","translatedText":"<text>"}]}',
  ].join(" ");

  const userPayload = {
    sourceHint: sourceHint || null,
    messages,
  };

  const response = await fetch(OPENAI_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${getOpenAiKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: JSON.stringify(userPayload) },
      ],
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`OpenAI request failed: ${response.status} ${errorText}`);
  }

  const data = await response.json();
  const raw = data?.choices?.[0]?.message?.content || "{}";
  const parsed = JSON.parse(raw);
  return translationsArrayToMap(parsed?.translations);
}


export function normalizeMessage(msg) {
  if (!msg || typeof msg !== "object") return null;
  const id = String(msg.id || "").trim();
  const text = typeof msg.text === "string" ? msg.text.trim() : "";
  if (!id || !text) return null;
  return { id, text: text.slice(0, MAX_TEXT_LENGTH) };
}

export function translationConfigured() {
  return Boolean(getOpenAiKey());
}

export async function translateMessages(messages, targetLanguage, sourceHint = "") {
  const translations = {};
  const failedIds = [];
  const batchSize = Number.isFinite(BATCH_SIZE) ? BATCH_SIZE : 8;
  const batches = batchSize <= 0 ? [messages] : Array.from({ length: Math.ceil(messages.length / batchSize) }, (_, i) => messages.slice(i * batchSize, (i + 1) * batchSize));
  for (const batch of batches) {
    try {
      const map = await translateBatch(batch, targetLanguage, sourceHint);
      batch.forEach((msg) => { if (map[msg.id]) translations[msg.id] = map[msg.id]; else failedIds.push(msg.id); });
    } catch (err) {
      batch.forEach((msg) => failedIds.push(msg.id));
      console.error("Translation batch failed:", err?.message || err);
    }
  }
  return { translations, failedIds };
}
