import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AssistantSourcePlan } from "./types";

type Page = { id: string; title: string; revision: number; stale: boolean };
export function usePublishedTopic(plan?: AssistantSourcePlan) {
  const projectId = plan?.projectId;
  const pageId = plan?.topic?.pageId;
  const revision = plan?.topic?.revision;
  const key = JSON.stringify([projectId, pageId, revision]);
  const [checked, setChecked] = useState<{
    key: string;
    title?: string;
    valid: boolean;
  }>();
  useEffect(() => {
    if (!projectId || !pageId) return;
    let latest = 0;
    let live = true;
    async function refresh() {
      const id = ++latest;
      try {
        const pages = await invoke<Page[]>("wiki_topics", { projectId });
        const page = pages.find((p) => p.id === pageId);
        if (live && latest === id)
          setChecked({
            key,
            title: page?.revision === revision ? page?.title : undefined,
            valid: !!page && !page.stale && page.revision === revision,
          });
      } catch {
        if (live && latest === id) setChecked({ key, valid: false });
      }
    }
    void refresh();
    window.addEventListener("focus", refresh);
    const off = listen("wiki-change", refresh);
    void off.catch(() => {});
    return () => {
      live = false;
      window.removeEventListener("focus", refresh);
      void off.then(
        (f) => f(),
        () => {},
      );
    };
  }, [projectId, pageId, revision, key]);
  return checked?.key === key && pageId ? checked : undefined;
}
