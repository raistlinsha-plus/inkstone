import { createContext, useContext } from "react";
import type { LibraryDocument as Doc } from "../../library";
import type { Entity, Field, Graph, Fact } from "./model";

export type Tab =
  "explore" | "sources" | "review" | "schema" | "ask" | "mapping" | "changes";
export type Context = {
  g: Graph;
  docs: Map<string, Doc>;
  projectId: string;
  revision: string;
  entities: Map<string, Entity>;
  fields: Map<string, Field>;
  dirty: boolean;
  busy?: boolean;
  stale: Set<string>;
  conflicts: Set<string>;
  change: (g: Graph, message?: string) => void;
  notify: (s: string) => void;
  askNow: (question: string) => void;
  askAbout: (question: string) => void;
  jump: (id: string) => void;
  open: (doc: Doc, fact: Fact) => void;
  go: (tab: Tab) => void;
  run: (task: () => Promise<void>, cancel?: () => void) => void;
  alive: () => boolean;
};
export const GraphContext = createContext<Context | null>(null);
export function useGraph() {
  const ctx = useContext(GraphContext);
  if (!ctx) throw Error("Knowledge graph context missing");
  return ctx;
}
