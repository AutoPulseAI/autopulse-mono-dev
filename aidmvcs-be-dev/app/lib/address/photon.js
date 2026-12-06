import { stateCode } from "../usStates.js";

const US_BBOX = "-180,17,-64,72";
const CACHE_MAX = 2000;
const CACHE_MS = 24 * 60 * 60 * 1000;
const cache = new Map();

const SUFFIX = {
  alley: "Aly", avenue: "Ave", boulevard: "Blvd", circle: "Cir", court: "Ct", cove: "Cv", crossing: "Xing",
  drive: "Dr", expressway: "Expy", freeway: "Fwy", highway: "Hwy", lane: "Ln", loop: "Loop", parkway: "Pkwy",
  place: "Pl", plaza: "Plz", point: "Pt", road: "Rd", square: "Sq", street: "St", terrace: "Ter", trail: "Trl",
  turnpike: "Tpke", way: "Way",
};
const DIRECTION = {
  north: "N", south: "S", east: "E", west: "W", northeast: "NE", northwest: "NW", southeast: "SE", southwest: "SW",
};

export function photonUrl() {
  return String(process.env.PHOTON_URL || "").trim().replace(/\/+$/, "");
}

export function shortStreet(street) {
  const words = String(street || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "";
  const low = (w) => w.toLowerCase();
  if (words.length > 2 && DIRECTION[low(words[0])]) words[0] = DIRECTION[low(words[0])];
  let i = words.length - 1;
  if (words.length > 2 && DIRECTION[low(words[i])]) { words[i] = DIRECTION[low(words[i])]; i -= 1; }
  if (i > 0 && SUFFIX[low(words[i])]) words[i] = SUFFIX[low(words[i])];
  return words.join(" ");
}

export function countyName(county) {
  return String(county || "").trim().replace(/\s+(county|parish|borough)$/i, "");
}

function typedNumber(q) {
  const m = String(q || "").trim().match(/^(\d+[A-Za-z]?(?:-\d+)?)\s/);
  return m ? m[1] : "";
}

export function toAddress(props, q = "") {
  const p = props || {};
  const street = shortStreet(p.street || (p.type === "street" ? p.name : ""));
  if (!street) return null;
  const number = p.housenumber || typedNumber(q);
  const line1 = [number, street].filter(Boolean).join(" ");
  const state = stateCode(p.state) || "";
  const zip = /^\d{5}/.test(String(p.postcode || "")) ? String(p.postcode).slice(0, 10) : "";
  const city = p.city || p.town || p.village || p.locality || p.district || "";
  const county = countyName(p.county);
  const label = [line1, city, [state, zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return { label, line1, city, state, zip, county };
}

function cached(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_MS) { cache.delete(key); return null; }
  return hit.value;
}

function remember(key, value) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), value });
}

async function photon(params) {
  const base = photonUrl();
  if (!base) return [];
  const url = `${base}/api/?${new URLSearchParams(params)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(4000), headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`Photon ${res.status}`);
  const data = await res.json();
  return (data.features || []).map((f) => f.properties || {}).filter((p) => String(p.countrycode || "").toUpperCase() === "US");
}

export async function suggestAddresses(q) {
  const text = String(q || "").trim().slice(0, 120);
  if (text.length < 4 || !/[a-z]/i.test(text)) return [];
  const key = `q:${text.toLowerCase()}`;
  const hit = cached(key);
  if (hit) return hit;
  const found = await photon([["q", text], ["limit", "20"], ["lang", "en"], ["bbox", US_BBOX], ["layer", "house"], ["layer", "street"]]);
  const seen = new Set();
  const list = [];
  for (const p of found) {
    const a = toAddress(p, text);
    if (!a || seen.has(a.label.toLowerCase())) continue;
    seen.add(a.label.toLowerCase());
    list.push(a);
    if (list.length >= 6) break;
  }
  remember(key, list);
  return list;
}

export async function lookupZip(zip) {
  const five = String(zip || "").trim().slice(0, 5);
  if (!/^\d{5}$/.test(five)) return null;
  const key = `z:${five}`;
  const hit = cached(key);
  if (hit !== null) return hit;
  const found = await photon([["q", five], ["limit", "10"], ["lang", "en"], ["bbox", US_BBOX], ["osm_tag", "place:postcode"]]);
  const p = found.find((x) => String(x.name || x.postcode || "") === five);
  const value = p ? { city: p.city || p.town || p.village || p.locality || "", state: stateCode(p.state) || "", county: countyName(p.county) } : null;
  remember(key, value);
  return value;
}
