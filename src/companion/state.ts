import { invoke } from "../platform/ipc";

export function loadCompanionState() {
  return invoke("companion_state");
}
