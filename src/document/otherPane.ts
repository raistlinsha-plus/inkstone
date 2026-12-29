// Synchronise operations outside the document editor without sharing editor state.
let current: ((path?: string, project?: string) => boolean) | undefined;
export function otherPaneBusy(path?: string, project?: string) {
  return current?.(path, project) ?? false;
}
export function registerOtherPane(check: NonNullable<typeof current>) {
  current = check;
  return () => {
    if (current === check) current = undefined;
  };
}
