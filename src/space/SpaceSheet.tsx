import type { LibraryDocument, LibraryProject, LibraryView } from "../library";
import type { AnswerSourceLink } from "../content/answerSourceLink";
import GraphPanel from "../knowledge/graph/GraphPanel";
import Attributes from "../knowledge/Attributes";

export type Sheet = "graph" | "properties";
type Openers = {
  onOpen: (document: LibraryDocument) => void;
  onGraphSource?: (target: AnswerSourceLink) => void;
};
export type SpaceLibrary = Openers & {
  view: LibraryView;
  onBeforeAction: () => Promise<boolean>;
  onRefresh: () => Promise<void>;
  onMutationBusy: (busy: boolean) => void;
  onSpaceRename: (id: string, title: string) => void;
};

export function eligibleNotes(documents: LibraryDocument[], id: string) {
  return documents.filter(
    (d) =>
      d.projectId === id &&
      d.status === "ready" &&
      /\.(?:md|txt|markdown)$/i.test(d.path),
  );
}

// Both space management and a document selection use the same permissions
// and source routing. Never substitute a different space for a missing one.
export default function SpaceSheet({
  project,
  documents,
  kind,
  initial = [],
  onOpen,
  onGraphSource,
  onClose,
}: Openers & {
  project: LibraryProject;
  documents: LibraryDocument[];
  kind: Sheet;
  initial?: string[];
  onClose: () => void;
}) {
  if (project.archived) return null;
  const docs = eligibleNotes(documents, project.id);
  const props = { docs, projectId: project.id, initial, onOpen, onClose };
  return kind === "graph" ? (
    <GraphPanel
      key={project.id}
      {...props}
      title={project.title}
      onGraphSource={onGraphSource}
    />
  ) : (
    <Attributes key={project.id} {...props} />
  );
}
