"use client";
import { useState, useEffect } from "react";
import { Form, Button, Row, Col, Alert, Spinner } from "react-bootstrap";
import { useUser } from "../../context/UserContext";
import LeadSourcePicker from "./LeadSourcePicker";
import MatchBox from "./MatchBox";
import InventoryPicker from "../../components/InventoryPicker";
import { US_STATE_CODES, zipOk } from "@lib/usStates";
import { AddressStreetInput, ZipInput } from "../../../components/AddressInput";

export default function LeadForm({ setEditLead, editLead }) {
    const { user, dealerParent } = useUser();
    const isEditMode = !!editLead?.id || !!editLead?._id;
    
    const [formData, setFormData] = useState({
        name: "",
        email: "",
        phone: "",
        work_phone: "",
        street: "",
        city: "",
        state: "",
        zip: "",
        followup_preference: "email",
        contact_type: "",
        lead_source: "",
        vehicle_make: "",
        vehicle_model: "",
        vehicle_year: "",
        vin: "",
        comments: "",
        dealer_id: "",
        ...editLead
    });

    const [errors, setErrors] = useState({});
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [match, setMatch] = useState(null);
    const [choice, setChoice] = useState(() => (!isEditMode && editLead?.customer_id ? String(editLead.customer_id) : ""));
    const [checkedKey, setCheckedKey] = useState("");
    const [saved, setSaved] = useState(null);
    const [suppressAi, setSuppressAi] = useState(false);
    const [zipNote, setZipNote] = useState("");
    const fixedCustomer = !isEditMode && Boolean(editLead?.customer_id);

    const contactKey = (data) => {
        const d = String(data.phone || "").replace(/\D/g, "");
        const e = String(data.email || "").trim().toLowerCase();
        return `${d.length >= 10 ? d.slice(-10) : ""}|${/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : ""}`;
    };

    const checkContacts = async () => {
        if (isEditMode || fixedCustomer || !dealerParent?.id) return;
        const key = contactKey(formData);
        if (key === "|" || key === checkedKey) return;
        setCheckedKey(key);
        const [phone, email] = key.split("|");
        try {
            const res = await fetch(`/api/leads/match?dealer_id=${dealerParent.id}&phone=${encodeURIComponent(phone)}&email=${encodeURIComponent(email)}`, {
                headers: { Authorization: `Bearer ${localStorage.getItem("dealertoken")}` },
            });
            if (!res.ok) return;
            const body = await res.json();
            setMatch(body.matches?.length ? body : null);
            setChoice("");
        } catch {
            setMatch(null);
        }
    };

    const isFieldEditable = (fieldName, fieldValue) => {
        if (!isEditMode) return true;
        if (fieldName === 'name') return true;
        return !fieldValue || fieldValue.toString().trim() === '';
    };

    useEffect(() => {
        if (dealerParent?.id) {
            setFormData(prev => ({
                ...prev,
                dealer_id: dealerParent.id
            }));
            setIsLoading(false);
        }
    }, [dealerParent]);

    const validateField = (name, value) => {
        const stringValue = value ? value.toString().trim() : "";
        
        switch (name) {
            case "name":
                if (stringValue && !/^[a-zA-Z\s]+$/.test(stringValue)) 
                    return "Only letters and spaces allowed";
                return "";
            case "email":
                if (stringValue && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(stringValue)) 
                    return "Invalid email format";
                return "";
            case "phone":
                if (stringValue && !/^\d+$/.test(stringValue.replace(/\D/g, ''))) 
                    return "Invalid phone format";
                return "";
            case "vehicle_year":
                if (stringValue && !/^\d{4}$/.test(stringValue)) 
                    return "Year must be 4 digits";
                return "";
            case "vin":
                if (stringValue && !/^[A-HJ-NPR-Z0-9]{17}$/i.test(stringValue))
                    return "Invalid VIN format";
                return "";
            default:
                return "";
        }
    };

    const pickCar = (car) => {
        const next = { vehicle_make: car.make, vehicle_model: car.model, vehicle_year: car.year, vin: car.vin };
        setFormData((prev) => {
            const out = { ...prev };
            for (const [k, v] of Object.entries(next)) if (v && isFieldEditable(k, prev[k])) out[k] = String(v);
            return out;
        });
        setErrors((prev) => ({ ...prev, vehicle_year: undefined, vin: undefined }));
    };

    const handleChange = (e) => {
        const { name, value } = e.target;
        setFormData(prev => ({ ...prev, [name]: value }));
        
        if (errors[name]) {
            setErrors(prev => ({ ...prev, [name]: "" }));
        }
    };

    const validateForm = () => {
        const newErrors = {
            name: validateField("name", formData.name),
            email: validateField("email", formData.email),
            phone: validateField("phone", formData.phone),
            work_phone: formData.work_phone?.trim() && formData.work_phone.replace(/\D/g, "").length < 10 ? "Work phone must have at least 10 digits" : "",
            vehicle_year: validateField("vehicle_year", formData.vehicle_year),
            vin: validateField("vin", formData.vin),
            contact_type: !isEditMode && !formData.contact_type ? "Choose how the lead came in" : ""
        };

        if (formData.phone?.trim()) {
            const digitsOnly = formData.phone.replace(/\D/g, '');
            if (digitsOnly.length < 10) {
                newErrors.phone = "Phone number must have at least 10 digits";
            }
        }

        setErrors(newErrors);
        return !Object.values(newErrors).some(error => error);
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!validateForm()) return;
        
        setIsSubmitting(true);
        try {
            const leadId = editLead?._id || editLead?.id;
            const url = leadId ? `/api/leads/${leadId}` : "/api/leads";
            const response = await fetch(url, {
                method: leadId ? "PUT" : "POST",
                headers: { "Content-Type": "application/json" ,'Authorization': `Bearer ${localStorage.getItem('dealertoken')}`},
                body: JSON.stringify({
                    ...formData,
                    dealer_id: dealerParent.id,
                    ...(leadId && editLead?.updatedAt ? { if_updated_at: editLead.updatedAt } : {}),
                    ...(!leadId && choice ? { customer_choice: choice } : {}),
                    ...(!leadId && suppressAi ? { suppress_ai: true } : {}),
                })
            });

            if (response.status === 409 && !leadId) {
                const body = await response.json().catch(() => ({}));
                if (body.error === "possible_match") {
                    setMatch(body);
                    setChoice("");
                    setCheckedKey(contactKey(formData));
                    return;
                }
            }
            if (!response.ok) {
                const text = await response.text();
                let message = text;
                try { message = JSON.parse(text).error || text; } catch {  }
                throw new Error(message);
            }
            if (!leadId && !fixedCustomer) {
                const picked = match?.matches?.find((m) => m._id === choice);
                setSaved(picked ? `Lead added to ${picked.name || "the existing customer"}.` : "Lead added. A new customer profile was created.");
                return;
            }
            setEditLead(null);
        } catch (err) {
            setErrors(prev => ({ ...prev, form: err.message || "Submission failed" }));
        } finally {
            setIsSubmitting(false);
        }
    };

    const resetForm = () => {
        setZipNote("");
        setFormData((prev) => ({ ...prev, name: "", email: "", phone: "", work_phone: "", street: "", city: "", state: "", zip: "", contact_type: "", lead_source: "", vehicle_make: "", vehicle_model: "", vehicle_year: "", vin: "", comments: "" }));
        setMatch(null);
        setChoice("");
        setCheckedKey("");
        setSaved(null);
    };

    if (saved) {
        return (
            <div className="w_card text-center py-4">
                <i className="fa-solid fa-circle-check text-success fs-2 mb-2" />
                <h5 className="mb-3">{saved}</h5>
                <Button variant="custom" className="me-2" onClick={() => setEditLead(null)}>Go to Lead List</Button>
                <Button variant="outline-custom" onClick={resetForm}>Add another lead</Button>
            </div>
        );
    }

    if (isLoading) {
        return (
            <div className="w_card">
                <div className="text-center py-4">
                    <Spinner animation="border" role="status">
                        <span className="visually-hidden">Loading dealer information...</span>
                    </Spinner>
                    <p className="mt-2">Loading dealer information...</p>
                </div>
            </div>
        );
    }

    return (
        <div className="w_card">
            <h3 className="w_card_title">{editLead?.id ? "Edit Lead" : "Add New Lead"}</h3>
            
            {errors.form && (
                <Alert variant="danger" dismissible onClose={() => setErrors(prev => ({ ...prev, form: "" }))}>
                    {errors.form}
                </Alert>
            )}

            <Form onSubmit={handleSubmit}>
                <Row>
                    <Form.Group as={Col} lg={4} md={6} className="mb-3">
                        <Form.Label>Name</Form.Label>
                        <Form.Control
                            name="name"
                            value={formData.name || ""}
                            onChange={handleChange}
                            isInvalid={!!errors.name}
                            placeholder="John Doe"
                        />
                        <Form.Control.Feedback type="invalid">
                            {errors.name}
                        </Form.Control.Feedback>
                    </Form.Group>

                    <Form.Group as={Col} lg={4} md={6} className="mb-3">
                        <Form.Label>Mobile Phone</Form.Label>
                        <Form.Control
                            type="tel"
                            name="phone"
                            value={formData.phone || ""}
                            onChange={handleChange}
                            onBlur={checkContacts}
                            isInvalid={!!errors.phone}
                            placeholder="1234567890"
                            maxLength="10"
                            disabled={!isFieldEditable('phone', formData.phone)}
                            readOnly={!isFieldEditable('phone', formData.phone)}
                        />
                        <Form.Control.Feedback type="invalid">
                            {errors.phone}
                        </Form.Control.Feedback>
                    </Form.Group>

                    {!isEditMode && (
                        <Form.Group as={Col} lg={4} md={6} className="mb-3">
                            <Form.Label>Work Phone</Form.Label>
                            <Form.Control type="tel" name="work_phone" value={formData.work_phone || ""} onChange={handleChange}
                                isInvalid={!!errors.work_phone} placeholder="1234567890" maxLength="14" />
                            <Form.Control.Feedback type="invalid">{errors.work_phone}</Form.Control.Feedback>
                        </Form.Group>
                    )}

                    <Form.Group as={Col} lg={4} md={6} className="mb-3">
                        <Form.Label>Email</Form.Label>
                        <Form.Control
                            type="email"
                            name="email"
                            value={formData.email || ""}
                            onChange={handleChange}
                            onBlur={checkContacts}
                            isInvalid={!!errors.email}
                            placeholder="john@example.com"
                            disabled={!isFieldEditable('email', formData.email)}
                            readOnly={!isFieldEditable('email', formData.email)}
                        />
                        <Form.Control.Feedback type="invalid">
                            {errors.email}
                        </Form.Control.Feedback>
                    </Form.Group>

                    {!isEditMode && (
                        <>
                            <Form.Group as={Col} lg={4} md={6} className="mb-3">
                                <Form.Label>Street Address</Form.Label>
                                <AddressStreetInput name="street" value={formData.street || ""} onChange={handleChange} maxLength={120} placeholder="123 Main St"
                                    onPick={(a) => { setZipNote(""); setFormData((prev) => ({ ...prev, street: a.line1, city: a.city || prev.city, state: a.state || prev.state, zip: a.zip || prev.zip })); }} />
                            </Form.Group>
                            <Form.Group as={Col} lg={4} md={6} className="mb-3">
                                <Form.Label>City</Form.Label>
                                <Form.Control name="city" value={formData.city || ""} onChange={handleChange} maxLength={60} />
                            </Form.Group>
                            <Form.Group as={Col} lg={2} md={3} xs={6} className="mb-3">
                                <Form.Label>State</Form.Label>
                                <Form.Select name="state" value={formData.state || ""} onChange={handleChange}>
                                    <option value="">Choose...</option>
                                    {US_STATE_CODES.map((c) => <option key={c} value={c}>{c}</option>)}
                                </Form.Select>
                            </Form.Group>
                            <Form.Group as={Col} lg={2} md={3} xs={6} className="mb-3">
                                <Form.Label>ZIP</Form.Label>
                                <ZipInput name="zip" value={formData.zip || ""} onChange={handleChange} maxLength={10}
                                    current={{ city: formData.city, state: formData.state }}
                                    onFill={({ city, state }) => setFormData((prev) => ({ ...prev, ...(city ? { city } : {}), ...(state ? { state } : {}) }))}
                                    onBlur={() => setZipNote(zipOk(formData.zip) ? "" : "The ZIP looks wrong (5 digits or ZIP+4)")} />
                                {zipNote && <Form.Text className="text-warning">{zipNote}</Form.Text>}
                            </Form.Group>
                        </>
                    )}

                    <Form.Group as={Col} lg={4} md={6} className="mb-3">
                        <Form.Label>Follow-up Preference</Form.Label>
                        <Form.Select
                            name="followup_preference"
                            value={formData.followup_preference}
                            onChange={handleChange}
                            disabled={!isFieldEditable('followup_preference', formData.followup_preference)}
                        >
                            <option value="email">Email</option>
                            <option value="sms">Sms</option>
                        </Form.Select>
                    </Form.Group>

                    <Form.Group as={Col} lg={4} md={6} className="mb-3">
                        <Form.Label>Lead Type</Form.Label>
                        <Form.Select
                            name="contact_type"
                            value={formData.contact_type || ""}
                            onChange={handleChange}
                            isInvalid={!!errors.contact_type}
                        >
                            <option value="">Choose...</option>
                            <option value="phone">Phone-up</option>
                            <option value="walk_in">Walk-in</option>
                            <option value="internet">Internet</option>
                        </Form.Select>
                        <Form.Control.Feedback type="invalid">{errors.contact_type}</Form.Control.Feedback>
                    </Form.Group>

                    <Form.Group as={Col} lg={4} md={6} className="mb-3">
                        <Form.Label>Lead Source</Form.Label>
                        <LeadSourcePicker dealerId={dealerParent?.id} value={formData.lead_source || ""}
                            disabled={!isFieldEditable('lead_source', editLead?.lead_source)}
                            onChange={(v) => setFormData((prev) => ({ ...prev, lead_source: v }))} />
                    </Form.Group>

                    {['vehicle_make', 'vehicle_model', 'vehicle_year', 'vin'].some((k) => isFieldEditable(k, formData[k])) && (
                        <Form.Group as={Col} lg={12} className="mb-3">
                            <Form.Label>Find the vehicle in stock</Form.Label>
                            <InventoryPicker dealerId={dealerParent?.id} typingIn onTypeIn={() => {}} onPick={pickCar} />
                            <Form.Text muted>Pick a car to fill make, model, year and VIN below, or type them in yourself.</Form.Text>
                        </Form.Group>
                    )}

                    <Form.Group as={Col} lg={4} md={6} className="mb-3">
                        <Form.Label>Vehicle Make</Form.Label>
                        <Form.Control
                            name="vehicle_make"
                            value={formData.vehicle_make || ""}
                            onChange={handleChange}
                            placeholder="Toyota"
                            disabled={!isFieldEditable('vehicle_make', formData.vehicle_make)}
                            readOnly={!isFieldEditable('vehicle_make', formData.vehicle_make)}
                        />
                    </Form.Group>

                    <Form.Group as={Col} lg={4} md={6} className="mb-3">
                        <Form.Label>Vehicle Model</Form.Label>
                        <Form.Control
                            name="vehicle_model"
                            value={formData.vehicle_model || ""}
                            onChange={handleChange}
                            placeholder="Camry"
                            disabled={!isFieldEditable('vehicle_model', formData.vehicle_model)}
                            readOnly={!isFieldEditable('vehicle_model', formData.vehicle_model)}
                        />
                    </Form.Group>

                    <Form.Group as={Col} lg={4} md={6} className="mb-3">
                        <Form.Label>Vehicle Year</Form.Label>
                        <Form.Control
                            name="vehicle_year"
                            value={formData.vehicle_year || ""}
                            onChange={handleChange}
                            isInvalid={!!errors.vehicle_year}
                            placeholder="2023"
                            maxLength="4"
                            disabled={!isFieldEditable('vehicle_year', formData.vehicle_year)}
                            readOnly={!isFieldEditable('vehicle_year', formData.vehicle_year)}
                        />
                        <Form.Control.Feedback type="invalid">
                            {errors.vehicle_year}
                        </Form.Control.Feedback>
                    </Form.Group>

                    <Form.Group as={Col} lg={4} md={6} className="mb-3">
                        <Form.Label>VIN</Form.Label>
                        <Form.Control
                            name="vin"
                            value={formData.vin || ""}
                            onChange={handleChange}
                            isInvalid={!!errors.vin}
                            placeholder="1HGBH41JXMN109186"
                            maxLength="17"
                            disabled={!isFieldEditable('vin', formData.vin)}
                            readOnly={!isFieldEditable('vin', formData.vin)}
                        />
                        <Form.Control.Feedback type="invalid">
                            {errors.vin}
                        </Form.Control.Feedback>
                    </Form.Group>

                    <Form.Group as={Col} lg={12} className="mb-3">
                        <Form.Label>Comments</Form.Label>
                        <Form.Control
                            as="textarea"
                            rows={3}
                            name="comments"
                            value={formData.comments || ""}
                            onChange={handleChange}
                            placeholder="Additional notes..."
                            disabled={!isFieldEditable('comments', formData.comments)}
                            readOnly={!isFieldEditable('comments', formData.comments)}
                        />
                    </Form.Group>

                    {match && !isEditMode && (
                        <Col lg={12}>
                            <MatchBox match={match} choice={choice} onChoose={setChoice} />
                        </Col>
                    )}

                    <Col lg={12} className="text-center mt-0 mt-md-3">
                        {!isEditMode && (
                            <Form.Check type="switch" id="suppress-ai-today" className="d-inline-flex align-items-center gap-2 me-3 align-middle"
                                label="Suppress AI for today" checked={suppressAi} onChange={(e) => setSuppressAi(e.target.checked)}
                                title="No AI text or email today; the AI starts at the dealership's opening time tomorrow. It still answers if the customer writes in." />
                        )}
                        <Button 
                            variant="custom" 
                            type="submit" 
                            disabled={isSubmitting || (Boolean(match) && !choice && !isEditMode)}
                            className="me-2"
                        >
                            {isSubmitting ? "Saving..." : "Save Lead"}
                        </Button>
                        <Button 
                            variant="secondary" 
                            onClick={() => setEditLead(null)}
                            disabled={isSubmitting}
                        >
                            Cancel
                        </Button>
                    </Col>
                </Row>
            </Form>
        </div>
    );
}