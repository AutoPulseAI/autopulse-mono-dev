"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Form, ListGroup, Modal, Pagination, Row, Col } from "react-bootstrap";
import { useUser } from "../../context/UserContext";
import CustomerForm from "./CustomerForm";
import { lastFirst } from "../../../lib/personName";
import DateRangePickerComponent from "../../components/DateRangePicker";
import AppIcon, { Avatar, IconLabel } from "../../components/AppIcon";
import { rememberCustomerList } from "../[id]/components/CustomerSideList";

const defaultPagination = {
  currentPage: 1,
  totalPages: 1,
  totalItems: 0,
  itemsPerPage: 10,
  hasNextPage: false,
  hasPreviousPage: false,
};

function primaryValue(items) {
  return items?.find((item) => item.is_primary)?.value || items?.[0]?.value || "";
}

export default function CustomerList({ department = "" } = {}) {
  const { user, dealerParent, loadingParent } = useUser();
  const activeEntity = dealerParent || (user?.parent_id ? null : user);
  const router = useRouter();
  const [customers, setCustomers] = useState([]);
  const [pagination, setPagination] = useState(defaultPagination);
  const [filters, setFilters] = useState({
    name: "",
    last_name: "",
    email: "",
    phone: "",
    source: "",
    dateRange: { startDate: null, endDate: null },
  });
  const [inputValues, setInputValues] = useState({ name: "", last_name: "", email: "", phone: "" });
  const dealerTimezone = activeEntity?.dealer_account_information?.time_zone || "America/New_York";
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [pageInputValue, setPageInputValue] = useState("1");
  // Same editLead convention as LeadList.js: {} opens the form in create mode.
  const [editCustomer, setEditCustomer] = useState(null);

  const fetchCustomers = useCallback(async (page = 1) => {
    if (loadingParent || !activeEntity?.id) return;

    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        dealer_id: activeEntity.id,
        page: String(page),
        limit: String(pagination.itemsPerPage),
      });
      if (department) params.set("department", department); // Sales / Service customers (29 Nov 2026)
      Object.entries(filters).forEach(([key, value]) => {
        if (key === "dateRange") return; // handled separately below
        if (value) params.set(key, value);
      });
      if (filters.dateRange.startDate && filters.dateRange.endDate) {
        params.set("startDate", filters.dateRange.startDate.toISOString());
        params.set("endDate", filters.dateRange.endDate.toISOString());
      }

      const response = await fetch(`/api/customers?${params.toString()}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("dealertoken")}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Failed to load customers");

      setCustomers(data.data || []);
      setPagination(data.pagination || { ...defaultPagination, currentPage: page });
      setPageInputValue(String(data.pagination?.currentPage || page));
    } catch (fetchError) {
      setError(fetchError.message || "Failed to load customers");
    } finally {
      setLoading(false);
    }
  }, [activeEntity?.id, filters, loadingParent, pagination.itemsPerPage, department]);

  useEffect(() => {
    fetchCustomers(1);
  }, [fetchCustomers]);

  // Auto-filter as the user types, instead of requiring the Search button click.
  // Skips the initial mount so it doesn't re-fetch with the same (empty) filters
  // fetchCustomers(1) above already just requested.
  const isFirstInputRender = useRef(true);
  const searchDebounceRef = useRef(null);
  useEffect(() => {
    if (isFirstInputRender.current) {
      isFirstInputRender.current = false;
      return;
    }
    searchDebounceRef.current = setTimeout(() => {
      setFilters((prev) => ({ ...prev, ...inputValues }));
    }, 400);
    return () => clearTimeout(searchDebounceRef.current);
  }, [inputValues]);

  // The 360 profile shows this same list on its left (search, source, dates, page) - CustomerSideList.js.
  const openCustomer = (customerId) => {
    const query = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => { if (key !== "dateRange" && value) query.set(key, value); });
    if (filters.dateRange.startDate && filters.dateRange.endDate) {
      query.set("startDate", filters.dateRange.startDate.toISOString());
      query.set("endDate", filters.dateRange.endDate.toISOString());
    }
    const at = ((pagination.currentPage || 1) - 1) * pagination.itemsPerPage
      + Math.max(0, customers.findIndex((c) => c._id === customerId));
    const listedPage = Math.floor(at / 15) + 1; // the side list shows 15 a page
    rememberCustomerList(query.toString(), listedPage);
    router.push(`/dealer/customers/${customerId}`);
  };

  const handleSearch = () => {
    clearTimeout(searchDebounceRef.current);
    setFilters((prev) => ({ ...prev, ...inputValues }));
  };

  // Source and date range apply immediately (no debounce) - each already
  // only fires on a deliberate selection, not per-keystroke.
  const handleSourceChange = (event) => {
    setFilters((prev) => ({ ...prev, source: event.target.value }));
  };

  const handleDateRangeChange = ({ startDate, endDate }) => {
    setFilters((prev) => ({ ...prev, dateRange: { startDate, endDate } }));
  };

  const clearFilters = () => {
    clearTimeout(searchDebounceRef.current);
    setInputValues({ name: "", last_name: "", email: "", phone: "" });
    setFilters({ name: "", last_name: "", email: "", phone: "", source: "", dateRange: { startDate: null, endDate: null } });
  };

  const handleCustomerPageChange = (page) => {
    if (page >= 1 && page <= pagination.totalPages) fetchCustomers(page);
  };

  const handleEditCustomerChange = (value) => {
    setEditCustomer(value);
    if (!value) fetchCustomers(pagination.currentPage); // picks up the newly created customer
  };

  const createCustomerPaginationItems = () => {
    const items = [];
    const { totalPages, currentPage } = pagination;

    const addPageItem = (page) => {
      items.push(
        <Pagination.Item key={page} active={page === currentPage} onClick={() => handleCustomerPageChange(page)}>
          {page}
        </Pagination.Item>
      );
    };

    const addEllipsis = (key) => {
      items.push(
        <Pagination.Item key={key} disabled className="disabled">
          &hellip;
        </Pagination.Item>
      );
    };

    // Always show first 2 pages
    addPageItem(1);
    if (totalPages >= 2) addPageItem(2);

    // Show ellipsis if currentPage is beyond page 4
    if (currentPage > 3) {
      addEllipsis("start-ellipsis");
    }

    // Show currentPage neighbors if not near start or end
    const start = Math.max(2, currentPage - 1);
    const end = Math.min(totalPages - 2, currentPage + 1);

    for (let i = start; i <= end; i++) {
      if (i > 2 && i < totalPages - 1) {
        addPageItem(i);
      }
    }

    // Show ellipsis if currentPage is before totalPages - 3
    if (currentPage < totalPages - 3) {
      addEllipsis("end-ellipsis");
    }

    // Always show last 2 pages
    if (totalPages > 3) addPageItem(totalPages - 1);
    if (totalPages > 2) addPageItem(totalPages);

    return items;
  };

  if (loadingParent || (loading && customers.length === 0)) {
    return <div className="w_card text-center py-4">Loading customers...</div>;
  }

  return (
    <>
    <div className="w_card">
      {error && <Alert variant="danger" dismissible onClose={() => setError(null)}>{error}</Alert>}

      <Row className="search_filters gx-1 gy-1 mb-3">
        <Col lg={3} md={4} sm={12}>
          <Form.Control size="sm" placeholder="Name" value={inputValues.name} onChange={(event) => setInputValues({ ...inputValues, name: event.target.value })} />
        </Col>
        <Col lg={3} md={4} sm={12}>
          {/* 19 Nov 2026: look a customer up by last name; the list is then in last-name order. */}
          <Form.Control size="sm" placeholder="Last name" value={inputValues.last_name} onChange={(event) => setInputValues({ ...inputValues, last_name: event.target.value })} />
        </Col>
        <Col lg={3} md={4} sm={12}>
          <Form.Control size="sm" placeholder="Email" value={inputValues.email} onChange={(event) => setInputValues({ ...inputValues, email: event.target.value })} />
        </Col>
        <Col lg={3} md={4} sm={12}>
          <Form.Control size="sm" placeholder="Phone" value={inputValues.phone} onChange={(event) => setInputValues({ ...inputValues, phone: event.target.value })} />
        </Col>
        <Col lg={3} md={12}>
          <div className="d-flex gap-1">
            <Button size="sm" variant="custom" onClick={handleSearch} className="flex-grow-1"><i className="fa-solid fa-magnifying-glass me-1" />Search</Button>
            <Button size="sm" variant="secondary" onClick={clearFilters} aria-label="Clear filters"><i className="fa-solid fa-xmark" /></Button>
          </div>
        </Col>
        <Col lg={3} md={4} sm={12}>
          <Form.Select size="sm" value={filters.source} onChange={handleSourceChange}>
            <option value="">All Sources</option>
            <option value="inbound">Inbound Lead</option>
            <option value="internet">Internet</option>
            <option value="phone">Phone</option>
            <option value="imports">Imports</option>
            <option value="dealervault">DealerVault</option>
            <option value="both">Inbound & DealerVault</option>
            <option value="manual">Manual</option>
            <option value="unknown">Unknown</option>
          </Form.Select>
        </Col>
        <Col lg={6} md={8} sm={12}>
          <DateRangePickerComponent
            onDateRangeChange={handleDateRangeChange}
            dateRange={filters.dateRange}
            timezone={dealerTimezone}
            className="w-100"
          />
        </Col>
      </Row>

      <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
        <div className="d-flex align-items-center">
          <h3 className="w_card_title mb-0">Customer List</h3>
          <small className="text-muted ms-2">({pagination.totalItems.toLocaleString()} {pagination.totalItems === 1 ? "customer" : "customers"})</small>
        </div>
        <Button variant="custom" size="sm" onClick={() => setEditCustomer({})}>
          <i className="fa-solid fa-plus me-1" />Add Customer
        </Button>
      </div>

      <div className="w_card_list">
        <ListGroup variant="flush">
          <ListGroup.Item className="w_card_list_head border-bottom-0">
            <Row className="align-items-center">
              <Col md={3}><IconLabel name="customer">Name</IconLabel></Col>
              <Col md={3}><IconLabel name="email">Primary Email</IconLabel></Col>
              <Col md={3}><IconLabel name="phone">Primary Phone</IconLabel></Col>
              <Col md={2}><IconLabel name="contactMethods">Contact Methods</IconLabel></Col>
              <Col md={1} className="text-end"><IconLabel name="lead">Leads</IconLabel></Col>
            </Row>
          </ListGroup.Item>

          {customers.length === 0 ? <div className="text-center py-4">No customers found.</div> : customers.map((customer) => {
            const email = primaryValue(customer.emails);
            const phone = primaryValue(customer.phones);

            return (
              <ListGroup.Item key={customer._id} className="w_card_list_box p-0">
                <button type="button" className="w-100 border-0 bg-transparent text-start px-3 py-3" onClick={() => openCustomer(customer._id)}>
                  <Row className="align-items-center">
                    <Col md={3} className="p_bold"><span className="ap_person"><i className="fa-solid fa-chevron-right" /><Avatar name={lastFirst(customer)} /><span>{lastFirst(customer) || "Unnamed customer"}</span></span></Col>
                    <Col md={3}><span className="ap_field"><AppIcon name="email" /><span className="text-truncate">{email || "No email"}</span></span></Col>
                    <Col md={3}><span className="ap_field"><AppIcon name="phone" /><span>{phone || "No phone"}</span></span></Col>
                    <Col md={2}><span className="ap_field"><AppIcon name="contactMethods" /><span>{(customer.emails?.length || 0) + (customer.phones?.length || 0)}</span></span></Col>
                    <Col md={1} className="text-end"><IconLabel name="lead">{customer.lead_count ?? 0}</IconLabel></Col>
                  </Row>
                </button>
              </ListGroup.Item>
            );
          })}
        </ListGroup>
      </div>

      {pagination.totalPages > 1 && (
        <div className="d-md-flex justify-content-center mt-3">
          <Pagination className="mb-md-0 justify-content-center flex-wrap">
            <Pagination.Prev
              onClick={() => handleCustomerPageChange(pagination.currentPage - 1)}
              disabled={pagination.currentPage === 1 || loading}
            />
            {createCustomerPaginationItems()}
            <Pagination.Next
              onClick={() => handleCustomerPageChange(pagination.currentPage + 1)}
              disabled={pagination.currentPage === pagination.totalPages || loading}
            />
          </Pagination>

          <div className="d-flex align-items-center justify-content-center gap-1 ms-md-3 mt-1">
            <span className="text-muted small">Go to page:</span>
            <input
              type="number"
              min="1"
              value={pageInputValue}
              onChange={(event) => setPageInputValue(event.target.value)}
              onKeyPress={(event) => {
                if (event.key === "Enter") {
                  const page = parseInt(event.target.value, 10);
                  if (page >= 1) handleCustomerPageChange(page);
                }
              }}
              className="form-control form-control-sm text-center"
              style={{ width: "50px" }}
              placeholder="Page"
            />
            <span className="text-muted small">of {pagination.totalPages}</span>
            <Button
              size="sm"
              variant="outline-custom"
              onClick={() => {
                const page = parseInt(pageInputValue, 10);
                if (page >= 1) handleCustomerPageChange(page);
              }}
              disabled={!pageInputValue || parseInt(pageInputValue, 10) < 1}
            >
              Go
            </Button>
          </div>
        </div>
      )}
    </div>

    <Modal show={!!editCustomer} onHide={() => handleEditCustomerChange(null)} centered size="lg">
      <Modal.Header closeButton>
        <Modal.Title>Add Customer</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {editCustomer && <CustomerForm editCustomer={editCustomer} setEditCustomer={handleEditCustomerChange} />}
      </Modal.Body>
    </Modal>
    </>
  );
}
