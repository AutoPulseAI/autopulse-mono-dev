"use client";

export const pageImg = (dealerId, t, n = 1, w = 480) =>
  `/api/forms/templates/${t.id}/page?dealer_id=${dealerId}&n=${n}&w=${w}&v=${t.current_version}`;

export const byHand = (t) => Math.max(0, (t.blanks || 0) - (t.auto_filled || 0));

export function Switch({ on, onChange, disabled }) {
  return (
    <button type="button" disabled={disabled} onClick={(e) => { e.stopPropagation(); onChange(!on); }} aria-pressed={on}
      className={`fl-switch ${on ? "on" : ""}`}>
      <span className="fl-knob" />
      <span className="fl-switch-label">{on ? "Active" : "Inactive"}</span>
    </button>
  );
}
