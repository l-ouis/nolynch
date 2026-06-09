import { useEffect, useState } from "react";
import { api } from "./api";
import type { RoleInfo } from "./types";

let rolesCache: Record<string, RoleInfo> | null = null;

/** Fetch the role catalog once and cache it for the session. */
export function useRoles(): Record<string, RoleInfo> {
  const [roles, setRoles] = useState<Record<string, RoleInfo>>(rolesCache ?? {});
  useEffect(() => {
    if (rolesCache) return;
    void api<{ roles: RoleInfo[] }>("/roles").then((r) => {
      rolesCache = Object.fromEntries(r.roles.map((role) => [role.id, role]));
      setRoles(rolesCache);
    });
  }, []);
  return roles;
}

/** Live countdown (mm:ss / hh:mm:ss) to an ISO deadline. */
export function useCountdown(iso: string | null): string {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  if (!iso) return "";
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "resolving…";
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}
