"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button, Form, Spinner } from "react-bootstrap";
import { aiFetch, leadHref } from "../ai/components/aiShared";
import { GROUPS, clearFeed, feedFrom, kindOf, whenText } from "../components/bellFeed";

function inRange(at, from, to) {
  const t = at ? new Date(at).getTime() : 0;
  if (from && t < new Date(`${from}T00:00:00`).getTime()) return false;
  if (to && t > new Date(`${to}T23:59:59`).getTime()) return false;
  return true;
}

export default function NotificationsPage() {
  const [tab, setTab] = useState("new");
  const [live, setLive] = useState(null);
  const [done, setDone] = useState(null);
  const [group, setGroup] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [needle, setNeedle] = useState("");
  const [error, setError] = useState(null);

  const loadLive = useCallback(() => aiFetch("/api/topbar").then(setLive).catch((e) => setError(e.message)), []);
  const loadDone = useCallback(() => {
    const p = new URLSearchParams();
    if (from) p.set("from", new Date(`${from}T00:00:00`).toISOString());
    if (to) p.set("to", new Date(`${to}T23:59:59`).toISOString());
    return aiFetch(`/api/notifications?${p}`).then((d) => setDone(d.items || [])).catch((e) => setError(e.message));
  }, [from, to]);
  useEffect(() => { loadLive(); }, [loadLive]);
  useEffect(() => { if (tab === "activities") loadDone(); }, [tab, loadDone]);

  const feed = useMemo(() => feedFrom(live), [live]);
  const rows = (tab === "new" ? feed : done || []).filter((r) => (!group || kindOf(r.kind).group === group) && inRange(r.at, from, to)
    && (!needle.trim() || [r.name, r.text, r.whose].some((v) => String(v || "").toLowerCase().includes(needle.trim().toLowerCase()))));

  const clear = async (row) => {
    setLive((d) => d && { ...d, stored: d.stored && { ...d.stored, items: d.stored.items.filter((i) => i.key !== row.key) } });
    await clearFeed({ keys: [row.key], items: [row] }).catch(() => null);
    loadLive();
  };
  const clearAll = async () => {
    await clearFeed({ all: true, keys: live?.clear_keys || [], items: feed }).catch(() => null);
    loadLive();
  };
  const unread = (live?.unread?.sms || 0) + (live?.unread?.email || 0);

  return (
    <div className="page_content np_page">
      <div className="page_head d-flex align-items-center flex-wrap gap-2">
        <h3 className="page_title mb-0"><i className="fa-regular fa-bell me-2" />Notifications</h3>
        {tab === "new" && feed.length > 0 && <Button size="sm" variant="outline-custom" className="ms-auto" onClick={clearAll}>Mark all read</Button>}
      </div>
      <div className="page_body">
        <div className="np_tabs">
          <button type="button" className={tab === "new" ? "on" : ""} onClick={() => setTab("new")}>New{feed.length ? ` (${feed.length})` : ""}</button>
          <button type="button" className={tab === "activities" ? "on" : ""} onClick={() => setTab("activities")}>Activities</button>
        </div>
        <div className="np_filters">
          {GROUPS.map(([k, l]) => (
            <button type="button" key={k || "all"} className={`np_chip${group === k ? " on" : ""}`} onClick={() => setGroup(k)}>{l}</button>
          ))}
        </div>
        <div className="np_filters">
          <Form.Control size="sm" type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ maxWidth: 160 }} aria-label="From" />
          <span className="small text-muted">to</span>
          <Form.Control size="sm" type="date" value={to} onChange={(e) => setTo(e.target.value)} style={{ maxWidth: 160 }} aria-label="To" />
          <Form.Control size="sm" placeholder="Search customer or text" value={needle} onChange={(e) => setNeedle(e.target.value)} style={{ maxWidth: 260 }} />
          {(from || to || needle || group) && <Button size="sm" variant="link" onClick={() => { setFrom(""); setTo(""); setNeedle(""); setGroup(""); }}>Clear filters</Button>}
        </div>
        {error && <div className="alert alert-warning small">{error}</div>}
        {tab === "new" && unread > 0 && (
          <Link href="/dealer/leads?message_filter=unread" className="nb_unread mb-2 rounded border d-flex">
            <i className="fa-regular fa-envelope me-2" />{unread} customer {unread === 1 ? "message" : "messages"} not read yet
          </Link>
        )}
        {((tab === "new" && !live) || (tab === "activities" && !done)) ? <Spinner size="sm" animation="border" /> : (
          <div className="np_list">
            {!rows.length && <div className="nb_empty"><i className="fa-regular fa-circle-check" />{tab === "new" ? "You're all caught up" : "Nothing here for these filters"}</div>}
            {rows.map((r) => {
              const k = kindOf(r.kind);
              return (
                <div key={r.key} className="np_row">
                  <span className={`nb_icon ${k.tone}`}><i className={`fa-solid ${k.icon}`} /></span>
                  <span className="nb_body">
                    <span className="nb_line"><b>{r.name || "A customer"}</b><span className="nb_kind">{k.label}</span></span>
                    {r.text && <span className="nb_text">{r.text}</span>}
                    <span className="nb_meta">{whenText(r.at)}{r.whose ? ` · ${r.whose}` : ""}{r.cleared_at ? ` · cleared ${whenText(r.cleared_at)}` : ""}</span>
                  </span>
                  <span className="np_actions">
                    {r.href ? <Link href={r.href} className="btn btn-sm btn-outline-custom">Open</Link>
                      : r.lead_id && <Link href={leadHref(r.lead_id)} className="btn btn-sm btn-outline-custom">Open lead</Link>}
                    {tab === "new" && <Button size="sm" variant="outline-secondary" onClick={() => clear(r)}>Mark read</Button>}
                  </span>
                </div>
              );
            })}
          </div>
        )}
        <div className="small text-muted mt-2">Marked read notifications move to Activities. Nothing is deleted.</div>
      </div>
    </div>
  );
}

