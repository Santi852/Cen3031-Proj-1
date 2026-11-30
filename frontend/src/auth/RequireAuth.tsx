import { useEffect, useState } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { browserTimeZone } from "../activity/activity";
import { apiFetch } from "../leetcode/apiClient";
import type { TimeZoneSettings } from "../settings/useTimeZone";
import { useAuth } from "./AuthContext";

// Wrap protected routes with this. Signed-out users go to /signin, and the
// page they asked for rides along in router state so sign-in can send them back.
export default function RequireAuth() {
  const { user } = useAuth();
  const location = useLocation();

  if (!user) {
    return <Navigate to="/signin" replace state={{ from: location }} />;
  }
  return <TimeZoneOutlet key={user.id} />;
}

function TimeZoneOutlet() {
  const [timeZone, setTimeZone] = useState<string>();

  useEffect(() => {
    let active = true;
    async function load() {
      const result = await apiFetch<{ timeZone: string | null }>(
        "/settings/timezone",
      ).catch(() => null);
      if (active) setTimeZone(result?.timeZone ?? browserTimeZone());
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const settings: TimeZoneSettings = {
    timeZone: timeZone ?? browserTimeZone(),
    ready: timeZone !== undefined,
    async saveTimeZone(value) {
      const result = await apiFetch<{ timeZone: string }>(
        "/settings/timezone",
        {
          method: "PUT",
          body: { timeZone: value },
        },
      );
      setTimeZone(result.timeZone);
    },
  };
  return <Outlet context={settings} />;
}
