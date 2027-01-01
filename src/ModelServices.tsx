import {
  readChecks,
  validModelId,
  MODELS_PER_SERVICE,
  deniedUses,
  rebaseAdditions,
  mergeBatch,
  directoryFrom,
  type Batch,
  type DirectorySnapshot,
  type DirectoryReceipt,
  saveChecks,
  updateAssignments,
  type Check as ProbeCheck,
} from "./modelLibrary";
import StoredModels from "./StoredModels";
import { ModelChoiceList } from "./ModelChoiceList";
import {
  useLayoutEffect,
  useRef,
  useState,
  useMemo,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  Check,
  LoaderCircle,
  CircleGauge,
  Cloud,
  Monitor,
  Star,
  SlidersHorizontal,
  PanelTop,
  Boxes,
  ListFilter,
  Plus,
  RefreshCw,
  Search,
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
  onCompanion,
  suggestedChat,
  onClose,
  onSave,
  advanced,
}: {
  value: Settings;
  firstUse: boolean;
  focusService?: string;
  onCompanion?: () => void;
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
  const [initial, setInitial] = useState(value.modelCatalog!);
  const [originalCatalog, setOriginalCatalog] = useState<ModelCatalog>(() => {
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
    Record<string, DirectorySnapshot>
  >({});
  const directory = directories[selected];
  const invalidId = t(
    "模型 ID 不能包含控制字符，且不能超过 256 个 UTF-8 字节。",
    "Model IDs cannot contain control characters or exceed 256 UTF-8 bytes.",
  );
  const deniedIssue = t(
    "该服务已声明不支持此用途，请选择其他模型或用途。",
    "This provider does not support this use. Choose a different model or use.",
  );
  const idIssue =
    modelId.trim() &&
    (!validModelId(modelId.trim())
      ? invalidId
      : deniedUses(directory, modelId.trim()).includes(usage)
        ? deniedIssue
        : "");
  const countIssue = t(
    "每个服务最多启用 512 个模型，请缩小范围。",
    "Up to 512 models per provider. Narrow your selection.",
  );
  const [inLibrary, setLibrary] = useState(false);
  const libraryTrigger = useRef<HTMLButtonElement>(null);
  function exitLibrary() {
    setLibrary(false);
    requestAnimationFrame(() =>
      libraryTrigger.current?.focus({ preventScroll: true }),
    );
  }
  const [enabledOnly, setEnabledOnly] = useState(false);
  const generation = useRef(0);
  const [receipts, setReceipts] = useState<
    Record<string, { at: number; elapsed: number; ok: boolean }>
  >({});
  const receipt = receipts[selected];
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
  const changed = useMemo(
    () =>
      catalog !== originalCatalog &&
      JSON.stringify(catalog) !== JSON.stringify(originalCatalog),
    [catalog, originalCatalog],
  );
  const serviceEdited =
    !!pendingModel || Object.keys(keys).length > 0 || changed;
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
  const checking = busy === "discover" || busy === "connection";
  function stopProbe() {
    generation.current++;
    setBusy("");
    setStatus(t("已停止测试", "Stopped"));
    void invoke("cancel_provider_test").catch(() => {});
  }
  function resetProbes() {
    if (busy && busy !== "save") stopProbe();
    setReceipts((prev) => {
      const next = { ...prev };
      delete next[selected];
      return next;
    });
    setError("");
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
    if (!service || (busy && !checking)) return;
    if (patch.address !== undefined && patch.address !== service.address) {
      const next = { ...keys };
      delete next[service.id];
      resetProbes();
      setKeys(next);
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
    setShowAdvanced(false);
    setDefaults(false);
    setImageTest(null);
    setStatus("");
    setError("");
    if (selected === id) return;
    setMainChat("");
    setSelected(id);

    setDiscoveryFilter("");
  }
  function addService() {
    if (busy) return;
    if (catalog.services.length >= 64) {
      setError(t("最多添加 64 个服务。", "Up to 64 providers."));
      return;
    }
    setEnabledOnly(false);
    const s = blank();
    change({ ...catalog, services: [...catalog.services, s] });
    setSearch("");
    focus(s.id);
  }
  async function probe(kind: ModelUse | "discover" | "connection", id = "") {
    if (!service || busy) return;
    const outgoing = {
      ...service,
      address: service.address.trim(),
      name: service.name.trim(),
    };
    try {
      const endpoint = new URL(outgoing.address);
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(
        endpoint.hostname,
      );
      if (
        endpoint.username ||
        endpoint.password ||
        endpoint.search ||
        endpoint.hash ||
        (endpoint.protocol !== "https:" &&
          !(local && endpoint.protocol === "http:"))
      ) {
        setError(
          t(
            "请使用不含凭据和查询参数的 HTTPS 地址。本机服务可使用 HTTP。",
            "Use HTTPS without credentials or query parameters. Local services also support HTTP.",
          ),
        );
        return;
      }
      if (!outgoing.name) {
        outgoing.name = endpoint.hostname;
        update({ name: outgoing.name });
      }
    } catch {
      setError(t("请填写完整的服务地址", "Enter the full provider URL"));
      return;
    }
    const ticket = ++generation.current;
    const listing = kind === "discover" || kind === "connection";
    const trigger = document.activeElement;
    setBusy(listing ? kind : kind + " " + id);
    setImageTest(null);
    setStatus("");
    setError("");
    const start = performance.now();
    try {
      const result = await invoke<DirectoryReceipt | string[]>(
        "model_catalog_probe",
        {
          service: outgoing,
          model: id,
          usage: listing ? "discover" : kind,
          key: keys[service.id]?.trim() ?? null,
        },
      );
      if (ticket !== generation.current) return;
      if (listing) {
        const elapsed = Math.round(performance.now() - start),
          at = Date.now();
        const page = directoryFrom(result);
        setReceipts((prev) => ({
          ...prev,
          [selected]: { at, elapsed, ok: true },
        }));
        if (!page.ids.length) {
          setError(
            page.invalidIds
              ? invalidId
              : t(
                  "可选模型为空，请手动输入模型 ID。",
                  "No models returned. Enter a model ID manually.",
                ),
          );
          if (!inLibrary)
            setDirectories((prev) => {
              const next = { ...prev };
              delete next[selected];
              return next;
            });

          return;
        }
        setDirectories((current) => ({
          ...current,
          [selected]: {
            ...page,
            at,
            elapsed,
            previous: current[selected]?.ids ?? [],
          },
        }));
        if (kind === "discover") setLibrary(true);
        setStatus(
          t("可选模型", "Available models") +
            " · " +
            page.ids.length +
            " · " +
            elapsed +
            " ms",
        );
      } else {
        record(id, kind, "verified");
        setStatus(
          id +
            " · " +
            t("连接成功", "Connection successful") +
            (serviceEdited
              ? t(" · 已连通，尚未保存", " · Connected, changes not saved")
              : "") +
            " · " +
            Math.round(performance.now() - start) +
            " ms",
        );
      }
    } catch (e) {
      if (ticket !== generation.current) return;
      if (listing) {
        setReceipts((prev) => ({
          ...prev,
          [selected]: {
            at: Date.now(),
            elapsed: Math.round(performance.now() - start),
            ok: false,
          },
        }));
      } else
        record(
          id,
          kind,
          /鉴权失败|401|403/.test(String(e)) ? "denied" : "failed",
        );
      const problem = String(e);
      const hint = /鉴权失败|401|403/.test(problem)
        ? t(
            "请核对密钥与服务权限。",
            "Check this provider’s key and permissions.",
          )
        : /请求受限|429/.test(problem)
          ? t("请求受限，请稍后重试。", "Rate limited. Retry later.")
          : listing && /404|找不到 API/.test(problem)
            ? t(
                "服务未提供模型目录，请核对地址或手动添加 ID。",
                "No directory available. Check the URL or enter an ID manually.",
              )
            : systemMessage(problem);
      setError(
        (id ? id + " · " : "") +
          hint +
          " · " +
          Math.round(performance.now() - start) +
          " ms",
      );
    } finally {
      if (ticket !== generation.current) return;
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
    if (add && ids.some((id) => !validModelId(id))) return setError(invalidId);
    if (add && ids.some((id) => deniedUses(directory, id).includes(usage)))
      return setError(deniedIssue);
    const models = updateAssignments(service, ids, usage, add, original);
    if (models.length > MODELS_PER_SERVICE) return setError(countIssue);
    setImageTest(null);
    update({ models });
    const name = ids[0];
    if (add) {
      if (firstUse || name === modelId.trim()) editModel({ id: "" });
      if (firstUse && usage === "chat") {
        setMainChat(name);
        setStatus(t("用于首次问答", "First chat model") + " · " + name);
      }
    } else if (ids.includes(mainChat)) setMainChat("");
  }
  function confirmPicks(picks: Batch) {
    if (!service || busy || !picks.size) return;
    for (const [id, roles] of picks) {
      if (!validModelId(id)) return setError(invalidId);
      if (roles.some((u) => deniedUses(directory, id).includes(u)))
        return setError(deniedIssue);
    }
    const models = mergeBatch(service, picks, original);
    if (models.length > MODELS_PER_SERVICE) return setError(countIssue);
    if (firstUse) {
      const id = picks.keys().next().value;
      if (!id) return;
      assign([id], true);
    } else {
      update({ models });
      setStatus(
        t(
          "已加入草稿，保存设置后生效",
          "Added to draft. Save settings to apply.",
        ) +
          " · " +
          picks.size,
      );
    }
    exitLibrary();
  }

  function addModel(id: string) {
    if (id.trim() && !idIssue) assign([id.trim()], true);
  }
  async function save() {
    if (locked || showAdvanced || advanced.dirty) return;
    if (idIssue) {
      modelInput.current?.focus();
      return;
    }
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
        if (s.models.length > MODELS_PER_SERVICE) throw Error(countIssue);
        if (s.models.some((m) => !validModelId(m.id))) throw Error(invalidId);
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
      if (firstUse) {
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
      const saved = await invoke<Settings | { latest: Settings }>(
        "model_catalog_save",
        {
          catalog: next,
          keys,
        },
      );
      if ("latest" in saved) {
        const latest = saved.latest.modelCatalog;
        const merged =
          latest && !firstUse && !Object.keys(keys).length
            ? rebaseAdditions(initial, catalog, latest)
            : null;
        if (!merged || !latest) {
          setError(
            t(
              "其他窗口已更新设置。当前草稿未覆盖新配置，请记录更改并重新打开设置。",
              "Another window saved changes. Nothing was overwritten. Note your edits and reopen settings.",
            ),
          );
          return;
        }
        if (!merged.services.some((s) => s.id === selected)) {
          focus(merged.services[0].id);
          setSearch("");
          setEnabledOnly(false);
        }
        setInitial(latest);
        setOriginalCatalog(latest);
        change(merged);
        setChecks(readChecks(latest.revision));
        setDirectories({});
        setReceipts({});
        setImageTest(null);
        setError(
          t(
            "其他窗口已更新设置。已将新增模型和用途合入最新草稿，请核对后再次保存。",
            "Additions merged into the latest draft. Review the changes and save again.",
          ),
        );
        return;
      }
      if (saved.modelCatalog) saveChecks(saved.modelCatalog.revision, verified);
      onSave(saved);
    } catch (e) {
      setError(systemMessage(String(e)));
    } finally {
      setBusy("");
    }
  }
  const shownProviders = catalog.services.filter(
    (s) =>
      (!enabledOnly || s.enabled) &&
      (s.name + " " + s.address)
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const directoryIds = useMemo(
    () => (directory ? new Set(directory.ids) : null),
    [directory],
  );
  const activeDefaults =
    service?.models.flatMap((m) =>
      m.uses.filter((u) => catalog.defaults[u] === m.reference),
    ) ?? [];
  const showDefaults = () => {
    setShowAdvanced(false);
    setLibrary(false);
    setDefaults(true);
    setError("");
    setStatus("");
  };
  const goToDefaults = () => {
    showDefaults();
    setError(
      t(
        "请先在默认模型中改选其他模型，或明确选择未指定。",
        "Choose a replacement default or explicitly unassign it first.",
      ),
    );
  };
  const ownerIcon = (address: string) =>
    /^(https?:\/\/)(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(address) ? (
      <Monitor size={16} />
    ) : (
      <Cloud size={16} />
    );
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
      <fieldset disabled={locked && !checking} className="mc-fields">
        <div className="mc-body">
          <nav
            aria-label={t("设置分类", "Settings sections")}
            className="mc-pages"
          >
            <button
              type="button"
              disabled={locked}
              className="mc-row"
              aria-current={!defaults && !showAdvanced ? "page" : undefined}
              onClick={() => focus(selected)}
            >
              <Cloud size={16} />
              {t("模型服务", "Model services")}
            </button>
            <button
              type="button"
              disabled={locked}
              className="mc-row"
              aria-current={defaults && !showAdvanced ? "page" : undefined}
              onClick={showDefaults}
            >
              <Boxes size={16} />
              {t("默认模型", "Default models")}
            </button>
            {!firstUse && onCompanion && (
              <button
                type="button"
                className="mc-row"
                disabled={locked}
                onClick={() => {
                  if (serviceEdited || advanced.dirty) {
                    setError(
                      t(
                        "请先保存当前设置后再进入同伴设置。",
                        "Save the current changes before opening companion settings.",
                      ),
                    );
                    if (showAdvanced) setShowAdvanced(false);
                    return;
                  }
                  onCompanion();
                }}
              >
                <PanelTop size={16} />
                {t("迷你助手与同伴", "Mini assistant & companion")}
              </button>
            )}
            {!firstUse && (
              <button
                type="button"
                disabled={locked}
                className="mc-row"
                ref={advancedLink}
                aria-current={showAdvanced ? "page" : undefined}
                onClick={() => {
                  setLibrary(false);
                  setShowAdvanced(true);
                }}
              >
                <SlidersHorizontal size={16} />
                <span>
                  {t("工作台与高级设置", "Workbench and advanced settings")}
                  <small className="settings-hint" aria-hidden>
                    {t(
                      "外观、语言、联网与隐私",
                      "Theme, language, web and privacy",
                    )}
                  </small>
                </span>
              </button>
            )}
          </nav>
          <nav
            hidden={showAdvanced}
            aria-label={t("模型服务", "Model services")}
            className="mc-nav"
          >
            <div className="mc-nav-header">
              <b>{t("模型服务商", "Providers")}</b>
              <button
                type="button"
                className="icon-button"
                title={t("添加服务", "Add provider")}
                aria-label={t("添加服务", "Add provider")}
                disabled={advanced.dirty || locked}
                onClick={addService}
              >
                <Plus size={16} />
              </button>
            </div>
            <label className="mc-search mc-find">
              <Search size={14} />
              <input
                type="search"
                aria-label={t("查找服务", "Find a provider")}
                placeholder={t("查找服务…", "Find provider…")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="mc-filter"
              aria-pressed={enabledOnly}
              onClick={() => setEnabledOnly((v) => !v)}
            >
              <ListFilter size={13} />
              {t("仅已启用", "Enabled only")}
            </button>
            <div className="mc-list">
              {shownProviders.map((s) => (
                <button
                  type="button"
                  key={s.id}
                  className="mc-row"
                  title={s.name}
                  disabled={locked}
                  aria-current={
                    s.id === selected && !defaults && !showAdvanced
                      ? "page"
                      : undefined
                  }
                  onClick={() => focus(s.id)}
                >
                  <span className="mc-avatar">{ownerIcon(s.address)}</span>
                  <span>{s.name || t("新服务", "New provider")}</span>
                  {s.enabled ? (
                    <span
                      aria-hidden="true"
                      className="mc-enabled"
                      title={t("已启用", "Enabled")}
                    />
                  ) : (
                    <small>{t("已停用", "Off")}</small>
                  )}
                </button>
              ))}
              {!shownProviders.length && (
                <p className="mc-empty">
                  {t("没有匹配的服务", "No matching providers")}
                </p>
              )}
            </div>
          </nav>
          <fieldset
            className="mc-content"
            hidden={showAdvanced}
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
                  <div className="mc-title mc-provider-head">
                    <span className="mc-avatar">
                      {ownerIcon(service.address)}
                    </span>
                    <h3 title={service.name}>
                      {service.name || t("添加模型服务", "Add model provider")}
                    </h3>
                    <label className="mc-check">
                      <input
                        type="checkbox"
                        checked={service.enabled}
                        disabled={checking}
                        onChange={(e) => {
                          if (!e.target.checked && activeDefaults.length) {
                            goToDefaults();
                            return;
                          }
                          update({ enabled: e.target.checked });
                        }}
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
                  {!/^Win/.test(navigator.platform) && (
                    <p className="mc-use-note">
                      {t(
                        "密钥以明文保存在本机，当前 Mac 账户可读。空间备份不含密钥。",
                        "Keys are stored as plain text, readable by this Mac account. Space backups exclude keys.",
                      )}
                    </p>
                  )}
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
                  <div className="mc-key-row">
                    <label className="mc-label">
                      API Key
                      <input
                        type="password"
                        autoComplete="off"
                        value={keys[service.id] ?? ""}
                        placeholder={
                          service.hasKey &&
                          keys[service.id] !== "" &&
                          original?.address === service.address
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
                    <button
                      type="button"
                      className="button small"
                      disabled={locked || !service.address.trim()}
                      title={t(
                        "只读取 /models 目录，不调用推理",
                        "Read /models only. No inference.",
                      )}
                      onClick={() => void probe("connection")}
                    >
                      <CircleGauge size={14} />
                      {t("检测服务", "Check provider")}
                    </button>
                  </div>
                  <p className="mc-use-note mc-receipt">
                    {receipt && (
                      <span data-ok={receipt.ok}>
                        {receipt.ok
                          ? t("目录已连通", "Directory reachable")
                          : t("目录未连通", "Directory unavailable")}{" "}
                        · {new Date(receipt.at).toLocaleTimeString()} ·{" "}
                        {receipt.elapsed} ms　
                      </span>
                    )}
                    {t(
                      "检测与目录同步只读取 /models，不调用模型。",
                      "Checks and sync read /models without running inference.",
                    )}
                  </p>
                  {service.hasKey && service.address === original?.address && (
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
                  <fieldset className="mc-parameters" disabled={checking}>
                    <div className="mc-title mc-model-heading">
                      <h3>
                        {t("已添加模型", "Added models")}{" "}
                        <small>{service.models.length}</small>
                      </h3>
                      <div className="mc-actions">
                        {directory && (
                          <button
                            type="button"
                            disabled={locked}
                            className="button small"
                            onClick={() => void probe("connection")}
                          >
                            <RefreshCw size={13} />
                            {t("同步目录", "Sync directory")}
                          </button>
                        )}
                        <button
                          ref={libraryTrigger}
                          type="button"
                          className="button primary small"
                          disabled={locked || !service.address.trim()}
                          aria-label={
                            directory
                              ? t("发现模型", "Discover models")
                              : t("获取模型", "Fetch models")
                          }
                          onClick={() => {
                            setImageTest(null);
                            if (directory) setLibrary(true);
                            else void probe("discover");
                          }}
                        >
                          <Boxes size={14} />
                          {directory
                            ? t("发现模型", "Discover models")
                            : t("获取模型", "Fetch models")}
                        </button>
                      </div>
                    </div>
                    {directory?.partial && (
                      <p className="mc-use-note">
                        {t(
                          "目录未完整返回，最多显示 2,000 个有效条目。其他模型可手动添加。",
                          "The directory is partial, up to 2,000 valid entries. Add others manually.",
                        )}
                      </p>
                    )}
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
                        aria-invalid={!!idIssue}
                        aria-describedby={
                          idIssue ? "model-id-issue" : undefined
                        }
                        value={modelId}
                        placeholder={t(
                          "手动填写模型 ID",
                          "Enter exact model ID",
                        )}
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
                        disabled={!modelId.trim() || !!idIssue}
                        onClick={() => addModel(modelId)}
                      >
                        {t("添加", "Add")}
                      </button>
                    </div>
                    {idIssue && (
                      <p
                        className="mc-use-note"
                        id="model-id-issue"
                        role="alert"
                      >
                        {idIssue}
                      </p>
                    )}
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
                    <StoredModels key={service.id} models={service.models}>
                      {(m) => (
                        <div key={m.id}>
                          <div className="mc-model">
                            <div>
                              <strong>{m.id}</strong>
                              {directoryIds && !directoryIds.has(m.id) && (
                                <small>
                                  {t("本次未列出", "Not listed this time")}
                                </small>
                              )}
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
                              {!firstUse &&
                                service.enabled &&
                                m.uses.includes("chat") &&
                                catalog.defaults.chat !== m.reference && (
                                  <button
                                    type="button"
                                    className="icon-button"
                                    aria-label={
                                      t("设为默认问答", "Set default chat") +
                                      " " +
                                      m.id
                                    }
                                    title={t(
                                      "设为默认问答",
                                      "Set default chat",
                                    )}
                                    onClick={() =>
                                      change({
                                        ...catalog,
                                        defaults: {
                                          ...catalog.defaults,
                                          chat: m.reference,
                                        },
                                      })
                                    }
                                  >
                                    <Star size={14} />
                                  </button>
                                )}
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
                              {!firstUse && m.uses.length > 1 && (
                                <select
                                  value=""
                                  aria-label={
                                    t("移除用途", "Remove use") + " " + m.id
                                  }
                                  onChange={(e) => {
                                    const u = e.target.value as ModelUse;
                                    if (!u) return;
                                    if (catalog.defaults[u] === m.reference) {
                                      goToDefaults();
                                      return;
                                    }
                                    setImageTest(null);
                                    update({
                                      models: updateAssignments(
                                        service,
                                        [m.id],
                                        u,
                                        false,
                                        original,
                                      ),
                                    });
                                  }}
                                >
                                  <option value="">
                                    {t("移除用途", "Remove use")}
                                  </option>
                                  {m.uses.map((u) => (
                                    <option key={u} value={u}>
                                      {roleName(u)}
                                    </option>
                                  ))}
                                </select>
                              )}
                              <button
                                className="icon-button"
                                aria-label={
                                  t("移除模型", "Remove model") + " " + m.id
                                }
                                onClick={() => {
                                  if (
                                    m.uses.some(
                                      (u) =>
                                        catalog.defaults[u] === m.reference,
                                    )
                                  ) {
                                    goToDefaults();
                                    return;
                                  }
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
                      )}
                    </StoredModels>
                  </fieldset>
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
                const selector = showAdvanced
                  ? ".mc-endpoint-fields input"
                  : ".mc-parameters :is(input,select):enabled";
                const field =
                  showAdvanced && pendingModel
                    ? modelInput.current
                    : document.querySelector<HTMLElement>(
                        ".model-services-modal " + selector,
                      );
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
            <button className="button small" onClick={stopProbe}>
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
      {inLibrary && directory && service && (
        <ModelChoiceList
          key={selected}
          directory={directory}
          usage={usage}
          service={service}
          original={original}
          firstUse={firstUse}
          confirm={confirmPicks}
          setUsage={(usage) => editModel({ usage })}
          onBack={exitLibrary}
          onRefresh={() => void probe("discover")}
          filter={discoveryFilter}
          setFilter={setDiscoveryFilter}
          busy={locked}
          stop={stopProbe}
          error={error}
        />
      )}
    </ModalDialog>
  );
}
