"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useUser } from "../../context/UserContext";
import PulseLoopProfile from "./pulseloop/PulseLoopProfile";

export default function CustomerDetailPage() {
  const { id } = useParams();
  const router = useRouter();
  const { user, dealerParent, loadingParent } = useUser();
  const activeEntity = dealerParent || (user?.parent_id ? null : user);

  const [adjacent, setAdjacent] = useState({ previous: null, next: null });
  const [adjacentLoading, setAdjacentLoading] = useState(false);
  // The customers above and below this one in the side list (null when it is not on the page shown there).
  const [listNeighbours, setListNeighbours] = useState(null);

  const fetchAdjacent = useCallback(async () => {
    if (loadingParent || !activeEntity?.id || !id) return;
    setAdjacentLoading(true);
    try {
      const params = new URLSearchParams({ dealer_id: activeEntity.id });
      const response = await fetch(`/api/customers/${id}/adjacent?${params.toString()}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("dealertoken")}` },
      });
      const data = await response.json();
      setAdjacent(response.ok ? data.data || { previous: null, next: null } : { previous: null, next: null });
    } catch {
      setAdjacent({ previous: null, next: null });
    } finally {
      setAdjacentLoading(false);
    }
  }, [activeEntity?.id, id, loadingParent]);

  useEffect(() => {
    fetchAdjacent();
  }, [fetchAdjacent]);

  useEffect(() => {
    if (!id) return;
    fetch("/api/conversations/mark-read", { method: "POST", headers: { "Content-Type": "application/json",
      Authorization: `Bearer ${localStorage.getItem("dealertoken")}` }, body: JSON.stringify({ customer_id: id }) }).catch(() => null);
  }, [id]);

  // Betsy, 25 Nov 2026: Previous / Next sit at the top, not under the whole profile. They follow the side list when
  // this customer is in it (its filters and order), otherwise the full customer list.
  const previous = listNeighbours?.previous || adjacent.previous;
  const next = listNeighbours?.next || adjacent.next;

  // The PulseLoop360 customer profile (Betsy's mock-up, 29 Nov 2026) is the customer profile for every role; each
  // role only loses the buttons it may not use.
  return (
    <div className="page_content">
      <PulseLoopProfile customerId={id} previous={previous} next={next} adjacentLoading={adjacentLoading} onNeighbours={setListNeighbours} />
    </div>
  );
}
