"use client";
import { createContext, useContext, useEffect, useState } from "react";
import { usePathname } from "next/navigation";

export const PermissionsContext = createContext();

export function PermissionsProvider({ children }) {
  const [permissions, setPermissions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [connectEnabled, setConnectEnabled] = useState(false);

  useEffect(() => {
    const fetchPermissions = async () => {
      const token = localStorage.getItem("dealertoken");
      try {
        const res = await fetch("/api/auth/me", {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json();
        if (res.ok) {
          setPermissions(data.permissions || []);
          setConnectEnabled(data.connect_enabled === true);
        }
      } catch (error) {
        console.error("Error fetching permissions:", error);
      } finally {
        setLoading(false);
      }
    };
    fetchPermissions();
  }, []);
  return (
    <PermissionsContext.Provider value={{ permissions, loading, connectEnabled }}>
      {children}
    </PermissionsContext.Provider>
  );
}

export function useCan(permission) {
  const { permissions, loading } = useContext(PermissionsContext);

  if (loading) return false;

  return permissions.includes(permission);
}
export function useConnectEnabled() {
  const { connectEnabled, loading } = useContext(PermissionsContext);
  return !loading && connectEnabled === true;
}
