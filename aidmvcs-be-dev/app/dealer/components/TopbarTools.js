"use client";
import { forwardRef, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Dropdown, Form, Spinner } from "react-bootstrap";
import { useCan } from "../../hooks/PermissionsContext";
import useLiveRefresh from "../../hooks/useLiveRefresh";
import { ALERTS_CHANGED_EVENT, aiFetch, leadHref } from "../ai/components/aiShared";
import { clearFeed, feedCount, feedFrom, kindOf, whenText } from "./bellFeed";

function dropKey(d, key) {
  const drop = (part) => (part?.items?.some((i) => i.key === key) ? { ...part, items: part.items.filter((i) => i.key !== key), count: Math.max(0, (part.count || 0) - 1) } : part);
  return { ...d, alerts: drop(d.alerts), calls: drop(d.calls), taken: drop(d.taken), escalated: drop(d.escalated), due: drop(d.due), new_leads: drop(d.new_leads), stored: drop(d.stored) };
}

function dropAll(d) {
  const empty = (part) => part && { ...part, items: [], count: 0 };
  return { ...d, alerts: empty(d.alerts), calls: empty(d.calls), taken: empty(d.taken), escalated: empty(d.escalated), due: empty(d.due), new_leads: empty(d.new_leads), stored: empty(d.stored) };
}

const REFRESH_MS = 60_000;
const POPPED = "ap_due_popped";

function poppedKeys() {
  try { return new Set(JSON.parse(localStorage.getItem(POPPED) || "[]")); } catch { return new Set(); }
}

function DuePopup({ rows, onClose, onOpen }) {
  if (!rows.length) return null;
  return (
    <div className="due_pop" role="alert" aria-live="assertive">
      {rows.map((row) => (
        <div key={row.key} className="due_pop_card">
          <span className="nb_icon red"><i className="fa-solid fa-bell" /></span>
          <span className="nb_body">
            <span className="nb_line"><b>Task due</b><span className="nb_kind">{whenText(row.at)}</span></span>
            <span className="nb_text"><b>{row.name || "A customer"}</b>{row.text ? ` – ${row.text}` : ""}</span>
            <Link href={leadHref(row.lead_id)} className="btn btn-sm btn-custom mt-2" onClick={() => onOpen(row)}>Open lead</Link>
          </span>
          <button type="button" className="nb_x due_pop_x" title="Close" aria-label="Close" onClick={() => onClose(row)}><i className="fa-solid fa-xmark" /></button>
        </div>
      ))}
    </div>
  );
}

const IconToggle = forwardRef(function IconToggle({ children, onClick, className, ...rest }, ref) {
  return (
    <button type="button" ref={ref} className={`tb_icon ${className || ""}`}
      onClick={(e) => { e.preventDefault(); onClick?.(e); }} {...rest}>
      {children}
    </button>
  );
});

const Count = ({ n }) => (n > 0 ? <span className="tb_badge">{n > 99 ? "99+" : n}</span> : null);

function StoreMenu({ storeName }) {
  const [stores, setStores] = useState(null);
  const [needle, setNeedle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    aiFetch("/api/login-as/switch").then((d) => setStores(d.stores || [])).catch(() => setStores([]));
  }, []);

  const shown = useMemo(() => {
    const n = needle.trim().toLowerCase();
    return (stores || []).filter((s) => !n || `${s.name} ${s.city || ""}`.toLowerCase().includes(n)).slice(0, 50);
  }, [stores, needle]);

  const go = async (id) => {
    setBusy(true);
    setError("");
    try {
      const data = await aiFetch("/api/login-as/switch", { method: "POST", body: JSON.stringify({ dealerId: id }) });
      localStorage.setItem("dealertoken", data.token);
      window.location.assign("/dealer/dashboard");
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  const label = <><i className="fa-regular fa-store" /><span className="tb_store_name">{storeName}</span></>;
  if (!stores?.length) return <span className="tb_store d-none d-md-inline-flex" title="The store you are in">{label}</span>;
  return (
    <Dropdown align="end" autoClose="outside" className="d-none d-md-block">
      <Dropdown.Toggle as={IconToggle} className="tb_store" title="Switch store" aria-label="Switch store">
        {label}<i className="fa-solid fa-chevron-down tb_caret" />
      </Dropdown.Toggle>
      <Dropdown.Menu className="tb_menu">
        <div className="px-3 pb-2">
          <Form.Control size="sm" placeholder="Find a store" value={needle} autoFocus
            onChange={(e) => setNeedle(e.target.value)} />
          {error && <div className="text-danger small mt-1">{error}</div>}
        </div>
        {busy ? <div className="text-center py-2"><Spinner size="sm" /></div> : shown.map((s) => (
          <Dropdown.Item key={s.id} onClick={() => go(s.id)} active={s.name === storeName}>
            {s.name}{s.city && <small className="text-muted ms-1">{s.city}</small>}
          </Dropdown.Item>
        ))}
        {!busy && !shown.length && <div className="px-3 small text-muted">No store matches</div>}
      </Dropdown.Menu>
    </Dropdown>
  );
}

export default function TopbarTools({ storeName }) {
  const canManageLeads = useCan("Manage Leads");
  const canViewAssigned = useCan("View Assigned Leads");
  const canViewAll = useCan("View All Leads (Read Only)");
  const canSupport = useCan("Manage Support Ticket");
  const canSeeLeads = canManageLeads || canViewAssigned || canViewAll;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [popup, setPopup] = useState([]);

  const load = useCallback(async () => {
    if (!canSeeLeads) return;
    try {
      setData(await aiFetch("/api/topbar"));
    } catch {
      return;
    }
  }, [canSeeLeads]);

  useEffect(() => {
    setLoading(true);
    load().finally(() => setLoading(false));
    window.addEventListener(ALERTS_CHANGED_EVENT, load);
    return () => window.removeEventListener(ALERTS_CHANGED_EVENT, load);
  }, [load]);
  useLiveRefresh(load, { everyMs: REFRESH_MS });

  const feed = useMemo(() => feedFrom(data), [data]);
  const bellCount = feedCount(data);
  const clearOne = useCallback((row) => {
    setData((d) => d && dropKey(d, row.key));
    clearFeed({ keys: [row.key], items: [row] }).catch(() => null).finally(load);
  }, [load]);
  const clearAll = useCallback(() => {
    const keys = data?.clear_keys || [];
    setData((d) => d && dropAll(d));
    clearFeed({ all: true, keys, items: feed }).catch(() => null).finally(load);
  }, [data, feed, load]);
  useEffect(() => {
    const items = data?.due?.items || [];
    if (!items.length) return;
    const seen = poppedKeys();
    const fresh = items.filter((i) => !seen.has(i.key));
    if (!fresh.length) return;
    fresh.forEach((i) => seen.add(i.key));
    try { localStorage.setItem(POPPED, JSON.stringify([...seen].slice(-500))); } catch { }
    setPopup((p) => [...fresh.filter((i) => !p.some((x) => x.key === i.key)), ...p].slice(0, 3));
  }, [data]);
  const closePopup = useCallback((row) => setPopup((p) => p.filter((x) => x.key !== row.key)), []);
  const openFromPopup = useCallback((row) => { closePopup(row); clearOne({ ...row, kind: "due" }); }, [closePopup, clearOne]);
  const unread = (data?.unread?.sms || 0) + (data?.unread?.email || 0);

  return (
    <div className="tb_tools">
      <DuePopup rows={popup} onClose={closePopup} onOpen={openFromPopup} />
      <StoreMenu storeName={storeName} />
      {canSeeLeads && (
        <Dropdown align="start" onToggle={(open) => { if (open) load(); }}>
          <Dropdown.Toggle as={IconToggle} title="Notifications" aria-label="Notifications">
            <i className="fa-regular fa-bell" /><Count n={bellCount} />
          </Dropdown.Toggle>
          <Dropdown.Menu className="tb_menu tb_bell nb_menu">
            <div className="nb_head">
              <strong>Notifications</strong>{bellCount > 0 && <span className="nb_count">{bellCount}</span>}
              {feed.length > 0 && <button type="button" className="btn btn-link btn-sm p-0 ms-auto" onClick={clearAll}>Clear all</button>}
            </div>
            {loading && !data && <div className="text-center py-3"><Spinner size="sm" /></div>}
            {data?.ai_unavailable && <div className="nb_warn">AI alerts and call tasks can&apos;t be loaded right now.</div>}
            {unread > 0 && (
              <Dropdown.Item as={Link} href="/dealer/leads?message_filter=unread" className="nb_unread">
                <i className="fa-regular fa-envelope me-2" />{unread} customer {unread === 1 ? "message" : "messages"} not read yet
                <span className="ms-auto small">{data.unread.sms ? `${data.unread.sms} text` : ""}{data.unread.sms && data.unread.email ? " · " : ""}{data.unread.email ? `${data.unread.email} email` : ""}</span>
              </Dropdown.Item>
            )}
            {data && !feed.length && <div className="nb_empty"><i className="fa-regular fa-circle-check" />You&apos;re all caught up</div>}
            <div className="nb_scroll" style={{ maxHeight: "60vh", overflowY: "auto" }}>
            {feed.slice(0, 200).map((row) => {
              const k = kindOf(row.kind);
              return (
                <div key={row.key} className="nb_row_wrap">
                  <Dropdown.Item as={Link} href={row.href || (row.lead_id ? leadHref(row.lead_id) : "/dealer/notifications")} className="nb_row" onClick={() => clearOne(row)}>
                    <span className={`nb_icon ${k.tone}`}><i className={`fa-solid ${k.icon}`} /></span>
                    <span className="nb_body">
                      <span className="nb_line"><b>{row.name || "A customer"}</b><span className="nb_kind">{k.label}</span></span>
                      {row.text && <span className="nb_text">{row.text}</span>}
                      <span className="nb_meta">{whenText(row.at)}{row.whose ? ` · ${row.whose}` : ""}</span>
                    </span>
                  </Dropdown.Item>
                  <button type="button" className="nb_x" title="Clear" aria-label={`Clear ${row.name || "notification"}`}
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); clearOne(row); }}><i className="fa-solid fa-xmark" /></button>
                </div>
              );
            })}
            </div>
            <Dropdown.Item as={Link} href="/dealer/notifications" className="nb_all">See all notifications{feed.length > 8 ? ` (${feed.length})` : ""}<i className="fa-solid fa-arrow-right ms-2" /></Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown>
      )}
      {canSupport && (
        <Link href="/dealer/support" className="tb_icon" title="Help Center (support tickets)" aria-label="Help Center">
          <i className="fa-regular fa-circle-question" />
        </Link>
      )}
    </div>
  );
}
