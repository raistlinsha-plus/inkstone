import { useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRight,
  ClipboardList,
  FilePenLine,
  Mail,
  PenLine,
  X,
} from "lucide-react";
import { translate as t } from "../i18n";
import ModalDialog from "../ModalDialog";
import "./writing-start.css";

export function writingActions(text: string) {
  const write =
    /(?:写|起草|生成|改成|制作|整理|draft|compose|write|rewrite|prepare|checklist)/i.test(
      text,
    );
  return {
    image:
      write &&
      /(?:配(?:一张|个)?图|插画|插图|海报|illustrat|cover image)/i.test(text) &&
      !/(?:不需要|无需|不要|不用|不必)(?:配图|插画|插图)|without (?:an? )?(?:image|illustration)/i.test(
        text,
      ),
    task:
      write &&
      /(?:提醒我|待办|跟进任务|转成任务|remind me|to-do|follow.up task)/i.test(
        text,
      ) &&
      !/(?:无需|不要|不用)(?:提醒|待办)|no reminders/i.test(text),
  };
}

export default function WritingStart({
  initial,
  disabled,
  source,
  onApply,
  onMeeting,
  onBrief,
}: {
  initial: string;
  disabled: boolean;
  source: string;
  onApply: (text: string) => void;
  onMeeting: () => void;
  onBrief?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState(0);
  const [brief, setBrief] = useState("");
  const [reader, setReader] = useState("");
  const [image, setImage] = useState(false);
  const [task, setTask] = useState(false);
  const templates = [
    [
      PenLine,
      t("起草新稿", "Draft"),
      t("写一份可直接使用的文稿", "Write a ready-to-use draft"),
    ],
    [
      FilePenLine,
      t("修改现稿", "Revise"),
      t(
        "改写所给内容，保留原意、角色和事实",
        "Revise the supplied text without changing intent, roles or facts",
      ),
    ],
    [
      Mail,
      t("通知与邮件", "Message"),
      t(
        "写一份简洁的通知或邮件，只提供收件人需要的信息",
        "Write a concise message with only the information the reader needs",
      ),
    ],
    [
      ClipboardList,
      t("转为清单", "Checklist"),
      t(
        "整理成可执行的 Markdown 清单，每项一行",
        "Write an actionable Markdown checklist, one item per line",
      ),
    ],
  ] as const;
  const close = () => setOpen(false);
  function prepare() {
    const text = [
      templates[kind][2],
      reader.trim() &&
        t("读者与篇幅", "Audience and length") + " · " + reader.trim(),
      brief.trim(),
      source &&
        t(
          "只按所选材料写事实，标出待确认项，保留出处。",
          "Base facts on selected sources. Keep citations and flag unknowns.",
        ),
      image &&
        t(
          "文末单列配图建议，先不生成图片。",
          "Append an illustration brief. Do not generate an image yet.",
        ),
      task &&
        t(
          "文末列出待办事项，不要虚构截止时间。",
          "Append a to-do list. Do not invent deadlines.",
        ),
    ]
      .filter(Boolean)
      .join("\n\n");
    close();
    onApply(text);
  }
  return (
    <>
      <button
        type="button"
        className="image-gen-trigger"
        disabled={disabled}
        onClick={() => {
          setBrief(initial);
          setKind(0);
          setReader("");
          setImage(false);
          setTask(false);
          setOpen(true);
        }}
      >
        <PenLine size={16} />
        <span>{t("写作", "Write")}</span>
      </button>
      {open &&
        createPortal(
          <ModalDialog
            label={t("写作", "Write")}
            className="writing-start"
            onClose={close}
          >
            <header className="modal-heading">
              <h2>{t("写作", "Write")}</h2>
              <button
                type="button"
                className="icon-button"
                aria-label={t("关闭", "Close")}
                onClick={close}
              >
                <X size={17} />
              </button>
            </header>
            <div className="writing-fields">
              <div className="writing-kinds">
                {templates.map(([Icon, label], i) => (
                  <button
                    type="button"
                    key={label}
                    aria-pressed={kind === i}
                    onClick={() => setKind(i)}
                  >
                    <Icon size={16} />
                    {label}
                  </button>
                ))}
              </div>
              <label>
                {t("内容和要求", "Content and instructions")}
                <textarea
                  autoFocus
                  rows={5}
                  maxLength={14500}
                  value={brief}
                  onChange={(e) => setBrief(e.target.value)}
                  placeholder={
                    kind === 1
                      ? t(
                          "粘贴原稿，或说明如何修改所选资料",
                          "Paste a draft or explain how to revise selected material",
                        )
                      : t(
                          "例如，写一份发给来宾的入场通知",
                          "For example, draft a message for our guests",
                        )
                  }
                />
              </label>
              <label>
                {t("读者与篇幅", "Audience and length")}
                <input
                  maxLength={160}
                  value={reader}
                  onChange={(e) => setReader(e.target.value)}
                  placeholder={t(
                    "可选，例如客户、三句话",
                    "Optional, e.g. clients, three sentences",
                  )}
                />
              </label>
              <div className="writing-followups">
                <label>
                  <input
                    type="checkbox"
                    checked={image}
                    onChange={(e) => setImage(e.target.checked)}
                  />
                  {t("附配图建议", "Include an image brief")}
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={task}
                    onChange={(e) => setTask(e.target.checked)}
                  />
                  {t("提取待办", "Extract to-dos")}
                </label>
              </div>
              <p>
                {source || t("未选择本地资料", "No local sources selected")} ·{" "}
                {t(
                  "先返回对话核对。生成图片、写入笔记和创建任务时再确认。",
                  "Review in chat first. Images, note edits and tasks each require confirmation.",
                )}
              </p>
            </div>
            <footer>
              <button
                type="button"
                className="button"
                onClick={() => {
                  close();
                  onMeeting();
                }}
              >
                {t("会议模板", "Meeting templates")}
              </button>
              {onBrief && (
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    close();
                    onBrief();
                  }}
                >
                  {t("更新已有简报", "Update a brief")}
                </button>
              )}
              <button
                type="button"
                disabled={
                  disabled || (!brief.trim() && !source) || brief.length > 14500
                }
                className="button primary"
                onClick={prepare}
              >
                {t("放入对话", "Review in chat")}
                <ArrowRight size={15} />
              </button>
            </footer>
          </ModalDialog>,
          document.body,
        )}
    </>
  );
}
