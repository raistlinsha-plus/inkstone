export type Destination = "documents" | "chat" | "tasks" | "calendar";
export type StartDestination = "resume" | "documents" | "chat";
export type WorkLocation = {
  destination: Destination;
  conversation?: string;
  project?: string;
};
const lastKey = "inkstone:last-work-location";
const startKey = "inkstone:start-destination";
const pinKey = "inkstone:quick-search:pinned";

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Optional view preference. */
  }
}
export function startupPreference(): StartDestination {
  const v = read(startKey);
  return v === "documents" || v === "chat" ? v : "resume";
}
export function rememberStartup(v: StartDestination) {
  write(startKey, v);
}
export function rememberLocation(v: WorkLocation) {
  write(lastKey, JSON.stringify(v));
}
export function restoreLocation(hasExistingWork: boolean): WorkLocation {
  const preference = startupPreference();
  let saved: WorkLocation | undefined;
  try {
    const v = JSON.parse(read(lastKey) || "null");
    if (v && ["documents", "chat", "tasks", "calendar"].includes(v.destination))
      saved = {
        destination: v.destination,
        project: typeof v.project === "string" ? v.project : undefined,
        conversation:
          typeof v.conversation === "string" ? v.conversation : undefined,
      };
  } catch {
    /* Ignore old or incomplete layout values. */
  }
  if (preference !== "resume")
    return {
      ...saved,
      destination: preference,
      conversation:
        saved?.destination === preference ? saved.conversation : undefined,
    };
  return saved ?? { destination: hasExistingWork ? "documents" : "chat" };
}
export function searchPinned() {
  return read(pinKey) !== "false";
}
export function rememberSearchPin(v: boolean) {
  write(pinKey, String(v));
}

export function aiFirstPreference() {
  return read("inkstone:rail:ai-first") === "true";
}
export function rememberAiFirst(enabled: boolean) {
  write("inkstone:rail:ai-first", String(enabled));
}
