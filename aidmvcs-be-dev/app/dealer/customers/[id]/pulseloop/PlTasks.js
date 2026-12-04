"use client";
// Open Tasks on the PulseLoop360 profile (Betsy's mock-up: a card per task - red bar, icon, "Reminder: Outbound Call",
// due date, "Open / Sales Follow-Up", the description). Same tasks and the same actions as the classic profile's Open
// tasks (app/dealer/customers/[id]/components/OpenTasks.js): Add Task, Open, Complete call / Done, Dismiss.
import { useState } from "react";
import Link from "next/link";
import { useCan } from "../../../../hooks/PermissionsContext";
import DismissTaskModal, { DISMISS_TASKS } from "../../../components/DismissTaskModal";
import AddTaskModal from "../../../components/AddTaskModal";
import CallOutcomeModal from "../../../ai/components/CallOutcomeModal";
import { aiFetch } from "../../../ai/components/aiShared";

const KIND = {
  call: { title: "Call Task: Outbound Call", icon: "fa-phone-volume", href: (t) => `/dealer/ai/actions?tab=tasks${t.missed ? "&status=missed" : ""}` },
  appt: { title: "Appointment", icon: "fa-calendar-check", href: () => "/dealer/booking" },
  followup: { title: "AI Follow-Up: Next Message", icon: "fa-robot", href: (t) => `/dealer/leads?lead=${t.lead_id}` },
  reminder: { title: "Reminder", icon: "fa-bell", href: (t) => `/dealer/leads?lead=${t.lead_id}` },
};
const due = (v) => (v ? new Date(v).toLocaleString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" }) : null);

export default function PlTasks({ tasks = [], dealerId, onChanged, leads = [], staffList = [], customerName = "" }) {
  const canDismiss = useCan(DISMISS_TASKS);
  const [dismissing, setDismissing] = useState(null);
  const [calling, setCalling] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const deptOf = (t) => {
    const lead = leads.find((l) => String(l._id) === String(t.lead_id));
    const d = lead?.department || (lead?.lead_type === "service" ? "service" : "sales");
    return `${d.charAt(0).toUpperCase()}${d.slice(1)}`;
  };
  const complete = async (t) => {
    setError("");
    if (t.kind === "call") {
      setCalling({ id: t.id, lead_id: t.lead_id, phone: t.phone || "", customer_name: customerName, dealer_id: dealerId });
      return;
    }
    setBusy(t.id);
    try {
      await aiFetch(`/api/leads/${t.lead_id}/opportunity`, { method: "POST", body: JSON.stringify({ action: "reminder_done", reminder_id: t.id }) });
      onChanged?.();
    } catch (e) { setError(e.message); } finally { setBusy(null); }
  };
  return (
    <div className="pl_card">
      <div className="pl_card_head" style={{ borderBottom: 0 }}>
        <h4>Open Tasks ({tasks.length})</h4>
        <button type="button" className="pl_btn" onClick={() => setAdding(true)}><i className="fa-solid fa-plus" />Add Task</button>
      </div>
      {error && <div className="alert alert-danger py-1 px-2 small mx-3">{error}</div>}
      {!tasks.length && <div className="pl_empty px-3 pb-3">None - no calls, reminders or appointments waiting.</div>}
      {tasks.map((t, i) => {
        const k = KIND[t.kind] || KIND.followup;
        const urgent = t.missed || t.kind === "call" || t.kind === "reminder";
        return (
          <div className="pl_task" key={`${t.kind}-${t.lead_id}-${i}`}>
            <div className={`pl_task_bar${urgent ? "" : " ok"}`} />
            <div className="pl_task_icon"><span><i className={`fa-solid ${k.icon}`} /></span></div>
            <div className="pl_task_body">
              <div className="pl_task_title">
                <span>{k.title}</span>
                {t.at && <span className="due">{t.kind === "call" && t.missed ? "Was due" : "Due"}: {t.at_label || due(t.at)}</span>}
              </div>
              <div><span className={`pl_task_state${t.missed ? "" : " ok"}`}>{t.missed ? "Missed" : "Open"}</span>
                {" / "}{deptOf(t)} {t.kind === "appt" ? "Appointment" : "Follow-Up"}{t.who ? ` · ${t.kind === "call" || t.kind === "reminder" ? "Assigned to " : ""}${t.who}` : ""}</div>
              {t.text && <div className="mt-1">Task Description: {t.text}</div>}
              <div className="pl_task_actions">
                <Link href={k.href(t)}>Go to task <i className="fa-solid fa-arrow-up-right-from-square" style={{ fontSize: 11 }} /></Link>
                {onChanged && t.id && (t.kind === "call" || t.kind === "reminder") && (
                  <button type="button" className="pl_btn pl_btn_sm pl_btn_ok" disabled={busy === t.id} onClick={() => complete(t)}
                    title={t.kind === "call" ? "Record how the call went; this completes the task" : "Mark this reminder done"}>
                    <i className="fa-solid fa-check" />{t.kind === "call" ? "Complete call" : "Done"}</button>
                )}
                {canDismiss && t.id && (t.kind === "call" || t.kind === "reminder") && (
                  <button type="button" className="btn btn-link btn-sm p-0 text-danger" onClick={() => setDismissing(t)}
                    title="Close this task without doing it">Dismiss</button>
                )}
              </div>
            </div>
          </div>
        );
      })}
      <AddTaskModal show={adding} leads={leads} staff={staffList} onHide={() => setAdding(false)}
        onDone={() => { setAdding(false); onChanged?.(); }} />
      <DismissTaskModal task={dismissing} dealerId={dealerId} onHide={() => setDismissing(null)}
        onDone={() => { setDismissing(null); onChanged?.(); }} />
      <CallOutcomeModal show={Boolean(calling)} task={calling} dealerId={dealerId}
        onDone={() => { setCalling(null); onChanged?.(); }} onNotCalled={() => setCalling(null)} />
    </div>
  );
}
