"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export function MenuItem({ icon, children, onClick, href, disabled, danger }) {
  const cls = `emp_menu_item${danger ? " danger" : ""}`;
  const body = <>{icon && <i className={`${icon} emp_menu_icon`} />}<span>{children}</span></>;
  if (href && !disabled) return <a role="menuitem" className={cls} href={href}>{body}</a>;
  return <button type="button" role="menuitem" className={cls} disabled={disabled} onClick={onClick}>{body}</button>;
}

export function MenuHeader({ children }) {
  return <div className="emp_menu_header">{children}</div>;
}

export function MenuDivider() {
  return <div className="emp_menu_divider" role="separator" />;
}

export default function ActionMenu({ label, button, buttonClass, align = "end", width = 240, children }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btn = useRef(null);
  const menu = useRef(null);

  const place = useCallback(() => {
    const b = btn.current?.getBoundingClientRect();
    if (!b) return;
    const m = menu.current;
    const w = Math.min(width, window.innerWidth - 16);
    if (m) m.style.width = `${w}px`;
    const h = m ? m.scrollHeight + 2 : 0;
    const below = window.innerHeight - b.bottom - 8;
    const above = b.top - 8;
    const up = h > below && above > below;
    const top = up ? Math.max(8, b.top - h - 4) : b.bottom + 4;
    let left = align === "end" ? b.right - w : b.left;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    const room = (up ? above : below) - 4;
    const maxHeight = h <= room ? undefined : Math.max(120, room);
    setPos({ top, left, width: w, maxHeight });
  }, [align, width]);

  useLayoutEffect(() => {
    if (!open) { setPos(null); return undefined; }
    place();
    const f = requestAnimationFrame(place);
    return () => cancelAnimationFrame(f);
  }, [open, place]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (menu.current?.contains(e.target) || btn.current?.contains(e.target)) return;
      setOpen(false);
    };
    const key = (e) => {
      if (e.key === "Escape") { setOpen(false); btn.current?.focus(); }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const items = [...(menu.current?.querySelectorAll('[role="menuitem"]:not([disabled])') || [])];
        if (!items.length) return;
        const i = items.indexOf(document.activeElement);
        items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
      }
    };
    const shut = () => setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", shut);
    window.addEventListener("scroll", place, true);
    const t = setTimeout(() => menu.current?.querySelector('[role="menuitem"]:not([disabled])')?.focus({ preventScroll: true }), 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", shut);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, place]);

  return (
    <>
      <button type="button" ref={btn} className={buttonClass} aria-label={label} aria-haspopup="menu" aria-expanded={open}
        onClick={() => setOpen((v) => !v)}>{button}</button>
      {open && typeof document !== "undefined" && createPortal(
        <div ref={menu} role="menu" aria-label={label} className="emp_menu"
          style={pos ? { top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight } : { visibility: "hidden", top: 0, left: 0 }}
          onClick={(e) => { if (e.target.closest('[role="menuitem"]:not([disabled])')) setOpen(false); }}>
          {children}
        </div>,
        document.body,
      )}
    </>
  );
}
