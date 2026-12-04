"use client";
import { useCallback, useEffect, useState } from "react";

const WIDE = 992;
const ROOMY = 1400;
const KEY = "sidebar_narrow";
const isWide = () => typeof window !== "undefined" && window.innerWidth >= WIDE;
const isRoomy = () => typeof window !== "undefined" && window.innerWidth >= ROOMY;
const remembered = () => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };
const startOpen = () => isWide() && isRoomy() && !remembered();
const remember = (narrow) => { try { localStorage.setItem(KEY, narrow ? "1" : "0"); } catch { /* private window */ } };

export function useSidebar() {
  const [isOpen, setIsOpen] = useState(true);
  useEffect(() => {
    const size = () => (isRoomy() ? "roomy" : isWide() ? "wide" : "small");
    let was = size();
    setIsOpen(startOpen());
    const onResize = () => {
      const now = size();
      if (now !== was) { was = now; setIsOpen(startOpen()); }
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const toggle = useCallback(() => setIsOpen((open) => { if (isRoomy()) remember(open); return !open; }), []);
  const close = useCallback(() => setIsOpen(false), []);
  const open = useCallback(() => setIsOpen(true), []);
  return [isOpen, toggle, close, open];
}

export function useSidebarTitles(ref, isOpen) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return undefined;
    const apply = () => root.querySelectorAll(".nav-link").forEach((el) => {
      const name = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" ").trim();
      if (!isOpen && name) el.setAttribute("title", name); else el.removeAttribute("title");
    });
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [ref, isOpen]);
}
