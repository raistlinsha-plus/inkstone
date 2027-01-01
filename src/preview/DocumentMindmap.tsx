import { useMemo, useState } from "react";
import {
  documentOutline,
  previewSection,
  type OutlineChange,
} from "../content/documentOutline";
import { type MindStyle, mindNodeLimit } from "../content/editableMind";
import { translate as t } from "../i18n";
import EditableMindCanvas from "./EditableMindCanvas";
import MindBranches from "./MindBranches";
import ModalDialog from "../ModalDialog";
import { readMarkdownMind } from "../content/markdownMind";
import { flattenMind, outlineTree } from "../content/mindmap";

type Props = {
  title: string;
  source: string;
  viewKey: string;
  onApply: (base: string, next: string) => void;
  onError: (message: string) => void;
  onHistory: (back: boolean) => void;
  onLocate: (line: number) => void;
  onOpenSource?: () => void;
};
export default function DocumentMindmap({
  title,
  source,
  viewKey,
  onApply,
  onError,
  onHistory,
  onLocate,
  onOpenSource,
}: Props) {
  const outline = useMemo(
    () => documentOutline(source, title),
    [source, title],
  );
  const tree = useMemo(() => {
    if (outline.sections.length) return outline.tree;
    const fallback = readMarkdownMind(source, title);
    const visit = (node: typeof fallback) => {
      node.editable = false;
      node.movable = false;
      node.children.forEach(visit);
    };
    visit(fallback);
    return fallback;
  }, [outline, source, title]);
  const [review, show] = useState<OutlineChange>();
  const [selected, select] = useState<{ source: string; id: string }>();
  const [style, setStyle] = useState<MindStyle>("minimal");
  if (outline.sections.length >= mindNodeLimit)
    return <MindBranches tree={tree} open={onOpenSource} />;
  function submit() {
    if (!review || review.base !== source) return;
    try {
      onApply(review.base, review.source);
      select({ source: review.source, id: review.selection });
      show(undefined);
    } catch (e) {
      show(undefined);
      onError(String(e));
    }
  }
  return (
    <>
      <EditableMindCanvas
        tree={tree}
        source={source}
        viewKey={viewKey + ":outline"}
        style={style}
        sections={outline.safe ? "edit" : "read"}
        sectionSelection={selected?.source === source ? selected.id : undefined}
        onStyle={setStyle}
        onHistory={onHistory}
        onError={onError}
        onChange={(edit) => {
          const change = previewSection(source, title, edit);
          show(change);
          return { source, selection: edit.id };
        }}
        onLocateNode={(id) => {
          const section = outline.sections.find((n) => n.id === id);
          onLocate(
            section?.line ??
              flattenMind(outlineTree(source)).find((n) => n.id === id)?.line ??
              1,
          );
        }}
      />
      {!!review && (
        <ModalDialog
          className="section-review"
          label={review.caption}
          onClose={() => show(undefined)}
        >
          <strong>{review.caption}</strong>
          <div className="section-review-diff">
            <section>
              <small>{t("当前", "Before")}</small>
              <pre>{review.before}</pre>
            </section>
            <section>
              <small>{t("修改后", "After")}</small>
              <pre>{review.after}</pre>
            </section>
          </div>
          <small>
            {review.base !== source
              ? t(
                  "原文已变化，请重新选择章节。",
                  "Source changed. Select the section again.",
                )
              : review.moving
                ? t(
                    "包含正文与全部子章节，可一次撤销。",
                    "Includes the body and subsections. Undo in one step.",
                  )
                : t("仅修改本行标题。", "Only this heading changes.")}
          </small>
          <div className="modal-actions">
            <button className="button" onClick={() => show(undefined)}>
              {t("取消", "Cancel")}
            </button>
            <button
              className="button primary"
              disabled={review.base !== source}
              onClick={submit}
            >
              {t("应用到原文", "Apply to note")}
            </button>
          </div>
        </ModalDialog>
      )}
    </>
  );
}
