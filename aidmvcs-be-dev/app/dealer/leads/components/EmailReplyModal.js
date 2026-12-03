"use client";
import { useState, useEffect } from "react";
import { Modal, Button, Form, Alert, Row, Col, Card, Badge, Spinner } from "react-bootstrap";
import useFetch from "../../../hooks/useFetch";
import WriteWithAIModal from "../../components/WriteWithAIModal";
import VehicleCard from "./VehicleCard";
import { useUser } from "../../context/UserContext";
import { dealerLinksView, DEALER_LINKS } from "../../../lib/ai/dealerLinks";

// The window around the reply form: a pop-up, or (inline) a box right under the conversation, like a chat (Betsy,
// 25 Nov 2026: "why don't we just have a space where you can start typing right below the conversation?").
function ReplyShell({ inline, onClose, communicationType, children }) {
    if (inline) {
        return (
            <div className="w_card mt-2 conv_composer" data-testid="inline-composer">
                <div className="small fw-semibold mb-2">
                    <i className={`fa-regular ${communicationType === "sms" ? "fa-message-sms" : "fa-envelope"} me-1`} aria-hidden="true"></i>
                    Reply by {communicationType === "sms" ? "text" : "email"}
                </div>
                {children}
            </div>
        );
    }
    return (
        <Modal show={true} onHide={onClose} centered size={communicationType === "sms" ? "lg" : "xl"}>
            <Modal.Header closeButton>
                <Modal.Title>Reply via {communicationType.toUpperCase()}</Modal.Title>
            </Modal.Header>
            <Modal.Body className="bg_gray">{children}</Modal.Body>
        </Modal>
    );
}

export default function EmailReplyModal({
    inline = false,
    dealer_id,
    onClose,
    selectedConversation,
    communicationType = "email", // "email" or "sms",
    leadUserLanguage = "English",
    agentViewLanguage = null,
    showTranslationEnabled = false,
    onReplySuccess,
    conversationThread = [],
    lead = null
}) {
    const [content, setContent] = useState("");
    const [toolsOpen, setToolsOpen] = useState(false); // inline: templates, Write with AI, links and car fold away
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const [subject, setSubject] = useState("");
    const [showWriteWithAI, setShowWriteWithAI] = useState(false);
    const [translating, setTranslating] = useState(false);
    const [showVdpSearch, setShowVdpSearch] = useState(false);
    const [vehicles, setVehicles] = useState([]);
    const [vehicleSearch, setVehicleSearch] = useState("");
    const [selectedVehicle, setSelectedVehicle] = useState(null);
    const [vehicleLoading, setVehicleLoading] = useState(false);
    const [vehiclePage, setVehiclePage] = useState(1);
    const [vehicleTotalPages, setVehicleTotalPages] = useState(1);
    const { fetchData, loading } = useFetch();
    // Photos of the picked car to send with the reply, and the dealership's links (credit application, trade
    // estimate...) one click away (Betsy, 25 Nov 2026).
    const [mediaUrls, setMediaUrls] = useState([]);
    const { dealerParent } = useUser() || {};
    const dealerLinks = DEALER_LINKS.map((l) => ({ ...l, url: dealerLinksView(dealerParent)[l.key] })).filter((l) => l.url);
    const addLine = (text) => setContent((prev) => (prev.trim() ? `${prev.replace(/\s+$/, "")}\n${text}` : text));
    // SOW D, G-027: the dealership's approved templates (Message Template / campaign templates) for this channel.
    // Picking one fills the message; it is still checked like any staff message (opt-outs, the customer's language).
    const [templates, setTemplates] = useState([]);
    useEffect(() => {
        if (!dealer_id) return;
        const token = localStorage.getItem("dealertoken");
        fetch(`/api/campaign-templates?dealer_id=${dealer_id}&message_type=${communicationType === "sms" ? "sms" : "email"}`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        }).then((r) => (r.ok ? r.json() : null)).then((d) => setTemplates(d?.data || [])).catch(() => setTemplates([]));
    }, [dealer_id, communicationType]);
    const applyTemplate = (id) => {
        const t = templates.find((x) => String(x._id) === String(id));
        if (!t) return;
        const fullName = String(lead?.name || "").trim();
        const fill = (text) => String(text || "")
            .replace(/\{\{\s*(first_name|firstname)\s*\}\}/gi, fullName.split(/\s+/)[0] || "")
            .replace(/\{\{\s*(name|customer_name)\s*\}\}/gi, fullName);
        const body = communicationType === "email" ? fill(t.body) : fill(t.body).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        setContent(body);
        if (communicationType === "email" && t.subject) setSubject(fill(t.subject));
    };

    useEffect(() => {
        if (selectedConversation && communicationType === "email") {
            setSubject(`Re: ${selectedConversation.subject || ""}`);
        }
    }, [selectedConversation, communicationType]);

    const searchVehicles = async (searchTerm = "", page = 1) => {
        if (!dealer_id) return;
        
        setVehicleLoading(true);
        try {
            let queryParams = `dealer_id=${dealer_id}&page=${page}&limit=10`;
            if (searchTerm.trim()) {
                queryParams += `&search=${encodeURIComponent(searchTerm.trim())}`;
            }
            
            // Get dealertoken from localStorage for authentication
            const token = localStorage.getItem("dealertoken");
            const headers = {};
            if (token) {
                headers["Authorization"] = `Bearer ${token}`;
            }
            
            const response = await fetch(`/api/vehicles?${queryParams}`, {
                headers: headers
            });
            const data = await response.json();
            
            if (response.ok) {
                setVehicles(data.data || []);
                setVehicleTotalPages(data.pagination?.totalPages || 1);
                setVehiclePage(page);
            } else {
                console.error("Error fetching vehicles:", data.error);
                setError(data.error || "Failed to search vehicles");
            }
        } catch (err) {
            console.error("Error searching vehicles:", err);
            setError("Failed to search vehicles. Please try again.");
        } finally {
            setVehicleLoading(false);
        }
    };

    const handleVehicleSearch = () => {
        searchVehicles(vehicleSearch, 1);
    };

    // Picking a car shows its photos and details (VehicleCard); staff choose what goes in the message.
    const handleVehicleSelect = (vehicle) => {
        setSelectedVehicle(vehicle);
        setShowVdpSearch(false);
        setMediaUrls([]);
    };

    const removeSelectedVehicle = () => {
        setSelectedVehicle(null);
        setMediaUrls([]);
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!content.trim()) {
            setError("Content is required.");
            return;
        }
        if (communicationType === "email" && !subject.trim()) {
            setError("Subject is required for emails.");
            return;
        }
        setError("");
        setMessage("");

        try {
            let contentToSend = content;
            let subjectToSend = subject;

            // Mercy, 19-20 Nov 2026: English customers got her texts in Spanish. The message is put into the
            // customer's language once, on the server (reply route), from the customer's saved language - never
            // here from this screen's reading language.

            const payload = {
                dealerId: dealer_id,
                leadId: selectedConversation.lead_id,
                parent_message_id: selectedConversation.message_id,
                content: contentToSend,
                communicationType,
                recipient: selectedConversation.sender,
                originalMessage: selectedConversation.mail_content || selectedConversation.sms_content,
                ...(mediaUrls.length ? { media_urls: mediaUrls } : {}),
            };

            // Only add subject for emails
            if (communicationType === "email") {
                payload.subject = subjectToSend;
            }

            // Get dealertoken from localStorage
            const token = localStorage.getItem("dealertoken");
            const headers = { "Content-Type": "application/json" };
            if (token) {
                headers["Authorization"] = `Bearer ${token}`;
            }

            const res = await fetchData("/api/conversations/reply", {
                method: "POST",
                headers: headers,
                body: JSON.stringify(payload),
            });

            const data = await res.json();
            if (res.ok) {
                setMessage(`${communicationType.toUpperCase()} sent successfully!`);
                if (inline) {
                    // The box stays under the conversation, empty and ready for the next message.
                    setContent(""); setMediaUrls([]); setSelectedVehicle(null); setToolsOpen(false);
                    onReplySuccess?.();
                    setTimeout(() => setMessage(""), 3000);
                } else {
                    setTimeout(() => {
                        onClose();
                        onReplySuccess(); // Call the refresh callback
                    }, 2000);
                }
            } else {
                setError(data.message || "An error occurred while sending.");
            }
        } catch (err) {
            setError("Failed to send message. Please try again.");
            console.error("Error sending message:", err);
        } finally {
            setTranslating(false);
        }
    };

    // Determine recipient display name (extract from email format if needed)
    const getRecipientDisplay = () => {
        // The customer on the lead - where the reply really goes (client, 19 Oct 2026), never the lead portal.
        if (communicationType === "sms" && lead?.phone) return `${lead.name || "Customer"} (${lead.phone})`;
        if (communicationType !== "sms" && lead?.email) return `${lead.name || "Customer"} (${lead.email})`;
        if (!selectedConversation) return "";

        // Determine which field to use based on message status
        const displayField = (selectedConversation.status === 'incoming' || selectedConversation.status === 'received')
            ? selectedConversation.sender
            : selectedConversation.recipient;

        // Extract name/email from the determined field
        const match = displayField?.match(/(.*)<(.*)>/);
        return match ? `${match[1].trim()} (${match[2]})` : displayField || "";
    };

    return (
    <>
        <ReplyShell inline={inline} onClose={onClose} communicationType={communicationType}>
                {message && <Alert variant="success">{message}</Alert>}
                {error && <Alert variant="danger">{error}</Alert>}

                <div className="mb-3">
                    <p><strong>Replying to:</strong> {getRecipientDisplay()}</p>
                    {communicationType === "email" && selectedConversation?.subject && (
                        <p><strong>Original Subject:</strong> {selectedConversation.subject}</p>
                    )}
                </div>

                <Form onSubmit={handleSubmit}>
                    {inline && (
                        <Button size="sm" variant="outline-custom" className="mb-2" aria-expanded={toolsOpen}
                            onClick={() => setToolsOpen(!toolsOpen)}>
                            <i className="fa-regular fa-paperclip me-1" aria-hidden="true"></i>
                            {toolsOpen ? "Hide templates, links and car" : "Templates, Write with AI, links, car photos"}
                        </Button>
                    )}
                    {(!inline || toolsOpen) && (
                    <>
                    {templates.length > 0 && (
                        <Form.Group className="mb-3">
                            <Form.Label>Template</Form.Label>
                            <Form.Select size="sm" defaultValue="" onChange={(e) => applyTemplate(e.target.value)}
                                aria-label="Fill the message from a template">
                                <option value="" disabled>Pick a template (optional)</option>
                                {templates.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}
                            </Form.Select>
                        </Form.Group>
                    )}
                    {communicationType === "email" && (
                        <Form.Group className="mb-3">
                            <Form.Label>Subject</Form.Label>
                            <Form.Control
                                type="text"
                                value={subject}
                                onChange={(e) => setSubject(e.target.value)}
                                placeholder="Enter subject..."
                                isInvalid={!!error && !subject.trim()}
                            />
                        </Form.Group>
                    )}

                    <div className="mb-3">
                        <Button
                            variant="outline-custom"
                            size="sm"
                            className="mb-2"
                            onClick={() => setShowWriteWithAI(true)}
                        >
                            <i className="fa-solid fa-wand-magic-sparkles me-2"></i>
                            Write with AI
                        </Button>
                    </div>

                    {dealerLinks.length > 0 && (
                        <div className="mb-3" data-testid="dealer-links">
                            <Form.Label className="d-block">Send a link</Form.Label>
                            <div className="d-flex flex-wrap gap-1">
                                {dealerLinks.map((l) => (
                                    <Button key={l.key} size="sm" variant="outline-custom" onClick={() => addLine(`${l.label}: ${l.url}`)}
                                        title={l.url}>
                                        <i className="fa-regular fa-link me-1" aria-hidden="true"></i>{l.label}
                                    </Button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* VDP Attachment Section */}
                    <div className="mb-3">
                        <div className="d-flex justify-content-between align-items-center mb-2">
                            <Form.Label>Vehicle Details (Optional):</Form.Label>
                            <Button 
                                variant="outline-custom" 
                                size="sm"
                                onClick={() => {
                                    setShowVdpSearch(!showVdpSearch);
                                    if (!showVdpSearch && vehicles.length === 0) {
                                        searchVehicles();
                                    }
                                }}
                            >
                                {selectedVehicle ? "Change Vehicle" : "Attach Vehicle"}
                            </Button>
                        </div>
                        
                        {selectedVehicle && (
                            <VehicleCard vehicle={selectedVehicle} picked={mediaUrls} onPick={setMediaUrls}
                                onAdd={addLine} onRemove={removeSelectedVehicle} channel={communicationType} />
                        )}

                        {showVdpSearch && (
                            <Card >
                                <Card.Header className="px-2">
                                    <Row className="align-items-center g-1">
                                        <Col md={10}>
                                            <Form.Control
                                                type="text"
                                                placeholder="Search vehicles by make, model, year, or VIN..."
                                                value={vehicleSearch}
                                                onChange={(e) => setVehicleSearch(e.target.value)}
                                                onKeyPress={(e) => e.key === 'Enter' && handleVehicleSearch()}
                                            />
                                        </Col>
                                        <Col md={2}>
                                            <div className="d-flex gap-1">
                                                <Button variant="custom" size="sm" onClick={handleVehicleSearch} disabled={vehicleLoading}>
                                                    {vehicleLoading ? <Spinner size="sm" /> : "Search"}
                                                </Button>
                                                <Button variant="secondary" size="sm" onClick={() => setShowVdpSearch(false)}>
                                                    Cancel
                                                </Button>
                                            </div>
                                        </Col>
                                    </Row>
                                </Card.Header>
                                <Card.Body className="px-2" style={{ maxHeight: '300px', overflowY: 'auto' }}>
                                    {vehicleLoading ? (
                                        <div className="text-center py-3">
                                            <Spinner animation="border" size="sm" />
                                            <span className="ms-2">Searching vehicles...</span>
                                        </div>
                                    ) : vehicles.length > 0 ? (
                                        <>
                                            {vehicles.map(vehicle => (
                                                <div 
                                                    key={vehicle._id} 
                                                    className="border-bottom py-2 cursor-pointer"
                                                    onClick={() => handleVehicleSelect(vehicle)}
                                                    style={{ cursor: 'pointer' }}
                                                >
                                                    <div className="d-flex justify-content-between align-items-center">
                                                        <div>
                                                            <strong>{vehicle.year} {vehicle.make} {vehicle.model}</strong>
                                                            {vehicle.vin && <small className="text-muted ms-2">VIN: {vehicle.vin}</small>}
                                                        </div>
                                                        <div className="text-end">
                                                            {vehicle.price && (
                                                                <Badge bg="success">${vehicle.price.toLocaleString()}</Badge>
                                                            )}
                                                            <div className="text-muted small">
                                                                Stock: {vehicle.stock_number || 'N/A'}
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            ))}
                                            
                                            {vehicleTotalPages > 1 && (
                                                <div className="d-flex justify-content-center mt-3">
                                                    <Button 
                                                        variant="outline-custom" 
                                                        size="sm" 
                                                        disabled={vehiclePage === 1}
                                                        onClick={() => searchVehicles(vehicleSearch, vehiclePage - 1)}
                                                    >
                                                        Previous
                                                    </Button>
                                                    <span className="mx-3 align-self-center">
                                                        Page {vehiclePage} of {vehicleTotalPages}
                                                    </span>
                                                    <Button 
                                                        variant="outline-custom" 
                                                        size="sm" 
                                                        disabled={vehiclePage === vehicleTotalPages}
                                                        onClick={() => searchVehicles(vehicleSearch, vehiclePage + 1)}
                                                    >
                                                        Next
                                                    </Button>
                                                </div>
                                            )}
                                        </>
                                    ) : (
                                        <div className="text-center py-3 text-muted">
                                            No vehicles found. Try a different search term.
                                        </div>
                                    )}
                                </Card.Body>
                            </Card>
                        )}
                    </div>

                    </>
                    )}
                    <Form.Group className="mb-3">
                        <Form.Label>{communicationType === "email" ? "Email Content" : "SMS Message"}</Form.Label>
                        <Form.Control
                            as="textarea"
                            rows={inline ? 3 : communicationType === "sms" ? 4 : 6}
                            value={content}
                            onChange={(e) => setContent(e.target.value)}
                            placeholder={`Enter your ${communicationType} content here...`}
                            isInvalid={!!error && !content.trim()}
                        />
                        {communicationType === "sms" && (
                            <Form.Text className="text-muted">
                                {content.length} characters
                            </Form.Text>
                        )}
                        <Form.Control.Feedback type="invalid">{error}</Form.Control.Feedback>
                    </Form.Group>

                    <Form.Group className="text-center mt-3">
                        <Button variant="custom" type="submit" disabled={loading || translating}>
                            {translating ? "Translating..." : loading ? "Sending..." : `Send ${communicationType.toUpperCase()}`}
                        </Button>
                        {!inline && (
                            <Button variant="secondary" className="ms-2" onClick={onClose}>
                                Cancel
                            </Button>
                        )}
                    </Form.Group>
                </Form>
        </ReplyShell>

        {showWriteWithAI && selectedConversation?.lead_id && (
            <WriteWithAIModal
                show={showWriteWithAI}
                onHide={() => setShowWriteWithAI(false)}
                leadId={selectedConversation.lead_id}
                channel={communicationType}
                dealerId={dealer_id}
                defaultLanguage={leadUserLanguage || "English"}
                lockLanguage
                translateTo={showTranslationEnabled && agentViewLanguage && agentViewLanguage !== leadUserLanguage ? agentViewLanguage : null}
                conversationThread={conversationThread}
                onDraftReady={(draft, subjectLine) => {
                    setContent(draft || "");
                    if (communicationType === "email" && subjectLine != null) setSubject(subjectLine);
                    setShowWriteWithAI(false);
                }}
            />
        )}
    </>
    );
}