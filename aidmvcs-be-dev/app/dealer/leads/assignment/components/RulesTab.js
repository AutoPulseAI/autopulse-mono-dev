"use client";
import { useEffect, useMemo, useState } from "react";
import { Button, Form, Modal, Spinner } from "react-bootstrap";
import ActionMenu, { MenuDivider, MenuItem } from "../../../staff/components/ActionMenu";
import { teamFetch, initials } from "../../../staff/team";
import Picker from "./Picker";

export const ICONS = { globe: "fa-globe", wrench: "fa-wrench", phone: "fa-phone", users: "fa-users", star: "fa-star", car: "fa-car", envelope: "fa-envelope", bolt: "fa-bolt" };
export const METHOD_INFO = [
  ["round_robin", "Round Robin", "fa-arrows-rotate", "Distribute leads evenly among selected employees in a rotating order."],
  ["least_active", "Least Active", "fa-chart-simple", "Assign to the employee with the fewest active leads."],
  ["weighted", "Weighted", "fa-bullseye", "Distribute leads based on a set percentage (e.g., 70% to one person, 30% to another)."],
  ["previous_owner", "Previous Owner", "fa-user", "Assign to the last employee who worked the customer."],
  ["manual", "Manual Assignment", "fa-gear", "Do not auto-assign. Route to a manager for review."],
];
const DEPT = { sales: "Sales", service: "Service" };
const DAYS = Array.from({ length: 60 }, (_, i) => i + 1);

function when(d) {
  return d ? new Date(d).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
}

function pickFields(r) {
  return { name: r.name, icon: r.icon || "globe", department: r.department, sources: r.sources?.length ? r.sources : ["any"], method: r.method,
    members: (r.members || []).map(String), groups: (r.groups || []).map(String), weights: { ...(r.weights || {}) }, skip_away: r.skip_away !== false,
    include_manager: r.include_manager === true, reassign_on: r.reassign_on !== false, reassign_days: r.reassign_days || 30, notify: r.notify !== false, active: r.active !== false };
}

export default function RulesTab({ data, reload, notify, pick, setPick }) {
  const rule = data.rules.find((r) => String(r._id) === pick) || null;
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [picker, setPicker] = useState(false);
  const [adding, setAdding] = useState(null);
  const [renaming, setRenaming] = useState(null);

  useEffect(() => { if (!pick && data.rules.length) setPick(String(data.rules[0]._id)); }, [data.rules, pick, setPick]);
  useEffect(() => { setDraft(rule ? pickFields(rule) : null); setError(null); }, [rule?._id, data]);

  const dirty = rule && draft && JSON.stringify(pickFields(rule)) !== JSON.stringify(draft);
  const set = (p) => setDraft((d) => ({ ...d, ...p }));
  const editable = rule?.can_edit;
  const staffById = useMemo(() => new Map(data.staff.map((s) => [s._id, s])), [data.staff]);
  const groupById = useMemo(() => new Map(data.groups.map((g) => [String(g._id), g])), [data.groups]);

  const rows = useMemo(() => {
    if (!draft) return [];
    const out = new Map();
    draft.members.forEach((id) => { if (staffById.get(id)) out.set(id, { ...staffById.get(id), via: [] }); });
    draft.groups.forEach((gid) => (groupById.get(gid)?.members || []).forEach((id) => {
      const s = staffById.get(id);
      if (!s) return;
      const row = out.get(id) || { ...s, via: [], groupOnly: true };
      row.via = [...row.via, groupById.get(gid).name];
      out.set(id, row);
    }));
    draft.members.forEach((id) => { if (out.get(id)) out.get(id).groupOnly = false; });
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [draft, staffById, groupById]);

  const newInDept = useMemo(() => {
    if (!draft) return [];
    const inRule = new Set(rows.map((r) => r._id));
    return (data.defaults[draft.department] || []).filter((id) => !inRule.has(id));
  }, [draft, rows, data.defaults]);

  const weightTotal = draft?.method === "weighted" ? rows.reduce((t, r) => t + (Number(draft.weights[r._id]) || 0), 0) : 0;

  const run = async (fn, msg) => {
    setSaving(true); setError(null);
    try { const r = await fn(); if (msg) notify(msg); await reload(); return r; } catch (e) { setError(e.message); return null; } finally { setSaving(false); }
  };
  const save = () => run(() => teamFetch("/api/lead-assignment/rules", { method: "PUT", body: JSON.stringify({ id: rule._id, ...draft }) }), "Rule saved");
  const order = (target, dir) => {
    const ids = data.rules.map((r) => String(r._id));
    const i = ids.indexOf(String(target._id));
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    run(() => teamFetch("/api/lead-assignment/rules", { method: "PATCH", body: JSON.stringify({ order: ids }) }), "Order saved");
  };
  const quick = (r, patch, msg) => run(() => teamFetch("/api/lead-assignment/rules", { method: "PUT", body: JSON.stringify({ id: r._id, ...patch }) }), msg);
  const remove = (r) => {
    if (!window.confirm(`Delete the rule "${r.name}"? Leads it would have matched go to the next rule or the Bucket.`)) return;
    run(() => teamFetch("/api/lead-assignment/rules", { method: "DELETE", body: JSON.stringify({ id: r._id }) }), "Rule deleted").then(() => setPick(null));
  };
  const add = () => run(async () => {
    const r = await teamFetch("/api/lead-assignment/rules", { method: "POST", body: JSON.stringify(adding) });
    setAdding(null); setPick(String(r.rule._id));
  }, "Rule added");

  const chips = draft?.sources.includes("any") ? ["any"] : draft?.sources || [];
  const sourceChoices = data.sources.filter((s) => !chips.includes(s));

  return (
    <div className="la_main">
      <div className="emp_card la_rules">
        <div className="d-flex align-items-center mb-2">
          <h6 className="mb-0">Assignment Rules</h6>
          {data.me.departments.length > 0 && (
            <Button size="sm" variant="custom" className="ms-auto" onClick={() => { setError(null); setAdding({ name: "", department: data.me.departments[0], icon: "globe", method: "round_robin" }); }}>
              <i className="fa-solid fa-plus me-1" />Add Rule</Button>
          )}
        </div>
        {!data.rules.length && <div className="text-muted small">No rules yet.</div>}
        {data.rules.map((r, i) => (
          <div key={r._id} className={`la_rule${pick === String(r._id) ? " on" : ""}${r.active === false ? " off" : ""}`}>
            <button type="button" className="la_rule_btn" onClick={() => setPick(String(r._id))}>
              <i className={`fa-solid ${ICONS[r.icon] || "fa-globe"} la_rule_icon`} />
              <span className="me-auto text-start">
                <b>{r.name}</b>
                <small>{data.methods[r.method]} • {DEPT[r.department]}{r.active === false ? " • Off" : ""}</small>
              </span>
            </button>
            {r.can_edit && (
              <ActionMenu label={`Actions for ${r.name}`} buttonClass="emp_dots" width={210} button={<i className="fa-solid fa-ellipsis" />}>
                <MenuItem icon="fa-regular fa-pen" onClick={() => { setPick(String(r._id)); setRenaming({ id: r._id, name: r.name, icon: r.icon || "globe" }); }}>Rename / icon</MenuItem>
                <MenuItem icon="fa-solid fa-arrow-up" disabled={i === 0} onClick={() => order(r, -1)}>Move up</MenuItem>
                <MenuItem icon="fa-solid fa-arrow-down" disabled={i === data.rules.length - 1} onClick={() => order(r, 1)}>Move down</MenuItem>
                <MenuItem icon={r.active === false ? "fa-regular fa-circle-play" : "fa-regular fa-circle-pause"} onClick={() => quick(r, { active: r.active === false }, r.active === false ? "Rule turned on" : "Rule turned off")}>
                  {r.active === false ? "Turn on" : "Turn off"}</MenuItem>
                <MenuDivider />
                <MenuItem icon="fa-regular fa-trash" danger onClick={() => remove(r)}>Delete</MenuItem>
              </ActionMenu>
            )}
          </div>
        ))}
        {data.rules.length > 1 && <div className="small text-muted mt-2">Rules are checked from the top. A new lead follows the first rule that matches its source and department; no match goes to the Bucket.</div>}
      </div>

      <div className="emp_card la_detail">
        {!rule || !draft ? <div className="text-muted">Pick a rule.</div> : (
          <>
            <div className="la_detail_head">
              <i className={`fa-solid ${ICONS[draft.icon] || "fa-globe"} la_detail_icon`} />
              <div className="me-auto">
                <div className="d-flex align-items-center gap-2 flex-wrap">
                  <h5 className="mb-0">{draft.name}</h5>
                  <span className={`emp_status ${draft.active ? "active" : "away"}`}>{draft.active ? "Active" : "Off"}</span>
                </div>
                <div className="small text-muted">Assigns {chips.includes("any") ? "every" : chips.join(", ")} {DEPT[draft.department].toLowerCase()} lead using {data.methods[draft.method]}.</div>
              </div>
              {editable && <Button size="sm" variant="outline-secondary" onClick={() => setRenaming({ id: rule._id, name: draft.name, icon: draft.icon })}><i className="fa-regular fa-pen me-1" />Edit Rule</Button>}
            </div>
            {!editable && <div className="alert alert-light small py-2">This rule is for another department, so you can look but not change it.</div>}

            <div className="la_box">
              <div className="la_box_title"><i className="fa-regular fa-sliders me-2" />Rule Details</div>
              <div className="la_field">
                <label>Lead Source(s)</label>
                <div className="la_chips">
                  {chips.map((c) => (
                    <span key={c} className="la_chip">{c === "any" ? "Any source" : c}
                      {editable && c !== "any" && <button type="button" aria-label={`Remove ${c}`} onClick={() => { const next = chips.filter((x) => x !== c); set({ sources: next.length ? next : ["any"] }); }}>×</button>}
                    </span>
                  ))}
                  {editable && (
                    <Form.Select size="sm" className="la_chip_add" value="" aria-label="Add a lead source"
                      onChange={(e) => { const v = e.target.value; if (!v) return; set({ sources: v === "any" ? ["any"] : [...chips.filter((x) => x !== "any"), v] }); }}>
                      <option value="">+ Add source</option>
                      {!chips.includes("any") && <option value="any">Any source</option>}
                      {sourceChoices.map((s) => <option key={s} value={s}>{s}</option>)}
                    </Form.Select>
                  )}
                </div>
              </div>
              <div className="la_field">
                <label>Department</label>
                <Form.Select size="sm" value={draft.department} disabled={!editable} onChange={(e) => set({ department: e.target.value })}>
                  {Object.entries(DEPT).map(([k, l]) => <option key={k} value={k} disabled={!data.me.departments.includes(k)}>{l}</option>)}
                </Form.Select>
              </div>
              <div className="la_field">
                <label>Assignment Method</label>
                <Form.Select size="sm" value={draft.method} disabled={!editable} onChange={(e) => set({ method: e.target.value })}>
                  {METHOD_INFO.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Form.Select>
              </div>
              <div className="la_field">
                <label>Apply To</label>
                <div className="d-flex align-items-center gap-3 flex-wrap">
                  <Form.Select size="sm" value="new" disabled style={{ maxWidth: 200 }}><option value="new">New Leads Only</option></Form.Select>
                  <Form.Check type="checkbox" id="la-skip" label="Skip employees who are Away" checked={draft.skip_away} disabled={!editable} onChange={(e) => set({ skip_away: e.target.checked })} />
                </div>
              </div>
            </div>

            <div className="la_box">
              <div className="la_box_title d-flex align-items-center">
                <span className="me-auto"><i className="fa-solid fa-users me-2" />Assigned To ({rows.length})</span>
                {editable && <Button size="sm" variant="outline-custom" onClick={() => setPicker(true)}><i className="fa-solid fa-plus me-1" />Add / Remove</Button>}
              </div>
              {draft.groups.length > 0 && (
                <div className="la_chips mb-2">
                  {draft.groups.map((gid) => groupById.get(gid) && (
                    <span key={gid} className="la_chip group"><i className="fa-solid fa-users me-1" />{groupById.get(gid).name} ({groupById.get(gid).members.length})
                      {editable && <button type="button" aria-label="Remove group" onClick={() => set({ groups: draft.groups.filter((x) => x !== gid) })}>×</button>}
                    </span>
                  ))}
                </div>
              )}
              {editable && newInDept.length > 0 && (
                <div className="alert alert-info small py-2 d-flex align-items-center gap-2">
                  <span className="me-auto">{newInDept.length} {DEPT[draft.department]} {newInDept.length === 1 ? "person isn't" : "people aren't"} on this rule: {newInDept.map((id) => staffById.get(id)?.name).filter(Boolean).join(", ")}</span>
                  <Button size="sm" variant="outline-custom" onClick={() => set({ members: [...new Set([...draft.members, ...newInDept])] })}>Add</Button>
                </div>
              )}
              {draft.method === "manual" ? <div className="text-muted small">Manual Assignment: new leads stay in the Bucket and the {DEPT[draft.department]} manager is told.</div> : (
                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-0 la_people">
                    <thead><tr><th style={{ width: 32 }} /><th>Employee</th><th>Role</th><th>Status</th><th>Current Load</th><th>Last Assigned</th>{draft.method === "weighted" && <th style={{ width: 90 }}>Share %</th>}</tr></thead>
                    <tbody>
                      {!rows.length && <tr><td colSpan={7} className="text-muted small py-3 text-center">Nobody yet. Press Add / Remove.</td></tr>}
                      {rows.map((r) => (
                        <tr key={r._id}>
                          <td><Form.Check checked aria-label={`Remove ${r.name}`} disabled={!editable || r.groupOnly} title={r.groupOnly ? `In ${r.via.join(", ")}: remove the group or edit it` : ""}
                            onChange={() => set({ members: draft.members.filter((x) => x !== r._id) })} /></td>
                          <td><span className="emp_av sm">{initials(r.name)}</span>{r.name}{r.via.length > 0 && <small className="text-muted ms-1">· {r.via.join(", ")}</small>}</td>
                          <td className="small">{r.role_name || "—"}</td>
                          <td>{r.away ? <span className="emp_status away">Away</span> : <span className="emp_status active">Available</span>}</td>
                          <td className="small">{r.load} {r.load === 1 ? "Lead" : "Leads"}</td>
                          <td className="small">{when(rule.last_given?.[r._id])}</td>
                          {draft.method === "weighted" && <td><Form.Control size="sm" type="number" min={0} max={100} value={draft.weights[r._id] ?? ""} disabled={!editable}
                            onChange={(e) => set({ weights: { ...draft.weights, [r._id]: e.target.value === "" ? "" : Number(e.target.value) } })} aria-label={`${r.name} share`} /></td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {draft.method === "weighted" && <div className={`small mt-1 ${weightTotal === 100 ? "text-success" : "text-danger"}`}>Shares add up to {weightTotal}% (must be 100%).</div>}
                </div>
              )}
            </div>
            {error && <div className="alert alert-danger small py-2 mt-2 mb-0">{error}</div>}
          </>
        )}
      </div>

      <div className="la_side">
        {draft && (
          <>
            <div className="emp_card">
              <h6 className="la_side_title"><i className="fa-solid fa-bullseye me-2" />Assignment Method</h6>
              {METHOD_INFO.map(([k, l, icon, about]) => (
                <label key={k} className={`la_method${draft.method === k ? " on" : ""}${!editable ? " disabled" : ""}`}>
                  <Form.Check type="radio" name="la-method" checked={draft.method === k} disabled={!editable} onChange={() => set({ method: k })} aria-label={l} />
                  <i className={`fa-solid ${icon} la_method_icon`} />
                  <span><b>{l}</b><small>{about}</small></span>
                </label>
              ))}
            </div>
            <div className="emp_card">
              <h6 className="la_side_title"><i className="fa-solid fa-gear me-2" />Additional Options</h6>
              <div className="la_opt">
                <Form.Check type="checkbox" id="la-reassign" checked={draft.reassign_on} disabled={!editable} onChange={(e) => set({ reassign_on: e.target.checked })} label="Reassign if no response within" />
                <Form.Select size="sm" className="la_days" value={draft.reassign_days} disabled={!editable || !draft.reassign_on} onChange={(e) => set({ reassign_days: Number(e.target.value) })} aria-label="Days">
                  {DAYS.map((d) => <option key={d} value={d}>{d}</option>)}
                </Form.Select>
                <span>days</span>
              </div>
              <div className="small text-muted mb-2 ms-4">Then it goes to the department&apos;s BDC agent, then the manager, then the General Manager.</div>
              <Form.Check type="checkbox" id="la-notify" className="mb-2" checked={draft.notify} disabled={!editable} onChange={(e) => set({ notify: e.target.checked })} label="Notify employee on new assignment (In-App)" />
              <Form.Check type="checkbox" id="la-mgr" checked={draft.include_manager} disabled={!editable} onChange={(e) => set({ include_manager: e.target.checked })} label="Include manager if no one is available" />
            </div>
            {editable && (
              <div className="la_actions">
                <Button variant="outline-secondary" disabled={!dirty || saving} onClick={() => setDraft(pickFields(rule))}>Cancel</Button>
                <Button variant="custom" disabled={!dirty || saving || (draft.method === "weighted" && weightTotal !== 100)} onClick={save}>{saving && <Spinner size="sm" animation="border" className="me-1" />}Save Rule</Button>
              </div>
            )}
          </>
        )}
      </div>

      <Picker show={picker} onHide={() => setPicker(false)} data={data} reload={reload} department={draft?.department}
        value={draft ? { members: draft.members, groups: draft.groups } : null}
        onDone={(v) => { set(v); setPicker(false); }} />

      <Modal show={!!adding} onHide={() => setAdding(null)} centered>
        <Modal.Header closeButton><Modal.Title as="h6">Add Rule</Modal.Title></Modal.Header>
        {adding && (
          <Modal.Body>
            <div className="emp_lbl">Rule name</div>
            <Form.Control size="sm" className="mb-2" placeholder="e.g. Internet Sales Leads" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
            <div className="row g-2">
              <div className="col-6"><div className="emp_lbl">Department</div>
                <Form.Select size="sm" value={adding.department} onChange={(e) => setAdding({ ...adding, department: e.target.value })}>
                  {data.me.departments.map((k) => <option key={k} value={k}>{DEPT[k]}</option>)}
                </Form.Select></div>
              <div className="col-6"><div className="emp_lbl">Icon</div>
                <div className="la_icons">{Object.entries(ICONS).map(([k, c]) => (
                  <button type="button" key={k} className={adding.icon === k ? "on" : ""} aria-label={k} onClick={() => setAdding({ ...adding, icon: k })}><i className={`fa-solid ${c}`} /></button>
                ))}</div></div>
            </div>
            <div className="small text-muted mt-2">It starts with every {DEPT[adding.department]} Salesperson / Advisor and BDC Agent, Round Robin and Any source. Change it after adding.</div>
            {error && <div className="alert alert-danger small py-2 mt-2 mb-0">{error}</div>}
          </Modal.Body>
        )}
        <Modal.Footer>
          <Button variant="outline-secondary" onClick={() => setAdding(null)}>Cancel</Button>
          <Button variant="custom" disabled={saving || !adding?.name?.trim()} onClick={add}>Add Rule</Button>
        </Modal.Footer>
      </Modal>

      <Modal show={!!renaming} onHide={() => setRenaming(null)} centered>
        <Modal.Header closeButton><Modal.Title as="h6">Edit Rule</Modal.Title></Modal.Header>
        {renaming && (
          <Modal.Body>
            <div className="emp_lbl">Rule name</div>
            <Form.Control size="sm" className="mb-2" value={renaming.name} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })} />
            <div className="emp_lbl">Icon</div>
            <div className="la_icons">{Object.entries(ICONS).map(([k, c]) => (
              <button type="button" key={k} className={renaming.icon === k ? "on" : ""} aria-label={k} onClick={() => setRenaming({ ...renaming, icon: k })}><i className={`fa-solid ${c}`} /></button>
            ))}</div>
            {error && <div className="alert alert-danger small py-2 mt-2 mb-0">{error}</div>}
          </Modal.Body>
        )}
        <Modal.Footer>
          <Button variant="outline-secondary" onClick={() => setRenaming(null)}>Cancel</Button>
          <Button variant="custom" disabled={saving || !renaming?.name?.trim()}
            onClick={async () => { const ok = await quick({ _id: renaming.id }, { name: renaming.name, icon: renaming.icon }, "Rule saved"); if (ok !== null) setRenaming(null); }}>Save</Button>
        </Modal.Footer>
      </Modal>
    </div>
  );
}
