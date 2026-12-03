"use client";
import { useEffect, useMemo, useState } from "react";
import { Modal, Spinner } from "react-bootstrap";
import { formsGet, formsSend } from "./formsApi";
import { pageImg } from "./formsUi";

const HAND = ["signature", "initials"];
const CHOICE = ["checkbox", "radio"];
const CERTAIN = { "vehicle.condition": "Vehicle is" };
const toCheck = (f) => f.confidence != null && f.confidence < 0.7;
const tone = (f) => (toCheck(f) ? "check" : f.fills_with ? "auto" : "hand");

function BlankEditor({ f, sources, canManage, busy, onSave, onRemove, checking, onSkip }) {
  const [label, setLabel] = useState(f.label || "");
  const [source, setSource] = useState(f.fill_policy === "person" ? "" : f.source || "");
  useEffect(() => { setLabel(f.label || ""); setSource(f.fill_policy === "person" ? "" : f.source || ""); }, [f.id, f.label, f.source, f.fill_policy]);
  const groups = useMemo(() => {
    const g = new Map();
    for (const s of sources) { const [head] = s.label.split(": "); if (!g.has(head)) g.set(head, []); g.get(head).push(s); }
    return [...g.entries()];
  }, [sources]);
  const hand = HAND.includes(f.field_type);
  const choice = CHOICE.includes(f.field_type);
  const changed = label.trim() !== (f.label || "") || source !== (f.fill_policy === "person" ? "" : f.source || "");
  return (
    <div className="fv-editor">
      <div className={`fv-tag ${tone(f)}`}>{toCheck(f) ? "To check" : f.fills_with ? "From the CRM" : "By hand"}</div>
      <label className="fv-lbl">Blank</label>
      <input className="form-control form-control-sm" value={label} disabled={!canManage} maxLength={80} onChange={(e) => setLabel(e.target.value)} />
      <div className="fv-meta">{f.field_type === "radio" ? "one choice of a group" : f.field_type} · {f.kind}{f.page ? ` · page ${f.page}` : ""}</div>
      {choice && (f.group || f.option) && <div className="fv-meta">{f.group ? `${f.group}: ` : ""}{f.option || ""}</div>}
      <label className="fv-lbl">{choice ? "Ticked" : "Fills with"}</label>
      {hand ? <div className="fv-hand">Signed by hand on the printed form.</div> : choice ? (
        <select className="form-select form-select-sm" value={source} disabled={!canManage} onChange={(e) => setSource(e.target.value)}>
          <option value="">By hand</option>
          {Object.entries(CERTAIN).map(([k, text]) => <option key={k} value={k}>When {text.toLowerCase()} {f.option || "…"}</option>)}
        </select>
      ) : (
        <select className="form-select form-select-sm" value={source} disabled={!canManage} onChange={(e) => setSource(e.target.value)}>
          <option value="">Left for the person to fill</option>
          {groups.map(([head, list]) => (
            <optgroup key={head} label={head}>{list.map((s) => <option key={s.key} value={s.key}>{s.label.split(": ").slice(1).join(": ")}</option>)}</optgroup>
          ))}
        </select>
      )}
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

  useEffect(() => {
    formsGet(`/api/forms/templates/${form.id}/page?dealer_id=${dealerId}&meta=1&v=${form.current_version}`).then((m) => setMeta(m.pages)).catch(() => setMeta([]));
    formsGet(`/api/forms/templates/${form.id}?dealer_id=${dealerId}`).then(setDetail).catch((e) => setError(e.message));
  }, [form.id, form.current_version, dealerId]);

  const fields = detail?.fields || [];
  const pending = fields.filter(toCheck);
  const startCheck = () => {
    const ids = pending.map((f) => f.id);
    if (!ids.length) return;
    setShow(true); setQueue(ids); setSel(ids[0]);
  };
  useEffect(() => { if (startChecking && detail && queue === null) startCheck(); }, [detail]);
  useEffect(() => { if (sel) document.getElementById(`fv-${sel}`)?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [sel]);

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
  const selected = fields.find((f) => f.id === sel);
  const pages = meta || [];

  return (
    <Modal show onHide={onClose} fullscreen className="fv-modal">
      <Modal.Header closeButton>
        <div className="fv-head">
          <div className="fv-title">{form.name}<span>{form.pages} page{form.pages > 1 ? "s" : ""}</span></div>
          <div className="fv-counts">
            <span className="auto">{fields.filter((f) => f.fills_with && !toCheck(f)).length} from the CRM</span>
            <span className="hand">{fields.filter((f) => !f.fills_with && !toCheck(f)).length} by hand</span>
            <span className="check">{pending.length} to check</span>
          </div>
          <label className="fv-toggle"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />Show blanks</label>
          {canManage && pending.length > 0 && !queue && (
            <button type="button" className="btn btn-warning btn-sm" onClick={startCheck}>Check {pending.length} item{pending.length > 1 ? "s" : ""}</button>
          )}
          {queue && <span className="fv-progress">Checking · {queue.length} left</span>}
        </div>
      </Modal.Header>
      <Modal.Body className="fv-body">
        <div className="fv-pages">
          {!meta && <div className="text-center p-5"><Spinner /></div>}
          {pages.map((pg, i) => (
            <div key={i} className="fv-page">
              <img src={pageImg(dealerId, form, i + 1, 1400)} alt={`${form.name} page ${i + 1}`} />
              {show && fields.filter((f) => f.page === i + 1).map((f) => {
                const h = Math.max(f.h || 10, 6);
                return (
                  <button type="button" key={f.id} id={`fv-${f.id}`} className={`fv-box ${tone(f)} ${f.id === sel ? "sel" : ""}`}
                    title={`${f.label} → ${f.fills_with || "left for the person"}`} onClick={() => setSel(f.id)}
                    style={{ left: `${((f.x - pg.x) / pg.w) * 100}%`, top: `${((pg.h - (f.y - pg.y) - h) / pg.h) * 100}%`,
                      width: `${(Math.max(f.w || 8, 6) / pg.w) * 100}%`, height: `${(h / pg.h) * 100}%` }} />
                );
              })}
              {show && (detail?.tables || []).filter((t) => t.page === i + 1).flatMap((t, ti) => t.rows.flatMap((r, ri) => t.columns.map((c, ci) => (
                <span key={`t${ti}-${ri}-${ci}`} className={`fv-box row ${c.source ? "auto" : "hand"}`} title={`${t.label} · row ${ri + 1} · ${c.label}`}
                  style={{ left: `${((c.x - pg.x) / pg.w) * 100}%`, top: `${((pg.h - (r.y - pg.y) - r.h + 2) / pg.h) * 100}%`,
                    width: `${(Math.max(c.w, 6) / pg.w) * 100}%`, height: `${(Math.max(r.h - 2, 4) / pg.h) * 100}%` }} />
              ))))}
            </div>
          ))}
        </div>
        <aside className="fv-side">
          {error && <div className="alert alert-danger py-2 small">{error}</div>}
          {selected ? (
            <BlankEditor f={selected} sources={detail.sources || []} canManage={canManage} busy={busy} checking={Boolean(queue)}
              onSave={(c) => send([c])} onRemove={(f) => send([{ id: f.id, delete: true }])} onSkip={next} />
          ) : (
            <div className="fv-empty">
              {queue === null && pending.length === 0 && detail ? <><b>All checked.</b> Every blank on this form has been looked at.</>
                : <>Turn on <b>Show blanks</b> and click any box on the form to see what fills it and change it.</>}
              {detail?.form_kind === "list" && (detail.tables || []).length > 0 && (
                <div className="fv-list">A list form: {detail.tables.map((t) => `${t.label || "rows"} (${t.rows.length})`).join(", ")}.</div>
              )}
              {detail && <ReadNote detail={detail} />}
              <div className="fv-legend"><span><i className="auto" />From the CRM</span><span><i className="hand" />By hand</span><span><i className="check" />To check</span></div>
            </div>
          )}
        </aside>
      </Modal.Body>
    </Modal>
  );
}

function ReadNote({ detail }) {
  const r = detail.read_by;
  const day = (d) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");
  if (r?.how === "ai") return <div className="fv-list">Read by the form reader{r.retry ? " (more carefully)" : ""} on {day(r.at)}.</div>;
  const error = detail.reread?.error || r?.ai_error;
  if (error) return <div className="fv-list text-danger">The form reader could not read this form: {error}. Use ⋯ Read again more carefully to try again.</div>;
  return <div className="fv-list">This form was set up before the new form reader. It is being read now; open it again in a minute, or use ⋯ Read again more carefully.</div>;
}
