import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import type { LibraryDocument } from "../library";
import { imageName, label } from "../library/mediaTypes";
import { translate as t } from "../i18n";

export type NoteSelection = { note: string; revision: string; start: number };

export type Reference = {
  noteSource?: { target: NoteSelection; hash: string };
  url: string;
  name: string;
  source?: { projectId: string; documentId: string; hash: string };
  parentRequest?: string;
};

export async function readImageReference(
  doc: LibraryDocument,
): Promise<Reference> {
  const { url, hash } = await invoke<{ url: string; hash: string }>(
    "assistant_image_preview",
    { projectId: doc.projectId, documentId: doc.id },
  );
  if (!url || !hash)
    throw Error(t("图片预览不可用", "Image preview unavailable"));
  return {
    url,
    name: label(doc.title),
    source: { projectId: doc.projectId, documentId: doc.id, hash },
  };
}

export default function ImageEditReference({
  documents,
  initial,
  initialHash,
  reference,
  disabled,
  onChange,
  onError,
  onLoading,
}: {
  documents: LibraryDocument[];
  initial?: LibraryDocument;
  initialHash?: string;
  reference: Reference | null;
  disabled: boolean;
  onChange: (r: Reference | null) => void;
  onError: (s: string) => void;
  onLoading: (b: boolean) => void;
}) {
  const sequence = useRef(0);
  // The route's starting image is an initial value for this mount, not a controlled selection.
  const [starting] = useState(() => ({
    doc: reference ? undefined : initial,
    hash: initialHash,
  }));
  const [selected, setSelected] = useState(
    reference?.source?.documentId ?? starting.doc?.id ?? "",
  );
  async function load(read: () => Promise<Reference | null>) {
    const token = ++sequence.current;
    onLoading(true);
    onError("");
    onChange(null);
    try {
      const r = await read();
      if (sequence.current === token) onChange(r);
    } catch (e) {
      if (sequence.current === token) onError(String(e));
    } finally {
      if (sequence.current === token) onLoading(false);
    }
  }
  useEffect(() => {
    const doc = starting.doc;
    if (doc)
      void load(async () => {
        const result = await readImageReference(doc);
        if (starting.hash && result.source?.hash !== starting.hash) {
          setSelected("");
          throw Error(
            t(
              "参考图已更新，请重新选择。",
              "The reference image changed. Choose it again.",
            ),
          );
        }
        return result;
      });
    return () => {
      sequence.current++;
    };
    // Open a managed reference once. Choosing another image is an explicit action.
  }, [starting]);
  async function pickFile() {
    const path = await open({
      multiple: false,
      filters: [
        {
          name: t("图片", "Images"),
          extensions: ["png", "jpg", "jpeg", "webp", "heic", "heif", "gif"],
        },
      ],
    });
    if (typeof path !== "string") return;
    setSelected("");
    await load(async () => ({
      url: await invoke<string>("media_preview", { path }),
      name: path.split(/[\\/]/).pop() || t("本地图片", "Local image"),
    }));
  }
  return (
    <div className="image-gen-reference">
      <div className="image-gen-inputs">
        <label>
          {t("空间图片", "Space image")}
          <select
            value={selected}
            disabled={disabled}
            onChange={(e) => {
              setSelected(e.target.value);
              const doc = documents.find((d) => d.id === e.target.value);
              void load(async () => (doc ? readImageReference(doc) : null));
            }}
          >
            <option value="">{t("选择参考图…", "Choose a reference…")}</option>
            {documents
              .filter((d) => d.status === "ready" && imageName(d.path))
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {label(d.title)}
                </option>
              ))}
          </select>
        </label>
        <button
          type="button"
          disabled={disabled}
          onClick={() => void pickFile().catch((e) => onError(String(e)))}
        >
          {t("选择本地图片", "Choose local image")}
        </button>
      </div>
      {reference && (
        <figure className="image-gen-preview">
          <img src={reference.url} alt={reference.name} />
          <figcaption>{reference.name}</figcaption>
        </figure>
      )}
    </div>
  );
}
