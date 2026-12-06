"use client";
import { useRef, useState } from "react";
import { Form } from "react-bootstrap";

const MIN_CHARS = 4;
const WAIT_MS = 300;

function headers() {
  const token = typeof window === "undefined" ? null
    : localStorage.getItem("dealertoken") || localStorage.getItem("admintoken") || localStorage.getItem("vendortoken");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function getJson(query) {
  try {
    const res = await fetch(`/api/address?${query}`, { headers: headers(), cache: "no-store", credentials: "same-origin" });
    return res.ok ? await res.json() : {};
  } catch {
    return {};
  }
}

export async function zipPlace(zip) {
  const five = String(zip || "").trim().slice(0, 5);
  if (!/^\d{5}$/.test(five)) return null;
  return (await getJson(`zip=${five}`)).zip || null;
}

export function onlyEmpty(found, current) {
  const patch = {};
  for (const [k, v] of Object.entries(found || {})) if (v && !String(current?.[k] ?? "").trim()) patch[k] = v;
  return patch;
}

export function AddressStreetInput({ value, onChange, onPick, onKeyDown, onBlur, className = "", style, children, ...props }) {
  const [items, setItems] = useState([]);
  const [active, setActive] = useState(-1);
  const timer = useRef(null);
  const asked = useRef(0);

  const close = () => { clearTimeout(timer.current); asked.current += 1; setItems([]); setActive(-1); };

  const search = (text) => {
    clearTimeout(timer.current);
    const q = String(text || "").trim();
    if (q.length < MIN_CHARS || !/[a-z]/i.test(q)) { asked.current += 1; setItems([]); setActive(-1); return; }
    timer.current = setTimeout(async () => {
      const id = ++asked.current;
      const data = await getJson(`q=${encodeURIComponent(q)}`);
      if (id !== asked.current) return;
      setItems(data.suggestions || []);
      setActive(-1);
    }, WAIT_MS);
  };

  const pick = (a) => { close(); onPick?.({ line1: a.line1, city: a.city, state: a.state, zip: a.zip, county: a.county }); };

  const keys = (e) => {
    if (items.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => (i + 1) % items.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => (i <= 0 ? items.length - 1 : i - 1)); return; }
      if (e.key === "Enter" && active >= 0) { e.preventDefault(); e.stopPropagation(); pick(items[active]); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
    }
    onKeyDown?.(e);
  };

  return (
    <div className={`position-relative ${className}`} style={style}>
      <Form.Control {...props} value={value ?? ""} autoComplete="off" role="combobox" aria-autocomplete="list"
        aria-expanded={items.length > 0}
        onChange={(e) => { onChange?.(e); search(e.target.value); }}
        onKeyDown={keys}
        onBlur={(e) => { setTimeout(close, 150); onBlur?.(e); }} />
      {children}
      {items.length > 0 && (
        <div className="list-group position-absolute shadow-sm" role="listbox"
          style={{ zIndex: 1080, left: 0, right: 0, minWidth: 260, maxHeight: 260, overflowY: "auto" }}>
          {items.map((a, i) => (
            <button type="button" key={a.label} role="option" aria-selected={i === active}
              className={`list-group-item list-group-item-action py-1 small text-start${i === active ? " active" : ""}`}
              onMouseDown={(e) => e.preventDefault()} onClick={() => pick(a)}>
              <i className="fa-solid fa-location-dot me-2 opacity-50" aria-hidden="true" />{a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ZipInput({ value, onChange, onFill, current, onBlur, ...props }) {
  const latest = useRef(current);
  latest.current = current;
  return (
    <Form.Control {...props} value={value ?? ""} inputMode="numeric" autoComplete="off" onChange={onChange}
      onBlur={async (e) => {
        onBlur?.(e);
        const place = await zipPlace(e.target.value);
        const patch = onlyEmpty(place, latest.current);
        if (Object.keys(patch).length) onFill?.(patch);
      }} />
  );
}
