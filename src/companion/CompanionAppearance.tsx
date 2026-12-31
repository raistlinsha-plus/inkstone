import { Check, MessageCircle, Monitor, PanelTop } from "lucide-react";
import { translate as t } from "../i18n";
import { toggleMiniChat } from "../assistant/MiniChat";
import CharacterSprite from "./CharacterSprite";
import {
  characterProfiles,
  type CharacterId,
  type CompanionSettings,
} from "./types";
import "./appearance.css";

const roles = ["motuan", "aji", "yanzhou", "zhiwei"] as const;
export function CompanionAppearance({
  settings,
  busy,
  pet,
  canRecord,
  onChange,
  onRecord,
  onPet,
  desktop,
  onDesktop,
}: {
  settings: CompanionSettings;
  busy: boolean;
  pet: boolean;
  canRecord: boolean;
  onChange: (patch: Partial<CompanionSettings>) => void;
  onRecord: () => void;
  onPet: (visible: boolean) => void;
  desktop?: boolean | null;
  onDesktop: () => void;
}) {
  const rolesById = characterProfiles();
  const current = settings.enabled ? settings.characterId : null;
  const label = (id: CharacterId | null) =>
    id ? rolesById[id].name : t("无", "None");
  const avatar = (id: CharacterId | null) =>
    id ? (
      <CharacterSprite role={id} outfit={0} animate={false} mood="idle" />
    ) : (
      <MessageCircle aria-hidden size={25} />
    );
  return (
    <div className="companion-appearance">
      <div className="companion-preview">
        <div aria-hidden="true">{avatar(current)}</div>
        <div>
          <h3>{current ? label(current) : t("AI 助手", "AI assistant")}</h3>
          <p>
            {t("按下 ", "Press ")}
            <kbd>⌥ Space</kbd>
            {t(
              " 唤起迷你助手，继续当前问答。",
              " to resume your conversation.",
            )}
          </p>
        </div>
        <button type="button" disabled={busy} onClick={toggleMiniChat}>
          <PanelTop size={15} />
          {t("打开迷你助手", "Open mini assistant")}
        </button>
      </div>
      <h3>{t("助手外观", "Appearance")}</h3>
      <div
        className="companion-choices"
        role="group"
        aria-label={t("助手外观", "Appearance")}
      >
        {[null, ...roles].map((id) => (
          <button
            key={id ?? "none"}
            type="button"
            aria-pressed={current === id}
            disabled={busy}
            onClick={() => {
              if (current === id) return;
              onChange(
                id ? { enabled: true, characterId: id } : { enabled: false },
              );
            }}
            aria-label={label(id)}
          >
            <span aria-hidden="true">{avatar(id)}</span>
            {label(id)}
            {current === id && <Check size={14} aria-hidden="true" />}
          </button>
        ))}
      </div>
      <p>
        {t(
          "更换外观会关闭桌面小窗，保留已有记录。对话、草稿和所选模型保持不变。",
          "Changing appearance closes the desktop window. Records, messages, drafts and model selections are retained.",
        )}
      </p>
      {current && (
        <div className="companion-appearance-rows">
          <div>
            <span>{t("文档页边", "Document edge")}</span>
            <button
              type="button"
              disabled={busy}
              aria-pressed={pet}
              onClick={() => onPet(!pet)}
            >
              {pet ? t("收起桌宠", "Hide pet") : t("显示桌宠", "Show pet")}
            </button>
          </div>
          {desktop !== undefined && (
            <div>
              <span>{t("系统桌面", "System desktop")}</span>
              <button
                type="button"
                disabled={busy}
                aria-pressed={desktop === true}
                onClick={onDesktop}
              >
                <Monitor size={14} />
                {desktop
                  ? t("收起小窗", "Hide window")
                  : t("显示小窗", "Show window")}
              </button>
            </div>
          )}
          {canRecord && (
            <div>
              <span>{t("本地记录", "Local records")}</span>
              <button type="button" disabled={busy} onClick={onRecord}>
                {t("记录本次完成", "Record completion")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
