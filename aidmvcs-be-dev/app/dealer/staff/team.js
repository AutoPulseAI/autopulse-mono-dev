"use client";
import { WEEKDAYS } from "@lib/workSchedule";

export const DEPTS = [["sales", "Sales", "fa-car"], ["service", "Service", "fa-wrench"]];
export const DEPT_NAME = { sales: "Sales", service: "Service", parts: "Parts" };
export const SHORT_DAY = { monday: "Mon", tuesday: "Tue", wednesday: "Wed", thursday: "Thu", friday: "Fri", saturday: "Sat", sunday: "Sun" };

export async function teamFetch(url, options = {}) {
  const res = await fetch(url, { ...options, headers: { "Content-Type": "application/json",
    Authorization: `Bearer ${localStorage.getItem("dealertoken")}`, ...(options.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || data.error || "Something went wrong");
  return data;
}

export function initials(name) {
  return String(name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
}

export function scheduleText(ws) {
  if (!ws) return ["Dealership hours", ""];
  const on = WEEKDAYS.filter((d) => ws[d]?.active);
  if (!on.length) return ["No days set", ""];
  const count = {};
  on.forEach((d) => { const k = `${ws[d].start} – ${ws[d].end}`; count[k] = (count[k] || 0) + 1; });
  const common = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
  const idx = on.map((d) => WEEKDAYS.indexOf(d));
  const run = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
  const days = run && on.length > 2 ? `${SHORT_DAY[on[0]]}–${SHORT_DAY[on[on.length - 1]]}` : on.map((d) => SHORT_DAY[d]).join(", ");
  const detail = Object.keys(count).length > 1 ? on.map((d) => `${SHORT_DAY[d]} ${ws[d].start} – ${ws[d].end}`).join("\n") : "";
  return [days, common, detail];
}

export function dateText(d) {
  if (!d) return "";
  return new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
