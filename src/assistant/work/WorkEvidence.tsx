import { invoke } from "../../platform/ipc";
import { useState } from "react";
import { translate as t } from "../../i18n";
import { workApi, type WorkEvidence } from "./api";
import WorkDialog from "./WorkDialog";
import type { Sources } from "./WorkComposer";

export function EvidenceDialog({
  inline,
  source,
  workspace,
  close,
}: {
  inline?: boolean;
  source: WorkEvidence;
  workspace?: Sources;
  close: () => void;
}) {
  const [lines, setLines] = useState<string[]>();
  const [unavailable, setUnavailable] = useState(false);
  const [pending, setPending] = useState(false);
  const here =
    !!source.bookId ||
    (!!workspace &&
      source.root === workspace.root &&
      (!source.documentId ||
        workspace.describe?.(source.path || "")?.id === source.documentId));
  async function locate() {
    if (source.bookId && source.chapter && source.paragraph) {
      setPending(true);
      try {
        const { manifest, chapters } = await import("../../epub/book");
        const book = await manifest(
          await invoke("epub_open", { id: source.bookId }),
        );
        if (book.id !== source.bookId) throw Error();
        const values = await chapters(book)(source.chapter - 1);
        const index = source.paragraph - 1;
        const body = values[index]?.text;
        if (!body || source.quotes.some((q) => !body.includes(q.text)))
          throw Error();
        setLines([body, values[index + 1]?.text || ""]);
      } catch {
        setUnavailable(true);
      } finally {
        setPending(false);
      }
      return;
    }
    if (!source.root || !source.path || !workspace || !here) return;
    setPending(true);
    try {
      const data = await workApi.document(source.path, source.root);
      if (
        !workspace.sameSpace() ||
        data.missing ||
        data.hash !== source.version ||
        data.path !== source.path
      )
        setUnavailable(true);
      else setLines(data.content.split(/\r?\n/));
    } catch {
      setUnavailable(true);
    } finally {
      setPending(false);
    }
  }
  const content = (
    <>
      <p className="work-source-meta">
        {source.url}
        {source.bookId &&
          t(
            "第 " + source.chapter + " 章 · 第 " + source.paragraph + " 段",
            "Chapter " + source.chapter + " · ¶" + source.paragraph,
          )}
        {!!source.page && t("第 " + source.page + " 页", "Page " + source.page)}
        {source.version && " · " + source.version.slice(0, 10)}
      </p>
      <p>{t("工作时读取的摘录", "Excerpts read during this run")}</p>
      {(source.path || source.bookId) && here && !unavailable && !lines && (
        <button type="button" disabled={pending} onClick={() => void locate()}>
          {t("定位原文并显示上下文", "Locate in original")}
        </button>
      )}
      {(source.path || source.bookId) && (!here || unavailable) && (
        <p role="status">
          {t(
            "原文已变动或当前空间不可用，保留工作时的摘录。",
            "The original changed or is unavailable in this space. Showing the saved excerpt.",
          )}
        </p>
      )}
      {source.quotes.map(({ line, text }, i) => {
        const original = lines?.[line - 1],
          at = original?.indexOf(text) ?? -1;
        return (
          <blockquote className="work-source-quote" key={i}>
            {!source.bookId && (
              <small>{t("第 " + line + " 行", "Line " + line)}</small>
            )}
            {here && lines && original && at >= 0 ? (
              <>
                <span>{lines[line - 2]?.slice(-200)}</span>
                {original.slice(Math.max(0, at - 180), at)}
                <mark>{text}</mark>
                {original.slice(at + text.length, at + text.length + 180)}
                <span>{lines[line]?.slice(0, 200)}</span>
              </>
            ) : (
              text
            )}
          </blockquote>
        );
      })}
    </>
  );
  return inline ? (
    content
  ) : (
    <WorkDialog title={"[" + source.id + "] " + source.label} close={close}>
      {content}
    </WorkDialog>
  );
}
