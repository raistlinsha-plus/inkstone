import { translate as t } from "./i18n";
import { modelsFor, type ModelCatalog } from "./modelCatalog";
import { readChecks } from "./modelLibrary";

export function visionChoice(catalog?: ModelCatalog, selected = "") {
  const choices = modelsFor(catalog, "vision");
  const item = selected
    ? choices.find((p) => p.model.reference === selected)
    : (choices.find((p) => p.model.reference === catalog?.defaults.vision) ??
      choices[0]);
  return (
    item && {
      address: item.service.address,
      reference: item.model.reference,
      model: item.model.id,
      name: item.service.name,
    }
  );
}
export type VisionTarget = NonNullable<ReturnType<typeof visionChoice>>;
export default function Multimodal({
  catalog,
  selected,
  choose,
  disabled,
}: {
  catalog?: ModelCatalog;
  selected: string;
  choose: (ref: string) => void;
  disabled?: boolean;
}) {
  const choice = visionChoice(catalog, selected);
  const check =
    choice && catalog
      ? readChecks(catalog.revision)[choice.reference + "|vision"]
      : undefined;
  return (
    <div
      className="multimodal-picker"
      style={{ display: "grid", gap: 6, minWidth: 0 }}
    >
      <label style={{ display: "grid", gap: 4, minWidth: 0 }}>
        {t("多模态", "Multimodal")}
        <select
          style={{
            minHeight: 34,
            maxWidth: "100%",
            width: "100%",
            minWidth: 0,
          }}
          disabled={disabled}
          value={choice?.reference ?? ""}
          onChange={(e) => choose(e.target.value)}
        >
          {!choice && (
            <option value="" disabled>
              {t("请重新选择模型", "Select a model again")}
            </option>
          )}
          {modelsFor(catalog, "vision").map(({ model, service }) => (
            <option key={model.reference} value={model.reference}>
              {service.name} · {model.id}
            </option>
          ))}
        </select>
      </label>
      <small
        style={{
          color: "var(--ui-muted)",
          fontSize: 12,
          overflowWrap: "anywhere",
        }}
      >
        {t(
          "输入 · 文本、1 张图片　输出 · 文本",
          "Input · text and one image　Output · text",
        )}{" "}
        ·{" "}
        {check?.state === "verified"
          ? t("已实测", "Verified") +
            " " +
            new Date(check.at).toLocaleDateString()
          : check
            ? t("需要重测", "Retest needed")
            : t("尚未测试", "Untested")}
      </small>
      {choice && (
        <small style={{ fontSize: 12, overflowWrap: "anywhere" }}>
          {choice.address}
        </small>
      )}
    </div>
  );
}
