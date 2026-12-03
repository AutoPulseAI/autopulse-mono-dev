"use client";
import { useState } from "react";
import { Spinner } from "react-bootstrap";

export default function TranslateButton({ language, from = null, body, subject = null, className = "" }) {
  const [shown, setShown] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const source = JSON.stringify([body || "", subject || "", language, from]);
  const fresh = shown && shown.source === source;
  if (!language || !String(body || "").trim()) return null;

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      const token = localStorage.getItem("dealertoken");
      const messages = [{ id: "body", text: body }];
      if (subject && subject.trim()) messages.push({ id: "subject", text: subject });
      const res = await fetch("/api/conversations/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ targetLanguage: language, sourceHint: from || "", messages }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.translations?.body) throw new Error(data?.error || "The translation did not come back. Try again.");
      setShown({ source, body: data.translations.body, subject: data.translations.subject || null });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`small ${className}`}>
      {fresh ? (
        <div className="rounded p-2" style={{ background: "#eef4ff", border: "1px solid #d4e2fb", whiteSpace: "pre-wrap" }}>
          <span className="d-block fw-semibold text-muted mb-1"><i className="fa-solid fa-language me-1"></i>{language}</span>
          {shown.subject && <span className="d-block"><b>Subject:</b> {shown.subject}</span>}
          <span className="d-block">{shown.body}</span>
        </div>
      ) : (
        <button type="button" className="btn btn-link btn-sm p-0" onClick={run} disabled={busy}>
          {busy ? <><Spinner size="sm" className="me-1" />Translating...</>
            : <><i className="fa-solid fa-language me-1"></i>{shown ? "Update translation" : "Show translation"} ({language})</>}
        </button>
      )}
      {error && <span className="d-block text-danger">{error}</span>}
    </div>
  );
}
