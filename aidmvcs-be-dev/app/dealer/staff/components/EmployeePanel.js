"use client";
import { useEffect, useMemo, useState } from "react";
import { Button, Dropdown, Form, Spinner } from "react-bootstrap";
import { WEEKDAYS, fromPicker, toPicker } from "@lib/workSchedule";
import { formatDeskPhone } from "@lib/deskPhone";
import { DEPARTMENT_PAGES, LEAD_SCOPES, TOGGLE_GROUPS, USE_AI } from "@lib/jobRoles";
import { DEPTS, SHORT_DAY, teamFetch } from "../team";

const MANAGER_ACCESS = ["Manage Employee", "Manage Follow-up setting"];

const WEEKDAY_SET = ["monday", "tuesday", "wednesday", "thursday", "friday"];

function fromWeekly(ws) {
  const on = WEEKDAYS.filter((d) => ws?.[d]?.active);
  const custom = Object.fromEntries(WEEKDAYS.map((d) => [d, { active: Boolean(ws?.[d]?.active), start: toPicker(ws?.[d]?.start) || "09:00", end: toPicker(ws?.[d]?.end) || "17:00" }]));
  const hours = new Set(on.map((d) => `${ws[d].start}|${ws[d].end}`));
  if (on.length && hours.size === 1) return { mode: "standard", days: on, start: toPicker(ws[on[0]].start) || "09:00", end: toPicker(ws[on[0]].end) || "17:00", custom };
  if (on.length) return { mode: "custom", days: on, start: "09:00", end: "17:00", custom };
  return { mode: "standard", days: WEEKDAY_SET, start: "09:00", end: "17:00", custom };
}

function scheduleFrom(ws, dealerHours) {
  if (ws) return { ...fromWeekly(ws), touched: true };
  const base = fromWeekly(dealerHours);
  const on = WEEKDAYS.filter((d) => dealerHours?.[d]?.active);
  const count = {};
  on.forEach((d) => { const k = `${base.custom[d].start}|${base.custom[d].end}`; count[k] = (count[k] || 0) + 1; });
  const top = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
  const [start, end] = top ? top.split("|") : ["09:00", "17:00"];
  return { ...base, mode: "standard", days: on.length ? on : WEEKDAY_SET, start, end, dealer: true, touched: false };
}

function scheduleOut(s) {
  if (s.dealer && !s.touched) return null;
  if (s.mode === "standard") return Object.fromEntries(WEEKDAYS.map((d) => [d, s.days.includes(d)
    ? { active: true, start: fromPicker(s.start), end: fromPicker(s.end) } : { active: false }]));
  return Object.fromEntries(WEEKDAYS.map((d) => [d, s.custom[d].active
    ? { active: true, start: fromPicker(s.custom[d].start), end: fromPicker(s.custom[d].end) } : { active: false }]));
}

const TIMES = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`);

function TimeSelect({ value, onChange, disabled }) {
  const list = TIMES.includes(value) ? TIMES : [value, ...TIMES];
  return (
    <Form.Select size="sm" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {list.map((t) => <option key={t} value={t}>{fromPicker(t)}</option>)}
    </Form.Select>
  );
}

export function SchedulePicker({ value, onChange, disabled }) {
  const set = (patch) => onChange({ ...value, ...patch, touched: true });
  return (
    <>
      <div className="emp_seg mb-2">
        {[["standard", "Standard Schedule"], ["custom", "Custom Schedule"]].map(([k, l]) => (
          <button type="button" key={k} className={value.mode === k ? "on" : ""} disabled={disabled} onClick={() => set({ mode: k })}>{l}</button>
        ))}
      </div>
      {value.mode === "standard" && (
        <>
          <div className="emp_lbl">Work Days</div>
          <div className="emp_days mb-2">
            {WEEKDAYS.map((d) => (
              <Form.Check key={d} type="checkbox" id={`wd-${d}`} label={SHORT_DAY[d]} disabled={disabled} checked={value.days.includes(d)}
                onChange={(e) => set({ days: e.target.checked ? [...value.days, d] : value.days.filter((x) => x !== d) })} />
            ))}
          </div>
          <div className="emp_lbl">Work Hours</div>
          <div className="row g-2">
            <div className="col-6"><div className="emp_lbl fw-normal">Start Time</div>
              <TimeSelect value={value.start} disabled={disabled} onChange={(v) => set({ start: v })} /></div>
            <div className="col-6"><div className="emp_lbl fw-normal">End Time</div>
              <TimeSelect value={value.end} disabled={disabled} onChange={(v) => set({ end: v })} /></div>
          </div>
        </>
      )}
      {value.mode === "custom" && (
        <table className="table table-sm mb-0 emp_custom">
          <tbody>
            {WEEKDAYS.map((d) => {
              const r = value.custom[d];
              const put = (p) => set({ custom: { ...value.custom, [d]: { ...r, ...p } } });
              return (
                <tr key={d}>
                  <td style={{ width: 70 }}><Form.Check type="checkbox" id={`cd-${d}`} label={SHORT_DAY[d]} checked={r.active} disabled={disabled}
                    onChange={(e) => put({ active: e.target.checked })} /></td>
                  <td>{r.active ? (
                    <div className="d-flex align-items-center gap-1">
                      <TimeSelect value={r.start} disabled={disabled} onChange={(v) => put({ start: v })} />
                      <span>–</span>
                      <TimeSelect value={r.end} disabled={disabled} onChange={(v) => put({ end: v })} />
                    </div>) : <span className="text-muted small">Off</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}

export function scheduleProblem(s) {
  if (s.mode === "standard") {
    if (!s.days.length) return "Pick at least one work day.";
    if (!s.start || !s.end || s.end <= s.start) return "The shift must end after it starts.";
  }
  if (s.mode === "custom") {
    const on = WEEKDAYS.filter((d) => s.custom[d].active);
    if (!on.length) return "Pick at least one work day.";
    const bad = on.find((d) => !s.custom[d].start || !s.custom[d].end || s.custom[d].end <= s.custom[d].start);
    if (bad) return `${SHORT_DAY[bad]}: the shift must end after it starts.`;
  }
  return null;
}

export { scheduleFrom, scheduleOut };

const STATUS = [["", "Active", "emp_dot"], ["sick", "Away – Sick", "fa-solid fa-circle-plus text-danger"],
  ["vacation", "Away – Vacation", "fa-solid fa-plane-departure text-warning"], ["other", "Away – Other", "fa-solid fa-ellipsis"]];

function StatusIcon({ k }) {
  const icon = STATUS.find((x) => x[0] === (k || ""))[2];
  return icon === "emp_dot" ? <span className="emp_dot" /> : <i className={`${icon} emp_sicon`} />;
}

export function todayIn(tz) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function AwayFields({ value, onChange, disabled, today, allowActive = true }) {
  const set = (p) => onChange({ ...value, ...p });
  const now = STATUS.find((x) => x[0] === (value.kind || "")) || STATUS[0];
  const choices = allowActive ? STATUS : STATUS.filter(([k]) => k);
  return (
    <div className="row g-2">
      <div className="col-12">
        <div className="emp_lbl">Status</div>
        <Dropdown>
          <Dropdown.Toggle variant="light" size="sm" className="emp_status_pick" disabled={disabled}>
            <StatusIcon k={value.kind} />{now[1]}
          </Dropdown.Toggle>
          <Dropdown.Menu className="emp_status_menu">
            {choices.map(([k, l]) => (
              <Dropdown.Item key={k || "active"} active={k === (value.kind || "")}
                onClick={() => set({ kind: k, ...(k ? { from_day: value.from_day || today } : { from_day: "", to_day: "" }) })}>
                <StatusIcon k={k} />{l}
              </Dropdown.Item>
            ))}
          </Dropdown.Menu>
        </Dropdown>
      </div>
      {value.kind && (
        <>
          <div className="col-6">
            <div className="emp_lbl">From</div>
            <Form.Control type="date" size="sm" value={value.from_day || ""} min={today} disabled={disabled} aria-label="First day off"
              onChange={(e) => set({ from_day: e.target.value, ...(value.to_day && value.to_day < e.target.value ? { to_day: e.target.value } : {}) })} />
          </div>
          <div className="col-6">
            <div className="emp_lbl">To</div>
            <Form.Control type="date" size="sm" value={value.to_day || ""} min={value.from_day || today} disabled={disabled} aria-label="Last day off"
              onChange={(e) => set({ to_day: e.target.value })} />
          </div>
          <div className="col-12">
            <div className={`small ${value.to_day ? "text-muted" : "text-warning-emphasis"}`}>
              {value.to_day
                ? `Off ${value.from_day === value.to_day ? "for that day" : "on those days"}, back the next morning.${value.from_day > today ? " They stay Active until then." : ""}`
                : "No last day: shown as \"return unknown\" until they come back."}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function TimeOffList({ entries, onCancel, onBack, busy }) {
  if (!entries?.length) return null;
  return (
    <div className="emp_timeoff_list">
      {entries.map((e) => (
        <div key={e._id} className={`emp_timeoff_row${e.now ? " now" : ""}`}>
          <StatusIcon k={e.kind} />
          <div className="me-auto">
            <div className="fw-semibold small">{e.now ? "Away now" : "Planned"} · {STATUS.find(([k]) => k === e.kind)?.[1].replace("Away – ", "")}</div>
            <div className="small text-muted">{e.label}</div>
          </div>
          {e.now && onBack && <Button size="sm" variant="outline-success" disabled={busy} onClick={() => onBack(e)}>Set Active</Button>}
          {onCancel && <Button size="sm" variant="outline-danger" className="ms-1" disabled={busy} onClick={() => onCancel(e)}>{e.now ? "End" : "Cancel"}</Button>}
        </div>
      ))}
    </div>
  );
}

export function awayOut(a) {
  if (!a.kind) return null;
  return { kind: a.kind, from_day: a.from_day, to_day: a.to_day || null };
}

export function AccessToggles({ toggles, value, onChange, limit, disabled, scope }) {
  const has = (n) => value.includes(n);
  const locked = (n) => disabled || (limit && !limit.includes(n));
  const flip = (n, on) => onChange(on ? [...new Set([...value, n])] : value.filter((x) => x !== n));
  return (
    <table className="table table-sm align-middle emp_perm_table mb-0">
      <thead>
        <tr><th>Permission</th><th className="text-center">Access</th><th className="text-center">View only</th></tr>
      </thead>
      {scope && (
        <tbody>
          <tr className="emp_perm_group"><td colSpan={3}>Which leads</td></tr>
          <tr>
            <td>Leads they can see and work</td>
            <td className="text-center">
              <Form.Select size="sm" className="emp_scope_pick" value={scope.value} disabled={disabled} aria-label="Which leads"
                onChange={(e) => scope.onChange(e.target.value)}>
                {LEAD_SCOPES.map(([k, l]) => <option key={k} value={k} disabled={scope.allowed && !scope.allowed.includes(k)}>{l}</option>)}
              </Form.Select>
            </td>
            <td className="text-center">
              {["department", "all"].includes(scope.value)
                ? <Form.Check type="switch" className="emp_sw d-inline-block" id="tg-viewonly" aria-label="Leads: view only" disabled={disabled}
                  checked={scope.viewOnly} onChange={(e) => scope.onViewOnly(e.target.checked)} />
                : <span className="text-muted" title="Only for Whole department or Everything">—</span>}
            </td>
          </tr>
        </tbody>
      )}
      {TOGGLE_GROUPS.map(([g, label]) => {
        const rows = toggles.filter((t) => t.group === g);
        if (!rows.length) return null;
        return (
          <tbody key={g}>
            <tr className="emp_perm_group"><td colSpan={3}>{label}</td></tr>
            {rows.map((t) => (
              <tr key={t.perm}>
                <td className={t.parent ? "ps-4" : undefined}>{t.label}</td>
                <td className="text-center"><Form.Check type="switch" className="emp_sw" id={`tg-${t.perm}`} aria-label={`${t.label}: access`}
                  disabled={locked(t.perm) || (t.parent && !has(t.parent))} checked={has(t.perm) && (!t.parent || has(t.parent))} onChange={(e) => flip(t.perm, e.target.checked)} /></td>
                <td className="text-center text-muted" title="View only is not available for this yet">—</td>
              </tr>
            ))}
          </tbody>
        );
      })}
    </table>
  );
}

export default function EmployeePanel({ data, person, onClose, onSaved }) {
  const editing = Boolean(person);
  const roles = data.roles;
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [deskPhone, setDeskPhone] = useState("");
  const [deskExt, setDeskExt] = useState("");
  const [depts, setDepts] = useState(["sales"]);
  const [sendSignIn, setSendSignIn] = useState(true);
  const [note, setNote] = useState(null);
  const [roleId, setRoleId] = useState("");
  const [schedule, setSchedule] = useState(() => scheduleFrom(null, data.dealer_hours));
  const [away, setAway] = useState({ kind: "", from_day: "", to_day: "" });
  const [entries, setEntries] = useState(person?.time_off || []);
  const today = todayIn(data.time_zone);
  const [active, setActive] = useState(true);
  const [perms, setPerms] = useState([]);
  const [showAll, setShowAll] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const role = roles.find((r) => String(r._id) === String(roleId));

  useEffect(() => {
    if (person) {
      const parts = String(person.name || "").split(" ");
      setFirst(parts[0] || ""); setLast(parts.slice(1).join(" "));
      setEmail(person.email || ""); setPhone(person.phone || "");
      setDeskPhone(formatDeskPhone(person.desk_phone)); setDeskExt(person.desk_extension || "");
      setDepts(person.departments.length ? person.departments : ["sales"]); setRoleId(person.role_id || "");
      setSchedule(scheduleFrom(person.work_schedule, data.dealer_hours));
      setAway({ kind: "", from_day: "", to_day: "" }); setEntries(person.time_off || []);
      setActive(!person.login_disabled); setPerms(person.permissions || []);
    }
  }, [person, data.dealer_hours]);

  const deptRoles = useMemo(() => roles.filter((r) => !r.department || depts.includes(r.department)), [roles, depts]);
  const pagesFor = (list) => list.flatMap((d) => DEPARTMENT_PAGES[d] || []);
  const pickRole = (id) => {
    setRoleId(id);
    const r = roles.find((x) => String(x._id) === String(id));
    if (r) setPerms([...new Set([...r.permissions, ...pagesFor(depts.filter((d) => d !== r.department))])]);
  };
  const tickDept = (k, on) => {
    const next = on ? [...new Set([...depts, k])] : depts.filter((d) => d !== k);
    if (!next.length) return;
    setDepts(next);
    if (role?.department && !next.includes(role.department)) setRoleId("");
    const pages = (DEPARTMENT_PAGES[k] || []).filter((n) => !pagesFor(next).includes(n));
    setPerms((p) => (on ? [...new Set([...p, ...pagesFor([k])])] : p.filter((n) => !pages.includes(n))));
  };
  const emailChanged = editing && email.trim().toLowerCase() !== String(person.email || "").toLowerCase();
  const sendAccess = async (action) => {
    setError(null); setNote(null); setSaving(true);
    try {
      const r = await teamFetch("/api/team/people", { method: "PATCH", body: JSON.stringify({ action, ids: [person._id] }) });
      if (r?.problems?.length) setError(r.problems.join("; "));
      else setNote(action === "send_setup" ? `Setup email sent to ${person.email}` : `Password reset link sent to ${person.email}`);
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  };
  const toggleNames = data.toggles.flatMap((t) => [t.perm, t.viewOnly].filter(Boolean));
  const extra = role ? perms.filter((n) => toggleNames.includes(n)).sort().join() !== role.permissions.filter((n) => toggleNames.includes(n)).sort().join() : false;
  const limit = data.me.top ? null : data.me.permissions;
  const tick = (names, on) => setPerms((p) => (on ? [...new Set([...p, ...names])] : p.filter((n) => !names.includes(n))));

  const save = async () => {
    setError(null);
    if (!first.trim()) return setError("First name is needed.");
    if (!email.trim()) return setError("Email is needed.");
    if (!roleId) return setError("Pick a job role.");
    const problem = scheduleProblem(schedule);
    if (problem) return setError(problem);
    setSaving(true);
    const body = { name: `${first.trim()} ${last.trim()}`.trim(), email: email.trim(), phone, desk_phone: deskPhone, desk_extension: deskExt, role_id: roleId, departments: depts, send_sign_in: emailChanged && sendSignIn,
      work_schedule: scheduleOut(schedule), login_disabled: !active,
      permissions: perms.filter((n) => toggleNames.includes(n)), away: awayOut(away) };
    if (!away.kind) delete body.away;
    try {
      await teamFetch("/api/team/people", { method: editing ? "PUT" : "POST", body: JSON.stringify(editing ? { ...body, id: person._id } : body) });
      onSaved(editing ? "Employee saved" : "Employee added. They got an email to sign in.");
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  };

  return (
    <div className="emp_panel">
      <div className="emp_panel_head">
        <i className="fa-solid fa-user-plus" />
        <h4>{editing ? "Edit Employee" : "Add Employee"}</h4>
        <button type="button" className="btn-close ms-auto" aria-label="Close" onClick={onClose} />
      </div>
      <div className="emp_panel_body">
        <section>
          <h5><i className="fa-regular fa-id-card" />Employee Information</h5>
          <div className="row g-2">
            <div className="col-6"><div className="emp_lbl">First Name *</div><Form.Control size="sm" value={first} onChange={(e) => setFirst(e.target.value)} /></div>
            <div className="col-6"><div className="emp_lbl">Last Name *</div><Form.Control size="sm" value={last} onChange={(e) => setLast(e.target.value)} /></div>
            <div className="col-6"><div className="emp_lbl">Email *</div><Form.Control size="sm" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              {emailChanged && <Form.Check type="checkbox" id="emp-send-sign-in" className="small mt-1" label="Send the sign-in details to the new email"
                checked={sendSignIn} onChange={(e) => setSendSignIn(e.target.checked)} />}</div>
            <div className="col-6"><div className="emp_lbl">Phone</div><Form.Control size="sm" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
            <div className="col-6"><div className="emp_lbl">Direct desk #</div><Form.Control size="sm" type="tel" placeholder="(631) 555-0100" value={deskPhone}
              onChange={(e) => setDeskPhone(e.target.value)} onBlur={() => setDeskPhone(formatDeskPhone(deskPhone))} /></div>
            <div className="col-6"><div className="emp_lbl">Ext.</div><Form.Control size="sm" inputMode="numeric" placeholder="Only if the desk has no direct number" value={deskExt}
              onChange={(e) => setDeskExt(e.target.value)} /></div>
          </div>
        </section>

        <section>
          <h5><i className="fa-regular fa-building" />Department &amp; Role</h5>
          <div className="row g-2">
            <div className="col-6"><div className="emp_lbl">Department *</div>
              <div className="d-flex gap-3 flex-wrap pt-1">
                {DEPTS.map(([k, l]) => <Form.Check key={k} type="checkbox" id={`emp-dept-${k}`} label={l} checked={depts.includes(k)}
                  onChange={(e) => tickDept(k, e.target.checked)} />)}
              </div></div>
            <div className="col-6"><div className="emp_lbl">Job Role *</div>
              <Form.Select size="sm" value={roleId} onChange={(e) => pickRole(e.target.value)}>
                <option value="">Pick a role</option>
                {deptRoles.map((r) => <option key={r._id} value={r._id} disabled={!r.can_edit && !data.me.top}>{r.name}</option>)}
              </Form.Select></div>
          </div>
        </section>

        <section>
          <h5><i className="fa-regular fa-calendar" />Schedule</h5>
          <SchedulePicker value={schedule} onChange={setSchedule} disabled={saving} />
        </section>

        <section className="emp_avail">
          <h5><i className="fa-regular fa-calendar-xmark" />Availability &amp; Time Off</h5>
          {editing && <TimeOffList entries={entries} busy={saving}
            onCancel={async (e) => {
              setError(null);
              try {
                await teamFetch("/api/team/people", { method: "PATCH", body: JSON.stringify({ action: "cancel_time_off", ids: [person._id], entry_id: e._id }) });
                setEntries((list) => list.filter((x) => x._id !== e._id));
              } catch (err) { setError(err.message); }
            }} />}
          {editing && entries.length > 0 && <div className="emp_lbl mt-2">Add more time off</div>}
          <AwayFields value={away} onChange={setAway} disabled={saving} today={today} />
        </section>

        <section>
          <h5><i className="fa-regular fa-shield-halved" />Access &amp; Permissions</h5>
          <Form.Check type="checkbox" id="emp-active" label="Active User (Can log in)" checked={active} onChange={(e) => setActive(e.target.checked)} />
          <Form.Check type="checkbox" id="emp-ai" label="Use AutoPulse AI (Lead & Conversation Access)" disabled={!role || (limit && !limit.includes(USE_AI))}
            checked={perms.includes(USE_AI)} onChange={(e) => tick([USE_AI], e.target.checked)} />
          <Form.Check type="checkbox" id="emp-mgr" label="Manager Access (Reports, Employees, Settings)" disabled={!role || (limit && MANAGER_ACCESS.some((n) => !limit.includes(n)))}
            checked={MANAGER_ACCESS.every((n) => perms.includes(n))} onChange={(e) => tick(MANAGER_ACCESS, e.target.checked)} />
          {role && (
            <button type="button" className="btn btn-link btn-sm px-0" onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Hide" : "Extra access for this person"}{extra ? " (changed from the role)" : ""}
            </button>
          )}
          {role && showAll && <AccessToggles toggles={data.toggles} value={perms} onChange={setPerms} limit={limit} disabled={saving} />}
          {editing && (
            <div className="d-flex gap-2 flex-wrap mt-2">
              <Button size="sm" variant="outline-secondary" disabled={saving || emailChanged} onClick={() => sendAccess("send_setup")}
                title={emailChanged ? "Save the new email first" : `Sends a new password to ${person.email}`}>
                <i className="fa-regular fa-envelope me-1" />Resend setup email</Button>
              <Button size="sm" variant="outline-secondary" disabled={saving || emailChanged} onClick={() => sendAccess("send_reset")}
                title={emailChanged ? "Save the new email first" : `Sends a link to ${person.email} to set a new password (valid 1 hour)`}>
                <i className="fa-solid fa-key me-1" />Send password reset link</Button>
            </div>
          )}
          {note && <div className="alert alert-success py-2 small mt-2 mb-0">{note}</div>}
        </section>
        {error && <div className="alert alert-danger py-2 small mb-0">{error}</div>}
      </div>
      <div className="emp_panel_foot">
        <Button variant="outline-secondary" onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="custom" onClick={save} disabled={saving}>
          {saving && <Spinner size="sm" animation="border" className="me-2" />}{editing ? "Save Employee" : "Add Employee"}
        </Button>
      </div>
    </div>
  );
}
