"use client";
import { useEffect, useMemo, useState } from "react";
import { Button, Form, Modal, Spinner } from "react-bootstrap";
import { teamFetch, initials } from "../../../staff/team";

export default function Picker({ show, onHide, data, value, onDone, title = "Add / Remove", reload, department }) {
  const [members, setMembers] = useState([]);
  const [groups, setGroups] = useState([]);
  const [gq, setGq] = useState("");
  const [pq, setPq] = useState("");
  const [dept, setDept] = useState("");
  const [into, setInto] = useState("");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!show) return;
    setMembers((value?.members || []).map(String)); setGroups((value?.groups || []).map(String));
    setGq(""); setPq(""); setDept(department || ""); setInto(""); setNewName(""); setError(null);
  }, [show, value, department]);

  const staff = useMemo(() => data.staff.filter((s) => !s.disabled), [data.staff]);
  const inGroups = useMemo(() => new Set(data.groups.filter((g) => groups.includes(String(g._id))).flatMap((g) => g.members)), [data.groups, groups]);
  const gList = data.groups.filter((g) => g.name.toLowerCase().includes(gq.trim().toLowerCase()));
  const pList = staff.filter((s) => (!dept || s.departments.includes(dept)) && s.name.toLowerCase().includes(pq.trim().toLowerCase()));
  const flip = (list, set, id) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const total = new Set([...members, ...inGroups]).size;

  const createGroup = async () => {
    const name = newName.trim();
    if (name.length < 2) return setError("Give the group a name");
    if (!members.length) return setError("Tick the people for the new group first, then create it");
    setBusy(true); setError(null);
    try {
      const r = await teamFetch("/api/lead-assignment/groups", { method: "POST", body: JSON.stringify({ name, members }) });
      await reload();
      setGroups((g) => [...g, String(r.group._id)]); setMembers([]); setNewName("");
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const done = async () => {
    setBusy(true); setError(null);
    try {
      if (into && members.length) {
        await teamFetch("/api/lead-assignment/groups", { method: "PUT", body: JSON.stringify({ id: into, add: members }) });
        await reload();
      }
      onDone({ members, groups });
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <Modal show={show} onHide={onHide} centered size="lg" scrollable>
      <Modal.Header closeButton><Modal.Title as="h6"><i className="fa-solid fa-user-plus me-2" />{title}</Modal.Title></Modal.Header>
      <Modal.Body>
        <div className="la_pick">
          <section>
            <div className="la_pick_head"><b>Groups</b><span className="text-muted small">{data.groups.length}</span></div>
            <Form.Control size="sm" placeholder="Search groups by name..." value={gq} onChange={(e) => setGq(e.target.value)} className="mb-2" />
            <div className="la_pick_list">
              {!data.groups.length && <div className="text-muted small p-2">No groups yet. Tick people on the right, name a group below and create it.</div>}
              {data.groups.length > 0 && !gList.length && <div className="text-muted small p-2">No group matches.</div>}
              {gList.map((g) => (
                <label key={g._id} className={`la_pick_row${groups.includes(String(g._id)) ? " on" : ""}`}>
                  <Form.Check checked={groups.includes(String(g._id))} disabled={!g.members.length} onChange={() => flip(groups, setGroups, String(g._id))} aria-label={g.name} />
                  <i className="fa-solid fa-users text-primary" />
                  <span className="me-auto">{g.name}</span>
                  <span className="small text-muted">{g.members.length ? `${g.members.length} people` : "empty"}</span>
                </label>
              ))}
            </div>
            <div className="d-flex gap-2 mt-2">
              <Form.Control size="sm" placeholder="New group name" value={newName} onChange={(e) => setNewName(e.target.value)} />
              <Button size="sm" variant="outline-custom" disabled={busy} onClick={createGroup} className="text-nowrap"><i className="fa-solid fa-plus me-1" />New group</Button>
            </div>
            <div className="small text-muted mt-1">A new group is made from the people ticked on the right.</div>
          </section>
          <section>
            <div className="la_pick_head"><b>People</b><span className="text-muted small">{members.length} ticked</span></div>
            <div className="d-flex gap-2 mb-2">
              <Form.Control size="sm" placeholder="Search people..." value={pq} onChange={(e) => setPq(e.target.value)} />
              <Form.Select size="sm" style={{ maxWidth: 130 }} value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Department">
                <option value="">All</option><option value="sales">Sales</option><option value="service">Service</option>
              </Form.Select>
            </div>
            <div className="la_pick_list">
              {!pList.length && <div className="text-muted small p-2">Nobody matches.</div>}
              {pList.map((s) => {
                const viaGroup = inGroups.has(s._id);
                return (
                  <label key={s._id} className={`la_pick_row${members.includes(s._id) ? " on" : ""}${s.away ? " away" : ""}`}>
                    <Form.Check checked={members.includes(s._id) || viaGroup} disabled={viaGroup && !members.includes(s._id)} onChange={() => flip(members, setMembers, s._id)} aria-label={s.name} />
                    <span className="emp_av sm">{initials(s.name)}</span>
                    <span className="me-auto"><span className="d-block">{s.name}</span><small className="text-muted">{s.role_name || "No role"}{viaGroup ? " · in a ticked group" : ""}</small></span>
                    {s.away ? <span className="emp_status away small">Away</span> : <span className="emp_status active small">Available</span>}
                  </label>
                );
              })}
            </div>
            <div className="d-flex align-items-center gap-2 mt-2">
              <span className="small text-muted text-nowrap">Also add ticked people to</span>
              <Form.Select size="sm" value={into} onChange={(e) => setInto(e.target.value)} aria-label="Also add to group">
                <option value="">No group</option>
                {data.groups.map((g) => <option key={g._id} value={g._id}>{g.name}</option>)}
              </Form.Select>
            </div>
          </section>
        </div>
        {error && <div className="alert alert-danger small py-2 mt-2 mb-0">{error}</div>}
      </Modal.Body>
      <Modal.Footer>
        <span className="small text-muted me-auto">{total} {total === 1 ? "person" : "people"} in total{groups.length ? `, ${groups.length} group${groups.length === 1 ? "" : "s"}` : ""}</span>
        <Button variant="outline-secondary" onClick={onHide}>Cancel</Button>
        <Button variant="custom" disabled={busy} onClick={done}>{busy && <Spinner size="sm" animation="border" className="me-1" />}Done</Button>
      </Modal.Footer>
    </Modal>
  );
}
