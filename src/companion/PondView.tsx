import { useState } from "react";
import { Droplet, Cloud, ChevronRight } from "lucide-react";
import { translate as t } from "../i18n";
import type { Pond, PondAction } from "./pond";
import "./pond.css";

export function Scale() {
  return (
    <svg
      className="pond-scale"
      viewBox="0 0 32 32"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <path
        fill="#4d716e"
        d="M14 4h4v2h4v3h3v4h2v7h-2v3h-3v2h-4v2h-4v-2h-4v-2H7v-3H5v-7h2V9h3V6h4z"
      />
      <path
        fill="#8eb7ac"
        d="M14 6h4v2h3v3h3v5h1v3h-3v3h-4v2h-4v-2h-4v-3H7v-3h1v-5h3V8h3z"
      />
      <path
        fill="#d7ece3"
        d="M14 8h3v2h-3v2h-2v4h-2v-5h2V9h2zM8 16h3v2h3v2h4v-2h4v-2h2v3h-2v2h-4v2h-4v-2h-3v-2H8z"
      />
    </svg>
  );
}

export function PondJourney({
  pond,
  study = false,
  onChoose,
}: {
  pond: Pond;
  study?: boolean;
  onChoose?: () => void;
}) {
  const { days, unlocked, enabled } = pond;
  return (
    <details className="pond-journey">
      <summary>
        <Scale />
        <span>
          {unlocked
            ? t("阿霁已解锁", "Aji is ready")
            : t("砚池里的鳞片", "A scale in the ink pond")}
        </span>
        <span className="pond-days" aria-hidden="true">
          {Array.from({ length: 7 }, (_, i) => (
            <i data-active={i < days} key={i} />
          ))}
        </span>
        <span>
          {days}/7 {t("天", "days")}
          {!enabled && !unlocked ? t(" · 已暂停", " · Paused") : ""}
        </span>
        <ChevronRight size={14} />
      </summary>
      <p>
        {t(
          "阿霁互动日和经历记录日分别统计。保存笔记、完成任务、发起问答或在小书房互动，每个自然日记一次。累计七天即可选择阿霁，不必连续。",
          "Save a note, finish a task, ask a question or play in the study. Any seven distinct local days unlock Aji.",
        )}
      </p>
      {study && days >= 3 && (
        <div className="pond-glimpse">
          <svg
            viewBox="0 0 64 32"
            shapeRendering="crispEdges"
            aria-hidden="true"
          >
            <path
              fill="#8bb9ad"
              d="M9 15h44v2H9zM5 17h4v3H5zM53 17h4v3h-4zM9 20h44v2H9zM18 25h26v2H18z"
            />
            <path fill="#437773" d="M16 16h30v3H16z" />
            {days >= 5 && (
              <>
                <path
                  fill="#284b47"
                  d="M21 5h4v4h3v4h2v4h-6v-5h-3zM36 5h4v8h-3v4h-5v-6h4z"
                />
                <path
                  fill="#f1c574"
                  d="M22 6h2v4h3v4h-2v-3h-3zM37 6h2v6h-2zM34 12h3v2h-3z"
                />
              </>
            )}
          </svg>
          <div>
            <p>
              {t(
                "第三天，砚池漾开一圈涟漪。",
                "Day 3 · A ripple crossed the pond.",
              )}
            </p>
            {days >= 5 && (
              <p>
                {t(
                  "第五天，一对小角悄悄露了出来。",
                  "Day 5 · Two tiny horns peeked out.",
                )}
              </p>
            )}
          </div>
        </div>
      )}
      {unlocked && onChoose && (
        <button type="button" onClick={onChoose}>
          {t("去见阿霁", "Meet Aji")}
        </button>
      )}
    </details>
  );
}
export function PondSettings({
  pond,
  busy,
  onChange,
}: {
  pond: Pond;
  busy: boolean;
  onChange: (action: PondAction) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="companion-presence pond-settings">
      <label className="companion-check">
        <input
          type="checkbox"
          disabled={busy}
          checked={pond.enabled}
          onChange={() => onChange(pond.enabled ? "pause" : "resume")}
        />
        {t("记录阿霁的解锁进度", "Track Aji’s unlock progress")} · {pond.days}/7
      </label>
      <p>
        {t(
          "仅在本机保留最多七个有效日期。暂停保留进度，清除会暂停记录、收回阿霁和云纹，保留已有经历。",
          "Only seven dates are kept locally. Pause to keep progress. Clear pauses tracking and locks Aji and the cloud again, keeping your memories.",
        )}
      </p>
      {!confirm ? (
        <button type="button" disabled={busy} onClick={() => setConfirm(true)}>
          {t("清除解锁进度", "Clear unlock progress")}
        </button>
      ) : (
        <div className="pond-confirm">
          <button type="button" onClick={() => setConfirm(false)}>
            {t("取消", "Cancel")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              onChange("clear");
              setConfirm(false);
            }}
          >
            {t("确认清除并暂停", "Clear and pause")}
          </button>
        </div>
      )}
    </div>
  );
}

export function RainDrops({
  count,
  onCollect,
  cloud,
}: {
  count: number;
  onCollect: () => void;
  cloud: boolean;
}) {
  return (
    <>
      {cloud && (
        <div
          className="pond-cloud"
          title={t("收藏 · 云纹", "Keepsake · Cloud")}
        >
          <Cloud size={28} fill="#eff7ed" />
          <span>{t("云纹", "Cloud")}</span>
        </div>
      )}
      {count < 3 && (
        <button
          type="button"
          className="pond-drop"
          style={{
            left: ["26%", "64%", "42%"][count],
            top: ["34%", "29%", "6%"][count],
          }}
          aria-label={t("接雨珠", "Catch a drop") + " " + (count + 1) + "/3"}
          onPointerEnter={(e) => {
            if (e.pointerType === "mouse") onCollect();
          }}
          onClick={onCollect}
        >
          <Droplet size={24} fill="#8ee2d1" />
        </button>
      )}
    </>
  );
}
