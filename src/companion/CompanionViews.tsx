import { Scale, PondJourney } from "./PondView";
import CharacterSprite from "./CharacterSprite";
import { msg, translate } from "../i18n";
import { Check, LockKeyhole } from "lucide-react";
import { characterArt, cgArt } from "./art";
import motuanBonusArt from "./assets/motuan-pilot-cg.svg";
import {
  chapterLabel,
  characterProfiles,
  roleLevel,
  stageNames,
  type CharacterId,
  type Snapshot,
  type StoryEpisode,
} from "./types";
export function CharacterPicker({
  pond,
  selected,
  onSelect,
}: {
  pond?: Snapshot["pond"];
  selected: CharacterId;
  onSelect: (id: CharacterId) => void;
}) {
  return (
    <>
      <div className="companion-character-grid pond-cast">
        {(Object.keys(characterProfiles()) as CharacterId[]).map((id) => (
          <button
            type="button"
            key={id}
            disabled={id === "aji" && !pond?.unlocked}
            aria-pressed={selected === id}
            className={selected === id ? "selected" : ""}
            onClick={() => onSelect(id)}
          >
            {id === "aji" && !pond?.unlocked ? (
              <Scale />
            ) : (
              <CharacterSprite
                role={id}
                mood={selected === id ? "happy" : "idle"}
                animate={false}
                outfit={0}
              />
            )}
            <h3>{characterProfiles()[id].name}</h3>
            <small>{characterProfiles()[id].description}</small>
            <p>
              {id === "aji" && !pond?.unlocked
                ? translate("七个有效日解锁", "Unlock in seven active days")
                : characterProfiles()[id].quote}
            </p>
          </button>
        ))}
      </div>
      {pond && <PondJourney pond={pond} />}
      <p>{msg("同伴默认安静陪读，动作可在设置中开启。你可以随时更换同伴。")}</p>
    </>
  );
}
function chapterAvailability(snapshot: Snapshot, stage: number) {
  const progress = snapshot.roles[snapshot.settings.characterId];
  const label = chapterLabel(progress, stage);
  if (label) return label;
  if (stage === snapshot.eligible || stage === 0)
    return snapshot.settings.enabled
      ? msg("可以开始阅读")
      : msg("开启陪伴后可读");

  const missing: string[] = [];
  const previous = stage - 1;
  if (!progress?.read.includes(previous))
    missing.push(
      translate(
        `读完或跳过「${stageNames()[previous]}」`,
        `finish or skip “${stageNames()[previous]}”`,
      ),
    );
  const events = (stage === 1 ? 3 : 8) - snapshot.events;
  const days = (stage === 1 ? 2 : 5) - snapshot.days;
  if (events > 0)
    missing.push(translate(`${events} 条经历`, `${events} more experience(s)`));
  if (days > 0)
    missing.push(translate(`${days} 个经历记录日`, `${days} distinct day(s)`));
  if (stage === 2 && snapshot.hasRevision === false)
    missing.push(msg("一次复盘"));
  return missing.length
    ? translate(
        `还需${missing.join("、")}`,
        `Still needed: ${missing.join(", ")}`,
      )
    : msg("等待解锁");
}

export function GrowthOverview({
  snapshot,
  busy,
  onStory,
  onPlay,
}: {
  onPlay?: () => void;
  snapshot: Snapshot;
  busy: boolean;
  onStory: (stage: number) => void;
}) {
  const role = snapshot.settings.characterId,
    r = characterProfiles()[role],
    progress = snapshot.roles[role],
    level = roleLevel(progress);
  const next = stageNames().findIndex((_, i) => !progress?.read.includes(i));
  return (
    <>
      <div className="companion-profile">
        <div className="stage-portrait" role="img" aria-label={r.name}>
          <CharacterSprite
            role={role}
            outfit={progress?.outfit ?? level}
            mood="reading"
            animate={false}
          />
        </div>
        <div>
          <h3>
            {r.name} · {stageNames()[level]}
          </h3>
          <p>{r.description}</p>
          <p className="growth-hint">
            {!snapshot.settings.enabled
              ? translate(
                  "可以先去小书房玩一会儿，成长记录已暂停。",
                  "Visit the study for a while. Growth is paused.",
                )
              : next < 0
                ? translate(
                    "故事都已收藏，随时可以重读。",
                    "Your stories are ready to revisit.",
                  )
                : snapshot.eligible === next
                  ? translate("有一段新故事等你翻开。", "A new story is ready.")
                  : next === 2 && !snapshot.hasRevision
                    ? translate(
                        "下次修改笔记后，试着留下一次复盘。",
                        "Try recording a review after your next edit.",
                      )
                    : translate(
                        "修改并保存一篇笔记，再确认记录本次完成。",
                        "Edit and save a note, then confirm the experience.",
                      )}
          </p>
          {snapshot.settings.enabled && next>=0 && snapshot.eligible!==next && <p>{stageNames()[next]} · {chapterAvailability(snapshot,next)}{next===2 && !snapshot.hasRevision && translate(" · 选择已有经历的笔记修改、保存，再记录复盘。"," · Edit and save a previously recorded note, then record a review.")}</p>}
          {onPlay && (
            <button className="growth-visit" type="button" onClick={onPlay}>
              {role === "aji"
                ? translate("去小书房接雨珠", "Catch rain in the study")
                : translate("去小书房折纸", "Fold paper in the study")}
            </button>
          )}
        </div>
      </div>
      <details className="growth-stats">
        <summary>
          {translate("成长记录与解锁条件", "Progress and milestones")}
          {" · "}
          {snapshot.events}
          {msg("条有效经历 ·")} {snapshot.days}
          {msg("个不同有效日")}
        </summary>
        <p>{msg("各空间的经历一起计入成长，记录日可以不连续。")}</p>
        {stageNames().map((name, i) => (
          <p key={name}>
            {name} · {chapterAvailability(snapshot, i)}
          </p>
        ))}
      </details>
      <ol className="companion-stage-list">
        {stageNames().map((n, i) => (
          <li key={n}>
            <strong>{n}</strong>
            <span>
              {i === next && msg("下一章 · ")}
              {i >= 1 && !progress?.read.includes(i) && snapshot.eligible !== i
                ? i === next
                  ? translate("等待下一次相遇", "A new encounter awaits")
                  : translate("故事未开启", "Story locked")
                : chapterAvailability(snapshot, i)}
            </span>
            <button
              disabled={
                busy ||
                (!progress?.read.includes(i) &&
                  (!snapshot.settings.enabled || snapshot.eligible !== i))
              }
              onClick={() => onStory(i)}
            >
              {progress?.outcomes?.[i] === "read" ? msg("重读") : msg("阅读")}
            </button>
          </li>
        ))}
      </ol>
      {next === 2 && snapshot.hasRevision === false && (
        <p>
          {msg(
            "复盘时，选一篇已有经历的文档，修改并保存，再将这次经历记为「复盘」。",
          )}
        </p>
      )}
    </>
  );
}
export function AlbumCards({
  role,
  read,
  episodes,
  onOpen,
  onOpenMotuanBonus,
}: {
  role: CharacterId;
  read: number[];
  episodes: StoryEpisode[];
  onOpen: (stage: number) => void;
  onOpenMotuanBonus: () => void;
}) {
  const motuanBonusUnlocked = read.includes(1);
  return (
    <>
      <p>{msg("读完或跳过「相识」「同行」后，对应的故事插画会收进相册。")}</p>
      <p>{translate("故事插画只供回看，页边形象可在设置中选择。","View illustrations here. Choose a reading companion outfit in settings.")}</p>
      <div className="companion-album">
        {[1, 2].map((n) => (
          <button
            type="button"
            key={n}
            disabled={!read.includes(n)}
            onClick={() => onOpen(n)}
          >
            {read.includes(n) ? (
              <img
                src={cgArt(role, n)}
                alt={`${characterProfiles()[role].name} ${stageNames()[n]}`}
                loading="lazy"
              />
            ) : (
              <span className="motuan-bonus-placeholder" aria-hidden="true">
                <LockKeyhole size={24} />
              </span>
            )}
            <strong>{episodes[n].title}</strong>
            <small>
              {read.includes(n)
                ? msg("已解锁 · 点击查看")
                : translate(
                    `读完或跳过「${stageNames()[n]}」后解锁`,
                    `Unlocks after reading or skipping “${stageNames()[n]}”`,
                  )}
            </small>
          </button>
        ))}
        {role === "motuan" && (
          <button
            type="button"
            disabled={!motuanBonusUnlocked}
            onClick={onOpenMotuanBonus}
          >
            {motuanBonusUnlocked ? (
              <img src={motuanBonusArt} alt="" loading="lazy" />
            ) : (
              <span className="motuan-bonus-placeholder" aria-hidden="true">
                <LockKeyhole size={24} />
              </span>
            )}
            <strong>{motuanBonusTitle}</strong>
            <small>
              {motuanBonusUnlocked
                ? msg("相识纪念 · 已解锁")
                : msg("相识纪念 · 读完或跳过「相识」后解锁")}
            </small>
          </button>
        )}
      </div>
    </>
  );
}

export const motuanBonusTitle = "墨团 · 纸签下的午后";

export function MotuanBonusScene() {
  return (
    <figure className="companion-full-cg motuan-bonus-scene">
      <img
        src={motuanBonusArt}
        alt={msg("墨团在圆窗旁打盹，摊开的书页里夹着一枚叶纹纸签")}
      />
      <figcaption>
        {msg("相识纪念 · 午后的光落在书脊上，墨团替你守着翻到的这一页。")}
      </figcaption>
    </figure>
  );
}

export function StoryContent({
  role,
  episode,
  stage,
  busy,
  choice,
  lockedChoice,
  onChoice,
}: {
  role: CharacterId;
  episode: StoryEpisode;
  stage: number;
  busy: boolean;
  choice: string | null;
  lockedChoice: boolean;
  onChoice: (id: string) => void;
}) {
  const r = characterProfiles()[role];
  return (
    <>
      <figure className="companion-scene">
        <img
          src={stage === 0 ? characterArt(role, 0) : cgArt(role, stage)}
          alt={translate(
            `${r.name} ${episode.title}预览插画`,
            `${r.name} · ${episode.title} preview illustration`,
          )}
        />
        <figcaption>
          {r.name} · {stageNames()[stage]} {msg("· 固定剧情，离线可读")}
        </figcaption>
      </figure>
      <div className="companion-prose">
        {episode.paragraphs.map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </div>
      {stage === 2 && (
        <div className="companion-story-choices">
          {episode.choices.map((c) => (
            <button
              key={c.id}
              aria-pressed={choice === c.id}
              disabled={busy || lockedChoice}
              onClick={() => onChoice(c.id)}
            >
              {choice === c.id && <Check size={14} />} {c.label}
            </button>
          ))}
        </div>
      )}
      {stage === 2 && choice && (
        <p className="companion-choice-result">
          {episode.choices.find((c) => c.id === choice)?.result}
          <br />
          {msg("两种方式同等推进，故事将回到共同主线。")}
        </p>
      )}
    </>
  );
}
