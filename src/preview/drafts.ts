// Unsaved structure forms live only in this app session. Rendering offscreen or
// switching editor modes must not be interpreted as cancelling the form.
const drafts = new Map<string, { source: string; value: unknown }>();
const limit = 100;
const listeners = new Set<() => void>();
export function subscribeBlockDrafts(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function pendingBlocks(documentKey?: string) {
  return [...drafts.keys()].filter(
    (key) => !documentKey || key.startsWith(documentKey + ":"),
  ).length;
}
function publish() {
  for (const fn of listeners) fn();
}
export function loadBlockDraft<T>(
  key: string | undefined,
  source: string,
): T | undefined {
  if (!key) return undefined;
  const cached = drafts.get(key);
  return cached?.source === source ? (cached.value as T) : undefined;
}
export function saveBlockDraft<T>(
  key: string | undefined,
  source: string,
  value: T | null,
) {
  if (!key) return;
  const previous = drafts.delete(key);
  if (value === null) {
    if (previous) publish();
    return;
  }
  drafts.set(key, { source, value });
  if (drafts.size > limit) drafts.delete(drafts.keys().next().value!);
  if (!previous) publish();
}
export function clearBlockDrafts(scope?: string) {
  for (const key of drafts.keys())
    if (!scope || key.startsWith(scope)) drafts.delete(key);
  publish();
}

export const clearContentDrafts = (prefix: string) => clearBlockDrafts(prefix);
