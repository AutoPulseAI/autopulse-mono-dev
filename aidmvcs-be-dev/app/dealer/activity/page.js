"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Form, Spinner } from "react-bootstrap";
import { aiFetch, leadHref } from "../ai/components/aiShared";

const TYPES = [["", "Everything", "fa-list"], ["text", "Texts", "fa-comment-sms"], ["email", "Emails", "fa-envelope"], ["note", "Notes", "fa-note-sticky"],
  ["status", "Status changes", "fa-sliders"], ["reassign", "Take overs & reassignments", "fa-people-arrows"], ["checkin", "Check-ins", "fa-user-check"],
  ["away", "Away & back", "fa-plane"], ["other", "Other", "fa-ellipsis"]];
const ICON = Object.fromEntries(TYPES.map(([k, , i]) => [k, i]));

const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const local = (d) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };

function say(r) {
  const who = r.actor || "Someone";
  const lead = r.lead_name ? ` ${r.lead_name}` : r.lead_id ? " a lead" : "";
  switch (r.action) {
    case "text_sent": return `${who} texted${lead}`;
    case "email_sent": return `${who} emailed${lead}`;
    case "note_added": return `${who} added a note on${lead}`;
    case "status_changed": return `${who} changed${lead}'s status${r.from || r.to ? `: ${r.from || "-"} → ${r.to || "-"}` : ""}`;
    case "lead_reassigned": return r.detail === "Taken over" ? `${who} took over${lead} from ${r.from || "someone"}`
      : String(r.detail || "").includes("Bucket") ? `${who} took${lead} from the Bucket` : `${who} reassigned${lead}: ${r.from || "nobody"} → ${r.to || "nobody"}`;
    case "showroom_check_in": return `${who} checked in${lead}`;
    case "ai_suppressed_today": return `${who} suppressed the AI for today on${lead}`;
    case "ai_hold_released": return `${r.actor ? `${who} started the AI` : "The AI started"} on${lead}${r.detail === "customer replied" ? " (the customer wrote in)" : r.detail === "time" ? " (opening time)" : ""}`;
    case "desk_log_check_in_deleted": return `${who} deleted the check-in of${lead}${r.detail ? ` (${r.detail})` : ""}`;
    case "lead_merged": return `${who} merged a duplicate lead into${lead}`;
    case "lead_merged_away": return `${who} merged${lead} into ${r.to || "another lead"}`;
    case "lead_unmerged": return `${who} unmerged${lead} and ${r.to || "another lead"}`;
    case "not_duplicate": return `${who} marked${lead} as not a duplicate`;
    case "customer_merged": return `${who} merged the customer ${r.from || ""} into another profile`;
    case "customer_merge_undone": return `${who} undid a customer merge (${r.to || "customer"})`;
    case "went_away": return `${who} went away (${r.detail || "away"})`;
    case "came_back": return `${who} came back ${r.detail || ""}`;
    default: return `${who}: ${String(r.action || "").replace(/_/g, " ")}${lead}${r.detail ? ` – ${r.detail}` : ""}`;
  }
}

export default function ActivityPage() {
  const [from, setFrom] = useState(() => local(dayStart(new Date())));
  const [to, setTo] = useState(() => local(new Date(Date.now() + 60000)));
  const [type, setType] = useState("");
  const [actor, setActor] = useState("");
  const [dept, setDept] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    setLoading(true); setError(null);
    const p = new URLSearchParams({ from: new Date(from).toISOString(), to: new Date(to).toISOString() });
    if (type) p.set("type", type);
    if (actor) p.set("actor", actor);
    if (dept) p.set("department", dept);
    aiFetch(`/api/activity?${p}`).then(setData).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, [from, to, type, actor, dept]);
  useEffect(() => { load(); }, [load]);

  const preset = (days) => { setFrom(local(dayStart(new Date(Date.now() - days * 86400000)))); setTo(local(new Date(Date.now() + 60000))); };

  return (
    <div className="page_content np_page">
      <div className="page_head d-flex align-items-center flex-wrap gap-2">
        <h3 className="page_title mb-0"><i className="fa-regular fa-clock-rotate-left me-2" />Activity</h3>
        <span className="text-muted small">Who did what in the dealership</span>
      </div>
      <div className="page_body">
        <div className="np_filters">
          <button type="button" className="np_chip" onClick={() => preset(0)}>Today</button>
          <button type="button" className="np_chip" onClick={() => preset(1)}>Since yesterday</button>
          <button type="button" className="np_chip" onClick={() => preset(7)}>Last 7 days</button>
          <Form.Control size="sm" type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} style={{ maxWidth: 210 }} aria-label="From" />
          <span className="small text-muted">to</span>
          <Form.Control size="sm" type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} style={{ maxWidth: 210 }} aria-label="To" />
          <Form.Select size="sm" value={actor} onChange={(e) => setActor(e.target.value)} style={{ maxWidth: 200 }} aria-label="Person">
            <option value="">Everyone</option>
            {(data?.people || []).map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
          </Form.Select>
          <Form.Select size="sm" value={dept} onChange={(e) => setDept(e.target.value)} style={{ maxWidth: 160 }} aria-label="Department">
            <option value="">All departments</option><option value="sales">Sales</option><option value="service">Service</option>
          </Form.Select>
        </div>
        <div className="np_filters">
          {TYPES.map(([k, l, i]) => (
            <button type="button" key={k || "all"} className={`np_chip${type === k ? " on" : ""}`} onClick={() => setType(k)}>
              <i className={`fa-solid ${i} me-1`} />{l}{data?.counts && k && data.counts[k] ? ` (${data.counts[k]})` : ""}
            </button>
          ))}
        </div>
        {error && <div className="alert alert-warning small">{error}</div>}
        {loading && !data ? <Spinner size="sm" animation="border" /> : data && (
          <div className="np_list">
            {!data.rows.length && <div className="nb_empty"><i className="fa-regular fa-circle-check" />Nothing happened in this time.</div>}
            {data.rows.map((r) => (
              <div key={r.key} className="np_row">
                <span className="nb_icon blue"><i className={`fa-solid ${ICON[r.type] || "fa-circle"}`} /></span>
                <span className="nb_body">
                  <span className="nb_text" style={{ fontSize: 14, color: "#111827" }}>{say(r)}</span>
                  <span className="nb_meta">{new Date(r.at).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                </span>
                {r.lead_id && <span className="np_actions"><Link href={leadHref(r.lead_id)} className="btn btn-sm btn-outline-custom">Open lead</Link></span>}
              </div>
            ))}
          </div>
        )}
        {data && data.total > data.rows.length && <div className="small text-muted mt-2">Showing the newest {data.rows.length} of {data.total}. Pick a shorter time to see the rest.</div>}
      </div>
    </div>
  );
}
