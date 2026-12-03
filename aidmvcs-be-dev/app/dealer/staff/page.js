"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Form, Modal, Spinner } from "react-bootstrap";
import ActionMenu, { MenuDivider, MenuHeader, MenuItem } from "./components/ActionMenu";
import EmployeePanel, { AwayFields, SchedulePicker, TimeOffList, awayOut, scheduleFrom, scheduleOut, scheduleProblem, todayIn } from "./components/EmployeePanel";
import { ActivityModal, CoverageBoard, DepartmentsTab, JobRolesTab, SchedulesTab, TimeOffTab } from "./components/TeamTabs";
import DeleteConfirmModal from "../components/DeleteConfirmModal";
import { startViewAs } from "../components/ViewAsBanner";
import { DEPTS, DEPT_NAME, dateText, initials, scheduleText, teamFetch } from "./team";
import "./employees.css";

const TABS = [["employees", "Employees", "fa-users"], ["departments", "Departments", "fa-layer-group"], ["roles", "Job Roles", "fa-id-badge"],
  ["schedules", "Schedules", "fa-calendar"], ["timeoff", "Time Off & Coverage", "fa-plane"]];

export default function EmployeesPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTabState] = useState("employees");
  const [coverage, setCoverage] = useState(false);
  const [closedRoles, setClosedRoles] = useState([]);
  const [q, setQ] = useState("");
  const [dept, setDept] = useState(null);
  const [selected, setSelected] = useState([]);
  const [panel, setPanel] = useState(null);
  const [awayFor, setAwayFor] = useState(null);
  const [awayValue, setAwayValue] = useState({ kind: "vacation", from_day: "", to_day: "" });
  const [schedFor, setSchedFor] = useState(null);
  const [schedValue, setSchedValue] = useState(null);
  const [roleFor, setRoleFor] = useState(null);
  const [roleValue, setRoleValue] = useState("");
  const [activity, setActivity] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState(null);
  const [toast, setToast] = useState(null);
  const [hidden, setHidden] = useState([]);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);

  const load = useCallback(async () => {
    try { setData(await teamFetch("/api/team")); setError(null); } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (TABS.some(([k]) => k === t)) setTabState(t);
  }, []);
  useEffect(() => { try { setHidden(JSON.parse(sessionStorage.getItem("emp_away_hidden") || "[]")); } catch {} }, []);
  useEffect(() => { setPage(1); }, [q, dept, perPage]);
  const awayIds = (data?.people || []).filter((p) => p.away).map((p) => `${p._id}:${p.away.since || ""}`).join("|");
  useEffect(() => {
    if (!awayIds) return undefined;
    const t = setTimeout(() => {
      setHidden((h) => {
        const next = [...new Set([...h, ...awayIds.split("|")])];
        try { sessionStorage.setItem("emp_away_hidden", JSON.stringify(next)); } catch {}
        return next;
      });
    }, 60000);
    return () => clearTimeout(t);
  }, [awayIds]);
  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t); }, [toast]);

  const people = useMemo(() => {
    if (!data) return [];
    const s = q.trim().toLowerCase();
    return data.people.filter((p) => (!dept || p.departments.includes(dept))
      && (!s || [p.name, p.email, p.role_name, p.phone].some((v) => String(v || "").toLowerCase().includes(s))));
  }, [data, q, dept]);

  if (error) return <div className="page_content"><div className="alert alert-warning m-3">{error}</div></div>;
  if (!data) return <div className="page_content"><div className="p-4"><Spinner size="sm" animation="border" /></div></div>;

  const editable = people.filter((p) => p.can_edit).map((p) => p._id);
  const allOn = editable.length > 0 && editable.every((id) => selected.includes(id));
  const bulk = async (body, done) => {
    setBusy(true); setModalError(null);
    try {
      const r = await teamFetch("/api/team/people", { method: "PATCH", body: JSON.stringify(body) });
      setToast(`${done}${r.skipped ? ` (${r.skipped} skipped: not under you)` : ""}${r.problems?.length ? `. Not saved: ${r.problems.join("; ")}` : ""}`);
      setSelected([]); await load(); return true;
    } catch (e) { setModalError(e.message); setToast(e.message); return false; } finally { setBusy(false); }
  };
  const openAway = (p) => {
    setModalError(null);
    setAwayValue({ kind: "vacation", from_day: todayIn(data.time_zone), to_day: "" });
    setAwayFor(p ? [p] : data.people.filter((x) => selected.includes(x._id)));
  };
  const saveAway = async () => {
    if (!awayValue.from_day) return setModalError("Pick the first day off");
    if (await bulk({ action: "away", ids: awayFor.map((p) => p._id), away: awayOut(awayValue) }, "Time off saved")) setAwayFor(null);
  };
  const saveSchedule = async () => {
    const problem = scheduleProblem(schedValue);
    if (problem) return setModalError(problem);
    setBusy(true); setModalError(null);
    try {
      await teamFetch("/api/team/people", { method: "PUT", body: JSON.stringify({ id: schedFor._id, work_schedule: scheduleOut(schedValue) }) });
      setSchedFor(null); setToast("Schedule saved"); await load();
    } catch (e) { setModalError(e.message); } finally { setBusy(false); }
  };
  const removePerson = async () => {
    try {
      const res = await fetch("/api/staff", { method: "DELETE", headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("dealertoken")}` },
        body: JSON.stringify({ staffId: deleting._id }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.message || "Could not delete");
      setToast("Employee deleted"); await load();
    } catch (e) { setToast(e.message); }
    setDeleting(null);
  };
  const awayKey = (p) => `${p._id}:${p.away?.since || ""}`;
  const awayNow = data.people.filter((p) => p.away && !hidden.includes(awayKey(p)));
  const hideAway = (list) => {
    const next = [...new Set([...hidden, ...list.map(awayKey)])];
    setHidden(next);
    try { sessionStorage.setItem("emp_away_hidden", JSON.stringify(next)); } catch {}
  };
  const pages = Math.max(1, Math.ceil(people.length / perPage));
  const at = Math.min(page, pages);
  const shown = people.slice((at - 1) * perPage, at * perPage);
  const rolesFor = (d) => data.roles.filter((r) => r.department === d);
  const setTab = (k) => {
    setTabState(k);
    const url = new URL(window.location.href);
    if (k === "employees") url.searchParams.delete("tab"); else url.searchParams.set("tab", k);
    window.history.replaceState(null, "", url);
  };
  const openPanel = (person) => { setPanel({ person }); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const pageIds = shown.filter((p) => p.can_edit).map((p) => p._id);

  return (
    <div className="page_content emp_page">
     <div className={`emp_wrap${panel ? " docked" : ""}`}>
     <div className="emp_left">
      <div className="emp_sticky">
      <div className="emp_head">
        <i className="fa-solid fa-users emp_head_icon" />
        <div>
          <h3>Employees</h3>
          <p>Manage your team, departments, roles, schedules, and availability.</p>
        </div>
      </div>

      <div className="emp_tabs">
        {TABS.filter(([k]) => k !== "roles" || data.me.can_roles).map(([k, l, icon]) => (
          <button type="button" key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}><i className={`fa-solid ${icon}`} />{l}</button>
        ))}
      </div>
      {tab === "employees" && (
          <div className="emp_stats emp_stats_sticky">
            <div className="emp_stat"><i className="fa-solid fa-users" /><div><small>Total Employees</small><b>{data.counts.total}</b></div></div>
            <div className="emp_stat"><i className="fa-solid fa-car sales" /><div><small>Sales</small><b>{data.counts.sales}</b></div></div>
            <div className="emp_stat"><i className="fa-solid fa-wrench service" /><div><small>Service</small><b>{data.counts.service}</b></div></div>
            <div className="emp_search">
              <i className="fa-regular fa-magnifying-glass" />
              <Form.Control placeholder="Search employees..." value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <Button variant="custom" className="emp_add" onClick={() => openPanel(null)}><i className="fa-solid fa-plus me-2" />Add Employee</Button>
          </div>

      )}
      </div>

      {tab === "employees" && (
        <>
          <div className="emp_main">
            <div className="emp_side">
              <div className="emp_card">
                <h6><i className="fa-regular fa-building me-2" />Departments</h6>
                {DEPTS.map(([k, l, icon]) => (
                  <button type="button" key={k} className={`emp_dept_btn${dept === k ? " on" : ""}`} onClick={() => setDept(dept === k ? null : k)}>
                    <i className={`fa-solid ${icon} ${k}`} />{l} ({data.counts[k]})<i className="fa-solid fa-chevron-right ms-auto" />
                  </button>
                ))}
              </div>
              <div className="emp_card">
                <h6><i className="fa-regular fa-briefcase me-2" />Job Roles by Department</h6>
                {DEPTS.map(([k, l, icon]) => {
                  const open = !closedRoles.includes(k);
                  return (
                    <div key={k} className="emp_rolegroup">
                      <button type="button" className="emp_rolegroup_head" aria-expanded={open}
                        onClick={() => setClosedRoles((c) => (open ? [...c, k] : c.filter((x) => x !== k)))}>
                        <i className={`fa-solid ${icon} ${k} me-2`} />{l} Roles<i className={`fa-solid fa-chevron-${open ? "down" : "right"} ms-auto`} />
                      </button>
                      {open && (
                        <ul className={k}>
                          {rolesFor(k).map((r) => <li key={r._id}>{r.name}</li>)}
                          {!rolesFor(k).length && <li className="text-muted">None yet (Job Roles tab)</li>}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="emp_card emp_table_card">
              <div className="emp_table_head">
                <h5><i className="fa-solid fa-users me-2" />Employees ({people.length})</h5>
                <div className="ms-auto">
                  <ActionMenu label="Bulk Actions" buttonClass="emp_bulk_btn" width={280}
                    button={<>Bulk Actions{selected.length ? ` (${selected.length})` : ""}<i className="fa-solid fa-chevron-down small" /></>}>
                    {!selected.length && <MenuHeader>Tick employees in the list, then pick an action</MenuHeader>}
                    <MenuItem icon="fa-regular fa-square-check" disabled={!pageIds.length} onClick={() => { setCoverage(false); setSelected(pageIds); }}>Select everyone on this page</MenuItem>
                    {selected.length > 0 && <MenuItem icon="fa-regular fa-square" onClick={() => setSelected([])}>Clear selection</MenuItem>}
                    <MenuDivider />
                    <MenuItem icon="fa-regular fa-calendar-xmark" disabled={!selected.length} onClick={() => openAway(null)}>Set as Away / Time Off</MenuItem>
                    <MenuItem icon="fa-regular fa-circle-check" disabled={!selected.length} onClick={() => bulk({ action: "back", ids: selected }, "Set Active")}>Set Active</MenuItem>
                    <MenuItem icon="fa-regular fa-id-badge" disabled={!selected.length} onClick={() => { setModalError(null); setRoleValue(""); setRoleFor(data.people.filter((x) => selected.includes(x._id))); }}>Change department / role</MenuItem>
                    <MenuItem icon="fa-regular fa-people-arrows" disabled={!selected.length} href={selected.length ? `/dealer/leads/assignment?move=${selected.join(",")}` : undefined}>Reassign leads</MenuItem>
                    <MenuDivider />
                    <MenuItem icon="fa-regular fa-user-lock" disabled={!selected.length} onClick={() => bulk({ action: "deactivate", ids: selected }, "Sign-in switched off")}>Deactivate (can&apos;t log in)</MenuItem>
                    <MenuItem icon="fa-regular fa-user-check" disabled={!selected.length} onClick={() => bulk({ action: "activate", ids: selected }, "Sign-in switched on")}>Activate (can log in)</MenuItem>
                  </ActionMenu>
                </div>
                <Button variant={coverage ? "custom" : "outline-custom"} size="sm" aria-pressed={coverage} onClick={() => setCoverage((v) => !v)}>
                  <i className={`fa-solid ${coverage ? "fa-list" : "fa-user-group"} me-1`} />{coverage ? "List View" : "Coverage View"}</Button>
              </div>
              {coverage ? (
                <CoverageBoard data={data} people={people} onAway={openAway} onEdit={openPanel}
                  onBack={(p) => bulk({ action: "back", ids: [p._id] }, `${p.name} is Active`)} />
              ) : (
              <>
              <div className="table-responsive">
                <table className="table align-middle emp_table mb-0">
                  <thead>
                    <tr>
                      <th style={{ width: 32 }}><Form.Check aria-label="Select all" checked={allOn} disabled={!editable.length}
                        onChange={(e) => setSelected(e.target.checked ? editable : [])} /></th>
                      <th>Employee</th><th>Department</th><th>Job Role</th><th>Schedule</th><th>Status</th><th className="text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((p) => {
                      const [days, hours, detail] = scheduleText(p.work_schedule || data.dealer_hours);
                      return (
                        <tr key={p._id}>
                          <td><Form.Check aria-label={`Select ${p.name}`} disabled={!p.can_edit} checked={selected.includes(p._id)}
                            onChange={(e) => setSelected((s) => (e.target.checked ? [...s, p._id] : s.filter((x) => x !== p._id)))} /></td>
                          <td><div className="d-flex align-items-center gap-2"><span className="emp_av">{initials(p.name)}</span>
                            <div className="fw-semibold">{p.name}</div></div></td>
                          <td>{p.departments.map((d) => <span key={d} className={`emp_pill ${d}`}>{DEPT_NAME[d]}</span>)}{!p.departments.length && <span className="text-muted">-</span>}</td>
                          <td>{p.role_name || <span className="text-muted">No role</span>}{p.personal && <div className="small text-muted">+ own access</div>}</td>
                          <td className="small" title={detail}><div>{days}</div><div>{hours}</div></td>
                          <td>
                            {p.away ? <span className="emp_status away" title={p.away_label}><i className="fa-solid fa-plane me-1" />Away</span>
                              : <span className="emp_status active">Active</span>}
                            {(() => {
                              const next = (p.time_off || []).find((e) => !e.now);
                              return next ? <div className="emp_planned" title={(p.time_off || []).filter((e) => !e.now).map((e) => e.label).join("\n")}>
                                <i className="fa-regular fa-calendar me-1" />Off {next.label.replace(/, \d{4}/g, "")}</div> : null;
                            })()}
                            {p.login_disabled && <div className="small text-danger">Can&apos;t log in</div>}
                          </td>
                          <td className="text-center">
                            <ActionMenu label={`Actions for ${p.name}`} buttonClass="emp_dots" width={240} button={<i className="fa-solid fa-ellipsis" />}>
                              <MenuItem icon="fa-regular fa-pen-to-square" disabled={!p.can_edit} onClick={() => openPanel(p)}>Edit Employee</MenuItem>
                              <MenuItem icon="fa-regular fa-calendar-xmark" disabled={!p.can_edit} onClick={() => openAway(p)}>{p.away || p.time_off?.length ? "Time Off / Set Active" : "Set as Away / Time Off"}</MenuItem>
                              <MenuItem icon="fa-regular fa-calendar" disabled={!p.can_edit} onClick={() => { setModalError(null); setSchedValue(scheduleFrom(p.work_schedule, data.dealer_hours)); setSchedFor(p); }}>Change Schedule</MenuItem>
                              <MenuItem icon="fa-regular fa-people-arrows" href={`/dealer/leads/assignment?move=${p._id}`}>Reassign Leads</MenuItem>
                              <MenuItem icon="fa-regular fa-chart-simple" onClick={() => setActivity(p)}>View Activity</MenuItem>
                              <MenuItem icon="fa-regular fa-eye" disabled={!p.can_act_as} onClick={() => startViewAs({ _id: p._id, name: p.name, email: p.email }).catch((e) => window.alert(e.message))}>View as {p.name.split(" ")[0]}</MenuItem>
                              {data.me.top && <><MenuDivider /><MenuItem icon="fa-regular fa-trash" danger onClick={() => setDeleting(p)}>Delete</MenuItem></>}
                            </ActionMenu>
                          </td>
                        </tr>
                      );
                    })}
                    {!people.length && <tr><td colSpan={7} className="text-center text-muted py-4">No employees found.</td></tr>}
                  </tbody>
                </table>
              </div>
              {people.length > 0 && (
                <div className="emp_pager">
                  <span className="text-muted small">Showing {(at - 1) * perPage + 1}–{Math.min(at * perPage, people.length)} of {people.length}</span>
                  <Form.Select size="sm" className="emp_perpage" value={perPage} onChange={(e) => setPerPage(Number(e.target.value))} aria-label="Rows per page">
                    {[10, 25, 50].map((n) => <option key={n} value={n}>{n} per page</option>)}
                  </Form.Select>
                  <div className="emp_pages ms-auto">
                    <button type="button" disabled={at <= 1} onClick={() => setPage(at - 1)} aria-label="Previous page"><i className="fa-solid fa-chevron-left" /></button>
                    {Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - at) <= 1).map((n, i, arr) => (
                      <span key={n}>{i > 0 && n - arr[i - 1] > 1 && <span className="px-1 text-muted">…</span>}
                        <button type="button" className={n === at ? "on" : ""} onClick={() => setPage(n)}>{n}</button></span>
                    ))}
                    <button type="button" disabled={at >= pages} onClick={() => setPage(at + 1)} aria-label="Next page"><i className="fa-solid fa-chevron-right" /></button>
                  </div>
                </div>
              )}
              </>
              )}
            </div>
          </div>
          {awayNow.length > 0 && (
            <div className="emp_banners">
              {awayNow.length <= 3 ? awayNow.map((b) => (
                <div className="emp_banner" key={b._id}>
                  <i className="fa-regular fa-calendar-xmark" />
                  <div>
                    <b>Employee Away: {b.name}</b>
                    <div className="small">{b.role_name || "No role"} | {b.away_label?.split(" – ").slice(0, 2).join(" – ")} | Returns: {b.away.return_at ? dateText(b.away.return_at) : "unknown"}</div>
                  </div>
                  <button type="button" className="btn-close ms-auto" aria-label={`Hide ${b.name}`} onClick={() => hideAway([b])} />
                </div>
              )) : (
                <div className="emp_banner">
                  <i className="fa-regular fa-calendar-xmark" />
                  <div>
                    <b>{awayNow.length} employees are away</b>
                    <div className="small">{awayNow.slice(0, 3).map((b) => b.name).join(", ")} and {awayNow.length - 3} more</div>
                  </div>
                  <button type="button" className="btn btn-sm btn-outline-custom ms-auto" onClick={() => { hideAway(awayNow); setTab("timeoff"); }}>View in Time Off &amp; Coverage</button>
                  <button type="button" className="btn-close" aria-label="Hide" onClick={() => hideAway(awayNow)} />
                </div>
              )}
            </div>
          )}
        </>
      )}

      {tab === "departments" && <DepartmentsTab data={data} onFilter={(k) => { setDept(k); setTab("employees"); }} />}
      {tab === "roles" && data.me.can_roles && <JobRolesTab data={data} reload={load} notify={setToast} />}
      {tab === "schedules" && <SchedulesTab data={data} onEdit={(p) => { setModalError(null); setSchedValue(scheduleFrom(p.work_schedule, data.dealer_hours)); setSchedFor(p); }} />}
      {tab === "timeoff" && <TimeOffTab data={data} onAway={openAway} onBack={(p) => bulk({ action: "back", ids: [p._id] }, `${p.name} is Active`)}
        onCancel={(p, e) => { if (window.confirm(`Cancel ${p.name}'s time off (${e.label})?`)) bulk({ action: "cancel_time_off", ids: [p._id], entry_id: e._id }, "Time off cancelled"); }} />}
     </div>
      {panel && (
        <aside className="emp_dock">
          <EmployeePanel key={panel.person?._id || "new"} data={data} person={panel.person} onClose={() => setPanel(null)}
            onSaved={async (msg) => { setPanel(null); setToast(msg); await load(); }} />
        </aside>
      )}
     </div>


      <Modal show={!!awayFor} onHide={() => setAwayFor(null)} centered>
        <Modal.Header closeButton><Modal.Title as="h6">Away / Time Off{awayFor?.length === 1 ? `: ${awayFor[0].name}` : ` (${awayFor?.length || 0} people)`}</Modal.Title></Modal.Header>
        <Modal.Body>
          {awayFor?.length === 1 && (() => {
            const fresh = data.people.find((x) => x._id === awayFor[0]._id) || awayFor[0];
            return fresh.time_off?.length > 0 && (
              <>
                <TimeOffList entries={fresh.time_off} busy={busy}
                  onBack={() => bulk({ action: "back", ids: [fresh._id] }, `${fresh.name} is Active`)}
                  onCancel={(e) => bulk({ action: "cancel_time_off", ids: [fresh._id], entry_id: e._id }, e.now ? "Time off ended" : "Time off cancelled")} />
                <div className="emp_lbl mt-3">Add more time off</div>
              </>
            );
          })()}
          <AwayFields value={awayValue} onChange={setAwayValue} disabled={busy} today={todayIn(data.time_zone)} allowActive={false} />
          {modalError && <div className="alert alert-danger small py-2 mt-2 mb-0">{modalError}</div>}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="outline-secondary" onClick={() => setAwayFor(null)}>Cancel</Button>
          <Button variant="custom" disabled={busy} onClick={saveAway}>{awayFor?.length > 1 ? `Add time off for ${awayFor.length}` : "Add time off"}</Button>
        </Modal.Footer>
      </Modal>

      <Modal show={!!schedFor} onHide={() => setSchedFor(null)} centered>
        <Modal.Header closeButton><Modal.Title as="h6">Schedule: {schedFor?.name}</Modal.Title></Modal.Header>
        <Modal.Body>
          {schedValue && <SchedulePicker value={schedValue} onChange={setSchedValue} disabled={busy} />}
          {modalError && <div className="alert alert-danger small py-2 mt-2 mb-0">{modalError}</div>}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="outline-secondary" onClick={() => setSchedFor(null)}>Cancel</Button>
          <Button variant="custom" disabled={busy} onClick={saveSchedule}>Save</Button>
        </Modal.Footer>
      </Modal>

      <Modal show={!!roleFor} onHide={() => setRoleFor(null)} centered>
        <Modal.Header closeButton><Modal.Title as="h6">Change department / role ({roleFor?.length || 0})</Modal.Title></Modal.Header>
        <Modal.Body>
          <Form.Select size="sm" value={roleValue} onChange={(e) => setRoleValue(e.target.value)}>
            <option value="">Pick a job role</option>
            {DEPTS.map(([k, l]) => (
              <optgroup key={k} label={l}>{rolesFor(k).map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}</optgroup>
            ))}
            <optgroup label="Other">{data.roles.filter((r) => !r.department).map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}</optgroup>
          </Form.Select>
          <div className="small text-muted mt-2">Their department follows the role. Any extra access they had is removed.</div>
          {modalError && <div className="alert alert-danger small py-2 mt-2 mb-0">{modalError}</div>}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="outline-secondary" onClick={() => setRoleFor(null)}>Cancel</Button>
          <Button variant="custom" disabled={busy || !roleValue} onClick={async () => { if (await bulk({ action: "role", ids: roleFor.map((p) => p._id), role_id: roleValue }, "Role changed")) setRoleFor(null); }}>Save</Button>
        </Modal.Footer>
      </Modal>

      <ActivityModal person={activity} onHide={() => setActivity(null)} />
      <DeleteConfirmModal show={!!deleting} onHide={() => setDeleting(null)} onConfirm={removePerson} title="Delete Employee?"
        body={`Delete ${deleting?.name || "this employee"}? To stop them signing in but keep their history, use Deactivate instead.`} />
      {toast && <div className="emp_toast">{toast}</div>}
    </div>
  );
}
