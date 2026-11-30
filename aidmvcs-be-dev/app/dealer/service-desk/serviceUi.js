"use client";
// Shared bits of the Service workspace pages (29 Nov 2026 mockup): the date range (from the address, else a preset),
// the "not available" note and a time in the dealer's zone.
import { useEffect, useState } from "react";
import moment from "moment-timezone";
import { presetRange } from "../dashboard/components/DashboardDatePicker";

export function useServiceRange(tz, preset = "last_30") {
  const [range, setRange] = useState(null);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const s = p.get("start_date");
    const e = p.get("end_date");
    if (s && e) {
      setRange({ startDate: moment.tz(s, "YYYY-MM-DD", tz).startOf("day").utc().toDate(),
        endDate: moment.tz(e, "YYYY-MM-DD", tz).endOf("day").utc().toDate(), preset: "custom", compare: null });
      return;
    }
    const r = presetRange(preset, tz);
    setRange({ startDate: r[0].clone().startOf("day").utc().toDate(), endDate: r[1].clone().endOf("day").utc().toDate(),
      preset, compare: null });
  }, [tz, preset]);
  return [range, (r) => setRange({ ...r, compare: null })];
}

export const localTime = (at, tz, f = "MMM D, h:mm A") => (at ? moment(at).tz(tz).format(f) : "");
export const TRANSPORT = { waiter: "Waiting", drop_off: "Drop-off", loaner: "Loaner", shuttle: "Shuttle" };

export function NotAvailable() {
  return (
    <div className="page_content">
      <div className="alert alert-secondary">The Service workspace is not available for this account yet.</div>
    </div>
  );
}
