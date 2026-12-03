"use client";
import Link from "next/link";
import { Button } from "react-bootstrap";
import "./matchBox.css";

const DEPT = { sales: "Sales", service: "Service", parts: "Parts" };
const since = (at) => (at ? new Date(at).toLocaleDateString("en-US", { month: "short", year: "numeric" }) : null);
const day = (at) => (at ? new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");

export default function MatchBox({ match, choice, onChoose }) {
  const list = match?.matches || [];
  if (!list.length) return null;
  const picked = list.find((m) => m._id === choice);

  if (choice) {
    return (
      <div className="lf_match lf_match_done">
        <i className="fa-solid fa-circle-check me-2 text-success" />
        {picked ? <>This lead will be added to <b>{picked.name || "the existing customer"}</b>.</> : <>A <b>new customer profile</b> will be created for this lead.</>}
        <Button size="sm" variant="link" className="ms-2 p-0" onClick={() => onChoose("")}>Change</Button>
      </div>
    );
  }

  return (
    <div className="lf_match">
      <div className="lf_match_head">
        <i className="fa-solid fa-user-group me-2" />
        <b>{list.length === 1 ? "This customer may already be in the CRM" : "This phone and email belong to different customers"}</b>
      </div>
      {match.conflict && <p className="small text-muted mb-2">Pick the customer this lead is for, or add a new customer.</p>}
      {list.map((m) => (
        <div key={m._id} className="lf_match_row">
          <div className="lf_match_who">
            <b>{m.name || "Unnamed customer"}</b>
            <span className="lf_match_meta">
              {[m.phone, m.email, since(m.since) && `Customer since ${since(m.since)}`].filter(Boolean).join(" · ")}
            </span>
            <span className="lf_match_on">Same {m.on.join(" and ")}</span>
            {m.dealership_history && <span className="lf_match_note">Has sales or service history: check it is the same person</span>}
            {m.open_leads.map((l) => (
              <div key={l._id} className="lf_match_lead">
                Open lead: {[l.vehicle || "No vehicle named", DEPT[l.department], l.owner || "No owner", l.status, day(l.created_at)].filter(Boolean).join(" · ")}
                <Link href={`/dealer/leads?lead=${l._id}`} className="ms-2">Open that lead</Link>
              </div>
            ))}
            {m.open_leads.length > 0 && <span className="lf_match_note">Same car? Open that lead instead. A second lead for the same car goes to Duplicates.</span>}
          </div>
          <div className="lf_match_actions">
            <Button size="sm" variant="custom" onClick={() => onChoose(m._id)}>Add lead to {m.name || "this customer"}</Button>
            <Link href={`/dealer/customers/${m._id}`} className="btn btn-sm btn-outline-custom">Open {m.name || "customer"}</Link>
          </div>
        </div>
      ))}
      <div className="lf_match_new">
        <Button size="sm" variant="outline-secondary" onClick={() => onChoose("new")}>Different person, new customer</Button>
        <span className="small text-muted ms-2">A manager will see it in Duplicates.</span>
      </div>
    </div>
  );
}
