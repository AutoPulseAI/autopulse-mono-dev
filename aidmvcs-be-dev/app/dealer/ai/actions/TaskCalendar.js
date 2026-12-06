"use client";

import { useMemo } from "react";
import { Button } from "react-bootstrap";
import moment from "moment-timezone";

const TONE = { open: "#1d4ed8", overdue: "#dc3545", waiting: "#6c757d", done: "#198754", missed: "#dc3545", cancelled: "#adb5bd" };
const LABEL = { open: "To call now", overdue: "Overdue", waiting: "Planned", done: "Done", missed: "Missed", cancelled: "No longer needed" };
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function TaskCalendar({ rows, month, timezone, onMonth, onPickDay, loading }) {
  const start = moment.tz(month, timezone).startOf("month");
  const days = useMemo(() => {
    const first = start.clone().startOf("week");
    return Array.from({ length: 42 }, (_, i) => first.clone().add(i, "day"));
  }, [start.format("YYYY-MM"), timezone]);
  const byDay = useMemo(() => {
    const m = new Map();
    for (const r of rows) {
      if (!r.due) continue;
      const k = moment(r.due).tz(timezone).format("YYYY-MM-DD");
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    for (const list of m.values()) list.sort((a, b) => new Date(a.due) - new Date(b.due));
    return m;
  }, [rows, timezone]);
  const today = moment.tz(timezone).format("YYYY-MM-DD");
  const inMonth = rows.filter((r) => r.due && moment(r.due).tz(timezone).isSame(start, "month")).length;

  return (
    <div className="task_cal">
      <div className="d-flex align-items-center gap-2 mb-2 flex-wrap">
        <Button size="sm" variant="outline-custom" aria-label="Previous month" onClick={() => onMonth(start.clone().subtract(1, "month").toDate())}><i className="fa-solid fa-chevron-left" /></Button>
        <Button size="sm" variant="outline-custom" onClick={() => onMonth(moment.tz(timezone).toDate())}>Today</Button>
        <Button size="sm" variant="outline-custom" aria-label="Next month" onClick={() => onMonth(start.clone().add(1, "month").toDate())}><i className="fa-solid fa-chevron-right" /></Button>
        <h5 className="mb-0 ms-2">{start.format("MMMM YYYY")}</h5>
        <small className="text-muted ms-2">{loading ? "Loading..." : `${inMonth} task${inMonth === 1 ? "" : "s"} this month`}</small>
        <div className="ms-auto d-flex flex-wrap gap-2 small">
          {Object.entries(LABEL).map(([k, l]) => <span key={k}><span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 2, background: TONE[k], marginRight: 4 }} />{l}</span>)}
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 4 }}>
        {WEEK.map((d) => <div key={d} className="text-center small fw-semibold text-muted">{d}</div>)}
        {days.map((d) => {
          const k = d.format("YYYY-MM-DD");
          const list = byDay.get(k) || [];
          const counts = list.reduce((m, r) => { m[r.status] = (m[r.status] || 0) + 1; return m; }, {});
          const other = !d.isSame(start, "month");
          return (
            <button type="button" key={k} onClick={() => onPickDay(k)} title={`${d.format("dddd, MMMM D, YYYY")}: ${list.length} task(s)`}
              style={{ minHeight: 110, textAlign: "left", border: k === today ? "2px solid #1d4ed8" : "1px solid #e5e7eb", borderRadius: 6,
                background: other ? "#f8f9fa" : "#fff", padding: 6, opacity: other ? 0.6 : 1, overflow: "hidden" }}>
              <div className="d-flex justify-content-between"><b className="small">{d.format("D")}</b>{list.length > 0 && <span className="small text-muted">{list.length}</span>}</div>
              <div className="d-flex flex-wrap gap-1 my-1">
                {Object.entries(counts).map(([s, n]) => <span key={s} className="badge" style={{ background: TONE[s] || "#6c757d" }}>{n}</span>)}
              </div>
              {list.slice(0, 3).map((r) => (
                <div key={r.key} className="text-truncate" style={{ fontSize: 11, color: TONE[r.status] || "#333" }}>
                  {moment(r.due).tz(timezone).format("h:mm A")} · {r.name}
                </div>
              ))}
              {list.length > 3 && <div style={{ fontSize: 11 }} className="text-primary fw-semibold">+{list.length - 3} more</div>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
