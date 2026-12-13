import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  LoaderCircle,
  Plus,
  Search,
  Server,
  X,
} from "lucide-react";
import ModalDialog from "./ModalDialog";
import { useLocale, systemMessage } from "./i18n";
import type { Settings } from "./types";
import {
  roles,
  useNames,
  modelsFor,
  modelReference,
  type ModelCatalog,
  type ModelService,
  type ModelUse,
} from "./modelCatalog";
import "./model-services.css";

const addresses = {
  OpenAI: "https://api.openai.com/v1",
  DeepSeek: "https://api.deepseek.com/v1",
  Ollama: "http://localhost:11434/v1",
  "LM Studio": "http://localhost:1234/v1",
};
function blank(name = "", address = ""): ModelService {
  return {
    id: crypto.randomUUID(),
    name,
    address,
    enabled: true,
    models: [],
    hasKey: false,
  };
}
export default function ModelServices({
  value,
  firstUse,
  focusService,
  onClose,
  onSave,
  advanced,
}: {
  value: Settings;
  firstUse: boolean;
  focusService?: string;
  onClose: () => void;
  onSave: (s: Settings) => void;
  advanced: {
    utilities: ReactNode;
    parameters: ReactNode;
    actions: ReactNode;
    busy: boolean;
    dirty: boolean;
  };
}) {
  const { t } = useLocale();
  const initial = value.modelCatalog!;
  const [catalog, setCatalog] = useState<ModelCatalog>(() => {
    const c = structuredClone(initial);
    if (
      !c.services.length ||
      (firstUse &&
        !c.services.some((s) => s.models.some((m) => m.uses.includes("chat"))))
    )
      c.services.unshift(blank());
    return c;
  });
  const [selected, setSelected] = useState(
    catalog.services.find(s => s.id === focusService)?.id ?? catalog.services.find((s) => s.models.some((m) => m.uses.includes("chat")))
      ?.id ?? catalog.services[0]?.id,
  );
  const [defaults, setDefaults] = useState(false);
  const [search, setSearch] = useState("");
  type ModelDraft = { id: string; usage: ModelUse };
  const [modelDrafts, setModelDrafts] = useState<Record<string, ModelDraft>>({});
  const { id: modelId, usage } = modelDrafts[selected] ?? { id: "", usage: "chat" };
  const editModel = (patch: Partial<ModelDraft>) =>
    setModelDrafts((current) => ({ ...current, [selected]: { id: modelId, usage, ...patch } }));
  const pendingModel = catalog.services.find((s) => modelDrafts[s.id]?.id.trim());
  const modelInput = useRef<HTMLInputElement>(null);
  const [discovered, setDiscovered] = useState<string[]>([]);
  const [discoveryFilter, setDiscoveryFilter] = useState("");
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [imageTest, setImageTest] = useState<{
    usage: ModelUse;
    id: string;
  } | null>(null);
  const [busy, setBusy] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [originalCatalog] = useState(catalog);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const advancedLink = useRef<HTMLButtonElement>(null);
  const backLink = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const locked = !!busy || advanced.busy;
  // Service definitions and advanced parameters have separate save commands.
  // Keep navigation available, but never silently drop or submit the other draft.
  const serviceEdited = !!pendingModel || Object.keys(keys).length > 0 ||
    (catalog !== originalCatalog && JSON.stringify(catalog) !== JSON.stringify(originalCatalog));
  const otherDraft = showAdvanced ? serviceEdited : advanced.dirty;
  const back = () => {
    restoreFocus.current = true;
    setShowAdvanced(false);
  };
  useLayoutEffect(() => {
    if (showAdvanced) backLink.current?.focus();
    else if (restoreFocus.current) {
      advancedLink.current?.focus();
      restoreFocus.current = false;
    }
  }, [showAdvanced]);
  const service = catalog.services.find((s) => s.id === selected);
  const [mainChat, setMainChat] = useState("");
  const [embedAccepted, setEmbedAccepted] = useState(false);
  function change(next: ModelCatalog) {
    setCatalog(next);
    setStatus("");
    setError("");
  }
  function update(patch: Partial<ModelService>) {
    if (!service) return;
    if (patch.address !== undefined && patch.address !== service.address) {
      const next = { ...keys };
      delete next[service.id];
      setKeys(next);
      setDiscovered([]);
      setDiscoveryFilter("");
      setImageTest(null);
    }
    change({
      ...catalog,
      services: catalog.services.map((s) =>
        s.id === service.id ? { ...s, ...patch } : s,
      ),
    });
  }
  function focus(id: string) {
    setShowAdvanced(false);
    setDefaults(false);
    setImageTest(null);
    if (selected === id) return;
    setSelected(id);
    setDiscovered([]);
    setDiscoveryFilter("");
    setStatus("");
    setError("");
  }
  function addService() {
    const s = blank();
    change({ ...catalog, services: [...catalog.services, s] });
    setSearch("");
    focus(s.id);
  }
  async function probe(kind: ModelUse | "discover", id = "") {
    if (!service || busy) return;
    const trigger = document.activeElement;
    setBusy(kind + " " + id);
    setStatus("");
    setError("");
    const start = performance.now();
    try {
      const result = await invoke<string[]>("model_catalog_probe", {
        service,
        model: id,
        usage: kind,
        key: keys[service.id] ?? null,
      });
      if (kind === "discover") {
        setDiscovered(result);
        setStatus(
          t("可选模型", "Available models") +
            " · " +
            result.length +
            " · " +
            Math.round(performance.now() - start) +
            " ms",
        );
      } else
        setStatus(
          id +
            " · " +
            t("连接成功", "Connection successful") +
            " · " +
            Math.round(performance.now() - start) +
            " ms",
        );
    } catch (e) {
      setError(
        (id ? id + " · " : "") +
          systemMessage(String(e)) +
          " · " +
          Math.round(performance.now() - start) +
          " ms",
      );
    } finally {
      setBusy("");
      requestAnimationFrame(() => {
        if (
          trigger instanceof HTMLElement &&
          trigger.isConnected &&
          document.activeElement === document.body
        ) {
          trigger.focus({ preventScroll: true });
        }
      });
    }
  }
  function addModel(id: string) {
    if (!service || !id.trim()) return;
    const name = id.trim(),
      current = service.models.find((m) => m.id === name);
    update({
      models: current
        ? service.models.map((m) =>
            m === current
              ? { ...m, uses: [...new Set([...m.uses, usage])] }
              : m,
          )
        : [
            ...service.models,
            {
              id: name,
              reference: "draft:" + service.id + "/" + name,
              uses: [usage],
            },
          ],
    });
    if (name === modelId.trim()) editModel({ id: "" });
    if (firstUse && usage === "chat") setMainChat(name);
  }
  async function save() {
    if (locked || showAdvanced || advanced.dirty) return;
    if (pendingModel && (!firstUse || pendingModel.id !== selected)) {
      focus(pendingModel.id);
      setError(t("请先添加已输入的模型 ID，或清空输入框。", "Add the pending model ID or clear the field before saving."));
      requestAnimationFrame(() => modelInput.current?.focus());
      return;
    }
    setBusy("save");
    setError("");
    try {
      const next = structuredClone(catalog);
      const typed = firstUse && usage==="chat" ? modelId.trim() : "";
      const owner = next.services.find(s=>s.id===selected);
      if (typed && owner) {
        const known = owner.models.find(m=>m.id===typed);
        if (!known) owner.models.push({id:typed,uses:["chat"],reference:"draft:"+owner.id+"/"+typed});
        else if(!known.uses.includes("chat")) known.uses.push("chat");
        if(!owner.name.trim()) {
          try { owner.name=new URL(owner.address.trim()).hostname } catch { /* Address validation below. */ }
        }
      }
      for (const s of next.services) {
        s.name = s.name.trim();
        s.address = s.address.trim();
        for (const m of s.models) {
          const old = m.reference;
          m.reference = await modelReference(s, m.id);
          for (const u of m.uses)
            if (old && next.defaults[u] === old) next.defaults[u] = m.reference;
        }
      }
      for (const u of roles)
        if (
          !modelsFor(next, u).some(
            (x) => x.model.reference === next.defaults[u],
          )
        )
          delete next.defaults[u];
      if (
        firstUse ||
        (!initial.defaults.chat && !next.defaults.chat && selected)
      ) {
        const hit = next.services
          .find((s) => s.id === selected && s.enabled)
          ?.models.find(
            (m) => m.uses.includes("chat") && (!(typed||mainChat) || m.id === (typed||mainChat)),
          );
        if (hit) next.defaults.chat = hit.reference;
        else if (firstUse)
          throw Error(t("请先添加一个问答模型", "Add a chat model first"));
      }
      const currentEmbedding = next.defaults.embedding;
      if (currentEmbedding !== initial.defaults.embedding && !embedAccepted) {
        setDefaults(true);
        throw Error(
          t(
            "请确认向量模型变更对已有索引的影响",
            "Confirm the effect on existing indexes",
          ),
        );
      }
      onSave(
        await invoke<Settings>("model_catalog_save", { catalog: next, keys }),
      );
    } catch (e) {
      setError(systemMessage(String(e)));
    } finally {
      setBusy("");
    }
  }
  const roleName = (u: ModelUse) => t(...useNames[u]);
  return (
    <ModalDialog
      label={t("模型服务", "Model services")}
      className={`model-services-modal settings-modal${firstUse && catalog.services.length === 1 ? " mc-quick-chat" : ""}`}
      onClose={onClose}
      onEscape={showAdvanced ? back : onClose}
      busy={locked}
    >
      <header className="modal-heading">
        <h2>
          {firstUse
            ? t("连接问答模型", "Connect a chat model")
            : t("模型与设置", "Models and settings")}
        </h2>
        {showAdvanced && (
          <button type="button" className="mc-back" ref={backLink} disabled={locked} onClick={back}>
            <ArrowLeft size={15} />
            {t("返回模型服务", "Back to model services")}
          </button>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label={t("关闭设置", "Close settings")}
          disabled={locked}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      {firstUse && <p className="mc-chat-hint">{t("填写服务地址与密钥，获取模型或直接输入模型 ID 后保存。向量、重排与生图服务可稍后设置。","Enter the URL and key, then fetch models or type a model ID and save. Other services can be set up later.")}</p>}
      <fieldset disabled={locked} className="mc-fields">
        <div className="mc-body">
          <nav aria-label={t("模型服务", "Model services")} className="mc-nav">
            <div className="mc-nav-header">
              <b>{t("模型服务", "Model services")}</b>
              <button
                type="button"
                className="icon-button"
                title={t("添加服务", "Add provider")}
                aria-label={t("添加服务", "Add provider")}
                disabled={advanced.dirty}
                onClick={addService}
              >
                <Plus size={16} />
              </button>
            </div>
            <label className="mc-search">
              <Search size={14} />
              <input
                aria-label={t("查找服务", "Find a provider")}
                placeholder={t("查找服务…", "Find provider…")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <div className="mc-list">
              {catalog.services
                .filter((s) =>
                  s.name
                    .toLocaleLowerCase()
                    .includes(search.toLocaleLowerCase()),
                )
                .map((s) => (
                  <button
                    type="button"
                    key={s.id}
                    className="mc-row"
                    aria-current={
                      s.id === selected && !defaults && !showAdvanced ? "page" : undefined
                    }
                    onClick={() => focus(s.id)}
                  >
                    <Server size={15} />
                    <span>{s.name || t("新服务", "New provider")}</span>
                    {!s.enabled && <small>{t("已停用", "Off")}</small>}
                  </button>
                ))}
            </div>
            <button
              className="mc-row mc-default"
              aria-current={defaults && !showAdvanced ? "page" : undefined}
              onClick={() => {
                setShowAdvanced(false);
                setDefaults(true);
                setError("");
                setStatus("");
              }}
            >
              {t("默认模型", "Default models")}
              <ChevronRight size={15} />
            </button>
            {!firstUse && (
              <button
                className="mc-row"
                ref={advancedLink}
                aria-current={showAdvanced ? "page" : undefined}
                onClick={() => setShowAdvanced(true)}
              >
                {t("工作台与高级设置", "Workbench and advanced settings")}
                <ChevronRight size={15} />
              </button>
            )}
          </nav>
          <fieldset className="mc-content" hidden={showAdvanced} disabled={advanced.dirty}>
            {defaults ? (
              <>
                <h3>{t("默认模型", "Default models")}</h3>
                {roles.map((u) => (
                  <label className="mc-label" key={u}>
                    {roleName(u)}
                    <select
                      value={catalog.defaults[u] ?? ""}
                      onChange={(e) => {
                        change({
                          ...catalog,
                          defaults: {
                            ...catalog.defaults,
                            [u]: e.target.value || undefined,
                          },
                        });
                        if (u === "embedding") setEmbedAccepted(false);
                      }}
                    >
                      <option value="">{t("未指定", "Unassigned")}</option>
                      {modelsFor(catalog, u)
                        .filter((x) => x.model.reference)
                        .map(({ service: s, model: m }) => (
                          <option key={m.reference} value={m.reference}>
                            {s.name} · {m.id}
                          </option>
                        ))}
                    </select>
                  </label>
                ))}
                {(catalog.defaults.embedding !== initial.defaults.embedding ||
                  error.includes("索引")) && (
                  <label className="mc-check">
                    <input
                      type="checkbox"
                      checked={embedAccepted}
                      onChange={(e) => setEmbedAccepted(e.target.checked)}
                    />
                    {t(
                      "已有向量需按新模型重新生成。保存后可到空间管理预览并启动重建。",
                      "Existing vectors require regeneration. Preview and run it in Space management after saving.",
                    )}
                  </label>
                )}
              </>
            ) : (
              service && (
                <>
                  <div className="mc-title">
                    <h3>
                      {service.name || t("添加模型服务", "Add model provider")}
                    </h3>
                    <label className="mc-check">
                      <input
                        type="checkbox"
                        checked={service.enabled}
                        onChange={(e) => update({ enabled: e.target.checked })}
                      />
                      {t("启用", "Enabled")}
                    </label>
                  </div>
                  {!initial.services.some((s) => s.id === service.id) && (
                    <label className="mc-label">
                      {t("服务模板", "Provider template")}
                      <select
                        defaultValue=""
                        key={service.id}
                        onChange={(e) => {
                          const name = e.target.value;
                          update({
                            name,
                            address:
                              addresses[name as keyof typeof addresses] ?? "",
                          });
                        }}
                      >
                        <option value="">
                          {t("自定义兼容服务", "Custom compatible service")}
                        </option>
                        {Object.keys(addresses).map((n) => (
                          <option key={n}>{n}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className="mc-label">
                    {t("服务名称", "Provider name")}
                    <input
                      value={service.name}
                      maxLength={96}
                      placeholder={t("如：办公模型", "e.g. Office models")}
                      onChange={(e) => update({ name: e.target.value })}
                    />
                  </label>
                  <label className="mc-label">
                    {service.id === "legacy-rerank"
                      ? t("重排接口地址", "Rerank endpoint")
                      : "API Base URL"}
                    <input
                      value={service.address}
                      placeholder="https://…/v1"
                      maxLength={2048}
                      onChange={(e) => update({ address: e.target.value })}
                    />
                  </label>
                  <label className="mc-label">
                    API Key
                    <input
                      type="password"
                      autoComplete="off"
                      value={keys[service.id] ?? ""}
                      placeholder={
                        service.hasKey &&
                        initial.services.find((s) => s.id === selected)
                          ?.address === service.address
                          ? t(
                              "已保存，留空以保留",
                              "Saved; leave blank to keep",
                            )
                          : t(
                              "本地免密服务可留空",
                              "Optional for keyless local services",
                            )
                      }
                      onChange={(e) => {
                        const next = { ...keys };
                        if (e.target.value) next[service.id] = e.target.value;
                        else delete next[service.id];
                        setKeys(next);
                      }}
                    />
                  </label>
                  {service.hasKey && (
                    <label className="mc-check">
                      <input
                        type="checkbox"
                        checked={keys[service.id] === ""}
                        onChange={(e) => {
                          const next = { ...keys };
                          if (e.target.checked) next[service.id] = "";
                          else delete next[service.id];
                          setKeys(next);
                        }}
                      />
                      {t(
                        "移除此连接的已保存密钥",
                        "Clear this connection’s saved key",
                      )}
                    </label>
                  )}
                  <div className="mc-title mc-model-heading">
                    <h3>{t("可用模型", "Models")}</h3>
                    <button
                      type="button"
                      className="button small"
                      disabled={!service.address.trim()}
                      onClick={() => void probe("discover")}
                    >
                      {t("获取模型", "Fetch models")}
                    </button>
                  </div>
                  <div className="mc-add">
                    <select
                      aria-label={t("模型用途", "Model use")}
                      value={usage}
                      onChange={(e) => editModel({ usage: e.target.value as ModelUse })}
                    >
                      {(firstUse ? (["chat"] as ModelUse[]) : roles).map((u) => (
                        <option key={u} value={u}>
                          {roleName(u)}
                        </option>
                      ))}
                    </select>
                    <input
                      aria-label={t("模型 ID", "Model ID")}
                      ref={modelInput}
                      value={modelId}
                      placeholder={t("手动填写模型 ID", "Enter exact model ID")}
                      onChange={(e) => editModel({ id: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          addModel(modelId);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="button small"
                      disabled={!modelId.trim()}
                      onClick={() => addModel(modelId)}
                    >
                      {t("添加", "Add")}
                    </button>
                  </div>
                  {!!discovered.length && (
                    <div className="mc-discovery">
                      <input
                        aria-label={t("筛选服务端模型", "Filter remote models")}
                        value={discoveryFilter}
                        placeholder={t("筛选模型", "Filter models")}
                        onChange={(e) => setDiscoveryFilter(e.target.value)}
                      />
                      {discovered
                        .filter((id) =>
                          id
                            .toLowerCase()
                            .includes(discoveryFilter.toLowerCase()),
                        )
                        .slice(0, 100)
                        .map((id) => (
                          <button
                            type="button"
                            key={id}
                            onClick={() => addModel(id)}
                          >
                            <Plus size={13} />
                            {id}
                          </button>
                        ))}
                    </div>
                  )}
                  {service.models.map((m) => (
                    <div className="mc-model" key={m.id}>
                      <div>
                        <strong>{m.id}</strong>
                        <small>{m.uses.map(roleName).join(" · ")}</small>
                      </div>
                      <div className="mc-actions">
                        {m.uses.map((u) => (
                          <button
                            type="button"
                            key={u}
                            className="button small"
                            onClick={() => {
                              if (u === "generation" || u === "edit")
                                setImageTest({ usage: u, id: m.id });
                              else void probe(u, m.id);
                            }}
                          >
                            {t("测试", "Test")}
                            {m.uses.length > 1 ? " " + roleName(u) : ""}
                          </button>
                        ))}
                        <button
                          className="icon-button"
                          aria-label={
                            t("移除模型", "Remove model") + " " + m.id
                          }
                          onClick={() =>
                            update({
                              models: service.models.filter(
                                (x) => x.id !== m.id,
                              ),
                            })
                          }
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                  {imageTest && (
                    <div className="mc-image-confirm">
                      <p>
                        {t(
                          "将向所选模型发送一次示例图片请求，服务商可能计费。",
                          "This will run one sample image request. Your provider may charge for it.",
                        )}
                      </p>
                      <button
                        className="button small"
                        onClick={() => {
                          void probe(imageTest.usage, imageTest.id);
                          setImageTest(null);
                        }}
                      >
                        {t("运行测试", "Run test")}
                      </button>{" "}
                      <button
                        className="button small"
                        onClick={() => setImageTest(null)}
                      >
                        {t("取消", "Cancel")}
                      </button>
                    </div>
                  )}
                  {firstUse && service.models.filter(m=>m.uses.includes("chat")).length>1 && (
                    <label className="mc-label">
                      {t("用于首次问答", "First chat model")}
                      <select
                        value={
                          mainChat ||
                          service.models.find((m) => m.uses.includes("chat"))
                            ?.id ||
                          ""
                        }
                        onChange={(e) => setMainChat(e.target.value)}
                      >
                        {service.models
                          .filter((m) => m.uses.includes("chat"))
                          .map((m) => (
                            <option key={m.id}>{m.id}</option>
                          ))}
                      </select>
                    </label>
                  )}
                </>
              )
            )}
          </fieldset>
          {!firstUse && (
            <section className="mc-content mc-advanced" hidden={!showAdvanced}>
              <h3>{t("工作台与高级设置", "Workbench and advanced settings")}</h3>
              {advanced.utilities}
              <fieldset disabled={serviceEdited} className="mc-parameters">
                {advanced.parameters}
              </fieldset>
            </section>
          )}
        </div>
      </fieldset>
      {otherDraft ? (
        <footer className="mc-footer">
          <div role="status">{showAdvanced
            ? t("请先保存模型服务的更改，再编辑高级参数。", "Save the model service changes before editing parameters.")
            : t("请先保存高级参数，再编辑模型服务。", "Save the advanced parameters before editing model services.")}</div>
          <button className="button" onClick={showAdvanced ? back : () => setShowAdvanced(true)}>
            {showAdvanced ? t("查看更改", "Review changes") : t("返回高级设置", "Back to advanced settings")}
          </button>
        </footer>
      ) : showAdvanced ? (
        advanced.actions
      ) : (
        <footer className="mc-footer">
          <div aria-live="polite" role={error ? "alert" : "status"}>
            {busy ? (
              <>
                <LoaderCircle size={15} className="spin" />
                {t("处理中…", "Working…")}
              </>
            ) : (
              error || status
            )}
          </div>
          {!!busy && busy !== "save" && (
            <button
              className="button small"
              onClick={() =>
                void invoke("cancel_provider_test").catch((e) =>
                  setError(systemMessage(String(e))),
                )
              }
            >
              {t("停止测试", "Stop test")}
            </button>
          )}
          <button
            type="button"
            className="button"
            disabled={!!busy}
            onClick={onClose}
          >
            {t("取消", "Cancel")}
          </button>
          <button
            className="button primary"
            disabled={!!busy}
            onClick={() => void save()}
          >
            <Check size={15} />
            {firstUse
              ? t("保存并返回对话", "Save and return to chat")
              : t("保存设置", "Save settings")}
          </button>
        </footer>
      )}
    </ModalDialog>
  );
}
