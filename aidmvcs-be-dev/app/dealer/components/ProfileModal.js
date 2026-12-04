"use client";
import { useState } from "react";
import { Modal, Button, Form, Alert } from "react-bootstrap";
import useFetch from "../../hooks/useFetch";
import { formatDeskPhone } from "@lib/deskPhone";

export default function ProfileModal({ user, onClose }) {
  const [name, setName] = useState(user?.name || "");
  const [email, setEmail] = useState(user?.email || "");
  const [deskPhone, setDeskPhone] = useState(formatDeskPhone(user?.desk_phone));
  const [deskExt, setDeskExt] = useState(user?.desk_extension || "");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState({});
  const { fetchData, error: fetchError, loading } = useFetch();
  const validateInputs = () => {
    let newErrors = {};
    if (!name.trim()) newErrors.name = "Name is required.";
    if (!email.trim()) newErrors.email = "Email is required.";
    else if (!/\S+@\S+\.\S+/.test(email)) newErrors.email = "Invalid email format.";
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleUpdateProfile = async (e) => {
    e.preventDefault();
    if (!validateInputs()) return;

    setMessage("");
    const res = await fetchData("/api/auth/update-profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json", 'Authorization': `Bearer ${localStorage.getItem('dealertoken')}` },
      body: JSON.stringify({ userId: user.id, name, email, desk_phone: deskPhone, desk_extension: deskExt }),
    });

    const data = await res.json();
    if (res.ok) {
      setMessage("Profile updated successfully!");
      setTimeout(() => onClose(), 2000);
    } else {
      setErrors({ form: data.message });
    }
  };

  return (
    <Modal show={true} onHide={onClose} centered>
      <Modal.Header closeButton>
        <Modal.Title>Edit Profile</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {message && <Alert variant="success">{message}</Alert>}
        {errors.form && <Alert variant="danger">{errors.form}</Alert>}
        <Form onSubmit={handleUpdateProfile}>
          <Form.Group className="mb-3">
            <Form.Label>Name</Form.Label>
            <Form.Control
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              isInvalid={!!errors.name}
            />
            <Form.Control.Feedback type="invalid">{errors.name}</Form.Control.Feedback>
          </Form.Group>

          <Form.Group className="mb-3">
            <Form.Label>Email</Form.Label>
            <Form.Control
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              isInvalid={!!errors.email}
            />
            <Form.Control.Feedback type="invalid">{errors.email}</Form.Control.Feedback>
          </Form.Group>

          <div className="d-flex gap-2 mb-3">
            <Form.Group className="flex-grow-1">
              <Form.Label>Direct desk #</Form.Label>
              <Form.Control type="tel" placeholder="(631) 555-0100" value={deskPhone}
                onChange={(e) => setDeskPhone(e.target.value)} onBlur={() => setDeskPhone(formatDeskPhone(deskPhone))} />
            </Form.Group>
            <Form.Group style={{ width: 110 }}>
              <Form.Label>Ext.</Form.Label>
              <Form.Control inputMode="numeric" value={deskExt} onChange={(e) => setDeskExt(e.target.value)} />
            </Form.Group>
          </div>
          <Form.Text className="d-block mb-3">Click to Call rings this phone first, then connects you to the customer. Use Ext. only if your desk has no direct number.</Form.Text>

          <Form.Group className="text-center mt-4">
            <Button variant="custom" type="submit">Save Changes</Button>
            <Button variant="secondary" className="ms-2" onClick={onClose}>Cancel</Button>
          </Form.Group>
        </Form>
      </Modal.Body>
    </Modal>


  );
}
