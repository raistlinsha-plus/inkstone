import type { ModelUse } from "./modelCatalog";

// Suggestions only. Unknown IDs stay selectable and no usage is activated by discovery.
export function possibleUses(id: string): ModelUse[] {
  const n = id.toLowerCase().split("/").pop() ?? "";
  if (/rerank|re-rank/.test(n)) return ["rerank"];
  if (/embed|^bge-|^e5-/.test(n)) return ["embedding"];
  if (
    /(?:^|[-_])(video|veo|sora|kling|seedance|hailuo|vidu|t2v|i2v)(?:[-_.\d]|$)/.test(
      n,
    )
  )
    return ["video"];
  if (
    /gpt-image|nano[-_]?banana|gemini.*image|image-edit|qwen-image-edit|kontext/.test(
      n,
    )
  )
    return /image-edit/.test(n) ? ["edit"] : ["generation", "edit"];
  if (
    /dall-e|^flux|^imagen|^seedream|stable-diffusion|qwen-image|text-to-image/.test(
      n,
    )
  )
    return ["generation"];
  if (/tts|audio|whisper|asr|moderation|transcri/.test(n)) return [];
  if (/vision|[-_]vl|^gpt-4o|^gpt-4\.1|^gpt-[56]|^gemini-|^claude-/.test(n))
    return ["chat", "vision"];
  if (/chat|instruct|^deepseek-|^gpt-|^qwen|^glm-|^llama-|^mistral/.test(n))
    return ["chat"];
  return [];
}
export function discoverChoices(
  ids: string[],
  filter: string,
  usage: ModelUse,
  only: boolean,
) {
  const text = filter.trim().toLowerCase();
  return ids
    .filter((id) => id.toLowerCase().includes(text))
    .map((id) => ({ id, uses: possibleUses(id) }))
    .filter((row) => !only || row.uses.includes(usage))
    .sort(
      (a, b) => Number(b.uses.includes(usage)) - Number(a.uses.includes(usage)),
    );
}
