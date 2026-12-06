"use client";
import { useMemo, useState } from "react";
import { Dropdown } from "react-bootstrap";
import { KINDS, kindOf, lineFor, describeEntry } from "../components/OverviewTab";
import { dateOnly, leadIsClosed, money2, timeAgo, timeWithUs } from "./pulseAccess";

export function PlTiles({ tab, setTab, vehicles, leads, upcoming, lastActivity, valueSnapshot, since }) {
  const open = (leads || []).filter((l) => !leadIsClosed(l)).length;
  const closed = (leads || []).length - open;
  const active = (vehicles || []).filter((v) => v.is_current_owner !== false).length;
  const tiles = [
    ["overview", "fa-solid fa-wave-pulse", <>PULSELOOP360<sup>™</sup></>, "Unified Customer View"],
    ["vehicles", "fa-regular fa-car-side", "Vehicles", `${active} active`],
    ["leads", "fa-regular fa-users", "Leads", `${open} open / ${closed} closed`],
    ["appointments", "fa-regular fa-calendar-days", "Appointments", `${upcoming} upcoming`],
    ["history", "fa-regular fa-chart-simple", "Engagement", lastActivity ? `Last activity: ${dateOnly(lastActivity)}` : "No activity yet"],
    ["sales", "fa-regular fa-coins", "Value", <>Lifetime: {money2((Number(valueSnapshot?.total_deal_price) || 0) + (Number(valueSnapshot?.total_repair_order_sale) || 0))}
      <br />{since ? `With us ${timeWithUs(since)}` : `Sales ${money2(valueSnapshot?.total_deal_price || 0)}`}</>],
  ];
  return (
    <div className="pl_tiles">
      {tiles.map(([key, icon, title, sub]) => (
        <button type="button" key={key} className={`pl_tile${tab === key ? " on" : ""}`} onClick={() => setTab(key)}>
          <i className={icon} aria-hidden="true" /><b>{title}</b><small>{sub}</small>
        </button>
      ))}
    </div>
  );
}

const SORTS = [["added", "Date added (newest first)"], ["oldest", "Date added (oldest first)"], ["visit", "Last visit (newest first)"]];

export function PlVehicles({ vehicles = [], dealerName, onOpenTab }) {
  const [sort, setSort] = useState("added");
  const time = (v) => (v ? new Date(v).getTime() : 0);
  const rows = [...vehicles].sort((a, b) => (sort === "visit" ? time(b.last_visit_at) - time(a.last_visit_at)
    : sort === "oldest" ? time(a.owner_at || a.last_updated_at) - time(b.owner_at || b.last_updated_at)
      : time(b.owner_at || b.last_updated_at) - time(a.owner_at || a.last_updated_at)));
  return (
    <div className="pl_card">
      <div className="pl_card_head">
        <h4>Vehicles ({vehicles.length})</h4>
        <label className="pl_sort">Sort:
          <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort vehicles">
            {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
      </div>
      {!rows.length && <div className="pl_empty px-3 pb-2">No vehicles on file.</div>}
      {rows.map((v) => {
        const name = [v.year, v.make, v.model].filter(Boolean).join(" ") || v.vin;
        return (
          <div key={v.vin} className={`pl_vehicle${v.is_current_owner === false ? " gone" : ""}`}>
            {v.photo
              ? <img className="pl_vehicle_img" src={v.photo} alt={name} loading="lazy" />
              : <div className="pl_vehicle_img" aria-hidden="true"><i className="fa-solid fa-car-side" /></div>}
            <div style={{ minWidth: 0 }}>
              <div className="pl_vehicle_name">{name}</div>
              <div className="pl_vehicle_meta"><span className="lv">Last Visit:</span> {v.last_visit_at ? dateOnly(v.last_visit_at) : "None"}</div>
              <div className="pl_vehicle_meta">Source: {v.source || "N/A"} <span className="text-muted mx-1">|</span> Stock/ID: {v.stock ? `#${v.stock}` : v.vin_missing ? "VIN missing" : v.vin}</div>
              {v.sold_here && <div className="pl_vehicle_meta"><b>Sold here</b> {v.sold_here.at ? dateOnly(v.sold_here.at) : ""}{v.sold_here.by ? ` by ${v.sold_here.by}` : ""}{v.sold_here.price ? ` · ${money2(v.sold_here.price)}${v.sold_here.price_is_listed ? " (listed price)" : ""}` : ""}</div>}
              {v.is_current_owner === false && <div className="pl_vehicle_meta text-muted">No longer owns</div>}
            </div>
            <div className="pl_vehicle_right">
              <div><b>Last Updated:</b> {timeAgo(v.last_updated_at) || "N/A"}</div>
              <div>{dealerName || ""}</div>
              <Dropdown align="end">
                <Dropdown.Toggle as="button" type="button" className="pl_icon_btn" aria-label="Vehicle actions" bsPrefix="x">
                  <i className="fa-solid fa-ellipsis" style={{ color: "#0f1f3d" }} />
                </Dropdown.Toggle>
                <Dropdown.Menu className="pl_menu">
                  <Dropdown.Item onClick={() => onOpenTab("vehicles")}><i className="fa-regular fa-car-side" />Vehicle details and ownership</Dropdown.Item>
                  {v.has_sale && <Dropdown.Item onClick={() => onOpenTab("sales")}><i className="fa-regular fa-handshake" />View Sales</Dropdown.Item>}
                  {v.has_service && <Dropdown.Item onClick={() => onOpenTab("service")}><i className="fa-regular fa-wrench" />View Service</Dropdown.Item>}
                </Dropdown.Menu>
              </Dropdown>
            </div>
          </div>
        );
      })}
    </div>
  );
}

const TL_STYLE = {
  text: ["fa-regular fa-message", "#1aa0c9"], email: ["fa-regular fa-envelope", "#7c4ddb"], call: ["fa-solid fa-phone-volume", "#22a06b"],
  appointment: ["fa-regular fa-calendar-days", "#7c4ddb"], note: ["fa-regular fa-note-sticky", "#d99a00"], status: ["fa-regular fa-circle-half-stroke", "#5f7890"],
  owner: ["fa-regular fa-user-tie", "#5f7890"], lead: ["fa-regular fa-user-plus", "#1565d8"], sale: ["fa-regular fa-handshake", "#22a06b"],
  service: ["fa-regular fa-wrench", "#0f8f83"], other: ["fa-regular fa-circle-info", "#5f7890"],
};

export function PlTimeline({ overview = [], activity = [], onViewAll, limit = 3 }) {
  const [kind, setKind] = useState("all");
  const isCall = (e) => e.kind === "note" && /^Note:\s*Called the customer/i.test(e.text || "");
  const all = useMemo(() => [...overview, ...activity].map((e, i) => ({ ...e, _key: `${e.type}-${i}`, _kind: isCall(e) ? "call" : kindOf(e) }))
    .filter((e) => e.at).sort((a, b) => new Date(b.at) - new Date(a.at)), [overview, activity]);
  const present = Object.keys(KINDS).filter((k) => all.some((e) => e._kind === k));
  const rows = all.filter((e) => kind === "all" || e._kind === kind).slice(0, limit);
  return (
    <div className="pl_card">
      <div className="pl_card_head">
        <h4>PulseLoop360<sup style={{ fontSize: 10 }}>™</sup> Activity Timeline</h4>
        <Dropdown align="end">
          <Dropdown.Toggle as="button" type="button" className="pl_tl_all">{kind === "all" ? "All Activity" : KINDS[kind][0]}</Dropdown.Toggle>
          <Dropdown.Menu className="pl_menu">
            <Dropdown.Item active={kind === "all"} onClick={() => setKind("all")}>All Activity</Dropdown.Item>
            {present.map((k) => <Dropdown.Item key={k} active={kind === k} onClick={() => setKind(k)}>{KINDS[k][0]}</Dropdown.Item>)}
          </Dropdown.Menu>
        </Dropdown>
      </div>
      {!rows.length && <div className="pl_empty px-3">No activity yet.</div>}
      <ul className="pl_tl">
        {rows.map((e) => {
          const [icon, color] = TL_STYLE[e._kind] || TL_STYLE.other;
          const call = isCall(e) && /^Note:\s*Called the customer[^:]*:\s*(.*)$/is.exec(e.text || "");
          const [title, text] = call ? ["Outbound Call", call[1].replace(/^[^.]*\.\s*Notes:\s*/i, "")]
            : lineFor(e, e.type === "activity" ? e.text || "" : describeEntry(e));
          const at = new Date(e.at);
          return (
            <li key={e._key}>
              <span className="pl_tl_icon" style={{ color }}><i className={icon} /></span>
              <div style={{ minWidth: 0 }}><div className="pl_tl_title">{title}</div><div className="pl_tl_text">{text}</div></div>
              <div className="pl_tl_when">{at.toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" })} &nbsp;·&nbsp; {at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</div>
            </li>
          );
        })}
      </ul>
      <div className="pl_center" style={{ borderTop: "1px solid var(--pl-line)", paddingTop: 10 }}>
        <button type="button" className="pl_link" onClick={onViewAll}>View Full Activity History <i className="fa-solid fa-chevron-right" /></button>
      </div>
    </div>
  );
}
