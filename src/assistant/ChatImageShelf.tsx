import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { LibraryDocument } from "../library";
import { label } from "../library/mediaTypes";
import { translate as t } from "../i18n";

export const conversationImages = (conversationId: string) =>
  invoke<LibraryDocument[]>("image_generation_conversation", {conversationId});

export default function ChatImageShelf({conversation, revision, onOpen, onEdit, disabled}: {
  conversation: string; revision: number; onOpen: (doc: LibraryDocument) => void;
  onEdit: (doc: LibraryDocument) => void; disabled: boolean;
}) {
  const [items, setItems] = useState<LibraryDocument[]>([]);
  useEffect(() => {
    let current = true;
    conversationImages(conversation)
      .then(docs => { if (current) setItems(docs ?? []); })
      .catch(() => { if (current) setItems([]); });
    return () => { current = false; };
  }, [conversation, revision]);
  if (!items.length) return null;
  return <details className="chat-image-shelf">
    <summary>{t("会话配图", "Images saved from this chat")} · {items.length}</summary>
    {items.map(doc => <div key={doc.id}>
      <button type="button" onClick={() => onOpen(doc)}>{label(doc.title)}</button>
      <button type="button" disabled={disabled} onClick={() => onEdit(doc)}>{t("继续改图", "Edit image")}</button>
    </div>)}
  </details>;
}
