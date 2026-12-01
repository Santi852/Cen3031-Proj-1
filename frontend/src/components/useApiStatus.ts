import { useEffect, useState } from "react";

// "checking..." until the backend answers, then "ok" or "unreachable".
// Used by the signed-out footer (Hussain's Playwright smoke test looks for
// "API: ok" there) and by the Profile page.
export function useApiStatus() {
  const [health, setHealth] = useState({ status: "checking...", demo: false });

  useEffect(() => {
    let cancelled = false;
    // Relative URL, like the auth calls: Vite's dev proxy forwards /api to
    // the backend. A hard-coded localhost:3001 broke on other devices, where
    // "localhost" means the phone, not the dev machine.
    fetch("/api/health")
      .then((res) => res.json())
      .then((data: { status: string; source?: string }) => {
        if (!cancelled)
          setHealth({ status: data.status, demo: data.source === "demo" });
      })
      .catch(() => {
        if (!cancelled) setHealth({ status: "unreachable", demo: false });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return health;
}
