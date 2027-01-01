import { useCallback, useEffect, useRef, useState } from "react";
import { systemMessage, translate as t } from "../../i18n";
import { workApi } from "./api";

export function useComputerAccess(
  shown: boolean,
  refresh: () => Promise<void>,
) {
  // Only the process can attest to an active grant. Never restore authority
  // from serialized runs, templates, a thread draft or a prepared selection.
  const [status, setStatus] = useState<{
    active: string[];
    system: string;
    supported?: boolean;
  }>({
    active: [],
    system: "",
  });
  const [error, setError] = useState("");
  const [revoking, setRevoking] = useState(false);
  const version = useRef(0);
  const check = useCallback(async () => {
    const ticket = ++version.current;
    try {
      const next = await workApi.access();
      if (ticket !== version.current || !Array.isArray(next?.active)) return;
      setStatus((prev) =>
        prev.system === next.system &&
        prev.supported === next.supported &&
        prev.active.join(",") === next.active.join(",")
          ? prev
          : next,
      );
      setError("");
    } catch {
      if (ticket === version.current)
        setError(
          t(
            "无法检查电脑授权。请重新检查或收回授权。",
            "Could not check computer access. Check again or revoke it.",
          ),
        );
    }
  }, []);
  const enabled = shown || status.active.length > 0;
  useEffect(() => {
    if (!enabled) return;
    void check();
    const timer = window.setInterval(() => {
      if (!document.hidden) void check();
    }, 4000);
    window.addEventListener("focus", check);
    return () => {
      window.removeEventListener("focus", check);
      window.clearInterval(timer);
    };
  }, [enabled, check]);
  const revoke = async (thread: string) => {
    if (revoking) return false;
    setRevoking(true);
    ++version.current;
    try {
      await workApi.revoke(thread);
      ++version.current;
      setStatus((prev) => ({
        ...prev,
        active: thread ? prev.active.filter((id) => id !== thread) : [],
      }));
      setError("");
      void check();
      void refresh();
      return true;
    } catch (e) {
      setError(systemMessage(e instanceof Error ? e.message : String(e)));
      return false;
    } finally {
      setRevoking(false);
    }
  };
  return { ...status, revoking, error, revoke, check };
}
