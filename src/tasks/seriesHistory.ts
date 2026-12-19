import type { CalendarDocument } from "../content/calendar";
import { personalPrefix } from "./personal";
import type { CalendarPatch } from "../calendar/ProjectCalendar";
import { translate as t } from "../i18n";

/** Resolve the before-images once, before the first write. Only a genuinely
 * new occurrence can have an empty undo payload (deletion). */
export function seriesHistory(
  documents: CalendarDocument[],
  patch: CalendarPatch,
) {
  const originals = new Map(
    documents
      .filter((d) => d.personal)
      .map((d) => [d.documentId.slice(personalPrefix.length), d]),
  );
  const changes = [
    {
      id: patch.documentId.slice(personalPrefix.length),
      expectedHash: patch.expectedHash,
      content: patch.content,
    },
    ...(patch.occurrences ?? []).map((row) => ({
      ...row,
      expectedHash: row.expectedHash ?? "",
    })),
  ];
  const before = changes.map(({ id, expectedHash }) => {
    const old = originals.get(id);
    if ((old?.hash ?? "") !== expectedHash)
      throw Error(
        t(
          "重复任务已变化，请刷新后再改期。",
          "A recurring task changed. Refresh before rescheduling.",
        ),
      );
    return old?.content ?? "";
  });
  return {
    changes,
    undo: (hashes: string[]) =>
      changes.map(({ id }, i) => ({
        id,
        expectedHash: hashes[i],
        content: before[i],
      })),
  };
}
