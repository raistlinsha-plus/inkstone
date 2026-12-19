import type { Settings } from "./types";

export type ModelUse = "chat" | "embedding" | "rerank" | "generation" | "edit" | "vision" | "video";
export type CatalogModel = { id: string; reference: string; uses: ModelUse[] };
export type ModelService = {
  id: string;
  name: string;
  address: string;
  enabled: boolean;
  models: CatalogModel[];
  hasKey: boolean;
};
export type ModelCatalog = {
  revision: number;
  services: ModelService[];
  defaults: Partial<Record<ModelUse, string>>;
};
export const roles: ModelUse[] = [
  "chat",
  "embedding",
  "rerank",
  "generation",
  "edit",
  "vision",
  "video",
];
export const useNames: Record<ModelUse, [string, string]> = {
  vision: ["多模态", "Multimodal"],
  video: ["视频生成", "Video"],
  chat: ["问答", "Chat"],
  embedding: ["向量化", "Embedding"],
  rerank: ["重排", "Reranking"],
  generation: ["文生图", "Text to image"],
  edit: ["图生图", "Image editing"],
};
export function modelsFor(c: ModelCatalog | undefined, role: ModelUse) {
  return (
    c?.services
      .filter((s) => s.enabled)
      .flatMap((service) =>
        service.models
          .filter((m) => m.uses.includes(role))
          .map((model) => ({ service, model })),
      ) ?? []
  );
}
export function chatTarget(settings: Settings | null, selection = "") {
  const c = settings?.modelCatalog;
  const ref = selection || c?.defaults.chat;
  const choices = modelsFor(c, "chat");
  const defaultService = choices.find(item => item.model.reference === c?.defaults.chat)?.service;
  const hit = choices.find(item => item.model.reference === ref) ??
    choices.find(item => item.service.id === defaultService?.id && item.model.id === selection);
  return {
    model: hit?.model.id || selection || settings?.chat.model || "",
    address: hit?.service.address || settings?.chat.baseUrl || "",
    name: hit?.service.name || "",
    reference: hit?.model.reference,
  };
}
export async function modelReference(service: ModelService, modelId: string) {
  const bytes = new TextEncoder().encode(service.address + "\0" + modelId);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return (
    "ink:model:" +
    service.id +
    "." +
    Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("")
  );
}
