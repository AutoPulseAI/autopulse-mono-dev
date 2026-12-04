"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Dropdown, Modal, Spinner } from "react-bootstrap";
import FormViewer from "./FormViewer";
import { useUser } from "../context/UserContext";
import { formsGet, formsSend, openPdf } from "./formsApi";
import { Switch, byHand, pageImg } from "./formsUi";
import "./forms.css";

const ACCEPT = "application/pdf,image/jpeg,image/png";

export default function FormsLibraryPage() {
  const { dealerParent, loadingParent } = useUser();
  const dealerId = dealerParent?.id;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [standard, setStandard] = useState([]);
  const [q, setQ] = useState("");
  const [pageNo, setPageNo] = useState(1);
  const [status, setStatus] = useState("All");
  const [sort, setSort] = useState("recent");
  const [drag, setDrag] = useState(false);
  const [uploads, setUploads] = useState([]);
  const [open, setOpen] = useState(null);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const replaceInput = useRef(null);
  const replacing = useRef(null);

  const load = useCallback(async () => {
    if (!dealerId) return;
    try { setData(await formsGet(`/api/forms/templates?dealer_id=${dealerId}`)); setError(null); } catch (e) { setError(e.message); }
  }, [dealerId]);
  const loadStandard = useCallback(async () => {
    if (!dealerId) return;
    try { setStandard((await formsGet(`/api/forms/templates/standard?dealer_id=${dealerId}`)).forms || []); } catch { setStandard([]); }
  }, [dealerId]);
  useEffect(() => { load(); loadStandard(); }, [load, loadStandard]);

  const can = data?.can_manage;
  const forms = data?.templates || [];
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const SORTS = { recent: (a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0),
    oldest: (a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0),
    name: (a, b) => a.name.localeCompare(b.name), filled: (a, b) => b.auto_filled - a.auto_filled,
    check: (a, b) => b.to_check - a.to_check };
  const list = forms.filter((t) => words.every((w) => `${t.name} ${t.filename || ""}`.toLowerCase().includes(w))
    && (status === "All" || (status === "Active" ? t.active : !t.active))).sort(SORTS[sort]);
  const PER = 30;
  const pages = Math.max(1, Math.ceil(list.length / PER));
  const page = Math.min(pageNo, pages);
  const shown = list.slice((page - 1) * PER, page * PER);
  const goPage = (n) => { setPageNo(n); window.scrollTo({ top: 0, behavior: "smooth" }); };

  const setRow = (key, patch) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const send = async (files) => {
    const batch = [...files].map((file, i) => ({ key: `${Date.now()}-${i}`, file, name: file.name, state: "waiting" }));
    if (!batch.length) return;
    setUploads((u) => [...batch, ...u].slice(0, 12));
    for (const row of batch) {
      setRow(row.key, { state: "reading" });
      try {
        const fd = new FormData();
        fd.set("dealer_id", dealerId); fd.set("file", row.file);
        const { template } = await formsSend("/api/forms/templates", "POST", fd);
        setRow(row.key, { state: "done", note: `${template.name}: ${template.auto_filled} auto-filled${template.cleared ? `, ${template.cleared} old values removed` : ""}` });
        await load();
      } catch (e) { setRow(row.key, { state: "failed", note: e.message }); }
    }
  };
  const readAgain = async (t) => {
    const key = `again-${t.id}-${Date.now()}`;
    setUploads((u) => [{ key, name: `${t.name} (read again more carefully)`, state: "reading" }, ...u].slice(0, 12));
    try {
      const { template } = await formsSend(`/api/forms/templates/${t.id}`, "PATCH", { dealer_id: dealerId, reread: true });
      setRow(key, { state: "done", note: `${template.name}: ${template.auto_filled} auto-filled, ${template.to_check} to check` });
      await load();
    } catch (e) { setRow(key, { state: "failed", note: e.message }); }
  };
  const run = async (fn) => {
    setBusy(true); setError(null);
    try { await fn(); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const setActive = (t, active) => {
    setData((d) => ({ ...d, templates: d.templates.map((x) => (x.id === t.id ? { ...x, active } : x)) }));
    run(() => formsSend(`/api/forms/templates/${t.id}`, "PATCH", { dealer_id: dealerId, active }));
  };
  const replace = (t, file) => run(async () => {
    const fd = new FormData(); fd.set("dealer_id", dealerId); fd.set("file", file);
    await formsSend(`/api/forms/templates/${t.id}`, "POST", fd);
  });
  const remove = (t) => {
    if (!window.confirm(`Delete "${t.name}"? It will no longer be offered when printing.`)) return;
    run(() => formsSend(`/api/forms/templates/${t.id}?dealer_id=${dealerId}`, "DELETE"));
  };
  const saveDetails = () => run(async () => {
    await formsSend(`/api/forms/templates/${editing.id}`, "PATCH", { dealer_id: dealerId, name: editing.name });
    setEditing(null);
  });
  const addStandard = (f) => run(async () => {
    await formsSend("/api/forms/templates/standard", "POST", { dealer_id: dealerId, key: f.key });
    await loadStandard();
  });

  if (loadingParent || (!data && !error)) {
    return <div className="page_content d-flex justify-content-center p-5"><Spinner animation="border" /></div>;
  }

  return (
    <div className="page_content fl-page">
      <div className="fl-head">
        <div className="fl-head-text">
          <h3 className="page_title mb-0">Forms Library</h3>
          <div className="text-muted small">Upload your forms. Customer data fills in when you print from a customer.</div>
        </div>
        {can && standard.length > 0 && (
          <Dropdown align="end">
            <Dropdown.Toggle variant="outline-custom" size="sm" disabled={busy}><i className="fa-solid fa-file-circle-plus me-1" />Add a standard form</Dropdown.Toggle>
            <Dropdown.Menu>
              {standard.map((f) => (
                <Dropdown.Item key={f.key} disabled={f.added} onClick={() => addStandard(f)}>
                  {f.name}{f.added && <span className="text-muted small"> · added</span>}
                </Dropdown.Item>
              ))}
            </Dropdown.Menu>
          </Dropdown>
        )}
      </div>

      <div className="page_body">
      {error && <div className="alert alert-danger py-2 small">{error}</div>}

      {can && (
        <label className={`fl-drop ${drag ? "over" : ""}`} onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); send(e.dataTransfer.files); }}>
          <i className="fa-solid fa-cloud-arrow-up" />
          <div><strong>Drop forms here</strong> or click to choose · PDF, JPG or PNG · as many as you like</div>
          <input type="file" multiple hidden accept={ACCEPT} onChange={(e) => { send(e.target.files); e.target.value = ""; }} />
        </label>
      )}
      {uploads.length > 0 && (
        <div className="fl-uploads">
          {uploads.map((u) => (
            <div key={u.key} className={`fl-up ${u.state}`}>
              <span className="fl-up-name">{u.name}</span>
              <span className="fl-up-state">{u.state === "reading" ? <><Spinner size="sm" /> Reading</> : u.state === "waiting" ? "Waiting"
                : u.state === "done" ? <><i className="fa-solid fa-check" /> {u.note}</> : <><i className="fa-solid fa-triangle-exclamation" /> {u.note}</>}</span>
            </div>
          ))}
          {uploads.every((u) => u.state === "done" || u.state === "failed") && (
            <button type="button" className="btn btn-link btn-sm p-0" onClick={() => setUploads([])}>Clear</button>
          )}
        </div>
      )}

      <div className="fl-tools">
        <div className="fl-search">
          <i className="fa-solid fa-magnifying-glass" />
          <input className="form-control form-control-sm" placeholder="Search by form name or file name" value={q} onChange={(e) => { setQ(e.target.value); setPageNo(1); }} />
        </div>
        <select className="form-select form-select-sm fl-sort" value={sort} onChange={(e) => { setSort(e.target.value); setPageNo(1); }} aria-label="Sort">
          <option value="recent">Most recent</option><option value="oldest">Oldest first</option><option value="name">Name A–Z</option>
          <option value="filled">Most auto-filled</option><option value="check">Most to check</option>
        </select>
        <div className="fl-seg">{["All", "Active", "Inactive"].map((s) => (
          <button type="button" key={s} className={s === status ? "on" : ""} onClick={() => { setStatus(s); setPageNo(1); }}>{s}</button>))}</div>
      </div>
      <div className="fl-count">{list.length ? `Showing ${(page - 1) * PER + 1}–${(page - 1) * PER + shown.length} of ${list.length}` : "0"} form{list.length === 1 ? "" : "s"}{list.length !== forms.length ? ` (${forms.length} in total)` : ""}</div>

      <div className="fl-grid">
        {shown.map((t) => (
          <div key={t.id} className={`fl-card ${t.active ? "" : "off"}`} onClick={() => setOpen({ form: t })}>
            <div className="fl-thumb">{t.ready ? <img src={pageImg(dealerId, t, 1, 480)} alt="" loading="lazy" />
              : <span className="text-danger small p-3">Upload this form again</span>}</div>
            <div className="fl-card-body">
              <div className="fl-card-top">
                <div className="fl-name" title={t.name}>{t.name}</div>
                <Dropdown onClick={(e) => e.stopPropagation()} align="end">
                  <Dropdown.Toggle variant="link" className="fl-more p-0"><i className="fa-solid fa-ellipsis" /></Dropdown.Toggle>
                  <Dropdown.Menu>
                    <Dropdown.Item onClick={() => setOpen({ form: t })}>Open</Dropdown.Item>
                    <Dropdown.Item onClick={() => run(() => openPdf(`/api/forms/templates/${t.id}/source?dealer_id=${dealerId}`, { download: t.filename || `${t.name}.pdf` }))}>Download</Dropdown.Item>
                    {can && <>
                      <Dropdown.Item onClick={() => setEditing({ id: t.id, name: t.name })}>Rename</Dropdown.Item>
                      <Dropdown.Item onClick={() => { replacing.current = t; replaceInput.current?.click(); }}>Replace with a new version</Dropdown.Item>
                      <Dropdown.Item onClick={() => readAgain(t)}>Read again more carefully</Dropdown.Item>
                      <Dropdown.Divider />
                      <Dropdown.Item className="text-danger" onClick={() => remove(t)}>Delete</Dropdown.Item>
                    </>}
                  </Dropdown.Menu>
                </Dropdown>
              </div>
              <div className="fl-cat">{t.pages || 1} page{t.pages > 1 ? "s" : ""}{t.current_version > 1 ? ` · version ${t.current_version}` : ""}{t.updated_at ? ` · updated ${new Date(t.updated_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}</div>
              <div className="fl-stats">
                <span className="auto">{t.auto_filled} auto-filled</span><span>{byHand(t)} by hand</span>
                {t.to_check > 0 && (can
                  ? <button type="button" className="check" onClick={(e) => { e.stopPropagation(); setOpen({ form: t, check: true }); }}>{t.to_check} to check</button>
                  : <span className="check">{t.to_check} to check</span>)}
              </div>
              <Switch on={t.active} disabled={!can || busy} onChange={(v) => setActive(t, v)} />
            </div>
          </div>
        ))}
        {!list.length && <div className="fl-none">{forms.length ? "No forms match." : can ? "No forms yet. Drop your first form above." : "No forms yet."}</div>}
      </div>
      {pages > 1 && (
        <nav className="fl-pager">
          <button type="button" disabled={page === 1} onClick={() => goPage(page - 1)}>‹ Previous</button>
          {Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - page) <= 1).map((n, i, a) => (
            <span key={n}>{i > 0 && n - a[i - 1] > 1 && <em>…</em>}
              <button type="button" className={n === page ? "on" : ""} onClick={() => goPage(n)}>{n}</button></span>
          ))}
          <button type="button" disabled={page === pages} onClick={() => goPage(page + 1)}>Next ›</button>
        </nav>
      )}
      </div>

      <input ref={replaceInput} type="file" hidden accept={ACCEPT}
        onChange={(e) => { const f = e.target.files?.[0]; if (f && replacing.current) replace(replacing.current, f); e.target.value = ""; }} />

      <Modal show={!!editing} onHide={() => setEditing(null)} centered size="sm">
        <Modal.Header closeButton><Modal.Title as="h6">Rename</Modal.Title></Modal.Header>
        {editing && <Modal.Body>
          <label className="small mb-1">Name</label>
          <input className="form-control form-control-sm" value={editing.name} maxLength={120} autoFocus
            onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
        </Modal.Body>}
        <Modal.Footer>
          <button type="button" className="btn btn-outline-custom btn-sm" onClick={() => setEditing(null)}>Cancel</button>
          <button type="button" className="btn btn-custom btn-sm" disabled={busy || !editing?.name.trim()} onClick={saveDetails}>Save</button>
        </Modal.Footer>
      </Modal>

      {open && <FormViewer form={open.form} dealerId={dealerId} canManage={can} startChecking={open.check}
        onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  );
}
