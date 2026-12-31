import { useEffect, useState } from "react";
import { invoke } from "../platform/ipc";
import type { Summary } from "./book";

export const booksChanged = "inkstone:books-closed";
export function openBookFile(row: Summary) {
  window.dispatchEvent(
    new CustomEvent("inkstone:books", { detail: { id: row.id } }),
  );
}
export function useBookFiles(active: boolean) {
  const [files, update] = useState<Summary[]>([]);
  useEffect(() => {
    if (!active) return;
    let seq = 0;
    function read() {
      const ticket = ++seq;
      void invoke("epub_files")
        .then((rows) => {
          if (ticket === seq) update(rows ?? []);
        })
        .catch(() => {
          if (ticket === seq) update([]);
        });
    }
    read();
    window.addEventListener(booksChanged, read);
    return () => {
      ++seq;
      window.removeEventListener(booksChanged, read);
    };
  }, [active]);
  return active ? files : [];
}
