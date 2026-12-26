import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Globe,
  Link2,
  Link2Off,
} from "lucide-react";
import { useLocale } from "../i18n";
import { invoke } from "../platform/ipc";
import type { SearchResult } from "../types";
import { publicCitationUrl } from "./sourceDisplay";
import "./web-links.css";

export const containsUrl = (text: string) => /https?:\/\//i.test(text);

// This calls the same offline parser as the native reader. There is no DNS,
// site preview or external service request while the user is editing.
export function useLinkPreview(text: string) {
  const [preview, setPreview] = useState<{
    key: string;
    hosts: string[] | null;
    denied: boolean;
    offline?: boolean;
    github?: boolean;
  }>();
  useEffect(() => {
    if (!containsUrl(text)) return;
    let live = true;
    const timer = window.setTimeout(() => {
      void invoke("preview_public_links", { question: text }).then(
        (result) => {
          if (live)
            setPreview({
              key: text,
              hosts: result?.hosts ?? null,
              denied: false,
              offline: result?.offline,
              github: result?.github,
            });
        },
        () => {
          if (live) setPreview({ key: text, hosts: null, denied: true });
        },
      );
    }, 100);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [text]);
  if (
    !containsUrl(text) ||
    preview?.key !== text ||
    (!preview.denied && !preview.hosts)
  )
    return null;
  return preview;
}

export function LinkPreview({ preview, blocked, off }: {
  preview: NonNullable<ReturnType<typeof useLinkPreview>>;
  blocked: boolean;
  off: boolean;
}) {
  const { t } = useLocale();
  const hosts = preview.hosts ?? [];
  const names = [...new Set(preview.github ? [...hosts, "api.github.com"] : hosts)].join(" · ");
  const note = blocked
    ? t(
        "本轮资料规则禁止访问网页",
        "Source rules block web access for this turn",
      )
    : off || preview.offline
      ? t("本轮不读取链接", "Links will not be opened this turn")
      : preview.denied
        ? t("暂时无法预览链接", "Link preview unavailable")
        : !hosts.length
          ? t(
              "请使用公开 HTTPS 链接，不要包含登录信息或密钥。",
              "Use a public HTTPS link without credentials or keys.",
            )
          : "";
  const hint = t(
    "发送后访问链接，网页摘录会发给所选模型。每次最多读取 3 个链接。",
    "On send, excerpts from up to 3 links go to your selected model.",
  );
  return (
    <section
      className="web-link-preview"
      data-paused={!!note}
      role="status"
      title={note || hint}
    >
      {note ? (
        <Link2Off size={15} aria-hidden />
      ) : (
        <Link2 size={15} aria-hidden />
      )}
      {note ? (
        <span>{note}</span>
      ) : (
        <>
          <span className="web-link-hosts" dir="ltr" title={names}>
            {names}
          </span>
          <span>
            {t("发送后读取，摘录发给模型", "On send, excerpts go to the model")}
          </span>
        </>
      )}
    </section>
  );
}

export function WebReadReceipt({
  sources,
  onOpen,
}: {
  sources: SearchResult[];
  onOpen: (source: SearchResult, trigger: HTMLButtonElement) => void;
}) {
  const { t } = useLocale();
  const rows = sources.flatMap((source) => {
    if (source.external?.kind !== "web") return [];
    const url = publicCitationUrl(source.external.url);
    return url ? [{ source, host: new URL(url).hostname }] : [];
  });
  if (!rows.length) return null;
  const sites = [...new Set(rows.map((row) => row.host))].join(" · ");
  return (
    <details className="web-read-receipt">
      <summary>
        <Check size={14} aria-hidden />
        <span>
          {t("已读取网页", "Pages read")} · {rows.length}
        </span>
        <bdi title={sites}>{sites}</bdi>
        <ChevronDown size={14} aria-hidden />
      </summary>
      <div>
        {rows.map(({ source, host }) => (
          <button
            type="button"
            key={source.external!.citation}
            onClick={(e) => onOpen(source, e.currentTarget)}
            title={t("查看网页来源", "View web source")}
          >
            <Globe size={14} aria-hidden />
            <span dir="auto">{source.title || host}</span>
            <bdi dir="ltr">{host}</bdi>
            <ChevronRight size={14} aria-hidden />
          </button>
        ))}
      </div>
    </details>
  );
}
