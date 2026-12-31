import { readLayoutSetting, writeLayoutSetting } from "../platform/layout";

export type Destination = "documents" | "chat" | "books" | "tasks" | "calendar";
export type StartDestination = "resume" | "desk" | Destination;
export type WorkLocation = {
  destination: Destination;
  conversation?: string;
  project?: string;
};
const lastKey = "inkstone:last-work-location";
const startKey = "inkstone:start-destination";
const pinKey = "inkstone:quick-search:pinned";
const companionPinKey = "inkstone:companion:rail-pinned";

export function companionPinned(): boolean | null {
  const value = readLayoutSetting(companionPinKey);
  return value === "true" || value === "false" ? value === "true" : null;
}
export function rememberCompanionPin(pinned: boolean) {
  writeLayoutSetting(companionPinKey, String(pinned));
}
export function startupPreference(): StartDestination {
  const v = readLayoutSetting(startKey);
  return v === "desk" ||
    v === "documents" ||
    v === "books" ||
    v === "chat" ||
    v === "tasks" ||
    v === "calendar"
    ? v
    : "resume";
}
export function rememberStartup(v: StartDestination) {
  writeLayoutSetting(startKey, v);
}
export function rememberLocation(v: WorkLocation) {
  writeLayoutSetting(lastKey, JSON.stringify(v));
}
export type StartupLocation =
  | WorkLocation
  | { destination: "desk"; project?: string; conversation?: undefined };
export function restoreLocation(
  hasExistingWork: boolean,
  resume = false,
): StartupLocation {
  const preference = resume ? "resume" : startupPreference();
  let saved: WorkLocation | undefined;
  try {
    const v = JSON.parse(readLayoutSetting(lastKey) || "null");
    if (
      v &&
      ["documents", "chat", "books", "tasks", "calendar"].includes(
        v.destination,
      )
    )
      saved = {
        destination: v.destination,
        project: typeof v.project === "string" ? v.project : undefined,
        conversation:
          typeof v.conversation === "string" ? v.conversation : undefined,
      };
  } catch {
    /* Ignore old or incomplete layout values. */
  }
  if (preference === "desk") return { destination: "desk" };
  if (preference !== "resume")
    return {
      ...saved,
      destination: preference,
      conversation:
        saved?.destination === preference ? saved.conversation : undefined,
    };
  if (saved) return saved;
  if (hasExistingWork || resume) return { destination: "documents" };
  return { destination: aiFirstPreference() ? "chat" : "desk" };
}
export function searchPinned() {
  return readLayoutSetting(pinKey) !== "false";
}
export function rememberSearchPin(v: boolean) {
  writeLayoutSetting(pinKey, String(v));
}

export function aiFirstPreference() {
  return readLayoutSetting("inkstone:rail:ai-first") === "true";
}
export function rememberAiFirst(enabled: boolean) {
  writeLayoutSetting("inkstone:rail:ai-first", String(enabled));
}

// Only initialise a blank library. Existing installations keep even implicit 1.x choices.
export function initializeFreshRail() {
  if (
    readLayoutSetting(lastKey) ||
    readLayoutSetting(startKey) ||
    readLayoutSetting("inkstone:rail:v2")
  )
    return;
  if (readLayoutSetting(pinKey) === null) rememberSearchPin(false);
  if (companionPinned() === null) rememberCompanionPin(false);
  if (readLayoutSetting("inkstone:rail:calendar") === null)
    rememberCalendar(true);
  if (readLayoutSetting("inkstone:rail:ai-first") === null)
    rememberAiFirst(true);
  writeLayoutSetting("inkstone:rail:v2", "true");
}
export function compactRail() {
  return readLayoutSetting("inkstone:rail:v2") === "true";
}

export function calendarPinned() {
  return readLayoutSetting("inkstone:rail:calendar") !== "false";
}
export function rememberCalendar(on: boolean) {
  writeLayoutSetting("inkstone:rail:calendar", String(on));
}
export function lastPlanView() {
  return readLayoutSetting("inkstone:plan:last") === "calendar"
    ? "calendar"
    : "tasks";
}
export function rememberPlanView(mode: "calendar" | "tasks") {
  writeLayoutSetting("inkstone:plan:last", mode);
}
