import type { CatalogModel, ModelService, ModelUse } from "./modelCatalog";
import { possibleUses } from "./modelDiscovery";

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
