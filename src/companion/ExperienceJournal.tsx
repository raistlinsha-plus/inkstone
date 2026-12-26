import DateField from "../calendar/DateField";
import { msg, translate as t } from "../i18n";
import { useState } from "react";
import {
  characterProfiles,
  type Snapshot,
  type ExperienceCard,
  type Pending,
  type SourceStatus,
  type CharacterId,
} from "./types";
export default function ExperienceJournal({
  snapshot,
  drafts,
  spaces,
  spaceId,
  busy,
  onRetry,
  onCard,
  sourceStatuses,
  onOpenSource,
}: {
  snapshot: Snapshot;
  drafts?: Map<string,string>;
  spaces?: {id:string; title:string}[];
  spaceId: string | null | undefined;
  busy: boolean;
  onRetry: (pending: Pending) => void;
  onOpenSource?: (id: string) => void;
  sourceStatuses?: Record<string, SourceStatus>;
  onCard: (id: string, text: string | null) => Promise<boolean>;
}) {
  const [localDrafts] = useState(() => new Map<string,string>());
  const buffer = drafts ?? localDrafts;
  const draftKey = (card:ExperienceCard) => JSON.stringify([snapshot.generation, card.spaceId,card.id]);
  const [deleting,setDeleting] = useState("");
  const spaceName = (id:string) => spaces?.find(space=>space.id===id)?.title ?? id;
  const pending = snapshot.pending.filter(p=>spaceId && p.receipt.spaceId === spaceId);
  const elsewhere = snapshot.pending.filter(p=>!spaceId || p.receipt.spaceId !== spaceId);
  const [editing, setEditing] = useState<ExperienceCard | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [role, setRole] = useState<CharacterId | "">("");
  const [since, setSince] = useState("");
  const cards = snapshot.cards.filter(
    (c) =>
      (!spaceId || c.spaceId === spaceId) &&
      (!role || c.characterId === role) &&
      (!since || c.day >= since),
  );
  const remove = (id:string,space:string,card?:ExperienceCard) => {
    const key = JSON.stringify([space,id,!!card]);
    if(deleting!==key) return <button disabled={busy || saving} onClick={()=>setDeleting(key)}>{card?msg("删除卡片文字"):msg("删除待存内容")}</button>;
    return <div role="alert">
      <p>{spaceName(space)} · {card?t("删除经历卡，保留成长计数。此操作不可撤销。","Delete the experience card and keep progress. This cannot be undone."):t("删除此空间的待存内容？无法撤销。","Delete pending text in this space? This cannot be undone.")}</p>
      <button autoFocus disabled={busy || saving} onClick={()=>setDeleting("")}>{msg("取消")}</button>
      <button disabled={busy || saving} onClick={async()=>{
        if (saving || (spaceId && space!==spaceId) || (!spaceId && !card)) return;
        setSaving(true);
        try {
          if(await onCard(id,null)){
            if(card)buffer.delete(draftKey(card));
            setDeleting("");
          }
        } finally {setSaving(false)}
      }}>{t("确认删除","Confirm deletion")}</button>
    </div>
  };
  const statuses = {
    current: "来源可用",
    changed: "来源已更新",
    unavailable: "来源不可用",
  } as const;
  return (
    <>
      <h3>{spaceId ? msg("当前空间的经历卡") : msg("所有空间的经历卡")}</h3>
      <p>
        {msg("普通保存不计成长；确认后每日最多两条，同一文档同日只计一次。时区：")}
        {snapshot.timezone}
      </p>
      <div className="companion-journal-filters">
        <label>
          {msg("角色")}
          <select
            value={role}
            onChange={(event) =>
              setRole(event.target.value as CharacterId | "")
            }
          >
            <option value="">{msg("全部角色")}</option>
            {Object.entries(characterProfiles()).map(([id, character]) => (
              <option key={id} value={id}>
                {character.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {msg("起始日期")}
          <DateField filter
            value={since}
            timeZone={snapshot.timezone}
            onChange={setSince}
          />
        </label>
      </div>
      {elsewhere.length>0 && <details>
        <summary>{t("其他空间待存","Pending in other spaces")} · {elsewhere.length}</summary>
        <p>{t("切回所属空间后可查看、重试或删除。","Switch to the owning space to review, retry or delete.")}</p>
        {[...new Set(elsewhere.map(p=>p.receipt.spaceId))].map(id=><p key={id}>{spaceName(id)} · {elsewhere.filter(p=>p.receipt.spaceId===id).length}</p>)}
      </details>}
      {pending.map((p) => (
        <div key={p.token} className="companion-pending-card">
          <p>{msg("经历待保存：")}{p.text}</p>
          <div>
            <button
              disabled={busy || spaceId !== p.receipt.spaceId}
              onClick={() => onRetry(p)}
            >
              {msg("重试保存")}
            </button>
            {remove(p.eventId,p.receipt.spaceId)}
          </div>
        </div>
      ))}
      {!cards.length && (
        <p className="companion-empty">
          {role || since
            ? msg("没有符合筛选条件的经历。")
            : msg("尚未记录经历。完成并保存一份文档后，可主动确认。")}
        </p>
      )}
      {cards.map((c) => (
        <article key={c.id} className="companion-experience">
          {editing?.id === c.id ? (
            <>
              <small>{t("切卡后草稿会保留在本窗口，取消将放弃草稿。","Switching cards keeps the draft in this window. Cancel discards it.")}</small>
              <textarea
                aria-label={msg("修改经历卡")}
                disabled={busy || saving}
                maxLength={160}
                value={editing.text}
                onChange={(e) => {
                  buffer.set(draftKey(c),e.target.value);
                  setEditing({ ...editing, text: e.target.value });
                }}
              />
              <button
                disabled={busy || saving || !editing.text.trim()}
                onClick={async () => {
                  if (saving) return;
                  setSaving(true);
                  setSaveError("");
                  try {
                    if (await onCard(c.id, editing.text)) {buffer.delete(draftKey(c)); setEditing(null);}
                    else setSaveError("修改尚未保存，文字已保留，请重试。");
                  } catch {
                    setSaveError("修改尚未保存，文字已保留，请重试。");
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                {saving ? msg("正在保存…") : msg("保存修改")}
              </button>
              <button disabled={saving} onClick={() => {buffer.delete(draftKey(c));setEditing(null)}}>
                {msg("取消")}
              </button>
              {saveError && <p role="alert">{saveError}</p>}
            </>
          ) : (
            <>
              <small>
                {c.day} · {characterProfiles()[c.characterId]?.name ?? msg("同伴")} ·{" "}
                {c.kind === "revision" ? msg("复盘") : c.kind==="milestone" ? t("里程碑","Milestone") : msg("完成")}
                {spaceId && (
                  <>
                    {" "}
                    ·{" "}
                    {sourceStatuses?.[c.id]
                      ? statuses[sourceStatuses[c.id]]
                      : msg("来源待核验")}
                  </>
                )}
              </small>
              <p>{c.text}</p>
              {buffer.has(draftKey(c)) && <small>{t("有未保存草稿，编辑可继续","Draft available. Edit to resume.")}</small>}
              {onOpenSource && sourceStatuses?.[c.id] === "current" && (
                <button
                  disabled={busy || saving}
                  onClick={() => onOpenSource(c.id)}
                >
                  {msg("打开来源")}
                </button>
              )}
              <button
                disabled={saving}
                onClick={() => {
                  setSaveError("");
                  setDeleting(""); setEditing({ ...c, text: buffer.get(draftKey(c)) ?? c.text });
                }}
              >
                {msg("编辑")}
              </button>
              {remove(c.id,c.spaceId,c)}
            </>
          )}
        </article>
      ))}
    </>
  );
}
