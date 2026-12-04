"use client";
import { useState } from "react";

export default function LanguagePicker({ value, options, onChange, detected = null, label }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const list = [...new Set([detected, ...["English", "Spanish"].filter((l) => options.includes(l)), ...options])].filter(Boolean);
  const shown = q.trim() ? list.filter((l) => l.toLowerCase().includes(q.trim().toLowerCase())) : list;
  const pick = (l) => { onChange(l); setOpen(false); setQ(""); };
  const text = (l) => (l === detected ? `${l} (detected)` : l);

  return (
    <div className="position-relative">
      <button type="button" className="form-select text-start" aria-label={label} aria-expanded={open}
        onClick={() => setOpen((o) => !o)}>{text(value)}</button>
      {open && (
        <div className="border rounded bg-white shadow-sm mt-1 p-2" style={{ position: "absolute", left: 0, right: 0, zIndex: 1070 }}>
          <input className="form-control form-control-sm mb-2" placeholder="Search languages" value={q} autoFocus
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && shown[0]) { e.preventDefault(); pick(shown[0]); } if (e.key === "Escape") setOpen(false); }} />
          <div style={{ maxHeight: 200, overflowY: "auto" }} role="listbox">
            {shown.map((l) => (
              <button type="button" key={l} role="option" aria-selected={l === value}
                className={`d-block w-100 text-start btn btn-sm ${l === value ? "btn-primary" : "btn-light"} mb-1`}
                onClick={() => pick(l)}>{text(l)}</button>
            ))}
            {!shown.length && <div className="small text-muted px-1">No language matches</div>}
          </div>
        </div>
      )}
    </div>
  );
}
