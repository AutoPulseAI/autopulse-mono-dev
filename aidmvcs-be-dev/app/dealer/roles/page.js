"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function RolesMoved() {
  const router = useRouter();
  useEffect(() => { router.replace("/dealer/staff?tab=roles"); }, [router]);
  return null;
}
