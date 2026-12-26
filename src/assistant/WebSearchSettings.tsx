import { msg, systemMessage, translate as t } from "../i18n";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import ModalDialog from "../ModalDialog";

interface WebSettings {
  enabled: boolean;
  hasKey: boolean;
  provider: "brave";
}

const diagnosticMessages = {
  ok: "Brave 搜索接口可用，已读取一条公开网页的正文。",
  missing_key: "未找到可用密钥，请输入 Brave Search API 密钥后重试。",
  invalid_key: "密钥格式不正确，请检查复制的内容后重试。",
  keychain:
    "暂时无法读取本地搜索密钥。请检查本地配置或填写密钥后再测试。",
  timeout: "连接 Brave Search 超时。请检查网络或系统代理后重试。",
  connection: "未能与 Brave Search 建立连接。请检查网络、DNS 或系统代理。",
  unauthorized: "Brave Search 未接受该密钥。请检查密钥是否有效。",
  forbidden: "Brave Search 拒绝了访问。请检查密钥权限和搜索订阅。",
  rate_limited:
    "Brave Search 触发限流或额度限制。请稍后重试，或在 Brave 控制台检查额度。",
  provider_error: "Brave Search 服务暂时异常。请稍后重试。",
  unexpected_status: "Brave Search 返回了非预期的 HTTP 状态。请稍后重试。",
  invalid_response: "Brave Search 已响应，但返回的数据无法读取。",
  no_candidates: "Brave 搜索接口已响应，本次未返回符合安全规则的公开网页。",
  page_unreadable: "Brave 搜索接口可用，但本次未能直连并读取候选网页的正文。",
  unavailable: "暂时无法运行连接测试。请稍后重试。",
} as const;

interface BraveDiagnostic {
  status: keyof typeof diagnosticMessages;
  searchElapsedMs: number | null;
  pageElapsedMs: number | null;
  candidateCount: number | null;
  httpStatus: number | null;
}

export default function WebSearchSettings({
  onClose,
}: {
  onClose: () => void;
}) {
  const [settings, setSettings] = useState<WebSettings>();
  const [enabled, setEnabled] = useState(false);
  const windows = /^Win/.test(navigator.platform);
  const [key, setKey] = useState("");
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [importMessage, setImportMessage] = useState("");
  const [testing, setTesting] = useState(false);
  const [diagnostic, setDiagnostic] = useState<BraveDiagnostic>();
  useEffect(() => {
    let active = true;
    void invoke<WebSettings>("web_search_settings")
      .then((next) => {
        if (!active) return;
        setSettings(next);
        setEnabled(next.enabled);
      })
      .catch((reason) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, []);

  async function save() {
    if (busy || testing) return;
    setBusy(true);
    setError("");
    try {
      await invoke<WebSettings>("save_web_search_settings", {
        enabled,
        apiKey: key.trim() || null,
        clearKey: clear,
      });
      onClose();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function importLegacyKey() {
    if (!settings || settings.hasKey || busy || testing || clear || key.trim()) return;
    setBusy(true);
    setError("");
    setImportMessage("");
    setDiagnostic(undefined);
    try {
      if (await invoke<boolean>("import_legacy_model_key", { kind: "web-brave" })) {
        setSettings({ ...settings, hasKey: true });
        setImportMessage(msg("密钥已导入本机，可直接使用。"));
      } else {
        setError(msg("未找到可导入的旧密钥。请填写 API 密钥后保存。"));
      }
    } catch {
      setError(msg("未能导入旧密钥。可重试并允许这次钥匙串读取，或填写 API 密钥后保存。"));
    } finally {
      setBusy(false);
    }
  }

  async function testConnection() {
    if (busy || testing || clear) return;
    setTesting(true);
    setDiagnostic(undefined);
    try {
      setDiagnostic(
        await invoke<BraveDiagnostic>("test_web_search_connection", {
          apiKey: key.trim() || null,
        }),
      );
    } catch {
      setDiagnostic({
        status: "unavailable",
        searchElapsedMs: null,
        pageElapsedMs: null,
        candidateCount: null,
        httpStatus: null,
      });
    } finally {
      setTesting(false);
    }
  }

  return (
    <ModalDialog
      label={msg("自动联网设置")}
      className="settings-modal web-search-settings"
      busy={busy}
      onClose={onClose}
    >
      <h2>{msg("自动联网")}</h2>
      <p>{t("直接贴入公开 HTTPS 链接即可读取，无需 Brave 密钥。可在发送前关闭「读取链接」。",
        "Paste a public HTTPS link to read it without a Brave key. Turn off Read links before sending to skip it.")}</p>
      <p>
        {msg("配置 Brave Search 后，模型按问题判断是否查公开资料。搜索接口可使用系统代理，候选网页只允许安全直连。")}
      </p>
      {!settings && !error && <p role="status">{msg("正在读取搜索设置…")}</p>}
      {settings && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label className="web-search-toggle">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              disabled={busy || testing}
            />
            {msg("允许模型按需联网")}
          </label>
          <label className="web-search-key">
            {msg("Brave Search API 密钥")}
            <input
              type="password"
              autoComplete="off"
              value={key}
              placeholder={settings.hasKey ? msg("已保存 · 留空保留") : msg("输入密钥")}
              disabled={busy || testing || clear}
              onChange={(e) => {
                setKey(e.target.value);
                setImportMessage("");
                setError("");
                setDiagnostic(undefined);
              }}
            />
          </label>
          <small>{windows
            ? msg("API 密钥由当前 Windows 用户加密保存在本机。")
            : msg("API 密钥保存在当前 Mac 用户的本地配置中。")}</small>
          {!windows && !settings.hasKey && !key.trim() && !clear && (
            <div>
              <button type="button" className="button small" disabled={busy || testing} onClick={importLegacyKey}>
                {msg("从旧钥匙串导入")}
              </button>{" "}
              <small>{msg("仅导入时可能弹出 macOS 授权提示。")}</small>
            </div>
          )}
          {importMessage && <p role="status">{importMessage}</p>}
          {settings.hasKey && (
            <label className="web-search-toggle">
              <input
                type="checkbox"
                checked={clear}
                disabled={busy || testing}
                onChange={(e) => {
                  setClear(e.target.checked);
                  setDiagnostic(undefined);
                  if (e.target.checked) {
                    setKey("");
                    setEnabled(false);
                  }
                }}
              />
              {msg("删除已保存的搜索密钥")}
            </label>
          )}
          <section className="web-search-diagnostic" aria-label={msg("连接诊断")}>
            <button
              type="button"
              className="button"
              aria-disabled={busy || testing || clear}
              aria-describedby="web-search-test-description"
              onClick={() => void testConnection()}
            >
              {msg("测试连接")}
            </button>
            <p id="web-search-test-description">
              {msg("发送一条固定的公开查询，并尝试读取候选网页的正文。测试可能计入 Brave 用量，可在自动联网关闭时运行，且不会保存密钥或设置。")}
            </p>
            <div role="status" aria-atomic="true">
              {testing && <p>{msg("正在测试 Brave Search…")}</p>}
              {diagnostic && (
                <>
                  <p>{systemMessage(diagnosticMessages[diagnostic.status])}</p>
                  {(diagnostic.httpStatus != null ||
                    diagnostic.searchElapsedMs != null ||
                    diagnostic.candidateCount != null ||
                    diagnostic.pageElapsedMs != null) && (
                    <ul className="web-search-diagnostic-details">
                      {diagnostic.httpStatus != null && (
                        <li>HTTP {diagnostic.httpStatus}</li>
                      )}
                      {diagnostic.searchElapsedMs != null && (
                        <li>{msg("搜索耗时")} {diagnostic.searchElapsedMs} ms</li>
                      )}
                      {diagnostic.candidateCount != null && (
                        <li>{diagnostic.candidateCount} {msg("条可尝试的候选")}</li>
                      )}
                      {diagnostic.pageElapsedMs != null && (
                        <li>{msg("网页读取")} {diagnostic.pageElapsedMs} ms</li>
                      )}
                    </ul>
                  )}
                </>
              )}
            </div>
          </section>
          <div className="modal-actions">
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={onClose}
            >
              {msg("取消")}
            </button>
            <button
              type="submit"
              className="button primary"
              disabled={
                busy ||
                testing ||
                (enabled && (clear || (!settings.hasKey && !key.trim())))
              }
            >
              {msg("保存")}
            </button>
          </div>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </ModalDialog>
  );
}
