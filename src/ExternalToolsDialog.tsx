import { msg, translate as t } from "./i18n";
import { useEffect, useState } from "react";
import { invoke, type Grant } from "./platform/ipc";
import ModalDialog from "./ModalDialog";
import type { LibraryProject } from "./library";

export default function ExternalToolsDialog({
  projects,
  onClose,
}: {
  projects: LibraryProject[];
  onClose: () => void;
}) {
  const [grants, setGrants] = useState<Grant[]>([]);
  const [notice, setNotice] = useState("");
  const spaceName = (id: string) =>
    projects.find((p) => p.id === id)?.title ?? msg("空间不可用");
  const [space, setSpace] = useState("");
  const [name, setName] = useState("");
  const [work, setWork] = useState(false);
  const [limit, setLimit] = useState(false);
  const [choices, setChoices] = useState<[string, string][]>([]);
  const [docs, setDocs] = useState<string[]>([]);
  const [days, setDays] = useState(0);
  const [query, setQuery] = useState("");
  useEffect(() => {
    let live = true;
    setChoices([]);
    setQuery("");
    setDocs([]);
    if (limit && space)
      void invoke("external_document_choices", {
        space,
      }).then(
        (items) => {
          if (live) setChoices(items);
        },
        (e) => {
          if (live) setError(String(e));
        },
      );
    return () => {
      live = false;
    };
  }, [limit, space]);
  const [issued, setIssued] = useState<{ token: string; space: string }>();
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let mounted = true;
    invoke("external_grants")
      .then(
        (value) => {
          if (mounted) setGrants(value);
        },
        (reason) => {
          if (mounted) setError(String(reason));
        },
      )
      .finally(() => {
        if (mounted) setBusy(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  async function create() {
    setNotice("");
    setBusy(true);
    setError("");
    try {
      const token = await invoke("external_grant_create", {
        space,
        name: name.trim(),
        ...(limit || days
          ? {
              policy: {
                documents: limit ? docs : null,
                expires: days ? Date.now() + 86400000 * days : null,
              },
            }
          : {}),
        ...(work ? { work: true } : {}),
      });
      setNotice(
        t(
          "已授权，请在工具中完成配对并试读。",
          "Authorized. Finish pairing and test reading from the tool.",
        ),
      );
      setReveal(false);
      setIssued({ token, space });
      setName("");
      setWork(false);
      setDays(0);
      setLimit(false);
      setGrants(await invoke("external_grants"));
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    setNotice("");
    setBusy(true);
    setError("");
    try {
      await invoke("external_grant_revoke", { id });
      setGrants((old) => old.filter((g) => g.id !== id));
      const grant = grants.find((g) => g.id === id);
      if (grant)
        setNotice(
          t("已撤销", "Revoked") +
            " · " +
            grant.name +
            " · " +
            spaceName(grant.space),
        );
      setIssued(undefined);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalDialog
      label={msg("外部工具")}
      className="settings-modal web-search-settings"
      busy={busy}
      onClose={onClose}
    >
      <h2>{msg("外部工具")}</h2>

      {notice && <p role="status">{notice}</p>}
      <p>
        {msg(
          "允许一个本机工具搜索所选空间、读取原文片段。检索在本机完成，工具取得的内容可能会发送给它自己的模型。",
        )}
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && name.trim() && space) void create();
        }}
      >
        <label className="web-search-key">
          {msg("工具名称")}
          <input
            required
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            placeholder={msg("例如：周报助手")}
          />
        </label>
        <label className="web-search-key">
          {msg("允许读取的空间")}
          <select
            required
            value={space}
            onChange={(e) => setSpace(e.target.value)}
          >
            <option value="">{msg("选择空间…")}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
        <label className="web-search-key">
          {t("资料范围", "Access scope")}
          <select
            disabled={busy}
            value={limit ? "selected" : "all"}
            onChange={(e) => setLimit(e.target.value === "selected")}
          >
            <option value="all">
              {t(
                "整个空间，包含以后新增的文档",
                "Entire space, including future documents",
              )}
            </option>
            <option value="selected">
              {t("仅指定文档", "Selected documents only")}
            </option>
          </select>
        </label>
        {limit && space && (
          <div className="work-docs-picker">
            <input
              type="search"
              placeholder={t("筛选文档", "Filter documents")}
              aria-label={t("筛选文档", "Filter documents")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <small>
              {t("已选", "Selected")} {docs.length} / 100
            </small>
            <div>
              {choices
                .filter(([, path]) =>
                  path.toLowerCase().includes(query.toLowerCase()),
                )
                .map(([id, path]) => (
                  <label key={id}>
                    <input
                      type="checkbox"
                      checked={docs.includes(id)}
                      disabled={
                        busy || (!docs.includes(id) && docs.length >= 100)
                      }
                      onChange={(e) =>
                        setDocs(
                          e.target.checked
                            ? [...docs, id]
                            : docs.filter((v) => v !== id),
                        )
                      }
                    />
                    {path}
                  </label>
                ))}
              {!choices.length && (
                <p>{t("暂无可用文档", "No available documents")}</p>
              )}
            </div>
          </div>
        )}
        <label className="web-search-key">
          {t("有效期", "Expires")}
          <select
            disabled={busy}
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            <option value={0}>{t("直到撤销", "Until revoked")}</option>
            {[1, 7, 30, 90].map((n) => (
              <option value={n} key={n}>
                {n} {t("天", "days")}
              </option>
            ))}
          </select>
        </label>
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            marginBlock: 10,
          }}
        >
          <input
            type="checkbox"
            checked={work}
            disabled={busy}
            onChange={(e) => setWork(e.target.checked)}
          />
          {t("允许提交只读工作", "Allow read-only work requests")}
        </label>
        {work && (
          <p>
            {t(
              "在桌面确认后，默认模型会收到目标和匹配片段。连接可读取结果或停止自己的工作，无法操作电脑。",
              "After desktop approval, the default model receives the goal and matching excerpts. The client can read or stop its own work. Desktop control stays off.",
            )}
          </p>
        )}
        <button
          type="submit"
          className="button"
          disabled={busy || !space || !name.trim() || (limit && !docs.length)}
        >
          {work
            ? t("创建工作连接", "Create work connection")
            : msg("创建只读连接")}
        </button>
      </form>
      <details className="web-search-diagnostic">
        <summary>{t("接入 CLI 或 MCP", "Connect CLI or MCP")}</summary>
        <p>
          {t(
            "Mac 正式版内置命令行。将空间 ID 和凭据分别填入客户端的环境变量。",
            "The Mac release includes the CLI. Set the space ID and token in your client environment.",
          )}
        </p>
        <p>
          <code>INKSTONE_SPACE</code> · <code>INKSTONE_CLI_TOKEN</code>
        </p>
        <pre
          style={{
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            userSelect: "text",
          }}
        >
          {JSON.stringify(
            {
              mcpServers: {
                inkstone: {
                  command:
                    "/Applications/Inkstone.app/Contents/MacOS/inkstone-cli",
                  args: ["mcp"],
                  env: {
                    INKSTONE_SPACE: issued?.space ?? "<space-id>",
                    INKSTONE_CLI_TOKEN: "<token>",
                  },
                },
              },
            },
            null,
            2,
          )}
        </pre>
        <p>
          {t(
            "在终端运行上述命令，将参数 mcp 换成 status 检查连接。请勿公开凭据。",
            "To check the connection in Terminal, replace mcp with status. Keep your credential private.",
          )}
        </p>
      </details>
      {issued && (
        <section className="web-search-diagnostic" aria-label={msg("新连接")}>
          <p>
            {msg("在工具的环境变量中设置")} <code>INKSTONE_CLI_TOKEN</code>
            {msg("。凭据只显示这一次。")}
          </p>
          <label className="web-search-key">
            {msg("连接凭据")}
            <input
              readOnly
              type={reveal ? "text" : "password"}
              autoComplete="off"
              value={issued.token}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <button
            type="button"
            className="button small"
            onClick={() => setReveal(!reveal)}
          >
            {reveal ? msg("隐藏凭据") : msg("显示凭据以复制")}
          </button>
          <label className="web-search-key">
            {msg("空间 ID")}
            <input
              readOnly
              value={issued.space}
              onFocus={(e) => e.target.select()}
            />
          </label>
        </section>
      )}
      <section className="web-search-diagnostic" aria-label={msg("已授权连接")}>
        <h3>{msg("已授权连接")}</h3>
        {!busy && !error && !grants.length && <p>{msg("尚无连接。")}</p>}
        {grants.map((g) => (
          <div key={g.id} className="settings-utilities">
            <span>
              {g.name} ·{" "}
              {projects.find((p) => p.id === g.space)?.title ??
                msg("空间不可用")}
              {g.documents &&
                " · " + g.documents.length + t(" 篇文档", " documents")}
              {!!g.expires &&
                " · " +
                  (g.expires <= Date.now()
                    ? t("已过期", "Expired")
                    : new Date(g.expires).toLocaleString() +
                      t(" 到期", " expiry"))}
              {g.work && t(" · 只读工作", " · Read-only work")}
            </span>
            <button
              className="button small"
              disabled={busy}
              onClick={() => void revoke(g.id)}
              aria-label={
                t("撤销 ", "Revoke ") + g.name + " · " + spaceName(g.space)
              }
            >
              {msg("撤销")}
            </button>
          </div>
        ))}
      </section>
      {error && (
        <p className="inline-message error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button className="button" disabled={busy} onClick={onClose}>
          {msg("完成")}
        </button>
      </div>
    </ModalDialog>
  );
}
