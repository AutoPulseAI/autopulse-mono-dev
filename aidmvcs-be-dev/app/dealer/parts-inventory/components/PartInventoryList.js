"use client";
// Parts Inventory: the dealer's parts as their DMS sends them (DealerTrack "PTINV" file through DealerVault, imported by
// app/worker/dealervault/partsInventoryWorker.js; once a day). 29 Nov 2026 (Service workspace mockup): a table with the
// file's own columns and the CRM list's filter row - search (part #, description, BIN#), stocking status, stock.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Col, Form, Pagination, Row, Table } from "react-bootstrap";
import { useUser } from "../../context/UserContext";
import "../../service-desk/serviceDesk.css";

const defaultPagination = {
  currentPage: 1, totalPages: 1, totalItems: 0, itemsPerPage: 25, hasNextPage: false, hasPreviousPage: false,
};
const EMPTY = { q: "", stocking_status: "", stock: "" };
const money = (v) => (v == null || v === "" ? "" : `$${v}`);

export default function PartInventoryList() {
  const { user, dealerParent, loadingParent } = useUser();
  const activeEntity = dealerParent || (user?.parent_id ? null : user);
  const router = useRouter();
  const [parts, setParts] = useState([]);
  const [pagination, setPagination] = useState(defaultPagination);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [filters, setFilters] = useState(EMPTY);
  const [search, setSearch] = useState("");
  const [statuses, setStatuses] = useState([]);
  const debounce = useRef(null);
  const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("dealertoken")}` });

  useEffect(() => {
    if (loadingParent || !activeEntity?.id) return;
    fetch(`/api/part-inventory?dealer_id=${activeEntity.id}&options=1`, { headers: auth() })
      .then((r) => (r.ok ? r.json() : null)).then((d) => setStatuses(d?.stocking_statuses || [])).catch(() => {});
  }, [activeEntity?.id, loadingParent]);

  const fetchParts = useCallback(async (page = 1) => {
    if (loadingParent || !activeEntity?.id) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ dealer_id: activeEntity.id, page: String(page), limit: String(pagination.itemsPerPage) });
      Object.entries(filters).forEach(([k, v]) => { if (v) params.set(k, v); });
      const response = await fetch(`/api/part-inventory?${params.toString()}`, { headers: auth() });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Failed to load parts inventory");
      setParts(data.data || []);
      setPagination(data.pagination || { ...defaultPagination, currentPage: page });
    } catch (fetchError) {
      setError(fetchError.message || "Failed to load parts inventory");
    } finally {
      setLoading(false);
    }
  }, [activeEntity?.id, loadingParent, pagination.itemsPerPage, filters]);

  useEffect(() => { fetchParts(1); }, [fetchParts]);
  const onSearch = (v) => {
    setSearch(v);
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => setFilters((f) => ({ ...f, q: v.trim() })), 400);
  };
  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const filtered = Object.values(filters).some(Boolean);
  const handlePageChange = (page) => { if (page >= 1 && page <= pagination.totalPages) fetchParts(page); };

  return (
    <div className="w_card">
      {error && <Alert variant="danger" dismissible onClose={() => setError(null)}>{error}</Alert>}
      <Row className="search_filters gx-1 gy-1 mb-3">
        <Col lg={4} md={6} sm={12}>
          <Form.Control size="sm" placeholder="Search part #, description or BIN#" value={search}
            onChange={(e) => onSearch(e.target.value)} aria-label="Search parts" />
        </Col>
        <Col lg={3} md={6} sm={12}>
          <Form.Select size="sm" value={filters.stocking_status} onChange={set("stocking_status")} aria-label="Stocking status">
            <option value="">All Stocking Statuses</option>
            {statuses.map((s) => <option key={s} value={s}>{s}</option>)}
          </Form.Select>
        </Col>
        <Col lg={3} md={6} sm={12}>
          <Form.Select size="sm" value={filters.stock} onChange={set("stock")} aria-label="Stock">
            <option value="">All Parts</option><option value="in">In stock</option><option value="out">Out of stock</option>
            <option value="on_order">On order</option>
          </Form.Select>
        </Col>
        <Col xs="auto" className="d-flex align-items-center">
          <Button size="sm" variant="link" className="p-0 fw-semibold" disabled={!filtered}
            onClick={() => { setSearch(""); setFilters(EMPTY); }}>Clear Filters</Button>
        </Col>
      </Row>

      <div className="small text-muted mb-2">{pagination.totalItems.toLocaleString()} {pagination.totalItems === 1 ? "part" : "parts"}
        {" "}· from the dealer&apos;s DMS parts file (DealerVault, once a day)</div>
      <div className="sd_list_wrap">
        <Table size="sm" hover responsive className="sd_table mb-0">
          <thead><tr><th>Part #</th><th>Description</th><th>Make</th><th>BIN#</th><th className="text-end">On hand</th>
            <th className="text-end">On order</th><th className="text-end">Cost</th><th className="text-end">Price</th>
            <th>Stocking status</th><th>Last sale</th></tr></thead>
          <tbody>
            {loading && !parts.length ? <tr><td colSpan={10} className="sd_empty">Loading parts inventory...</td></tr>
              : !parts.length ? <tr><td colSpan={10} className="sd_empty">{filtered ? "No parts match these filters." : "No parts from the DMS yet."}</td></tr>
                : parts.map((p) => (
                  <tr key={p._id} role="button" onClick={() => router.push(`/dealer/parts-inventory/${p._id}`)}>
                    <td className="fw-semibold text-nowrap">{p.part_number}</td><td>{p["Part Description"] || ""}</td><td>{p.Make || ""}</td>
                    <td>{p["BIN#"] || ""}</td><td className="text-end">{p["Quantity On Hand"] || "0"}</td>
                    <td className="text-end">{p["Quantity On Order"] || "0"}</td><td className="text-end">{money(p["Part Cost"])}</td>
                    <td className="text-end">{money(p["Part Price"])}</td><td>{p["Stocking Status"] || ""}</td>
                    <td className="text-nowrap">{p["Last Sale Date"] || ""}</td>
                  </tr>
                ))}
          </tbody>
        </Table>
      </div>

      {pagination.totalPages > 1 && (
        <div className="d-md-flex justify-content-center mt-3">
          <Pagination className="mb-md-0 justify-content-center flex-wrap">
            <Pagination.Prev onClick={() => handlePageChange(pagination.currentPage - 1)} disabled={pagination.currentPage === 1 || loading} />
            <Pagination.Item active>{pagination.currentPage} / {pagination.totalPages}</Pagination.Item>
            <Pagination.Next onClick={() => handlePageChange(pagination.currentPage + 1)} disabled={pagination.currentPage === pagination.totalPages || loading} />
          </Pagination>
        </div>
      )}
    </div>
  );
}
