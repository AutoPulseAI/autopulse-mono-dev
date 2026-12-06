"use client";
import { alertKind } from "../ai/components/aiShared";

export const KINDS = {
  alert: { group: "person", label: "Needs a person", icon: "fa-triangle-exclamation", tone: "red" },
  call: { group: "tasks", label: "Call to make", icon: "fa-phone-volume", tone: "blue" },
  due: { group: "tasks", label: "Task due", icon: "fa-bell", tone: "red" },
  esc: { group: "escalations", label: "Escalated to you", icon: "fa-arrow-up", tone: "orange" },
  taken: { group: "takeovers", label: "Taken from you", icon: "fa-user-shield", tone: "orange" },
  taken_over: { group: "takeovers", label: "Lead taken over", icon: "fa-hand", tone: "orange" },
  bucket_taken: { group: "takeovers", label: "Taken from the Bucket", icon: "fa-inbox", tone: "green" },
  new: { group: "leads", label: "New lead", icon: "fa-user-plus", tone: "green" },
  moved: { group: "leads", label: "Assigned to you", icon: "fa-user-check", tone: "green" },
  away: { group: "away", label: "Away / coverage", icon: "fa-plane", tone: "purple" },
  duplicates: { group: "leads", label: "Duplicates", icon: "fa-clone", tone: "orange" },
  lead_merged: { group: "takeovers", label: "Lead merged", icon: "fa-code-merge", tone: "blue" },
  desk_no_outcome: { group: "tasks", label: "No Desk Log outcome", icon: "fa-clipboard-question", tone: "orange" },
  store_hours: { group: "other", label: "Store hours", icon: "fa-clock", tone: "orange" },
  ai_repairs: { group: "other", label: "Follow-up check", icon: "fa-screwdriver-wrench", tone: "blue" },
};

export const GROUPS = [["", "All"], ["person", "AI needs a person"], ["tasks", "Tasks"], ["leads", "New & assigned leads"],
  ["takeovers", "Taken over & reassigned"], ["escalations", "Escalations"], ["away", "Away & coverage"]];

export const kindOf = (k) => KINDS[k] || { group: "other", label: "Notice", icon: "fa-bell", tone: "blue" };

export function feedFrom(data) {
  if (!data) return [];
  const rows = [];
  for (const a of data.alerts?.items || []) rows.push({ key: a.key, kind: "alert", lead_id: a.lead_id, name: a.name, text: a.text || alertKind(a.kind).label, whose: a.whose, at: a.at });
  for (const t of data.calls?.items || []) rows.push({ key: t.key, kind: "call", lead_id: t.lead_id, name: t.name, text: t.reason, whose: t.whose, at: t.due_at });
  for (const t of data.due?.items || []) rows.push({ key: t.key, kind: "due", lead_id: t.lead_id, name: t.name, text: t.text, at: t.at });
  for (const t of data.escalated?.items || []) rows.push({ key: t.key, kind: "esc", lead_id: t.lead_id, name: t.name, text: `${t.by || "Staff"} escalated: ${t.text}`, at: t.at });
  for (const t of data.taken?.items || []) rows.push({ key: t.key, kind: "taken", lead_id: t.lead_id, name: t.name, text: `${t.by || "A manager"} took it over${t.why ? `: ${t.why}` : ""}`, at: t.at });
  for (const l of data.new_leads?.items || []) rows.push({ key: l.key, kind: l.why === "reassigned" ? "moved" : "new", lead_id: l.lead_id, name: l.name,
    text: l.why === "reassigned" ? `Reassigned to you${l.by ? ` by ${l.by}` : ""}` : "New lead came in", at: l.at });
  for (const n of data.stored?.items || []) rows.push({ key: n.key, kind: n.kind, lead_id: n.lead_id, name: n.name, text: n.text, at: n.at, read: n.read, href: n.href || null });
  return rows.sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0));
}

export function feedCount(data) {
  if (!data) return 0;
  return (data.alerts?.count || 0) + (data.calls?.count || 0) + (data.new_leads?.count || 0) + (data.taken?.count || 0)
    + (data.escalated?.count || 0) + (data.due?.count || 0) + (data.stored?.count || 0);
}

export async function clearFeed(body) {
  const res = await fetch("/api/topbar/clear", { method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("dealertoken")}` }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error("not cleared");
}

export function whenText(at) {
  if (!at) return "";
  const d = new Date(at);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins >= 0 && mins < 1) return "just now";
  if (mins >= 0 && mins < 60) return `${mins} min ago`;
  if (mins >= 0 && mins < 24 * 60) return `${Math.round(mins / 60)} h ago`;
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
