"use client";
import Link from "next/link";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button, Form, Modal, Spinner } from "react-bootstrap";
import { useUser } from "../../context/UserContext";
import { teamFetch, DEPT_NAME } from "../../staff/team";
import MergeReview from "../../customers/components/MergeReview";
import "../../staff/employees.css";
import "../assignment/assignment.css";
import "./duplicates.css";

const TABS = [["review", "To review", "fa-clone"], ["merged", "Merged", "fa-code-merge"], ["not", "Not duplicates", "fa-ban"]];
const PRESETS = [["today", "Today"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["month", "This month"], ["all", "All time"], ["custom", "Custom"]];
const EMPTY = { q: "", preset: "30", from: "", to: "", department: "", owner: "", source: "", sub_source: "", type: "", sort: "newest", customer: "", lead: "" };

const day = (at) => (at ? new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");
const when = (at) => (at ? new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
const leadHref = (id) => `/dealer/leads?lead=${id}`;

function range(f, stats) {
  const now = new Date();
  if (f.preset === "today") return { from: stats?.today_from || new Date(now.setHours(0, 0, 0, 0)).toISOString(), to: "" };
  if (f.preset === "7" || f.preset === "30") return { from: new Date(Date.now() - Number(f.preset) * 86400000).toISOString(), to: "" };
  if (f.preset === "month") return { from: stats?.month_from || new Date(now.getFullYear(), now.getMonth(), 1).toISOString(), to: "" };
  if (f.preset === "custom") return { from: f.from ? new Date(`${f.from}T00:00:00`).toISOString() : "", to: f.to ? new Date(`${f.to}T23:59:59`).toISOString() : "" };
  return { from: "", to: "" };
}

const SHOW = 5;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const uniq = (list) => [...new Set(list.filter(Boolean))];

function Pager({ data, page, go, top }) {
  if (!data.total) return null;
  const first = (page - 1) * (data.size || 20) + 1;
  const last = Math.min(data.total, first + data.rows.length - 1);
  return (
    <div className={`dup_pages${top ? " top" : ""}`}>
      <span className="small text-muted">{first.toLocaleString()}–{last.toLocaleString()} of {data.total.toLocaleString()}</span>
      {data.pages > 1 && (
        <span className="dup_pager_btns">
          <Button size="sm" variant="outline-secondary" disabled={page <= 1} onClick={() => go({ page: 1 })} aria-label="First page"><i className="fa-solid fa-angles-left" /></Button>
          <Button size="sm" variant="outline-secondary" disabled={page <= 1} onClick={() => go({ page: page - 1 })} aria-label="Previous page"><i className="fa-solid fa-angle-left" /></Button>
          <span className="small">Page {page} of {data.pages.toLocaleString()}</span>
          <Button size="sm" variant="outline-secondary" disabled={page >= data.pages} onClick={() => go({ page: page + 1 })} aria-label="Next page"><i className="fa-solid fa-angle-right" /></Button>
          <Button size="sm" variant="outline-secondary" disabled={page >= data.pages} onClick={() => go({ page: data.pages })} aria-label="Last page"><i className="fa-solid fa-angles-right" /></Button>
        </span>
      )}
    </div>
  );
}

function DupGroup({ g, busy, open, onToggle, onMerge, onNot }) {
  const [allProfiles, setAllProfiles] = useState(false);
  const [allLeads, setAllLeads] = useState(false);
  const phones = uniq([...g.leads.map((r) => r.phone), ...(g.customers || []).flatMap((c) => c.phones || [])].filter(Boolean).map((x) => String(x).replace(/^\+1(?=\d{10}$)/, "")));
  const emails = uniq([...g.leads.map((r) => r.email), ...(g.customers || []).flatMap((c) => c.emails || [])].filter(Boolean).map((x) => String(x).toLowerCase()));
  const newest = g.leads.reduce((a, r) => (!a || new Date(r.created_at) > new Date(a.created_at) ? r : a), null);
  const profiles = g.customers || [];
  const shownProfiles = allProfiles ? profiles : profiles.slice(0, SHOW);
  const shownLeads = allLeads ? g.leads : g.leads.slice(0, SHOW);
  return (
    <div className={`dup_group${open ? " open" : ""}`}>
      <div className="dup_group_head">
        <button type="button" className="dup_toggle" onClick={onToggle} aria-expanded={open} aria-label={open ? "Hide details" : "Show details"}>
          <i className={`fa-solid fa-chevron-${open ? "down" : "right"}`} />
        </button>
        <div className="dup_who" onClick={onToggle} role="presentation">
          <div className="dup_line1">
            <b>{g.name || "Customer"}</b>
            {g.match.map((m) => <span key={m} className="dup_chip">{m}</span>)}
          </div>
          <div className="dup_line2">
            {g.kind === "customer" && <span>{plural(profiles.length, "profile")}</span>}
            <span>{plural(g.leads.length, "lead")}</span>
            {phones.length > 0 && <span title={phones.join(", ")}><i className="fa-solid fa-phone" />{phones[0]}{phones.length > 1 ? ` +${phones.length - 1}` : ""}</span>}
            {emails.length > 0 && <span title={emails.join(", ")}><i className="fa-solid fa-envelope" />{emails[0]}{emails.length > 1 ? ` +${emails.length - 1}` : ""}</span>}
            {newest && <span>Newest lead {day(newest.created_at)}{newest.source ? ` · ${newest.source}` : ""}</span>}
            <span>Found {day(g.found_at)}</span>
          </div>
        </div>
        <span className="dup_actions">
          <Button size="sm" variant="custom" disabled={Boolean(busy)} onClick={onMerge}>
            {busy === g.key ? <Spinner size="sm" animation="border" /> : "Merge…"}
          </Button>
          <Button size="sm" variant="outline-secondary" disabled={Boolean(busy)} onClick={onNot}>Not a duplicate</Button>
        </span>
      </div>
      {open && (
        <div className="dup_body">
          {g.kind === "customer" && (
            <>
              <div className="dup_section">Customer profiles ({profiles.length})</div>
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0 dup_table">
                  <thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Customer since</th><th>History</th></tr></thead>
                  <tbody>
                    {shownProfiles.map((c) => (
                      <tr key={c._id}>
                        <td><Link href={`/dealer/customers/${c._id}`}>{c.name || "Unnamed customer"}</Link></td>
                        <td className="small">{(c.phones || []).join(", ") || "—"}</td>
                        <td className="small">{(c.emails || []).join(", ") || "—"}</td>
                        <td className="small text-nowrap">{day(c.created_at)}</td>
                        <td className="small">{c.dealership_history ? "Sales or service history" : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {profiles.length > SHOW && <Button size="sm" variant="link" className="dup_more" onClick={() => setAllProfiles(!allProfiles)}>{allProfiles ? "Show fewer" : `Show all ${profiles.length} profiles`}</Button>}
            </>
          )}
          <div className="dup_section">Leads ({g.leads.length})</div>
          {g.leads.length > 0 ? (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0 dup_table">
                <thead><tr><th>Lead</th><th>Came in</th><th>Source</th><th>Vehicle</th><th>Owner</th><th>Status</th><th>Last customer message</th><th>AI</th></tr></thead>
                <tbody>
                  {shownLeads.map((r) => (
                    <tr key={r._id}>
                      <td>
                        <Link href={leadHref(r._id)}>{r.name}</Link>
                        {g.kind === "lead" && r._id === g.keep_id && <span className="dup_keep">Keeps</span>}
                        <div className="small text-muted">{[r.phone, r.email].filter(Boolean).join(" · ")}</div>
                      </td>
                      <td className="small text-nowrap">{day(r.created_at)}</td>
                      <td className="small">{[r.source, r.sub_source].filter(Boolean).join(" / ") || "—"}{r.type ? <div className="text-muted">{r.type}</div> : null}</td>
                      <td className="small">{r.vehicle || "—"}</td>
                      <td className="small">{r.owner || "Bucket"}<div className="text-muted">{DEPT_NAME[r.department] || ""}</div></td>
                      <td className="small">{r.status || "—"}</td>
                      <td className="small text-nowrap">{r.last_customer_at ? when(r.last_customer_at) : "None"}</td>
                      <td className="small">{r.ai ? <span className="dup_ai on">On</span> : <span className="dup_ai">Off</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <div className="small text-muted">No open leads on these profiles.</div>}
          {g.leads.length > SHOW && <Button size="sm" variant="link" className="dup_more" onClick={() => setAllLeads(!allLeads)}>{allLeads ? "Show fewer" : `Show all ${g.leads.length} leads`}</Button>}
        </div>
      )}
    </div>
  );
}

function DuplicatesPage() {
  const params = useSearchParams();
  const { user, dealerParent } = useUser();
  const dealerId = (dealerParent || user)?.id;
  const [tab, setTab] = useState(params.get("tab") || "review");
  const [f, setF] = useState(() => (params.get("customer") || params.get("lead")
    ? { ...EMPTY, preset: "all", customer: params.get("customer") || "", lead: params.get("lead") || "" } : EMPTY));
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [toast, setToast] = useState(null);
  const [preview, setPreview] = useState(null);
  const [customerMerge, setCustomerMerge] = useState(null);
  const [opened, setOpened] = useState({});
  const stats = useRef(null);

  const load = useCallback(async () => {
    if (!dealerId) return;
    setError(null);
    const r = range(f, stats.current);
    const qs = new URLSearchParams(Object.entries({ dealer_id: dealerId, tab, page: String(page), q: f.q, from: r.from, to: r.to,
      department: f.department, owner: f.owner, source: f.source, sub_source: f.sub_source, type: f.type,
      sort: f.sort, customer: f.customer, lead: f.lead }).filter(([, v]) => v));
    try {
      const body = await teamFetch(`/api/duplicates?${qs}`);
      stats.current = body.stats;
      setData(body);
      if ((f.customer || f.lead) && body.tab === "review") setOpened(Object.fromEntries((body.rows || []).map((g) => [g.key, true])));
    } catch (e) { setError(e.message); }
  }, [dealerId, tab, f, page]);

  useEffect(() => { load(); }, [load]);

  const go = (next) => {
    if (next.tab) setTab(next.tab);
    if (next.f) setF(next.f);
    setPage(next.page || 1);
  };
  const setFilter = (patch) => go({ f: { ...f, ...patch } });
  const notify = (text) => { setToast(text); setTimeout(() => setToast(null), 4000); };

  const post = async (body, label) => {
    setBusy(label); setError(null);
    try { const r = await teamFetch("/api/duplicates", { method: "POST", body: JSON.stringify({ dealer_id: dealerId, ...body }) }); return r; }
    catch (e) { setError(e.message); return null; } finally { setBusy(null); }
  };

  const openPreview = async (g) => {
    const r = await post({ action: "preview", key: g.key }, g.key);
    if (r) setPreview({ group: g, ...r });
  };
  const confirmMerge = async () => {
    const r = await post({ action: "merge", key: preview.group.key }, "merge");
    if (!r) return;
    setPreview(null);
    notify("Merged. You can unmerge it from the Merged tab.");
    load();
  };
  const notDuplicate = async (g) => {
    if (!window.confirm("Mark these as not duplicates? They won't be flagged again.")) return;
    if (await post({ action: "not_duplicate", key: g.key }, g.key)) { notify("Marked as not duplicates."); load(); }
  };
  const unmerge = async (row) => {
    if (!window.confirm(`Unmerge ${row.drop_name || "this lead"} from ${row.keep_name || "the kept lead"}?`)) return;
    if (row.kind === "customer") {
      setBusy(row._id);
      try { await teamFetch("/api/customers/merge", { method: "POST", body: JSON.stringify({ dealer_id: dealerId, merge_id: row.drop_id, undo: true }) }); notify("Unmerged."); load(); }
      catch (e) { setError(e.message); } finally { setBusy(null); }
      return;
    }
    if (await post({ action: "unmerge", merge_id: row._id }, row._id)) { notify("Unmerged. Both leads are back."); load(); }
  };
  const flagAgain = async (row) => {
    if (await post({ action: "flag_again", review_id: row._id }, row._id)) { notify("Flagged again."); load(); }
  };

  const s = data?.stats;
  const o = data?.options;
  const filtered = JSON.stringify({ ...f, sort: "" }) !== JSON.stringify({ ...EMPTY, sort: "" });

  return (
    <div className="page_content emp_page la_page dup_page">
      <div className="emp_sticky">
        <div className="emp_head">
          <i className="fa-solid fa-clone emp_head_icon" />
          <div>
            <h3>Duplicate Leads</h3>
            <p>Leads that may be the same person and car. Nothing merges until you choose.</p>
          </div>
        </div>
        <div className="emp_tabs">
          {TABS.map(([k, l, icon]) => (
            <button type="button" key={k} className={tab === k ? "on" : ""} onClick={() => go({ tab: k })}>
              <i className={`fa-solid ${icon}`} />{l}{k === "review" && s ? ` (${s.to_review})` : ""}
            </button>
          ))}
        </div>
      </div>

      <div className="la_stats">
        <button type="button" className="emp_stat la_stat_link" onClick={() => go({ tab: "review", f: { ...EMPTY, preset: "all" } })}>
          <i className="fa-solid fa-clone" /><div><small>To review</small><b>{s ? s.to_review : "…"}</b></div>
        </button>
        <button type="button" className="emp_stat la_stat_link" onClick={() => go({ tab: "review", f: { ...EMPTY, preset: "today" } })}>
          <i className="fa-solid fa-bolt" /><div><small>Found today</small><b>{s ? s.found_today : "…"}</b></div>
        </button>
        <button type="button" className="emp_stat la_stat_link" onClick={() => go({ tab: "merged", f: { ...EMPTY, preset: "month" } })}>
          <i className="fa-solid fa-code-merge" /><div><small>Merged this month</small><b>{s ? s.merged_this_month : "…"}</b></div>
        </button>
        <button type="button" className="emp_stat la_stat_link" onClick={() => go({ tab: "review", f: { ...EMPTY, preset: "all", sort: "oldest" } })}>
          <i className="fa-solid fa-hourglass-half" /><div><small>Oldest waiting</small><b>{s ? `${s.oldest_waiting_days} day${s.oldest_waiting_days === 1 ? "" : "s"}` : "…"}</b></div>
        </button>
      </div>

      {toast && <div className="alert alert-success small py-2">{toast}</div>}
      {error && <div className="alert alert-danger small py-2">{error}</div>}

      <div className="emp_card">
        <div className="dup_filters">
          <div className="emp_search">
            <i className="fa-solid fa-magnifying-glass" />
            <Form.Control key={f.q} size="sm" placeholder="Name, phone, email or stock #" defaultValue={f.q} aria-label="Search"
              onKeyDown={(e) => { if (e.key === "Enter") setFilter({ q: e.currentTarget.value.trim() }); }}
              onBlur={(e) => { if (e.currentTarget.value.trim() !== f.q) setFilter({ q: e.currentTarget.value.trim() }); }} />
          </div>
          <Form.Select size="sm" value={f.preset} onChange={(e) => setFilter({ preset: e.target.value })} aria-label="Date range">
            {PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Form.Select>
          {f.preset === "custom" && (
            <>
              <Form.Control size="sm" type="date" value={f.from} onChange={(e) => setFilter({ from: e.target.value })} aria-label="From" />
              <Form.Control size="sm" type="date" value={f.to} onChange={(e) => setFilter({ to: e.target.value })} aria-label="To" />
            </>
          )}
          {tab === "review" && (
            <>
              {o?.departments?.length > 1 && (
                <Form.Select size="sm" value={f.department} onChange={(e) => setFilter({ department: e.target.value })} aria-label="Department">
                  <option value="">All departments</option>{o.departments.map((d) => <option key={d} value={d}>{DEPT_NAME[d] || d}</option>)}
                </Form.Select>
              )}
              <Form.Select size="sm" value={f.owner} onChange={(e) => setFilter({ owner: e.target.value })} aria-label="Owner">
                <option value="">Every owner</option>{(o?.owners || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Form.Select>
              <Form.Select size="sm" value={f.source} onChange={(e) => setFilter({ source: e.target.value })} aria-label="Source">
                <option value="">Every source</option>{(o?.sources || []).map((x) => <option key={x} value={x}>{x}</option>)}
              </Form.Select>
              <Form.Select size="sm" value={f.sub_source} onChange={(e) => setFilter({ sub_source: e.target.value })} aria-label="Sub-source">
                <option value="">Every sub-source</option>{(o?.sub_sources || []).map((x) => <option key={x} value={x}>{x}</option>)}
              </Form.Select>
              <Form.Select size="sm" value={f.type} onChange={(e) => setFilter({ type: e.target.value })} aria-label="Type">
                <option value="">Every type</option>{(o?.types || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Form.Select>
              <Form.Select size="sm" value={f.sort} onChange={(e) => setFilter({ sort: e.target.value })} aria-label="Sort">
                <option value="newest">Newest found</option><option value="oldest">Oldest waiting</option>
              </Form.Select>
            </>
          )}
          {(f.customer || f.lead) && (
            <span className="dup_chip text-nowrap align-self-center">{f.lead ? "This lead's duplicates" : "This customer's duplicates"}
              <button type="button" className="btn btn-link btn-sm p-0 ms-1 align-baseline" aria-label="Show all duplicates"
                onClick={() => setFilter({ customer: "", lead: "" })}><i className="fa-solid fa-xmark" /></button></span>
          )}
          {filtered && <Button size="sm" variant="link" onClick={() => go({ f: EMPTY })}>Clear filters</Button>}
        </div>

        {!data ? <Spinner size="sm" animation="border" /> : (
          <>
            <Pager data={data} page={page} go={go} top />
            {tab === "review" && (data.rows.length ? data.rows.map((g) => (
              <DupGroup key={g.key} g={g} busy={busy} open={Boolean(opened[g.key])} onToggle={() => setOpened((o) => ({ ...o, [g.key]: !o[g.key] }))}
                onMerge={() => (g.kind === "lead" ? openPreview(g) : setCustomerMerge({ customers: g.customers.filter((c) => g.pairs[0]?.customer_ids.includes(c._id)), keep: g.pairs[0]?.customer_ids[0] }))}
                onNot={() => notDuplicate(g)} />
            )) : <div className="text-center text-muted py-4">No duplicates to review.</div>)}

            {tab === "merged" && (
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0">
                  <thead><tr><th>When</th><th>What</th><th>Kept</th><th>Merged into it</th><th>Merged by</th><th /></tr></thead>
                  <tbody>
                    {!data.rows.length && <tr><td colSpan={6} className="text-center text-muted py-4">No merges.</td></tr>}
                    {data.rows.map((r) => (
                      <tr key={r._id} className={r.undone_at ? "text-muted" : ""}>
                        <td className="small text-nowrap">{when(r.at)}</td>
                        <td className="small">{r.kind === "lead" ? "Lead" : "Customer profile"}</td>
                        <td className="small"><Link href={r.kind === "lead" ? leadHref(r.keep_id) : `/dealer/customers/${r.keep_id}`}>{r.keep_name || "—"}</Link></td>
                        <td className="small">{r.drop_name || "—"}{r.undone_at && <div>Unmerged{r.undone_by_name ? ` by ${r.undone_by_name}` : ""} {day(r.undone_at)}</div>}</td>
                        <td className="small">{r.by_name || "—"}</td>
                        <td className="text-end">{r.can_unmerge && <Button size="sm" variant="outline-secondary" disabled={Boolean(busy)} onClick={() => unmerge(r)}>Unmerge</Button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {tab === "not" && (
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0">
                  <thead><tr><th>When</th><th>What</th><th>Not the same</th><th>Marked by</th><th /></tr></thead>
                  <tbody>
                    {!data.rows.length && <tr><td colSpan={5} className="text-center text-muted py-4">Nothing marked.</td></tr>}
                    {data.rows.map((r) => (
                      <tr key={r._id}>
                        <td className="small text-nowrap">{when(r.at)}</td>
                        <td className="small">{r.kind === "lead" ? "Leads" : "Customer profiles"}</td>
                        <td className="small">{r.items.map((i, n) => (
                          <span key={i._id}>{n > 0 && " · "}<Link href={r.kind === "lead" ? leadHref(i._id) : `/dealer/customers/${i._id}`}>{i.name || "—"}</Link></span>
                        ))}</td>
                        <td className="small">{r.by_name || "—"}</td>
                        <td className="text-end"><Button size="sm" variant="outline-secondary" disabled={Boolean(busy)} onClick={() => flagAgain(r)}>Flag again</Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <Pager data={data} page={page} go={go} />
          </>
        )}
      </div>

      <Modal show={Boolean(preview)} onHide={() => setPreview(null)} centered>
        <Modal.Header closeButton><Modal.Title as="h5">Merge these leads?</Modal.Title></Modal.Header>
        {preview && (
          <Modal.Body>
            <p className="mb-2">
              Keeps the lead from <b>{preview.keep?.source || "unknown source"}</b>{preview.keep?.vehicle ? <> for <b>{preview.keep.vehicle}</b></> : null}
              {" "}({preview.keep?.owner || "no owner"}, came in {day(preview.keep?.created_at)}).
            </p>
            <p className="mb-2">
              Moves {preview.counts.messages} message{preview.counts.messages === 1 ? "" : "s"}, {preview.counts.notes} note{preview.counts.notes === 1 ? "" : "s"},
              {" "}{preview.counts.appointments} appointment{preview.counts.appointments === 1 ? "" : "s"}, {preview.counts.trade_ins} trade-in{preview.counts.trade_ins === 1 ? "" : "s"}
              {" "}and {preview.counts.reminders} open task{preview.counts.reminders === 1 ? "" : "s"} into it from {preview.drops.length === 1 ? "the other lead" : `${preview.drops.length} other leads`}.
            </p>
            <p className="mb-0 small text-muted">The AI continues on the kept lead. The other lead leaves the Lead List. You can unmerge it from the Merged tab.</p>
          </Modal.Body>
        )}
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setPreview(null)}>Cancel</Button>
          <Button variant="custom" disabled={busy === "merge"} onClick={confirmMerge}>{busy === "merge" ? <Spinner size="sm" animation="border" /> : "Confirm merge"}</Button>
        </Modal.Footer>
      </Modal>

      <MergeReview customers={customerMerge?.customers} keep={customerMerge?.keep} dealerId={dealerId} onHide={() => setCustomerMerge(null)}
        onDone={() => { setCustomerMerge(null); notify("Customers merged."); load(); }} />
    </div>
  );
}

export default function Page() {
  return <Suspense fallback={null}><DuplicatesPage /></Suspense>;
}
