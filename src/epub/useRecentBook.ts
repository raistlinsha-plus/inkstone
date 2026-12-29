import { useEffect, useState } from "react";
import { invoke } from "../platform/ipc";
export function useRecentBook(active: boolean) {
  const [recentBook, book] = useState<import("./book").Summary>();
  useEffect(() => {
    if (!active) return;
    let live = true;
    const read = () =>
      void invoke("epub_shelf")
        .then((rows) => {
          if (live) book(rows?.[0]);
        })
        .catch(() => {});
    read();
    window.addEventListener("inkstone:books-closed", read);
    return () => {
      live = false;
      window.removeEventListener("inkstone:books-closed", read);
    };
  }, [active]);
  return active ? recentBook : undefined;
}
