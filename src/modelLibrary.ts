import {
  roles,
  type CatalogModel,
  type ModelCatalog,
  type ModelService,
  type ModelUse,
} from "./modelCatalog";
import { possibleUses } from "./modelDiscovery";

// Match model_catalog.rs: counts are per provider, IDs are UTF-8 bytes.
export const MODELS_PER_SERVICE = 512;
export const MODEL_ID_BYTES = 256;
const directoryLimit = 2000;
const encoder = new TextEncoder();
export const validModelId = (id: string) =>
  !!id &&
  id === id.trim() &&
  !/[\p{Cc}\p{Cs}]/u.test(id) &&
  encoder.encode(id).length <= MODEL_ID_BYTES;

// A provider can return many thousands of variants. Keep the full id, including
// its namespace and revision, as the stable identity used for all mutations.
export function familyOf(id: string) {
  const last = id.split("/").pop() || id;
  const family =
    last.match(
      /^(dall-e|gpt|o[134]|claude|deepseek|qwen|glm|gemini|mistral|flux|llama|bge|veo|seedream|seedance|[a-z]+)/i,
    )?.[0] ?? last.split(/[-_.:]/)[0];
  const aliases: Record<string, string> = {
    gpt: "GPT",
    "dall-e": "DALL·E",
    deepseek: "DeepSeek",
    glm: "GLM",
    bge: "BGE",
    flux: "FLUX",
  };
  const key = family.toLowerCase();
  return Object.hasOwn(aliases, key)
    ? aliases[key]
    : key.slice(0, 1).toUpperCase() + key.slice(1);
}

export const searchKey = (value: string) =>
  value.toLowerCase().replace(/[\s._/·:-]/gu, "");

export function buildLibrary(
  remote: string[],
  previous: string[],
  selected: CatalogModel[],
  saved: CatalogModel[],
) {
  const current = new Set(remote),
    old = new Set(previous);
  const enabled = new Map(selected.map((m) => [m.id, m.uses]));
  const original = new Map(saved.map((m) => [m.id, m.uses]));
  return Array.from(
    new Set([...remote, ...enabled.keys(), ...original.keys()]),
    (id) => {
      const family = familyOf(id),
        uses = enabled.get(id) ?? [],
        before = original.get(id) ?? [];
      const suggestions = possibleUses(id);
      return {
        id,
        family,
        key: searchKey(family + " " + id),
        uses,
        suggestions,
        fresh: old.size > 0 && current.has(id) && !old.has(id),
        missing: !current.has(id),
        added: uses.filter((u) => !before.includes(u)),
        removed: before.filter((u) => !uses.includes(u)),
      };
    },
  );
}

export function updateAssignments(
  service: ModelService,
  ids: string[],
  role: ModelUse,
  add: boolean,
  original?: ModelService,
) {
  const models = new Map(service.models.map((m) => [m.id, m]));
  const known = new Map(original?.models.map((m) => [m.id, m.reference]));
  for (const id of ids) {
    const old = models.get(id);
    if (add) {
      const reference =
        old?.reference ?? known.get(id) ?? "draft:" + service.id + "/" + id;
      models.set(id, {
        id,
        reference,
        uses: [...new Set([...(old?.uses ?? []), role])],
      });
    } else if (old) {
      const uses = old.uses.filter((u) => u !== role);
      if (!uses.length) models.delete(id);
      else models.set(id, { ...old, uses });
    }
  }
  return Array.from(models.values());
}

export type Check = { state: "verified" | "denied" | "failed"; at: number };
const receiptKey = "inkstone.model-probe.v1";
export function readChecks(revision: number): Record<string, Check> {
  try {
    const source = JSON.parse(localStorage.getItem(receiptKey) ?? "null");
    if (
      source?.revision === revision &&
      source.checks &&
      typeof source.checks === "object"
    ) {
      return Object.fromEntries(
        Object.entries(source.checks as Record<string, Check>).filter(
          ([, v]) =>
            v &&
            Number.isFinite(v.at) &&
            ["verified", "denied", "failed"].includes(v.state),
        ),
      );
    }
  } catch {
    /* WebView storage can be disabled. */
  }
  return {};
}
export function saveChecks(revision: number, checks: Record<string, Check>) {
  // Only backend-issued, address-bound references are written, never a key or raw URL.
  try {
    localStorage.setItem(
      receiptKey,
      JSON.stringify({
        revision,
        checks: Object.fromEntries(
          Object.entries(checks).filter(([token]) =>
            token.startsWith("ink:model:"),
          ),
        ),
      }),
    );
  } catch {
    /* advisory only */
  }
}

export type DirectoryReceipt = {
  ids: string[];
  partial: boolean;
  duplicates: number;
  declared: Record<string, ModelUse[]>;
  denied?: Record<string, ModelUse[]>;
  invalidIds?: number;
};

export type DirectorySnapshot = DirectoryReceipt & {
  previous: string[];
  at: number;
  elapsed: number;
};

export function directoryFrom(
  value: DirectoryReceipt | string[],
): DirectoryReceipt {
  const ids = Array.isArray(value) ? value : value.ids;
  const valid = ids.filter(validModelId);
  const page = valid.slice(0, directoryLimit);
  const unique = [...new Set(page)];
  return {
    ids: unique,
    duplicates:
      page.length -
      unique.length +
      (Array.isArray(value) ? 0 : value.duplicates),
    partial:
      valid.length > directoryLimit || (!Array.isArray(value) && value.partial),
    declared: Array.isArray(value) ? {} : value.declared,
    denied: Array.isArray(value) ? {} : (value.denied ?? {}),
    invalidIds:
      ids.length -
      valid.length +
      (Array.isArray(value) ? 0 : (value.invalidIds ?? 0)),
  };
}

export function deniedUses(
  directory: DirectoryReceipt | undefined,
  id: string,
) {
  return directory?.denied && Object.hasOwn(directory.denied, id)
    ? directory.denied[id]
    : [];
}

// Changes are applied in one pass and may add more than one purpose to an ID.
// Preserve references from removed-and-readded models and all unrelated uses.
export type Batch = Map<string, ModelUse[]>;
export function mergeBatch(
  service: ModelService,
  picks: Batch,
  original?: ModelService,
) {
  const stored = new Map(original?.models.map((m) => [m.id, m.reference]));
  const models = new Map(service.models.map((m) => [m.id, m]));
  for (const [id, uses] of picks) {
    if (!uses.length) continue;
    const current = models.get(id);
    models.set(id, {
      id,
      reference:
        current?.reference ??
        stored.get(id) ??
        "draft:" + service.id + "/" + id,
      uses: [...new Set([...(current?.uses ?? []), ...uses])],
    });
  }
  return [...models.values()];
}

// On revision conflicts rebase additions only. A replacement, removal, change
// of account, or a concurrently removed target needs explicit reconciliation.
export function rebaseAdditions(
  base: ModelCatalog,
  edited: ModelCatalog,
  latest: ModelCatalog,
): ModelCatalog | null {
  if (
    latest.revision <= base.revision ||
    edited.services.length !== base.services.length ||
    roles.some((u) => edited.defaults[u] !== base.defaults[u])
  )
    return null;
  const merged = structuredClone(latest);
  const sameProvider = (a: ModelService, b: ModelService) =>
    a.enabled === b.enabled &&
    a.name === b.name &&
    a.hasKey === b.hasKey &&
    a.address === b.address;
  let added = false;
  for (const service of edited.services) {
    const old = base.services.find((s) => s.id === service.id);
    if (!old || !sameProvider(old, service)) return null;
    const before = new Map(old.models.map((m) => [m.id, m.uses]));
    const after = new Map(service.models.map((m) => [m.id, m.uses]));
    if (
      old.models.some((m) => m.uses.some((u) => !after.get(m.id)?.includes(u)))
    )
      return null;
    const batch: Batch = new Map();
    for (const [id, uses] of after) {
      const delta = uses.filter((u) => !before.get(id)?.includes(u));
      if (delta.length) batch.set(id, delta);
    }
    if (!batch.size) continue;
    const target = merged.services.find((s) => s.id === service.id);
    if (!target || !sameProvider(old, target)) return null;
    const live = new Set(target.models.map((m) => m.id));
    if ([...batch.keys()].some((id) => before.has(id) && !live.has(id)))
      return null;
    target.models = mergeBatch(target, batch);
    if (target.models.length > MODELS_PER_SERVICE) return null;
    added = true;
  }
  return added ? merged : null;
}
