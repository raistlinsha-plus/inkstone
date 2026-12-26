import {
  readChecks,
  saveChecks,
  updateAssignments,
  type Check as ProbeCheck,
} from "./modelLibrary";
import { ModelChoiceList } from "./ModelChoiceList";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  LoaderCircle,
  Plus,
  RefreshCw,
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
  AIHubMix: "https://aihubmix.com/v1",
  SiliconFlow: "https://api.siliconflow.cn/v1",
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
  suggestedChat,
  onClose,
  onSave,
  advanced,
}: {
  value: Settings;
  firstUse: boolean;
  focusService?: string;
  suggestedChat?: string;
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
  const [originalCatalog] = useState<ModelCatalog>(() => {
    const c = structuredClone(initial);
    if (
      !c.services.length ||
      (firstUse &&
        !c.services.some((s) => s.models.some((m) => m.uses.includes("chat"))))
    )
      c.services.unshift(blank());
    return c;
  });
  const [catalog, setCatalog] = useState<ModelCatalog>(() =>
    suggestedChat &&
    modelsFor(initial, "chat").some(
      (item) => item.model.reference === suggestedChat,
    )
      ? {
          ...originalCatalog,
          defaults: { ...originalCatalog.defaults, chat: suggestedChat },
        }
      : originalCatalog,
  );
  const [selected, setSelected] = useState(
    catalog.services.find((s) => s.id === focusService)?.id ??
      catalog.services.find((s) =>
        s.models.some((m) => m.uses.includes("chat")),
      )?.id ??
      catalog.services[0]?.id,
  );
  const [defaults, setDefaults] = useState(!!suggestedChat);
  const [search, setSearch] = useState("");
  type ModelDraft = { id: string; usage: ModelUse };
  const [modelDrafts, setModelDrafts] = useState<Record<string, ModelDraft>>(
    {},
  );
  const { id: modelId, usage } = modelDrafts[selected] ?? {
    id: "",
    usage: "chat",
  };
  const editModel = (patch: Partial<ModelDraft>) =>
    setModelDrafts((current) => ({
      ...current,
      [selected]: { id: modelId, usage, ...patch },
    }));
  const pendingModel = catalog.services.find((s) =>
    modelDrafts[s.id]?.id.trim(),
  );
  const modelInput = useRef<HTMLInputElement>(null);
  const [directories, setDirectories] = useState<
    Record<string, { ids: string[]; previous: string[] }>
  >({});
  const directory = directories[selected];
  const [inLibrary, setLibrary] = useState(false);
  const libraryTrigger = useRef<HTMLButtonElement>(null);
  function exitLibrary() {
    setLibrary(false);
    requestAnimationFrame(() =>
      libraryTrigger.current?.focus({ preventScroll: true }),
    );
  }
  const [modelFilter, setModelFilter] = useState("");
  const [discoveryFilter, setDiscoveryFilter] = useState("");
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [imageTest, setImageTest] = useState<{
    usage: ModelUse;
    id: string;
  } | null>(null);
  const [checks, setChecks] = useState(() => readChecks(initial.revision));
  const [busy, setBusy] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const [showAdvanced, setShowAdvanced] = useState(false);
  const advancedLink = useRef<HTMLButtonElement>(null);
  const backLink = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const locked = !!busy || advanced.busy;
  // Service definitions and advanced parameters have separate save commands.
  // Keep navigation available, but never silently drop or submit the other draft.
  const serviceEdited =
    !!pendingModel ||
    Object.keys(keys).length > 0 ||
    (catalog !== originalCatalog &&
      JSON.stringify(catalog) !== JSON.stringify(originalCatalog));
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
  // Model references include the service URL and are rebuilt only on save.
  // Confirmation must be tied to that exact destination, not translated copy.
  const [pendingIndexChange, setPendingIndexChange] = useState(false);
  const embedOwner = modelsFor(catalog, "embedding").find(
    ({ model }) => model.reference === catalog.defaults.embedding,
  )?.service;
  const indexChanged =
    pendingIndexChange ||
    catalog.defaults.embedding !== initial.defaults.embedding ||
    (!!embedOwner &&
      embedOwner.address.trim() !==
        initial.services.find((s) => s.id === embedOwner.id)?.address.trim());
  const original = initial.services.find((s) => s.id === selected);
  const unavailable = roles.filter(
    (role) =>
      catalog.defaults[role] &&
      !modelsFor(catalog, role).some(
        (x) => x.model.reference === catalog.defaults[role],
      ),
  );
  function resetProbes() {
    const present = new Set(
      [...(service?.models ?? []), ...(original?.models ?? [])].map(
        (m) => m.reference,
      ),
    );
    setChecks((old) =>
      Object.fromEntries(
        Object.entries(old).filter(
          ([token]) =>
            !token.startsWith("draft:" + selected + "/") &&
            !present.has(token.slice(0, token.lastIndexOf("|"))),
        ),
      ),
    );
    setDirectories((old) => {
      const next = { ...old };
      delete next[selected];
      return next;
    });
    setStatus("");
    setDiscoveryFilter("");
    setImageTest(null);
  }
  function record(id: string, usage: ModelUse, state: ProbeCheck["state"]) {
    const item = service?.models.find((m) => m.id === id);
    if (!item || !service) return;
    const next = {
      ...checks,
      [item.reference + "|" + usage]: { state, at: Date.now() },
    };
    setChecks(next);
    if (keys[selected] === undefined && original?.address === service.address) {
      const stored = readChecks(initial.revision);
      stored[item.reference + "|" + usage] = next[item.reference + "|" + usage];
      saveChecks(initial.revision, stored);
    }
  }
  function checkLabel(reference: string, u: ModelUse) {
    const item = checks[reference + "|" + u];
    if (!item) return t("待验证", "Untested");
    const message =
      item.state === "verified"
        ? t("已实测", "Tested")
        : item.state === "denied"
          ? t("无权限", "Access denied")
          : t("未通过", "Failed");
    return (
      message +
      " · " +
      new Date(item.at).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    );
  }
  function change(next: ModelCatalog) {
    setEmbedAccepted(false);
    setPendingIndexChange(false);
    setCatalog(next);
    setStatus("");
    setError("");
  }
  function update(patch: Partial<ModelService>) {
    if (!service) return;
    if (patch.address !== undefined && patch.address !== service.address) {
      const next = { ...keys };
      delete next[service.id];
      resetProbes();
      setKeys(next);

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
    setLibrary(false);
    setModelFilter("");
    setShowAdvanced(false);
    setDefaults(false);
    setImageTest(null);
    if (selected === id) return;
    setMainChat("");
    setSelected(id);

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
    const outgoing = {
      ...service,
      address: service.address.trim(),
      name: service.name.trim(),
    };
    if (!outgoing.name) {
      try {
        outgoing.name = new URL(outgoing.address).hostname;
        update({ name: outgoing.name });
      } catch {
        setError(t("请填写完整的服务地址", "Enter the full provider URL"));
        return;
      }
    }
    const trigger = document.activeElement;
    setBusy(kind + " " + id);
    setImageTest(null);
    setStatus("");
    setError("");
    const start = performance.now();
    try {
      const result = await invoke<string[]>("model_catalog_probe", {
        service: outgoing,
        model: id,
        usage: kind,
        key: keys[service.id] ?? null,
      });
      if (kind === "discover") {
        if (!result.length) {
          setError(
            t(
              "可选模型为空，请手动输入模型 ID。",
              "No models returned. Enter a model ID manually.",
            ),
          );
          return;
        }
        setDirectories((current) => ({
          ...current,
          [selected]: { ids: result, previous: current[selected]?.ids ?? [] },
        }));
        setLibrary(true);
        setStatus(
          t("可选模型", "Available models") +
            " · " +
            result.length +
            " · " +
            Math.round(performance.now() - start) +
            " ms",
        );
      } else {
        record(id, kind, "verified");
        setStatus(
          id +
            " · " +
            t("连接成功", "Connection successful") +
            (serviceEdited ? t(" · 已连通，尚未保存"," · Connected, changes not saved") : "") +
            " · " +
            Math.round(performance.now() - start) +
            " ms",
        );
      }
    } catch (e) {
      if (kind !== "discover")
        record(
          id,
          kind,
          /鉴权失败|401|403/.test(String(e)) ? "denied" : "failed",
        );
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
  function assign(ids: string[], add: boolean) {
    if (!service || !ids.length) return;
    const models = updateAssignments(service, ids, usage, add, original);
    if (models.length > 512) {
      setError(
        t(
          "每个服务最多启用 512 个模型，请缩小范围。",
          "Up to 512 models per provider. Narrow your selection.",
        ),
      );
      return;
    }
    setImageTest(null);
    update({ models });
    const name = ids[0];
    if (add) {
      if (
        ["vision", "video", "generation", "edit"].includes(usage) &&
        !catalog.defaults[usage] &&
        service.enabled
      ) {
        const reference = models.find((m) => m.id === name)!.reference;
        setEmbedAccepted(false);
        setPendingIndexChange(false);
        setCatalog((c) => ({
          ...c,
          defaults: { ...c.defaults, [usage]: reference },
        }));
        setStatus(
          t(
            "已设为该用途的默认模型，可在「默认模型」更改。",
            "Set as the default for this use. Change it in Default models.",
          ),
        );
      }
      if (firstUse || name === modelId.trim()) editModel({ id: "" });
      if (firstUse && usage === "chat") {
        setMainChat(name);
        setStatus(t("用于首次问答", "First chat model") + " · " + name);
      }
    } else if (ids.includes(mainChat)) setMainChat("");
  }
  function addModel(id: string) {
    if (id.trim()) assign([id.trim()], true);
  }
  async function save() {
    if (locked || showAdvanced || advanced.dirty) return;
    if (pendingModel && (!firstUse || pendingModel.id !== selected)) {
      focus(pendingModel.id);
      setError(
        t(
          "请先添加已输入的模型 ID，或清空输入框。",
          "Add the pending model ID or clear the field before saving.",
        ),
      );
      requestAnimationFrame(() => modelInput.current?.focus());
      return;
    }
    if (unavailable.length) {
      setLibrary(false);
      setDefaults(true);
      setError(
        t(
          "请先为已停用的默认项选择替代模型，或明确选择未指定。",
          "Choose replacement defaults or explicitly unassign them.",
        ),
      );
      return;
    }
    setBusy("save");
    setError("");
    try {
      const next = structuredClone(catalog);
      // Quick setup offers a new provider even if an existing service can
      // handle chat. Ignore unused placeholders, preserving every real draft.
      next.services = next.services.filter(
        (s) =>
          s.id === selected ||
          initial.services.some((saved) => saved.id === s.id) ||
          !!s.name.trim() ||
          !!s.address.trim() ||
          s.models.length > 0 ||
          s.hasKey ||
          keys[s.id] !== undefined ||
          !!modelDrafts[s.id]?.id.trim(),
      );
      const typed = firstUse && usage === "chat" ? modelId.trim() : "";
      const owner = next.services.find((s) => s.id === selected);
      if (typed && owner) {
        const known = owner.models.find((m) => m.id === typed);
        if (!known)
          owner.models.push({
            id: typed,
            uses: ["chat"],
            reference: "draft:" + owner.id + "/" + typed,
          });
        else if (!known.uses.includes("chat")) known.uses.push("chat");
        if (!owner.name.trim()) {
          try {
            owner.name = new URL(owner.address.trim()).hostname;
          } catch {
            /* Address validation below. */
          }
        }
      }
      const verified: Record<string, ProbeCheck> = {};
      for (const s of next.services) {
        s.name = s.name.trim();
        s.address = s.address.trim();
        if (!s.name) {
          try {
            s.name = new URL(s.address).hostname;
          } catch {
            throw Error(
              t("请填写完整的服务地址", "Enter the full provider URL"),
            );
          }
        }
        for (const m of s.models) {
          const old = m.reference;
          m.reference = await modelReference(s, m.id);
          for (const u of m.uses) {
            if (old && next.defaults[u] === old) next.defaults[u] = m.reference;
            const item = checks[old + "|" + u];
            if (item) verified[m.reference + "|" + u] = item;
          }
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
            (m) =>
              m.uses.includes("chat") &&
              (!(typed || mainChat) ||
                m.id === (typed || mainChat) ||
                !owner?.models.some(
                  (other) =>
                    other.id === (typed || mainChat) &&
                    other.uses.includes("chat"),
                )),
          );
        if (hit) next.defaults.chat = hit.reference;
        else if (firstUse)
          throw Error(t("请先添加一个问答模型", "Add a chat model first"));
      }
      const currentEmbedding = next.defaults.embedding;
      if (
        currentEmbedding !== initial.defaults.embedding &&
        !(indexChanged && embedAccepted)
      ) {
        setPendingIndexChange(true);
        setDefaults(true);
        setLibrary(false);
        throw Error(
          t(
            "请确认向量模型变更对已有索引的影响",
            "Confirm the effect on existing indexes",
          ),
        );
      }
      const saved = await invoke<Settings>("model_catalog_save", {
        catalog: next,
        keys,
      });
      if (saved.modelCatalog) saveChecks(saved.modelCatalog.revision, verified);
      onSave(saved);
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
      onEscape={inLibrary ? exitLibrary : showAdvanced ? back : onClose}
      busy={locked}
    >
      <header className="modal-heading">
        <h2>
          {firstUse
            ? t("连接问答模型", "Connect a chat model")
            : t("模型与设置", "Models and settings")}
        </h2>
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
      {firstUse && (
        <p className="mc-chat-hint">
          {t(
            "① 填写地址与密钥　 ② 获取或输入问答模型　 ③ 可先测试，再保存为默认问答模型",
            "① Enter URL and key　② Pick or type a chat model　③ Test if desired and save as default",
          )}
        </p>
      )}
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
                      s.id === selected && !defaults && !showAdvanced
                        ? "page"
                        : undefined
                    }
                    onClick={() => focus(s.id)}
                  >
                    <Server size={15} />
                    <span>{s.name || t("新服务", "New provider")}</span>
                    {s.enabled && (
                      <span
                        aria-hidden="true"
                        className="mc-enabled"
                        title={t("已启用", "Enabled")}
                      />
                    )}
                    {!s.enabled && <small>{t("已停用", "Off")}</small>}
                  </button>
                ))}
            </div>
            <button
              className="mc-row mc-default"
              aria-current={defaults && !showAdvanced ? "page" : undefined}
              onClick={() => {
                setShowAdvanced(false);
                setLibrary(false);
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
                onClick={() => {
                  setLibrary(false);
                  setShowAdvanced(true);
                }}
              >
                <span>{t("工作台与高级设置", "Workbench and advanced settings")}<small className="settings-hint" aria-hidden>{t("外观、语言、联网与隐私","Theme, language, web and privacy")}</small></span>
                <ChevronRight size={15} />
              </button>
            )}
          </nav>
          {inLibrary && directory && service && (
            <ModelChoiceList
              key={selected}
              ids={directory.ids}
              previous={directory.previous}
              usage={usage}
              service={service}
              original={original}
              firstUse={firstUse}
              assign={assign}
              setUsage={(usage) => editModel({ usage })}
              onBack={exitLibrary}
              onRefresh={() => void probe("discover")}
              filter={discoveryFilter}
              setFilter={setDiscoveryFilter}
            />
          )}
          <fieldset
            className="mc-content"
            hidden={showAdvanced || inLibrary}
            disabled={advanced.dirty}
          >
            {defaults ? (
              <>
                <h3>{t("默认模型", "Default models")}</h3>
                {suggestedChat && (
                  <p className="mc-use-note">
                    {t(
                      "保存后才会更改全局默认问答模型。",
                      "Save to apply this default to all chats.",
                    )}
                  </p>
                )}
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
                      {unavailable.includes(u) && (
                        <option value={catalog.defaults[u]} disabled>
                          {t(
                            "当前默认项已停用，请重新选择",
                            "Default unavailable — select a replacement",
                          )}
                        </option>
                      )}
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
                {indexChanged && (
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
                  {original?.hasKey && original.address !== service.address && (
                    <p className="mc-use-note">
                      {t(
                        "服务地址已变化。原密钥不会发给新地址，请重新填写。",
                        "The original key will not be sent to a new URL. Enter a new key.",
                      )}
                    </p>
                  )}
                  {!/^Win/.test(navigator.platform) && <p className="mc-use-note">
                    {t("密钥以明文保存在本机，当前 Mac 账户可读。空间备份不含密钥。","Keys are stored as plain text, readable by this Mac account. Space backups exclude keys.")}
                  </p>}
                  <div className="mc-endpoint-fields">
                    <label className="mc-label">
                      {t("服务名称", "Provider name")}
                      <input
                        value={service.name}
                        maxLength={96}
                        placeholder={t(
                          "留空按服务地址命名",
                          "Use provider host if blank",
                        )}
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
                  </div>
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
                        resetProbes();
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
                          resetProbes();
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
                    <h3>
                      {t("可用模型", "Models")}{" "}
                      <small>{service.models.length}</small>
                    </h3>
                    <button
                      ref={libraryTrigger}
                      type="button"
                      className="button small"
                      disabled={!service.address.trim()}
                      onClick={() => {
                        setImageTest(null);
                        if (directory) setLibrary(true);
                        else void probe("discover");
                      }}
                    >
                      <RefreshCw size={13} />
                      {directory
                        ? t("管理模型", "Manage models")
                        : t("获取模型", "Fetch models")}
                    </button>
                  </div>
                  <div className="mc-add">
                    <select
                      aria-label={
                        inLibrary
                          ? t("手动用途", "Manual use")
                          : t("模型用途", "Model use")
                      }
                      value={usage}
                      onChange={(e) =>
                        editModel({ usage: e.target.value as ModelUse })
                      }
                    >
                      {(firstUse ? (["chat"] as ModelUse[]) : roles).map(
                        (u) => (
                          <option key={u} value={u}>
                            {roleName(u)}
                          </option>
                        ),
                      )}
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
                  {usage === "video" && (
                    <p className="mc-use-note">
                      {t(
                        "需兼容 /videos 的创建、查询和 MP4 下载。请在创作室确认费用后生成。",
                        "Requires /videos submission, status and MP4 download. Confirm charges in Studio.",
                      )}
                    </p>
                  )}
                  {usage === "vision" && (
                    <p className="mc-use-note">
                      {t(
                        "输入 · 文本、图片　输出 · 文本。用于问答、看图与白板，需支持 Chat Completions 图片输入。",
                        "Input · text and images. Output · text. For chat, images and boards. Requires Chat Completions image input.",
                      )}
                    </p>
                  )}
                  {!!service.models.length && (
                    <p className="mc-use-note">
                      {t(
                        "测试将发送一个示例请求，服务商可能计费。",
                        "Each test sends a sample request. Provider charges may apply.",
                      )}
                    </p>
                  )}
                  {service.models.length > 5 && (
                    <label className="mc-find">
                      <Search size={14} />
                      <input
                        type="search"
                        placeholder={t(
                          "查找已添加的模型",
                          "Search added models",
                        )}
                        aria-label={t(
                          "查找已添加的模型",
                          "Search added models",
                        )}
                        value={modelFilter}
                        onChange={(e) => setModelFilter(e.target.value)}
                      />
                    </label>
                  )}
                  {service.models
                    .filter(
                      (m) =>
                        service.models.length <= 5 ||
                        m.id
                          .toLowerCase()
                          .includes(modelFilter.trim().toLowerCase()),
                    )
                    .map((m) => (
                      <div key={m.id}>
                        <div className="mc-model">
                          <div>
                            <strong>{m.id}</strong>
                            {m.uses.map((u) => (
                              <small
                                className="mc-check-state"
                                key={u}
                                data-check={
                                  checks[m.reference + "|" + u]?.state
                                }
                              >
                                {roleName(u)}
                                {catalog.defaults[u] === m.reference &&
                                  t(" · 默认", " · Default")}{" "}
                                ·{" "}
                                {u === "video"
                                  ? t("在创作室验证", "Test in Studio")
                                  : checkLabel(m.reference, u)}
                              </small>
                            ))}
                          </div>
                          <div className="mc-actions">
                            {m.uses
                              .filter((u) => u !== "video")
                              .map((u) => (
                                <button
                                  type="button"
                                  key={u}
                                  className="button small"
                                  onClick={() => {
                                    if (
                                      u === "generation" ||
                                      u === "edit" ||
                                      u === "vision"
                                    )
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
                              onClick={() => {
                                setImageTest(null);
                                update({
                                  models: service.models.filter(
                                    (x) => x.id !== m.id,
                                  ),
                                });
                              }}
                            >
                              <X size={14} />
                            </button>
                          </div>
                        </div>
                        {imageTest?.id === m.id && (
                          <div className="mc-image-confirm">
                            <p>
                              <strong>
                                {m.id} · {roleName(imageTest.usage)}
                              </strong>
                              {imageTest.usage === "vision"
                                ? t(
                                    "仅发送内置英文样例图和识别要求，服务商可能计费。",
                                    "Only a built-in sample image and transcription prompt are sent. Charges may apply.",
                                  )
                                : t(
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
                      </div>
                    ))}
                  {firstUse &&
                    service.models.filter((m) => m.uses.includes("chat"))
                      .length > 1 && (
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
              {showAdvanced && (
                <div className="mc-advanced-head">
                  <button
                    type="button"
                    className="mc-back"
                    ref={backLink}
                    disabled={locked}
                    onClick={back}
                  >
                    <ArrowLeft size={15} />
                    {t("返回模型服务", "Back to model services")}
                  </button>
                  <h3>
                    {t("工作台与高级设置", "Workbench and advanced settings")}
                  </h3>
                </div>
              )}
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
          <div role="status">
            {showAdvanced
              ? t(
                  "请先保存模型服务的更改，再编辑高级参数。",
                  "Save the model service changes before editing parameters.",
                )
              : t(
                  "请先保存高级参数，再编辑模型服务。",
                  "Save the advanced parameters before editing model services.",
                )}
          </div>
          <button
            className="button"
            onClick={() => {
              if (showAdvanced) {
                back();
                if (pendingModel) focus(pendingModel.id);
              } else setShowAdvanced(true);
              requestAnimationFrame(() => {
                const selector = showAdvanced ? ".mc-endpoint-fields input" : ".mc-parameters :is(input,select):enabled";
                const field = showAdvanced && pendingModel ? modelInput.current : document.querySelector<HTMLElement>(".model-services-modal " + selector);
                field?.focus();
              });
            }}
          >
            {showAdvanced
              ? t("查看更改", "Review changes")
              : t("返回高级设置", "Back to advanced settings")}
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
              error ||
              status ||
              (serviceEdited && !inLibrary && (
                <span className="mc-save-summary">
                  {t("尚未保存", "Unsaved")} · {catalog.services.length}{" "}
                  {t("个服务", "providers")} ·{" "}
                  {catalog.services.reduce(
                    (total, s) => total + s.models.length,
                    0,
                  )}{" "}
                  {t("个模型", "models")}
                  {indexChanged &&
                    t(" · 向量设置有变更", " · Embedding changes")}
                </span>
              ))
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
