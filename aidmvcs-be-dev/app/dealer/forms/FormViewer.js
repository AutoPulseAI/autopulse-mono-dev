"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, Spinner } from "react-bootstrap";
import { formsGet, formsSend } from "./formsApi";
import { pageImg } from "./formsUi";

const HAND = ["signature", "initials"];
const CHOICE = ["checkbox", "radio"];
const CERTAIN = { "vehicle.condition": "Vehicle is" };
const toCheck = (f) => f.confidence != null && f.confidence < 0.7;
const tone = (f) => (toCheck(f) ? "check" : f.fills_with ? "auto" : "hand");
const FIXED = "Fillable field";
const TYPES = { text: "Text", checkbox: "Tick box", signature: "Signature", initials: "Initials", replace: "Replace printed text" };
const REPLACE = "replace";
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48];
const textSize = (f) => {
  const fit = boxW(f) / (Math.max(1, (f.text || "").length) * (f.bold ? 0.62 : 0.56));
  return Math.min(f.font_size || Math.min(boxH(f) * 0.75, 28), fit);
};

function TextStyle({ f, onChange }) {
  return (
    <div className="fv-style">
      <button type="button" className={`btn btn-sm ${f.bold ? "btn-dark" : "btn-outline-secondary"}`} title="Bold" aria-pressed={Boolean(f.bold)}
        onClick={() => onChange({ bold: !f.bold })}><i className="fa-solid fa-bold" /></button>
      <select className="form-select form-select-sm" value={f.font_size || ""} title="Text size" aria-label="Text size"
        onChange={(e) => onChange({ font_size: e.target.value ? Number(e.target.value) : null })}>
        <option value="">Size: fit the box</option>
        {SIZES.map((n) => <option key={n} value={n}>Size {n}</option>)}
      </select>
    </div>
  );
}
const r1 = (n) => Math.round(n * 10) / 10;
const boxH = (f) => Math.max(f.h || 10, 6);
const boxW = (f) => Math.max(f.w || 8, 6);
const groupSources = (sources) => {
  const g = new Map();
  for (const s of sources) { const [head] = s.label.split(": "); if (!g.has(head)) g.set(head, []); g.get(head).push(s); }
  return [...g.entries()];
};

function SourceSelect({ f, value, groups, disabled, onChange, empty = "Left for the person to fill" }) {
  if (HAND.includes(f.field_type)) return <div className="fv-hand">Signed by hand on the printed form.</div>;
  if (CHOICE.includes(f.field_type)) return (
    <select className="form-select form-select-sm" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">By hand</option>
      {Object.entries(CERTAIN).map(([k, text]) => <option key={k} value={k}>When {text.toLowerCase()} {f.option || "…"}</option>)}
    </select>
  );
  return (
    <select className="form-select form-select-sm" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{empty}</option>
      {groups.map(([head, list]) => (
        <optgroup key={head} label={head}>{list.map((s) => <option key={s.key} value={s.key}>{s.label.split(": ").slice(1).join(": ")}</option>)}</optgroup>
      ))}
    </select>
  );
}

function DraftEditor({ f, sources, onChange, onRemove }) {
  const groups = useMemo(() => groupSources(sources), [sources]);
  const fixed = f.kind === FIXED;
  return (
    <div className="fv-editor">
      <div className="fv-tag hand">{f.isNew ? "New blank" : "Editing"}</div>
      <label className="fv-lbl">Blank</label>
      <input className="form-control form-control-sm" value={f.label || ""} maxLength={80} autoFocus={f.isNew && f.field_type !== REPLACE} onChange={(e) => onChange({ label: e.target.value })} />
      {!fixed && f.field_type !== "radio" && (<>
        <label className="fv-lbl">Kind</label>
        <select className="form-select form-select-sm" value={TYPES[f.field_type] ? f.field_type : "text"}
          onChange={(e) => onChange({ field_type: e.target.value, source: null, fill_policy: "person", text: e.target.value === REPLACE ? f.text || "" : null })}>
          {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </>)}
      {f.field_type === REPLACE ? (<>
        <label className="fv-lbl">New text</label>
        <input className="form-control form-control-sm" value={f.text || ""} maxLength={200} disabled={Boolean(f.source)}
          placeholder="Type the words to print here" onChange={(e) => onChange({ text: e.target.value })} />
        <TextStyle f={f} onChange={onChange} />
        <label className="fv-lbl">Or print from the CRM</label>
        <SourceSelect f={f} value={f.source || ""} groups={groups} empty="No, print the text above"
          onChange={(v) => onChange({ source: v || null, fill_policy: v ? "automatic" : "person" })} />
        <div className="fv-meta">Every printed copy covers the words under this box with white and prints this instead. Leave both empty to just blank them out.</div>
      </>) : (<>
        <label className="fv-lbl">{CHOICE.includes(f.field_type) ? "Ticked" : "Fills with"}</label>
        <SourceSelect f={f} value={f.fill_policy === "person" ? "" : f.source || ""} groups={groups}
          onChange={(v) => onChange({ source: v || null, fill_policy: v ? "automatic" : "person" })} />
      </>)}
      <div className="fv-meta">{fixed ? "Part of the PDF itself: it can't be moved." : "Drag the box to move it, drag its corner to resize it."}{f.page ? ` Page ${f.page}.` : ""}</div>
      <div className="fv-actions">
        <button type="button" className="btn btn-link btn-sm text-danger ms-auto" onClick={() => onRemove(f.id)}>Remove blank</button>
      </div>
    </div>
  );
}

function changesOf(fields, draft) {
  const list = [];
  const kept = new Set(draft.map((d) => d.id));
  for (const f of fields) if (!kept.has(f.id)) list.push({ id: f.id, delete: true });
  const byId = new Map(fields.map((f) => [f.id, f]));
  for (const d of draft) {
    const o = byId.get(d.id);
    const source = d.fill_policy === "person" ? null : d.source || null;
    if (!o) {
      list.push({ add: true, page: d.page, x: r1(d.x), y: r1(d.y), w: r1(d.w), h: r1(d.h), label: d.label.trim() || "New blank",
        field_type: d.field_type, source, fill_policy: source ? "automatic" : "person", ...(d.field_type === REPLACE ? { text: (d.text || "").trim(), bold: Boolean(d.bold), font_size: d.font_size || null } : {}) });
      continue;
    }
    const c = { id: d.id };
    for (const k of ["x", "y", "w", "h"]) if (d[k] !== o[k]) c[k] = r1(d[k]);
    if (d.label.trim() && d.label.trim() !== o.label) c.label = d.label.trim();
    if (d.field_type !== o.field_type) c.field_type = d.field_type;
    if (d.field_type === REPLACE && (d.text || "").trim() !== (o.text || "")) c.text = (d.text || "").trim();
    if (d.field_type === REPLACE && Boolean(d.bold) !== Boolean(o.bold)) c.bold = Boolean(d.bold);
    if (d.field_type === REPLACE && (d.font_size || null) !== (o.font_size || null)) c.font_size = d.font_size || null;
    if (source !== (o.fill_policy === "person" ? null : o.source || null)) { c.source = source; c.fill_policy = source ? "automatic" : "person"; }
    if (Object.keys(c).length > 1) list.push(c);
  }
  return list;
}

function BlankEditor({ f, sources, canManage, busy, onSave, onRemove, checking, onSkip }) {
  const [label, setLabel] = useState(f.label || "");
  const [source, setSource] = useState(f.fill_policy === "person" ? "" : f.source || "");
  useEffect(() => { setLabel(f.label || ""); setSource(f.fill_policy === "person" ? "" : f.source || ""); }, [f.id, f.label, f.source, f.fill_policy]);
  const groups = useMemo(() => groupSources(sources), [sources]);
  if (f.field_type === REPLACE) return (
    <div className="fv-editor">
      <div className="fv-tag auto">Replaces printed text</div>
      <label className="fv-lbl">{f.label}</label>
      <div className="fv-hand">{f.fills_with ? <>Prints {f.fills_with} over the original words.</> : "Blanks out the original words."}</div>
      {canManage && <div className="fv-meta">Click Edit at the top to change it.</div>}
    </div>
  );
  const hand = HAND.includes(f.field_type);
  const choice = CHOICE.includes(f.field_type);
  const changed = label.trim() !== (f.label || "") || source !== (f.fill_policy === "person" ? "" : f.source || "");
  return (
    <div className="fv-editor">
      <div className={`fv-tag ${tone(f)}`}>{toCheck(f) ? "To check" : f.fills_with ? "From the CRM" : "By hand"}</div>
      {f.proof_issue && <div className="fv-proof"><i className="fa-solid fa-triangle-exclamation" /> Form checker: {f.proof_issue}</div>}
      <label className="fv-lbl">Blank</label>
      <input className="form-control form-control-sm" value={label} disabled={!canManage} maxLength={80} onChange={(e) => setLabel(e.target.value)} />
      <div className="fv-meta">{f.field_type === "radio" ? "one choice of a group" : f.field_type} · {f.kind}{f.page ? ` · page ${f.page}` : ""}</div>
      {choice && (f.group || f.option) && <div className="fv-meta">{f.group ? `${f.group}: ` : ""}{f.option || ""}</div>}
      <label className="fv-lbl">{choice ? "Ticked" : "Fills with"}</label>
      <SourceSelect f={f} value={source} groups={groups} disabled={!canManage} onChange={setSource} />
      {canManage && (
        <div className="fv-actions">
          <button type="button" className="btn btn-custom btn-sm" disabled={busy}
            onClick={() => onSave({ id: f.id, label: label.trim() || f.label, source: hand ? null : source || null, fill_policy: source && !hand ? "automatic" : "person" })}>
            {busy ? <Spinner size="sm" /> : changed ? "Save" : "Looks right"}</button>
          {checking && <button type="button" className="btn btn-outline-custom btn-sm" onClick={onSkip}>Skip</button>}
          <button type="button" className="btn btn-link btn-sm text-danger ms-auto" disabled={busy} onClick={() => onRemove(f)}>Remove blank</button>
        </div>
      )}
    </div>
  );
}

export default function FormViewer({ form, dealerId, canManage, startChecking, onClose, onChanged }) {
  const [meta, setMeta] = useState(null);
  const [detail, setDetail] = useState(null);
  const [show, setShow] = useState(Boolean(startChecking));
  const [sel, setSel] = useState(null);
  const [queue, setQueue] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState(null);
  const [tool, setTool] = useState("text");
  const [sample, setSample] = useState(false);
  const [layout, setLayout] = useState(null);
  const pageRefs = useRef([]);

  useEffect(() => {
    formsGet(`/api/forms/templates/${form.id}/page?dealer_id=${dealerId}&meta=1&v=${form.current_version}`).then((m) => setMeta(m.pages)).catch(() => setMeta([]));
    formsGet(`/api/forms/templates/${form.id}?dealer_id=${dealerId}`).then(setDetail).catch((e) => setError(e.message));
  }, [form.id, form.current_version, dealerId]);

  const fields = useMemo(() => detail?.fields || [], [detail]);
  useEffect(() => {
    if (detail?.proof?.status !== "checking" || draft !== null) return undefined;
    const timer = setTimeout(() => formsGet(`/api/forms/templates/${form.id}?dealer_id=${dealerId}`).then((d) => { setDetail(d); if (d.proof?.status !== "checking") onChanged?.(); }).catch(() => {}), 10000);
    return () => clearTimeout(timer);
  }, [detail, draft]); // eslint-disable-line react-hooks/exhaustive-deps
  const stamp = useMemo(() => Date.now(), [detail]);
  const toggleSample = (on) => {
    setSample(on); setLayout(null);
    if (on) formsGet(`/api/forms/templates/${form.id}/page?dealer_id=${dealerId}&meta=1&sample=1&s=${stamp}`).then(setLayout)
      .catch((e) => setLayout({ error: e.message }));
  };
  const editing = draft !== null;
  const shown = editing ? draft : fields;
  const pending = fields.filter(toCheck);
  const edits = useMemo(() => (editing ? changesOf(fields, draft) : []), [editing, fields, draft]);
  const startCheck = () => {
    const ids = pending.map((f) => f.id);
    if (!ids.length) return;
    setShow(true); setQueue(ids); setSel(ids[0]);
  };
  useEffect(() => { if (startChecking && detail && queue === null) startCheck(); }, [detail]);
  useEffect(() => { if (sel && !editing) document.getElementById(`fv-${sel}`)?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [sel]);

  const next = () => {
    if (!queue) { setSel(null); return; }
    const rest = queue.filter((id) => id !== sel);
    setQueue(rest);
    setSel(rest[0] || null);
    if (!rest.length) setQueue(null);
  };
  const send = async (changes) => {
    setBusy(true); setError(null);
    try { setDetail(await formsSend(`/api/forms/templates/${form.id}`, "PATCH", { dealer_id: dealerId, fields: changes })); onChanged?.(); next(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const startEdit = () => { setDraft(fields.map((f) => ({ ...f }))); setShow(true); setQueue(null); setSel(null); setError(null); };
  const stopEdit = () => {
    if (edits.length && !window.confirm("Throw away your changes to this form?")) return false;
    setDraft(null); setSel(null); setError(null);
    return true;
  };
  const saveEdit = async () => {
    setBusy(true); setError(null);
    try {
      setDetail(await formsSend(`/api/forms/templates/${form.id}`, "PATCH", { dealer_id: dealerId, fields: edits }));
      setDraft(null); setSel(null); onChanged?.();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const update = (id, patch) => setDraft((d) => d.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  const remove = (id) => { setDraft((d) => d.filter((f) => f.id !== id)); setSel(null); };

  const scale = (i) => {
    const r = pageRefs.current[i].getBoundingClientRect();
    return { r, sx: pages[i].w / r.width, sy: pages[i].h / r.height };
  };
  const follow = (move, done) => {
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); done?.(); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const beginDrag = (e, f, i, mode) => {
    e.preventDefault(); e.stopPropagation();
    setSel(f.id);
    if (f.kind === FIXED) return;
    const { sx, sy } = scale(i);
    const start = { px: e.clientX, py: e.clientY, x: f.x, y: f.y, w: boxW(f), h: boxH(f) };
    let moved = false;
    follow((ev) => {
      if (!moved && Math.hypot(ev.clientX - start.px, ev.clientY - start.py) < 3) return;
      moved = true;
      const dx = (ev.clientX - start.px) * sx;
      const dy = (ev.clientY - start.py) * sy;
      if (mode === "move") { update(f.id, { x: Math.max(0, start.x + dx), y: Math.max(0, start.y - dy) }); return; }
      const w = Math.max(6, start.w + dx);
      const h = Math.max(6, start.h + dy);
      update(f.id, { w, h, y: Math.max(0, start.y + start.h - h) });
    });
  };
  const beginDraw = (e, i) => {
    if (!editing || e.button !== 0 || (e.target !== e.currentTarget && e.target.tagName !== "IMG")) return;
    e.preventDefault();
    setSel(null);
    const { r, sx, sy } = scale(i);
    const pg = pages[i];
    const at = (ev) => ({ x: pg.x + (ev.clientX - r.left) * sx, top: pg.y + pg.h - (ev.clientY - r.top) * sy });
    const a = at(e);
    const id = `new-${Date.now()}`;
    let made = false;
    follow((ev) => {
      const b = at(ev);
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.top - a.top);
      if (!made && (w < 6 || h < 4)) return;
      const box = { x: Math.min(a.x, b.x), w: Math.max(w, 6), h: Math.max(h, 6), y: Math.max(a.top, b.top) - Math.max(h, 6) };
      if (made) { update(id, box); return; }
      made = true;
      setDraft((d) => [...d, { id, isNew: true, page: i + 1, kind: "Blank line", source: null, fill_policy: "person", ...box,
        ...(tool === "text" ? { label: "Changed text", field_type: REPLACE, text: "" } : { label: "New blank", field_type: "text" }) }]);
      setSel(id);
    });
  };

  const close = () => { if (!editing || stopEdit()) onClose(); };
  const selected = shown.find((f) => f.id === sel);
  const pages = meta || [];

  return (
    <Modal show onHide={close} fullscreen className="fv-modal">
      <Modal.Header closeButton>
        <div className="fv-head">
          <div className="fv-title">{form.name}<span>{form.pages} page{form.pages > 1 ? "s" : ""}</span></div>
          {editing ? (<>
            <span className="fv-progress edit"><i className="fa-solid fa-pen" /> Editing</span>
            <div className="btn-group btn-group-sm fv-tools" role="group" aria-label="What a new box does">
              <button type="button" className={`btn ${tool === "text" ? "btn-custom" : "btn-outline-secondary"}`} onClick={() => setTool("text")}>
                <i className="fa-solid fa-font" /> Change text</button>
              <button type="button" className={`btn ${tool === "blank" ? "btn-custom" : "btn-outline-secondary"}`} onClick={() => setTool("blank")}>
                <i className="fa-solid fa-square-plus" /> Add blank</button>
            </div>
            <span className="fv-hint">{tool === "text" ? "Drag a box over any printed words (a title, the dealer name) and type the new words" : "Drag a box on the form where the CRM or the person should fill in"} · drag a box to move it, its corner to resize</span>
            <div className="fv-edit-actions">
              <button type="button" className="btn btn-outline-secondary btn-sm" disabled={busy} onClick={stopEdit}>Cancel</button>
              <button type="button" className="btn btn-custom btn-sm" disabled={busy || !edits.length} onClick={saveEdit}>
                {busy ? <Spinner size="sm" /> : `Save${edits.length ? ` ${edits.length} change${edits.length > 1 ? "s" : ""}` : ""}`}</button>
            </div>
          </>) : (<>
            <div className="fv-counts">
              <span className="auto">{fields.filter((f) => f.fills_with && !toCheck(f) && f.field_type !== REPLACE).length} from the CRM</span>
              <span className="hand">{fields.filter((f) => !f.fills_with && !toCheck(f) && f.field_type !== REPLACE).length} by hand</span>
              <span className="check">{pending.length} to check</span>
            </div>
            <label className="fv-toggle"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />Show blanks</label>
            <label className="fv-toggle next" title="Fill the form with example data of real lengths, exactly as it prints">
              <input type="checkbox" checked={sample} onChange={(e) => toggleSample(e.target.checked)} />With sample data</label>
            {canManage && pending.length > 0 && !queue && (
              <button type="button" className="btn btn-warning btn-sm" onClick={startCheck}>Check {pending.length} item{pending.length > 1 ? "s" : ""}</button>
            )}
            {queue && <span className="fv-progress">Checking · {queue.length} left</span>}
            {canManage && detail && (
              <button type="button" className="btn btn-outline-custom btn-sm fv-edit-btn" onClick={startEdit} title="Edit the blanks on this form">
                <i className="fa-solid fa-pen" /> Edit</button>
            )}
          </>)}
        </div>
      </Modal.Header>
      <Modal.Body className="fv-body">
        <div className="fv-pages">
          {!meta && <div className="text-center p-5"><Spinner /></div>}
          {pages.map((pg, i) => (
            <div key={i} ref={(el) => { pageRefs.current[i] = el; }} className={`fv-page${editing ? " drawing" : ""}`} onPointerDown={(e) => beginDraw(e, i)}>
              <img src={sample && !editing ? `${pageImg(dealerId, form, i + 1, 1400)}&sample=1&s=${stamp}` : pageImg(dealerId, form, i + 1, 1400)} alt={`${form.name} page ${i + 1}`} draggable={false} />
              {shown.filter((f) => f.page === i + 1 && (show || editing || f.field_type === REPLACE)).map((f) => {
                const h = boxH(f);
                const fixed = f.kind === FIXED;
                return [(
                  <button type="button" key={f.id} id={`fv-${f.id}`}
                    className={`fv-box ${f.field_type === REPLACE ? "replace" : f.isNew ? "hand" : tone(f)} ${f.id === sel ? "sel" : ""}${editing ? ` edit${fixed ? " fixed" : ""}` : ""}`}
                    title={`${f.label} → ${f.fills_with || "left for the person"}`}
                    onClick={editing || f.field_type === REPLACE ? undefined : () => setSel(f.id)}
                    onPointerDown={editing ? (e) => beginDrag(e, f, i, "move") : undefined}
                    style={{ left: `${((f.x - pg.x) / pg.w) * 100}%`, top: `${((pg.h - (f.y - pg.y) - h) / pg.h) * 100}%`,
                      width: `${(boxW(f) / pg.w) * 100}%`, height: `${(h / pg.h) * 100}%` }}>
                    {f.field_type === REPLACE && (
                      <span className="fv-replace" style={{ fontSize: `${(textSize(f) / pg.w) * 100}cqw`, fontWeight: f.bold ? 700 : 400 }}>
                        {f.source ? `[${(detail?.sources || []).find((x) => x.key === f.source)?.label.split(": ").pop() || f.source}]` : f.text || ""}</span>
                    )}
                    {editing && !fixed && f.id === sel && <span className="fv-handle" onPointerDown={(e) => beginDrag(e, f, i, "resize")} />}
                  </button>
                ), editing && f.id === sel && f.field_type === REPLACE && !f.source && (
                  <div key={`${f.id}-type`} className="fv-typebar" onPointerDown={(e) => e.stopPropagation()}
                    style={{ left: `${((f.x - pg.x) / pg.w) * 100}%`, top: `${((pg.h - (f.y - pg.y)) / pg.h) * 100}%` }}>
                    <label htmlFor={`fv-text-${f.id}`}>New text</label>
                    <input id={`fv-text-${f.id}`} className="form-control form-control-sm" autoFocus value={f.text || ""} maxLength={200}
                      placeholder="Type the new words" onChange={(e) => update(f.id, { text: e.target.value })} />
                    <TextStyle f={f} onChange={(patch) => update(f.id, patch)} />
                  </div>
                )];
              })}
              {show && !editing && (detail?.tables || []).filter((t) => t.page === i + 1).flatMap((t, ti) => t.rows.flatMap((r, ri) => t.columns.map((c, ci) => (
                <span key={`t${ti}-${ri}-${ci}`} className={`fv-box row ${c.source ? "auto" : "hand"}`} title={`${t.label} · row ${ri + 1} · ${c.label}`}
                  style={{ left: `${((c.x - pg.x) / pg.w) * 100}%`, top: `${((pg.h - (r.y - pg.y) - r.h + 2) / pg.h) * 100}%`,
                    width: `${(Math.max(c.w, 6) / pg.w) * 100}%`, height: `${(Math.max(r.h - 2, 4) / pg.h) * 100}%` }} />
              ))))}
            </div>
          ))}
        </div>
        <aside className="fv-side">
          {error && <div className="alert alert-danger py-2 small">{error}</div>}
          {editing ? (selected ? (
            <DraftEditor f={selected} sources={detail.sources || []} onChange={(patch) => update(selected.id, patch)} onRemove={remove} />
          ) : (
            <div className="fv-empty">
              <b>Editing this form.</b>
              <ul className="fv-steps">
                <li>Click a box to change its name or what fills it.</li>
                <li>Drag a box to move it, drag its corner to resize it.</li>
                <li>Drag on an empty part of the form to draw a new blank.</li>
              </ul>
              {edits.length > 0 ? <>{edits.length} change{edits.length > 1 ? "s" : ""} not saved yet.</> : "No changes yet."}
            </div>
          )) : selected ? (
            <BlankEditor f={selected} sources={detail.sources || []} canManage={canManage} busy={busy} checking={Boolean(queue)}
              onSave={(c) => send([c])} onRemove={(f) => send([{ id: f.id, delete: true }])} onSkip={next} />
          ) : (
            <div className="fv-empty">
              {queue === null && pending.length === 0 && detail ? <><b>All checked.</b> Every blank on this form has been looked at.</>
                : <>Turn on <b>Show blanks</b> and click any box on the form to see what fills it and change it.</>}
              {canManage && <div className="fv-list">To move, resize or add blanks, click <b><i className="fa-solid fa-pen" /> Edit</b> at the top.</div>}
              {detail?.form_kind === "list" && (detail.tables || []).length > 0 && (
                <div className="fv-list">A list form: {detail.tables.map((t) => `${t.label || "rows"} (${t.rows.length})`).join(", ")}.</div>
              )}
              {sample && <SampleNotes layout={layout} onPick={(id) => { setShow(true); setSel(id); }} />}
              {detail && <ReadNote detail={detail} />}
              <div className="fv-legend"><span><i className="auto" />From the CRM</span><span><i className="hand" />By hand</span><span><i className="check" />To check</span></div>
            </div>
          )}
        </aside>
      </Modal.Body>
    </Modal>
  );
}

function SampleNotes({ layout, onPick }) {
  if (!layout) return <div className="fv-sample"><Spinner size="sm" /> Filling the form with sample data…</div>;
  if (layout.error) return <div className="fv-sample text-danger">{layout.error}</div>;
  const notes = layout.notes || [];
  return (
    <div className="fv-sample">
      <b>Sample data</b> is printed on the form exactly as a real print places it (VIN 17 characters, long names and addresses).
      {notes.length ? (
        <ul>{notes.map((n, k) => (
          <li key={k}><button type="button" className="btn btn-link btn-sm p-0" onClick={() => onPick(n.id)}>{n.label || "Blank"}</button>: {n.issue}</li>
        ))}</ul>
      ) : <div className="fv-sample-ok"><i className="fa-solid fa-check" /> Everything fits.</div>}
    </div>
  );
}

function ProofNote({ proof }) {
  if (!proof) return null;
  const day = (d) => (d ? new Date(d).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
  if (proof.status === "checking") return <div className="fv-list"><Spinner size="sm" /> The form checker is printing a test copy and checking where every value lands…</div>;
  if (proof.status === "error") return <div className="fv-list text-danger">The form checker could not check this form: {proof.error}</div>;
  return (
    <div className="fv-list">Checked by the form checker on {day(proof.at)}: {proof.status === "passed" ? "every value lands in its place."
      : `${proof.fixed ? `${proof.fixed} value${proof.fixed > 1 ? "s" : ""} placed again` : "nothing placed again"}${proof.left ? `, ${proof.left} to check (marked To check)` : ", the rest lands in its place"}.`}</div>
  );
}

function ReadNote({ detail }) {
  return <><ReadOnly detail={detail} /><ProofNote proof={detail.proof} /></>;
}

function ReadOnly({ detail }) {
  const r = detail.read_by;
  const day = (d) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");
  if (r?.how === "ai") return <div className="fv-list">Read by the form reader{r.retry ? " (more carefully)" : ""} on {day(r.at)}.</div>;
  const error = detail.reread?.error || r?.ai_error;
  if (error) return <div className="fv-list text-danger">The form reader could not read this form: {error}. Use ⋯ Read again more carefully to try again.</div>;
  return <div className="fv-list">This form was set up before the new form reader. It is being read now; open it again in a minute, or use ⋯ Read again more carefully.</div>;
}
