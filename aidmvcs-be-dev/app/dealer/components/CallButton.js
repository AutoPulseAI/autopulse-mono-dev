"use client";

import { useEffect, useState } from "react";
import { Button, Dropdown } from "react-bootstrap";
import { telHref } from "../ai/components/aiShared";
import CallOutcomeModal from "../ai/components/CallOutcomeModal";

export default function CallButton({ phone, leadId, dealerId, customerName = null, size = "sm", variant = "outline-custom", label = "Call",
  className = "", iconOnly = false, onLogged, logOnly = false, icon = null, openTick = 0, hideButton = false }) {
  const [show, setShow] = useState(false);
  useEffect(() => { if (openTick) setShow(true); }, [openTick]);
  const href = telHref(phone);
  if (!href && !logOnly) return null;
  const task = leadId ? { lead_id: String(leadId), dealer_id: dealerId, phone: phone || null, customer_name: customerName } : null;

  return (
    <>
      {hideButton ? null : logOnly ? (
        <Button size={size} variant={variant} className={className} title="Log a call made from another phone"
          onClick={() => setShow(true)}>
          <i className={`${icon || "fa-solid fa-phone-volume"}${iconOnly ? "" : " me-1"}`} />{iconOnly ? null : label}
        </Button>
      ) : (
        <Dropdown className="d-inline-block">
          <Dropdown.Toggle size={size} variant={variant} className={className} title={`Call ${phone} or record a call`}
            aria-label={`Call ${phone} or record a call`}>
            <i className={`${icon || "fa-solid fa-phone"}${iconOnly ? "" : " me-1"}`} />{iconOnly ? null : label}
          </Dropdown.Toggle>
          <Dropdown.Menu>
            <Dropdown.Item href={href} onClick={() => setTimeout(() => setShow(true), 400)}><i className="fa-solid fa-phone me-2" />Call {phone}</Dropdown.Item>
            <Dropdown.Item as="button" type="button" onClick={() => setShow(true)}>
              <i className="fa-solid fa-clipboard-check me-2" />Record an outcome</Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown>
      )}
      {task && <CallOutcomeModal show={show} task={task} dealerId={dealerId}
        onDone={() => { setShow(false); onLogged?.(); }} onNotCalled={() => setShow(false)} />}
    </>
  );
}
