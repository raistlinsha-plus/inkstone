import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect } from "react";
import type { Context } from "./types";

export type Pond = {
  days: number;
  enabled: boolean;
  unlocked: boolean;
  cloud: boolean;
};
export type PondAction = "pause" | "resume" | "clear" | "cloud";
export function usePondDays() {
  useEffect(() => {
    if (!isTauri()) return;
    let recorded = "",
      pending = "";
    const invalidate = () => {
      recorded = "";
    };
    const mark = () => {
      const day = new Date().toDateString();
      if (recorded === day || pending === day) return;
      pending = day;
      void invoke<Pond>("companion_activity", { action: "mark", context: null })
        .then((status) => {
          recorded = day;
          if (status?.enabled)
            window.dispatchEvent(new Event("inkstone:pond-updated"));
        })
        .catch(() => {
          /* No content is held for retries. The next interaction retries. */
        })
        .finally(() => {
          pending = "";
        });
    };
    window.addEventListener("inkstone:active-day", mark);
    window.addEventListener("inkstone:pond-reset", invalidate);
    return () => {
      window.removeEventListener("inkstone:active-day", mark);
      window.removeEventListener("inkstone:pond-reset", invalidate);
    };
  }, []);
}
export async function pondChange(action: PondAction, context: Context) {
  const result = await invoke<Pond>("companion_activity", { action, context });
  if (action !== "cloud")
    window.dispatchEvent(new Event("inkstone:pond-reset"));
  return result;
}
export const played = () =>
  window.dispatchEvent(new Event("inkstone:active-day"));
