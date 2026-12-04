"use client";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Form, Spinner } from "react-bootstrap";
import { teamFetch } from "../../staff/team";
import RulesTab from "./components/RulesTab";
import { CoverageTab, GroupsTab, HistoryTab, MoveBox } from "./components/OtherTabs";
import "../../staff/employees.css";
import "./assignment.css";

const TABS = [["rules", "Lead Assignment Rules", "fa-user"], ["groups", "Assignment Groups", "fa-user-group"], ["coverage", "Coverage & Fallback", "fa-users-gear"], ["history", "Assignment History", "fa-clock-rotate-left"]];

function AssignmentPage() {
  const router = useRouter();
  const params = useSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState(params.get("tab") || "rules");
  const [pick, setPick] = useState(null);
  const [toast, setToast] = useState(null);
  const [switching, setSwitching] = useState(false);
  const moveIds = (params.get("move") || "").split(",").filter((x) => /^[a-f0-9]{24}$/.test(x));
  const [showMove, setShowMove] = useState(moveIds.length > 0);

  const load = useCallback(async () => {
    try { setData(await teamFetch("/api/lead-assignment")); setError(null); } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t); }, [toast]);

  const go = (k) => {
    setTab(k);
    const url = new URL(window.location.href);
    if (k === "rules") url.searchParams.delete("tab"); else url.searchParams.set("tab", k);
    window.history.replaceState(null, "", url);
  };
  const closeMove = () => {
    setShowMove(false);
    const url = new URL(window.location.href); url.searchParams.delete("move"); window.history.replaceState(null, "", url);
  };
  const toggle = async (on) => {
    if (on && !window.confirm("Turn on automatic assigning? From now on every new lead that matches a rule gets an owner straight away instead of waiting in the Bucket.")) return;
    setSwitching(true);
    try { await teamFetch("/api/lead-assignment", { method: "PUT", body: JSON.stringify({ enabled: on }) }); setToast(on ? "Automatic assigning is on" : "Automatic assigning is off"); await load(); }
    catch (e) { setToast(e.message); } finally { setSwitching(false); }
  };

  if (error) return <div className="page_content"><div className="alert alert-warning m-3">{error}</div></div>;
  if (!data) return <div className="page_content"><div className="p-4"><Spinner size="sm" animation="border" /></div></div>;

  return (
    <div className="page_content emp_page la_page">
      <div className="emp_sticky">
        <div className="emp_head">
          <i className="fa-solid fa-arrows-spin emp_head_icon" />
          <div>
            <h3>Lead Assignment Rules</h3>
            <p>Automatically route new leads to the right team, based on your business rules.</p>
          </div>
        </div>
        <div className="emp_tabs">
          {TABS.map(([k, l, icon]) => (
            <button type="button" key={k} className={tab === k ? "on" : ""} onClick={() => go(k)}><i className={`fa-solid ${icon}`} />{l}</button>
          ))}
        </div>
      </div>

      <div className="la_stats">
        <div className="emp_stat la_status">
          <div>
            <small>Assignment Status</small>
            <div className="d-flex align-items-center gap-2">
              <Form.Check type="switch" id="la-enabled" className="emp_sw" checked={data.settings.enabled} disabled={switching || !data.me.top}
                onChange={(e) => toggle(e.target.checked)} aria-label="Automatic assigning" />
              <b className={data.settings.enabled ? "text-success" : "text-muted"}>{data.settings.enabled ? "Active" : "Off"}</b>
            </div>
            <span className="la_stat_note">{data.settings.enabled ? "New leads get an owner by your rules" : "New leads wait in the Bucket"}</span>
          </div>
        </div>
        <div className="emp_stat"><i className="fa-solid fa-layer-group" /><div><small>Total Rules</small><b>{data.counts.rules}</b></div></div>
        <div className="emp_stat"><i className="fa-solid fa-users" /><div><small>Active Groups</small><b>{data.counts.active_groups}</b></div></div>
        <button type="button" className="emp_stat la_stat_link" onClick={() => router.push("/dealer/leads?assignment=unassigned")}>
          <i className="fa-regular fa-circle-exclamation" /><div><small>Unassigned Leads</small><b>{data.counts.unassigned}</b></div>
        </button>
      </div>
      {!data.settings.enabled && (
        <div className="alert alert-light small py-2 la_off_note">
          <i className="fa-regular fa-circle-info me-2" />Automatic assigning is <b>off</b>: new leads go to the Bucket and managers assign them by hand. Set up your rules, then switch it on.
          {!data.me.top && " Only the General Manager or the dealership account can switch it on."}
        </div>
      )}

      {showMove && <MoveBox data={data} fromIds={moveIds} onClose={closeMove} notify={setToast} reload={load} />}

      {tab === "rules" && <RulesTab data={data} reload={load} notify={setToast} pick={pick} setPick={setPick} />}
      {tab === "groups" && <GroupsTab data={data} reload={load} notify={setToast} />}
      {tab === "coverage" && <CoverageTab data={data} />}
      {tab === "history" && <HistoryTab data={data} reload={load} notify={setToast} />}
      {toast && <div className="emp_toast">{toast}</div>}
    </div>
  );
}

export default function Page() {
  return <Suspense fallback={<div className="page_content p-4"><Spinner size="sm" animation="border" /></div>}><AssignmentPage /></Suspense>;
}
