"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button, Form, Spinner } from "react-bootstrap";
import { teamFetch, initials } from "../../../staff/team";
import Picker from "./Picker";
import { METHOD_INFO } from "./RulesTab";

const DEPT = { sales: "Sales", service: "Service" };

export function GroupsTab({ data, reload, notify }) {
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [q, setQ] = useState("");
  const byId = useMemo(() => new Map(data.staff.map((s) => [s._id, s])), [data.staff]);
  const list = data.groups.filter((g) => g.name.toLowerCase().includes(q.trim().toLowerCase()));

  const run = async (fn, msg) => {
    setBusy(true); setError(null);
    try { await fn(); notify(msg); await reload(); return true; } catch (e) { setError(e.message); return false; } finally { setBusy(false); }
  };

  return (
    <div className="emp_card">
      <div className="d-flex align-items-center gap-2 mb-3 flex-wrap">
        <h6 className="mb-0 me-auto">Assignment Groups</h6>
        <Form.Control size="sm" style={{ maxWidth: 240 }} placeholder="Search groups..." value={q} onChange={(e) => setQ(e.target.value)} />
        <Button size="sm" variant="custom" onClick={() => setEdit({ name: "", members: [] })}><i className="fa-solid fa-plus me-1" />New Group</Button>
      </div>
      <p className="small text-muted">A group is a saved team, e.g. &quot;Internet Team&quot;. Add it to a rule once; when people join or leave the group, every rule using it follows.</p>
      {error && <div className="alert alert-danger small py-2">{error}</div>}
      {edit && (
        <div className="la_box mb-3">
          <div className="la_box_title">{edit._id ? `Edit ${edit.name}` : "New group"}</div>
          <div className="d-flex gap-2 align-items-center flex-wrap mb-2">
            <Form.Control size="sm" style={{ maxWidth: 260 }} placeholder="Group name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            <Button size="sm" variant="outline-custom" onClick={() => setEdit({ ...edit, picking: true })}><i className="fa-solid fa-user-plus me-1" />Pick people ({edit.members.length})</Button>
          </div>
          <div className="la_chips mb-2">{edit.members.map((id) => byId.get(id) && <span key={id} className="la_chip">{byId.get(id).name}
            <button type="button" aria-label="Remove" onClick={() => setEdit({ ...edit, members: edit.members.filter((x) => x !== id) })}>×</button></span>)}</div>
          <div className="d-flex gap-2">
            <Button size="sm" variant="outline-secondary" onClick={() => setEdit(null)}>Cancel</Button>
            <Button size="sm" variant="custom" disabled={busy || edit.name.trim().length < 2 || !edit.members.length}
              onClick={async () => { const ok = await run(() => teamFetch("/api/lead-assignment/groups", { method: edit._id ? "PUT" : "POST", body: JSON.stringify({ id: edit._id, name: edit.name, members: edit.members }) }), "Group saved"); if (ok) setEdit(null); }}>
              {busy && <Spinner size="sm" animation="border" className="me-1" />}Save group</Button>
          </div>
          <Picker show={!!edit.picking} onHide={() => setEdit({ ...edit, picking: false })} data={{ ...data, groups: [] }} reload={reload} title="People in this group"
            value={{ members: edit.members, groups: [] }} onDone={(v) => setEdit({ ...edit, members: v.members, picking: false })} />
        </div>
      )}
      {!list.length && <div className="text-muted small">{data.groups.length ? "No group matches." : "No groups yet. Press New Group."}</div>}
      <div className="la_groups">
        {list.map((g) => (
          <div key={g._id} className="la_group">
            <div className="d-flex align-items-center gap-2 mb-2">
              <i className="fa-solid fa-users text-primary" />
              <b className="me-auto">{g.name}</b>
              <span className="small text-muted">{g.members.length} {g.members.length === 1 ? "person" : "people"}</span>
            </div>
            <div className="la_chips mb-2">{g.members.map((id) => byId.get(id) && (
              <span key={id} className={`la_chip${byId.get(id).away ? " away" : ""}`} title={byId.get(id).away ? "Away" : ""}><span className="emp_av xs">{initials(byId.get(id).name)}</span>{byId.get(id).name}</span>
            ))}</div>
            <div className="small text-muted mb-2">{g.used_by.length ? `Used by: ${g.used_by.join(", ")}` : "Not used by any rule yet"}</div>
            <div className="d-flex gap-2">
              <Button size="sm" variant="outline-custom" onClick={() => setEdit({ _id: g._id, name: g.name, members: g.members })}>Edit</Button>
              <Button size="sm" variant="outline-danger" disabled={busy}
                onClick={() => { if (window.confirm(`Delete the group ${g.name}?`)) run(() => teamFetch("/api/lead-assignment/groups", { method: "DELETE", body: JSON.stringify({ id: g._id }) }), "Group deleted"); }}>Delete</Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function CoverageTab({ data }) {
  const levelName = { bdc: "BDC agent", manager: "Manager", gm: "General Manager" };
  const card = (dept) => {
    const steps = [
      ["bdc", data.staff.filter((s) => s.level === "bdc" && s.departments.includes(dept))],
      ["manager", data.staff.filter((s) => s.level === "manager" && s.departments.includes(dept))],
      ["gm", data.staff.filter((s) => s.level === "gm")],
    ];
    return (
      <div key={dept} className="emp_card">
        <h6 className="mb-3"><i className={`fa-solid ${dept === "sales" ? "fa-car" : "fa-wrench"} me-2`} />{DEPT[dept]}</h6>
        <div className="la_chain">
          <div className="la_step"><div className="la_step_lbl">Rep (owner)</div><div className="small text-muted">No contact in the rule&apos;s days</div></div>
          {steps.map(([lvl, people]) => (
            <div key={lvl} className="la_step">
              <div className="la_step_lbl">{levelName[lvl]}</div>
              {!people.length && <div className="small text-muted">Nobody</div>}
              {people.map((p) => (
                <div key={p._id} className={`la_person${p.away || p.disabled ? " away" : ""}`}>
                  <span className="emp_av xs">{initials(p.name)}</span>{p.name}
                  {p.away && <small className="ms-1">· away{p.return_at ? `, back ${new Date(p.return_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}</small>}
                </div>
              ))}
            </div>
          ))}
          <div className="la_step"><div className="la_step_lbl">Bucket</div><div className="small text-muted">If nobody above is free</div></div>
        </div>
      </div>
    );
  };
  return (
    <>
      <div className="small text-muted mb-2">Where a lead goes when its owner hasn&apos;t contacted the customer within the rule&apos;s days. BDC agents take turns; anyone away is skipped. The AI keeps working the lead the whole time.
        When everyone on a rule is away and &quot;Include manager if no one is available&quot; is ticked, a new lead goes straight to the manager.</div>
      <div className="la_cover">{data.me.departments.map(card)}</div>
    </>
  );
}

const KIND = { auto: ["Assigned", "fa-wand-magic-sparkles", "blue"], escalation: ["No response, moved up", "fa-arrow-up", "orange"], move: ["Moved by a manager", "fa-people-arrows", "purple"],
  manual_queue: ["Left in Bucket", "fa-inbox", "gray"], undo: ["Undone", "fa-rotate-left", "gray"] };

export function HistoryTab({ data, notify, reload }) {
  const [rows, setRows] = useState(null);
  const [f, setF] = useState({ kind: "", person: "", rule: "", from: "", to: "", page: 1 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    setError(null);
    const qs = new URLSearchParams(Object.entries({ ...f, from: f.from ? new Date(`${f.from}T00:00:00`).toISOString() : "", to: f.to ? new Date(`${f.to}T23:59:59`).toISOString() : "" }).filter(([, v]) => v));
    try { setRows(await teamFetch(`/api/lead-assignment/history?${qs}`)); } catch (e) { setError(e.message); }
  }, [f]);
  useEffect(() => { load(); }, [load]);
  const undo = async (body, label) => {
    if (!window.confirm(`Undo ${label}?`)) return;
    setBusy(true);
    try {
      const r = await teamFetch("/api/lead-assignment/undo", { method: "POST", body: JSON.stringify(body) });
      notify(`${r.undone} undone${r.kept.length ? `; kept: ${r.kept.slice(0, 3).join("; ")}${r.kept.length > 3 ? "…" : ""}` : ""}`);
      await load(); await reload();
    } catch (e) { notify(e.message); } finally { setBusy(false); }
  };
  const set = (p) => setF((x) => ({ ...x, ...p, page: p.page || 1 }));
  return (
    <div className="emp_card">
      <div className="la_filters">
        <Form.Select size="sm" value={f.kind} onChange={(e) => set({ kind: e.target.value })} aria-label="Type">
          <option value="">Everything</option>{Object.entries(KIND).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
        </Form.Select>
        <Form.Select size="sm" value={f.person} onChange={(e) => set({ person: e.target.value })} aria-label="Person">
          <option value="">Everyone</option>{data.staff.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
        </Form.Select>
        <Form.Select size="sm" value={f.rule} onChange={(e) => set({ rule: e.target.value })} aria-label="Rule">
          <option value="">All rules</option>{data.rules.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
        </Form.Select>
        <Form.Control size="sm" type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} aria-label="From" />
        <Form.Control size="sm" type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} aria-label="To" />
      </div>
      {error && <div className="alert alert-danger small py-2">{error}</div>}
      {!rows ? <Spinner size="sm" animation="border" /> : (
        <>
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead><tr><th>When</th><th>Lead</th><th>What</th><th>From → To</th><th>Rule / method</th><th>Why</th><th /></tr></thead>
              <tbody>
                {!rows.rows.length && <tr><td colSpan={7} className="text-center text-muted py-4">Nothing yet.</td></tr>}
                {rows.rows.map((r) => {
                  const [label, icon, tone] = KIND[r.kind] || [r.kind, "fa-circle", "gray"];
                  return (
                    <tr key={r._id} className={r.undone_at ? "text-muted" : ""}>
                      <td className="small text-nowrap">{new Date(r.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</td>
                      <td className="small">{r.lead_id ? <Link href={`/dealer/leads?lead=${r.lead_id}`}>{r.lead_name || "Lead"}</Link> : r.lead_name}</td>
                      <td><span className={`la_kind ${tone}`}><i className={`fa-solid ${icon} me-1`} />{label}</span>{r.undone_at && <div className="small">undone by {r.undone_by_name || "a manager"}</div>}</td>
                      <td className="small">{r.from_name || "—"} → {r.to_name || "Bucket"}</td>
                      <td className="small">{r.rule_name || (r.kind === "move" ? `by ${r.by_name || "a manager"}` : "—")}{r.method ? ` · ${METHOD_INFO.find(([k]) => k === r.method)?.[1] || r.method}` : ""}</td>
                      <td className="small">{r.why}</td>
                      <td className="text-end text-nowrap">
                        {r.can_undo && <Button size="sm" variant="outline-secondary" disabled={busy} onClick={() => undo({ event_id: r._id }, "this assignment")}>Undo</Button>}
                        {r.can_undo && r.batch_id && <Button size="sm" variant="link" disabled={busy} onClick={() => undo({ batch_id: r.batch_id }, "the whole move")}>Undo all</Button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {rows.pages > 1 && (
            <div className="emp_pager">
              <span className="text-muted small">Page {rows.page} of {rows.pages} · {rows.total} entries</span>
              <div className="emp_pages ms-auto">
                <button type="button" disabled={rows.page <= 1} onClick={() => set({ page: rows.page - 1 })} aria-label="Previous"><i className="fa-solid fa-chevron-left" /></button>
                <button type="button" disabled={rows.page >= rows.pages} onClick={() => set({ page: rows.page + 1 })} aria-label="Next"><i className="fa-solid fa-chevron-right" /></button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function MoveBox({ data, fromIds, onClose, notify, reload }) {
  const [to, setTo] = useState({ members: [], groups: [] });
  const [method, setMethod] = useState("round_robin");
  const [preview, setPreview] = useState(null);
  const [done, setDone] = useState(null);
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const byId = useMemo(() => new Map(data.staff.map((s) => [s._id, s])), [data.staff]);
  const from = fromIds.map((id) => byId.get(id)).filter(Boolean);
  const hasTo = to.members.length || to.groups.length;

  useEffect(() => {
    setPreview(null); setError(null);
    if (!hasTo || done) return;
    const t = setTimeout(async () => {
      try { setPreview(await teamFetch("/api/lead-assignment/move", { method: "POST", body: JSON.stringify({ from_ids: fromIds, to, method, preview: true }) })); }
      catch (e) { setError(e.message); }
    }, 250);
    return () => clearTimeout(t);
  }, [to, method, fromIds, hasTo, done]);

  const run = async () => {
    setBusy(true); setError(null);
    try {
      const r = await teamFetch("/api/lead-assignment/move", { method: "POST", body: JSON.stringify({ from_ids: fromIds, to, method, preview: false }) });
      setDone(r); notify(`${r.moved} leads moved`); await reload();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const undo = async () => {
    setBusy(true);
    try {
      const r = await teamFetch("/api/lead-assignment/undo", { method: "POST", body: JSON.stringify({ batch_id: done.batch_id }) });
      notify(`${r.undone} moved back${r.kept.length ? `; ${r.kept.length} kept (already worked)` : ""}`); setDone(null); await reload();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="emp_card la_move">
      <div className="d-flex align-items-start gap-2 mb-2">
        <i className="fa-solid fa-people-arrows la_move_icon" />
        <div className="me-auto">
          <h6 className="mb-0">Move open leads of {from.map((f) => f.name).join(", ") || "the picked people"}</h6>
          <div className="small text-muted">A one-time move. It does not change how new leads are assigned.</div>
        </div>
        <button type="button" className="btn-close" aria-label="Close" onClick={onClose} />
      </div>
      {done ? (
        <div className="alert alert-success d-flex align-items-center gap-2 flex-wrap mb-0">
          <span className="me-auto"><b>{done.moved} leads moved.</b> {done.summary.filter((s) => s.gets).map((s) => `${s.name} ${s.gets}`).join(", ")}. Everyone involved was told.</span>
          <Button size="sm" variant="outline-secondary" disabled={busy} onClick={undo}><i className="fa-solid fa-rotate-left me-1" />Undo</Button>
          <Button size="sm" variant="custom" onClick={onClose}>Done</Button>
        </div>
      ) : (
        <>
          <div className="la_move_row">
            <div>
              <div className="emp_lbl">To whom</div>
              <div className="la_chips">
                {to.groups.map((g) => { const grp = data.groups.find((x) => String(x._id) === g); return grp && <span key={g} className="la_chip group"><i className="fa-solid fa-users me-1" />{grp.name}</span>; })}
                {to.members.map((id) => byId.get(id) && <span key={id} className="la_chip">{byId.get(id).name}</span>)}
                <Button size="sm" variant="outline-custom" onClick={() => setPicker(true)}><i className="fa-solid fa-user-plus me-1" />{hasTo ? "Change" : "Pick people or a group"}</Button>
              </div>
            </div>
            <div>
              <div className="emp_lbl">How</div>
              <Form.Select size="sm" value={method} onChange={(e) => setMethod(e.target.value)} aria-label="How to share">
                {METHOD_INFO.filter(([k]) => k !== "manual").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Form.Select>
            </div>
          </div>
          {preview && (
            <div className="la_preview">
              <div className="small mb-1"><b>{preview.total}</b> open leads will move{preview.from.length > 1 ? ` (${preview.from.map((f) => `${f.name} ${f.open}`).join(", ")})` : ""}:</div>
              <div className="la_chips">{preview.summary.map((s) => <span key={s._id} className="la_chip">{s.name} <b className="ms-1">{s.gets}</b></span>)}</div>
              {preview.skipped_away.length > 0 && <div className="small text-muted mt-1">Skipped (away): {preview.skipped_away.join(", ")}</div>}
              {preview.skipped_other_department > 0 && <div className="small text-muted">{preview.skipped_other_department} leads in another department stay as they are.</div>}
            </div>
          )}
          {error && <div className="alert alert-danger small py-2 mt-2 mb-0">{error}</div>}
          <div className="d-flex gap-2 justify-content-end mt-2">
            <Button size="sm" variant="outline-secondary" onClick={onClose}>Cancel</Button>
            <Button size="sm" variant="custom" disabled={busy || !preview?.total} onClick={run}>{busy && <Spinner size="sm" animation="border" className="me-1" />}Move {preview?.total || ""} leads</Button>
          </div>
        </>
      )}
      <Picker show={picker} onHide={() => setPicker(false)} data={{ ...data, staff: data.staff.filter((s) => !fromIds.includes(s._id)) }} reload={reload} title="Move the leads to"
        value={to} onDone={(v) => { setTo(v); setPicker(false); }} />
    </div>
  );
}
