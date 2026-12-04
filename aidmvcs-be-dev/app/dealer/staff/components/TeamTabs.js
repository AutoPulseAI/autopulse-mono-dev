"use client";
import { useEffect, useState } from "react";
import { Button, Form, Modal, Spinner } from "react-bootstrap";
import { WEEKDAYS } from "@lib/workSchedule";
import { AccessToggles } from "./EmployeePanel";
import { LEAD_SCOPES, READ_ONLY_LEADS } from "@lib/jobRoles";
import { DEPTS, DEPT_NAME, SHORT_DAY, dateText, initials, teamFetch } from "../team";

const SCOPE_TEXT = Object.fromEntries(LEAD_SCOPES);
const SCOPE_PERMS = ["Manage Leads", "View Assigned Leads", READ_ONLY_LEADS];

function seesList(scope, viewOnly, perms, toggles) {
  const out = [];
  if (scope !== "none") out.push(["fa-users", `Leads – ${SCOPE_TEXT[scope]}${viewOnly ? " (view only)" : ""}`]);
  if (scope !== "none") out.push(["fa-comments", perms.includes("Manage Customer Conversation") ? "Conversations – can text, email, call" : "Conversations – read only"]);
  const icon = { customers: "fa-user", pages: "fa-file-lines", admin: "fa-gear", leads: "fa-list-check", lead_panel: "fa-magnet" };
  toggles.filter((t) => t.group !== "scope" && t.group !== "customers" && perms.includes(t.perm)).forEach((t) => out.push([icon[t.group], t.label]));
  if (perms.includes("Manage Appoinment")) out.push(["fa-calendar-check", "Appointments"]);
  if (perms.includes("Use AutoPulse AI")) out.push(["fa-robot", "AutoPulse AI pages"]);
  return out;
}

export function JobRolesTab({ data, reload, notify }) {
  const [pick, setPick] = useState(null);
  const [perms, setPerms] = useState([]);
  const [scope, setScope] = useState("own");
  const [viewOnly, setViewOnly] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const role = data.roles.find((r) => r._id === pick) || null;

  useEffect(() => {
    if (!pick && data.roles.length) setPick(data.roles[0]._id);
  }, [data.roles, pick]);
  useEffect(() => {
    if (role) { setPerms(role.permissions); setName(role.name); setScope(role.lead_scope); setViewOnly(role.view_only); setError(null); }
  }, [role?._id, data]);

  const run = async (fn, done) => {
    setSaving(true); setError(null);
    try { await fn(); notify(done); await reload(); return true; } catch (e) { setError(e.message); return false; } finally { setSaving(false); }
  };
  const save = () => run(() => teamFetch("/api/team/roles", { method: "PUT",
    body: JSON.stringify({ roleId: role._id, name, permissions: perms, lead_scope: scope, view_only: viewOnly }) }), "Role saved");
  const startDelete = () => setDeleting({ role, moveTo: "" });
  const doDelete = () => run(async () => {
    await teamFetch("/api/team/roles", { method: "DELETE", body: JSON.stringify({ roleId: deleting.role._id, move_to: deleting.moveTo || undefined }) });
    setDeleting(null); setPick(null);
  }, "Role deleted");
  const add = () => run(async () => {
    const r = await teamFetch("/api/team/roles", { method: "POST", body: JSON.stringify(adding) });
    setAdding(null); setPick(r.role._id);
  }, "Role added");

  const groups = [...DEPTS.map(([k, l]) => [k, `${l} Roles`]), [null, "Store-wide"]];
  const limit = data.me.top ? null : data.me.permissions;
  const editable = role?.can_edit && !saving;
  const changed = role && (perms.filter((n) => !SCOPE_PERMS.includes(n)).sort().join() !== role.permissions.filter((n) => !SCOPE_PERMS.includes(n)).sort().join()
    || name !== role.name || scope !== role.lead_scope || viewOnly !== role.view_only);
  const allowedScopes = data.me.top ? null : ["own", "department", "none"];
  const copyable = data.roles.filter((r) => data.me.top || r.can_edit || r.department === adding?.department);
  const moveTargets = deleting ? data.roles.filter((r) => r._id !== deleting.role._id && r.can_edit) : [];

  return (
    <div className="emp_roles">
      <div className="emp_card emp_roles_list">
        <div className="d-flex align-items-center mb-2">
          <h6 className="mb-0">Job Roles</h6>
          {data.me.can_roles && (
            <Button size="sm" variant="custom" className="ms-auto"
              onClick={() => { setError(null); setAdding({ name: "", department: data.me.departments[0] || "sales", copy_from: data.roles.find((r) => r.job_role === "salesperson")?._id || "" }); }}>
              <i className="fa-solid fa-plus me-1" />Add role</Button>
          )}
        </div>
        {groups.map(([dept, label]) => {
          const list = data.roles.filter((r) => (r.department || null) === dept);
          if (!list.length) return null;
          return (
            <div key={label} className="mb-2">
              <div className="emp_group_lbl">{label}</div>
              {list.map((r) => (
                <button type="button" key={r._id} className={`emp_role_btn${pick === r._id ? " on" : ""}`} onClick={() => setPick(r._id)}>
                  <span>{r.name}</span>
                  {!r.can_edit && <i className="fa-regular fa-lock ms-2 text-muted small" title="You can look but not change it" />}
                  <span className="text-muted small ms-auto">{r.people}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>

      <div className="emp_card emp_roles_edit">
        {!role ? <div className="text-muted">Pick a role.</div> : (
          <>
            <div className="d-flex align-items-center gap-2 mb-2 flex-wrap">
              <Form.Control size="sm" style={{ maxWidth: 260 }} value={name} disabled={!editable} onChange={(e) => setName(e.target.value)} aria-label="Role name" />
              <span className="badge text-bg-light">{role.department ? DEPT_NAME[role.department] : "All departments"}</span>
              <span className="small text-muted">{role.people} {role.people === 1 ? "person" : "people"}</span>
              {role.can_edit && (
                <div className="ms-auto d-flex gap-2">
                  <Button size="sm" variant="outline-danger" disabled={saving} onClick={startDelete}>Delete</Button>
                  <Button size="sm" variant="outline-secondary" disabled={saving || !changed}
                    onClick={() => { setPerms(role.permissions); setName(role.name); setScope(role.lead_scope); setViewOnly(role.view_only); }}>Undo</Button>
                  <Button size="sm" variant="custom" disabled={saving || !changed} onClick={save}>{saving && <Spinner size="sm" animation="border" className="me-1" />}Save</Button>
                </div>
              )}
            </div>
            {!role.can_edit && (
              <div className="alert alert-light small py-2">
                {role.level === "gm" ? "Only the dealership account (super admin) can change the General Manager role." : "This role is above you or in another department, so you can look but not change it."}
              </div>
            )}
            {error && <div className="alert alert-danger small py-2">{error}</div>}
            <div className="emp_role_body">
              <div className="emp_role_perms">
                <AccessToggles toggles={data.toggles} value={perms} onChange={setPerms} limit={limit} disabled={!editable}
                  scope={{ value: scope, onChange: (v) => { setScope(v); if (!["department", "all"].includes(v)) setViewOnly(false); }, viewOnly, onViewOnly: setViewOnly, allowed: allowedScopes }} />
              </div>
              <div className="emp_role_sees">
                <div className="emp_group_lbl">What they see</div>
                <ul>
                  {seesList(scope, viewOnly, perms, data.toggles).map(([i, t]) => <li key={t}><i className={`fa-regular ${i} me-2`} />{t}</li>)}
                </ul>
                <div className="small text-muted">Everyone also has Dashboard, Tasks and Notifications.</div>
              </div>
            </div>
          </>
        )}
      </div>

      <Modal show={!!adding} onHide={() => setAdding(null)} centered>
        <Modal.Header closeButton><Modal.Title as="h6">Add role</Modal.Title></Modal.Header>
        {adding && (
          <Modal.Body>
            <div className="emp_lbl">Role name</div>
            <Form.Control size="sm" className="mb-2" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
            <div className="row g-2">
              <div className="col-6"><div className="emp_lbl">Department</div>
                <Form.Select size="sm" value={adding.department} onChange={(e) => setAdding({ ...adding, department: e.target.value })}>
                  {DEPTS.map(([k, l]) => <option key={k} value={k} disabled={!data.me.top && !data.me.departments.includes(k)}>{l}</option>)}
                </Form.Select></div>
              <div className="col-6"><div className="emp_lbl">Copy access from</div>
                <Form.Select size="sm" value={adding.copy_from} onChange={(e) => setAdding({ ...adding, copy_from: e.target.value })}>
                  <option value="">Nothing (start empty)</option>
                  {copyable.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
                </Form.Select></div>
            </div>
            <div className="small text-muted mt-2">It opens with that role&apos;s access. Switch more on or off after adding it{data.me.top ? "" : " (only access you have yourself)"}.</div>
            {error && <div className="alert alert-danger small py-2 mt-2 mb-0">{error}</div>}
          </Modal.Body>
        )}
        <Modal.Footer>
          <Button variant="outline-secondary" onClick={() => setAdding(null)}>Cancel</Button>
          <Button variant="custom" disabled={saving || !adding?.name?.trim()} onClick={add}>Add role</Button>
        </Modal.Footer>
      </Modal>

      <Modal show={!!deleting} onHide={() => setDeleting(null)} centered>
        <Modal.Header closeButton><Modal.Title as="h6">Delete {deleting?.role.name}?</Modal.Title></Modal.Header>
        {deleting && (
          <Modal.Body>
            {deleting.role.people > 0 ? (
              <>
                <div className="mb-2">{deleting.role.people} {deleting.role.people === 1 ? "person has" : "people have"} this role. Move them to:</div>
                <Form.Select size="sm" value={deleting.moveTo} onChange={(e) => setDeleting({ ...deleting, moveTo: e.target.value })}>
                  <option value="">Pick a role</option>
                  {moveTargets.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
                </Form.Select>
              </>
            ) : <div>Nobody has this role.</div>}
            <div className="small text-muted mt-2">The role is kept in history and can be added back later.</div>
            {error && <div className="alert alert-danger small py-2 mt-2 mb-0">{error}</div>}
          </Modal.Body>
        )}
        <Modal.Footer>
          <Button variant="outline-secondary" onClick={() => setDeleting(null)}>Cancel</Button>
          <Button variant="danger" disabled={saving || (deleting?.role.people > 0 && !deleting?.moveTo)} onClick={doDelete}>
            {deleting?.role.people > 0 ? "Move and delete" : "Delete"}</Button>
        </Modal.Footer>
      </Modal>
    </div>
  );
}

export function DepartmentsTab({ data, onFilter }) {
  return (
    <div className="emp_depts">
      {DEPTS.map(([k, l, icon]) => {
        const people = data.people.filter((p) => p.departments.includes(k));
        const managers = people.filter((p) => p.level === "manager");
        return (
          <div key={k} className="emp_card">
            <div className="d-flex align-items-center gap-2 mb-2">
              <i className={`fa-solid ${icon} emp_dept_icon ${k}`} />
              <h6 className="mb-0">{l}</h6>
              <span className="text-muted small">{people.length} {people.length === 1 ? "person" : "people"}</span>
              <Button size="sm" variant="outline-custom" className="ms-auto" onClick={() => onFilter(k)}>See employees</Button>
            </div>
            <div className="small mb-2"><span className="text-muted">Manager: </span>{managers.length ? managers.map((m) => m.name).join(", ") : "none yet"}</div>
            <div className="small text-muted mb-1">Away now: {people.filter((p) => p.away).map((p) => p.name).join(", ") || "nobody"}</div>
            <div className="small text-muted">Roles: {[...new Set(people.map((p) => p.role_name).filter(Boolean))].join(", ") || "-"}</div>
          </div>
        );
      })}
    </div>
  );
}

export function SchedulesTab({ data, onEdit }) {
  return (
    <div className="emp_card">
      <div className="table-responsive">
        <table className="table table-sm align-middle emp_sched mb-0">
          <thead><tr><th>Employee</th>{WEEKDAYS.map((d) => <th key={d}>{SHORT_DAY[d]}</th>)}<th /></tr></thead>
          <tbody>
            {data.people.map((p) => (
              <tr key={p._id} className={p.away ? "away" : ""}>
                <td><span className="emp_av sm">{initials(p.name)}</span>{p.name}</td>
                {WEEKDAYS.map((d) => {
                  const w = p.work_schedule || data.dealer_hours;
                  if (!w) return <td key={d} className="text-muted small">Store hours</td>;
                  return <td key={d} className="small">{w[d]?.active ? `${w[d].start}–${w[d].end}` : <span className="text-muted">Off</span>}</td>;
                })}
                <td>{p.can_edit && <Button size="sm" variant="outline-custom" onClick={() => onEdit(p)}>Change</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function coverFor(data, p) {
  const dept = p.departments[0];
  const bdc = data.people.filter((x) => !x.away && x.level === "bdc" && x.departments.includes(dept));
  if (bdc.length) return bdc.map((x) => x.name).join(", ");
  const mgr = data.people.filter((x) => !x.away && x.level === "manager" && x.departments.includes(dept));
  if (mgr.length) return mgr.map((x) => x.name).join(", ");
  const gm = data.people.filter((x) => !x.away && x.level === "gm");
  return gm.length ? gm.map((x) => x.name).join(", ") : "The dealership account";
}

function clockMinutes(clock) {
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(String(clock || "").trim());
  return m ? ((Number(m[1]) % 12) + (m[3].toUpperCase() === "PM" ? 12 : 0)) * 60 + Number(m[2]) : null;
}

function dealerNow(tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz || "America/New_York", weekday: "long", hour: "numeric", minute: "numeric", hourCycle: "h23" })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { day: parts.weekday.toLowerCase(), minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

const COVER_COLS = [["now", "Working now", "fa-circle-check", "now"], ["later", "Later today", "fa-clock", "later"],
  ["off", "Off / done today", "fa-moon", "off"], ["away", "Away", "fa-plane", "away"]];

export function CoverageBoard({ data, people, onAway, onBack, onEdit }) {
  const now = dealerNow(data.time_zone);
  const place = (p) => {
    if (p.away) return ["away", `Back ${p.away.return_at ? dateText(p.away.return_at) : "unknown"} · Covered by ${coverFor(data, p)}`];
    const day = (p.work_schedule || data.dealer_hours)?.[now.day];
    if (!day?.active) return ["off", "Day off"];
    const start = clockMinutes(day.start); const end = clockMinutes(day.end);
    if (start == null || end == null) return ["now", ""];
    if (now.minutes < start) return ["later", `Starts ${day.start}`];
    if (now.minutes >= end) return ["off", `Finished ${day.end}`];
    return ["now", `Until ${day.end}`];
  };
  const groups = [...DEPTS.map(([k, l, icon]) => [k, l, icon]), ["", "No department", "fa-user-tie"]]
    .map(([k, l, icon]) => [k, l, icon, people.filter((p) => (k ? p.departments.includes(k) : !p.departments.length))])
    .filter(([, , , list]) => list.length);
  return (
    <div className="emp_cover">
      <div className="small text-muted mb-2">Today at the dealership ({data.time_zone}). Who is working now, later, off, and who covers anyone away.</div>
      {groups.map(([k, l, icon, list]) => {
        const placed = list.map((p) => [p, ...place(p)]);
        return (
          <div key={k || "none"} className="emp_cover_dept">
            <div className="emp_cover_title"><i className={`fa-solid ${icon} ${k} me-2`} />{l}</div>
            <div className="emp_cover_cols">
              {COVER_COLS.map(([col, title, ci, cls]) => {
                const inCol = placed.filter(([, c]) => c === col);
                return (
                  <div key={col} className={`emp_cover_col ${cls}`}>
                    <div className="emp_cover_head"><i className={`fa-solid ${ci} me-1`} />{title} <span>{inCol.length}</span></div>
                    {!inCol.length && <div className="text-muted small px-1">Nobody</div>}
                    {inCol.map(([p, , note]) => (
                      <div key={p._id} className="emp_cover_card">
                        <button type="button" className="emp_cover_who" disabled={!p.can_edit} onClick={() => onEdit(p)}>
                          <span className="emp_av sm">{initials(p.name)}</span>
                          <span><b>{p.name}</b><small>{p.role_name || "No role"}</small></span>
                        </button>
                        {note && <div className="emp_cover_note">{note}</div>}
                        {col === "away" && p.can_edit && (
                          <div className="d-flex gap-1 mt-1">
                            <Button size="sm" variant="outline-custom" onClick={() => onAway(p)}>Change</Button>
                            <Button size="sm" variant="custom" onClick={() => onBack(p)}>Set Active</Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function TimeOffTab({ data, onBack, onAway, onCancel }) {
  const away = data.people.filter((p) => p.away);
  const planned = data.people.flatMap((p) => (p.time_off || []).filter((e) => !e.now).map((e) => [p, e]))
    .sort((a, b) => a[1].from_day.localeCompare(b[1].from_day));
  const cover = (p) => coverFor(data, p);
  return (
    <div className="emp_card">
      <div className="d-flex align-items-center mb-2">
        <h6 className="mb-0">Time Off &amp; Coverage</h6>
        <span className="small text-muted ms-2">{away.length} away now</span>
      </div>
      <p className="small text-muted">
        An away person keeps their leads. Their tasks go to someone working, and when a customer asks for a person their
        conversation goes to the department&apos;s BDC (or the manager when no BDC is free). The AI keeps working every lead as usual.
      </p>
      {!away.length ? <div className="text-muted small">Nobody is away.</div> : (
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0">
            <thead><tr><th>Employee</th><th>Role</th><th>Away</th><th>Since</th><th>Returns</th><th>Covered by</th><th /></tr></thead>
            <tbody>
              {away.map((p) => (
                <tr key={p._id}>
                  <td><span className="emp_av sm">{initials(p.name)}</span>{p.name}</td>
                  <td className="small">{p.role_name || "-"}</td>
                  <td><span className="emp_status away"><i className="fa-solid fa-plane me-1" />{p.away_label?.split(" – ").slice(0, 2).join(" – ")}</span></td>
                  <td className="small">{dateText(p.away.since)}</td>
                  <td className="small">{p.away.return_at ? dateText(p.away.return_at) : <span className="text-warning-emphasis">Unknown</span>}</td>
                  <td className="small">{cover(p)}</td>
                  <td className="text-end">{p.can_edit && <>
                    <Button size="sm" variant="outline-custom" className="me-1" onClick={() => onAway(p)}>Change</Button>
                    <Button size="sm" variant="custom" onClick={() => onBack(p)}>Set Active</Button></>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="d-flex align-items-center mt-4 mb-2">
        <h6 className="mb-0">Planned</h6>
        <span className="small text-muted ms-2">{planned.length} coming up</span>
      </div>
      {!planned.length ? <div className="text-muted small">No time off planned.</div> : (
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0">
            <thead><tr><th>Employee</th><th>Role</th><th>Type</th><th>Days</th><th>Planned by</th><th>Covered by</th><th /></tr></thead>
            <tbody>
              {planned.map(([p, e]) => (
                <tr key={e._id}>
                  <td><span className="emp_av sm">{initials(p.name)}</span>{p.name}</td>
                  <td className="small">{p.role_name || "-"}</td>
                  <td className="small text-capitalize">{e.kind}</td>
                  <td className="small">{e.label}</td>
                  <td className="small">{e.set_by_name || "-"}</td>
                  <td className="small">{cover(p)}</td>
                  <td className="text-end">{p.can_edit && <>
                    <Button size="sm" variant="outline-custom" className="me-1" onClick={() => onAway(p)}>Change</Button>
                    <Button size="sm" variant="outline-danger" onClick={() => onCancel(p, e)}>Cancel</Button></>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function ActivityModal({ person, onHide }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!person) return;
    setRows(null); setError(null);
    teamFetch(`/api/team/activity?id=${person._id}`).then(setRows).catch((e) => setError(e.message));
  }, [person]);
  return (
    <Modal show={!!person} onHide={onHide} size="lg" centered scrollable>
      <Modal.Header closeButton><Modal.Title as="h6">Activity: {person?.name}</Modal.Title></Modal.Header>
      <Modal.Body>
        {error && <div className="alert alert-danger small">{error}</div>}
        {!rows && !error && <Spinner size="sm" animation="border" />}
        {rows && (
          <>
            {rows.away_history?.length > 0 && (
              <div className="mb-3">
                <div className="emp_group_lbl">Time off</div>
                {rows.away_history.map((h, i) => (
                  <div key={i} className="small">{h.kind} · {dateText(h.since)} → back {dateText(h.back_at)} ({h.back_how === "action" ? "did some work" : h.back_how === "popup" ? "said they're back" : `set by ${h.by_name || "a manager"}`})</div>
                ))}
              </div>
            )}
            <div className="emp_group_lbl">Recent actions</div>
            {!rows.rows.length && <div className="text-muted small">Nothing recorded yet.</div>}
            {rows.rows.map((r) => (
              <div key={r._id} className="emp_act">
                <span className="text-muted small">{new Date(r.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                <span>{String(r.action).replace(/_/g, " ")}{r.from || r.to ? `: ${r.from || "-"} → ${r.to || "-"}` : ""}{r.detail ? ` – ${r.detail}` : ""}</span>
                {r.lead_id && <a href={`/dealer/leads?lead=${r.lead_id}`} className="small ms-auto">Open lead</a>}
              </div>
            ))}
          </>
        )}
      </Modal.Body>
    </Modal>
  );
}
