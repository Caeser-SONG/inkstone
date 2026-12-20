import { useEffect, useState } from "react";
import type { NovelProject } from "../../types/story";
import type { WritingSettings } from "../../types/workbench";
import {
  getModelConfigWithKey,
  getModelKeyStatus,
  normalizeProvider,
  probeModelConnection,
  providerOptions,
  readGlobalModelConfig,
  saveGlobalModelConfig,
} from "../../services/modelConfig";
import { isBrowserKeychainFallback } from "../../services/keychain";
import { ModalDialog } from "./ModalDialog";
import { WhiteIcon } from "./WhiteIcons";

type Props = {
  project: NovelProject;
  settings: WritingSettings;
  onSettingsChange: (next: WritingSettings) => void;
  onModelChanged?: () => void;
  onClose: () => void;
};

const settingDefs: { key: keyof WritingSettings; title: string; desc: string }[] = [
  { key: "autoSave", title: "自动保存", desc: "停笔约 1 秒后自动保存当前章，并触发本章变化提取。" },
  { key: "focusHideOverlays", title: "专注时隐藏浮层", desc: "进入专注时收起前情、变化面板等临时浮层，保持正文沉浸（默认开启）。" },
  { key: "autoRecap", title: "进入章首时自动显示前情", desc: "打开章节时光标位于章首或空白章时，自动展开前情卡。" },
];

export function SettingsModal({ project, settings, onSettingsChange, onModelChanged, onClose }: Props) {
  const initial = readGlobalModelConfig();
  const [provider, setProvider] = useState(initial.provider);
  const [model, setModel] = useState(initial.model);
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [keyStatus, setKeyStatus] = useState({ configured: false, masked: "" });
  const [testing, setTesting] = useState(false);
  const [testKind, setTestKind] = useState<"" | "ok" | "fail">("");
  const [testText, setTestText] = useState("");
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    let cancelled = false;
    void getModelKeyStatus().then((status) => {
      if (!cancelled) setKeyStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const clearTest = () => {
    setTestKind("");
    setTestText("");
  };

  const handleTest = async () => {
    if (testing) return;
    setTesting(true);
    clearTest();
    const existingKey = keyStatus.configured ? (await getModelConfigWithKey()).apiKey : "";
    const outcome = await probeModelConnection({
      provider,
      baseUrl,
      apiKey: apiKeyInput,
      fallbackKey: existingKey,
      model,
    });
    setTesting(false);
    setTestKind(outcome.ok ? "ok" : "fail");
    setTestText(outcome.message);
  };

  const handleSave = async () => {
    try {
      const status = await saveGlobalModelConfig(
        {
          provider: normalizeProvider(provider),
          model,
          baseUrl,
          apiKey: "",
          agentInterval: 15,
        },
        apiKeyInput,
      );
      setKeyStatus(status);
      setApiKeyInput("");
      setFeedback("模型设置已保存到本机。");
      onModelChanged?.();
    } catch (error) {
      setFeedback(
        `模型设置保存失败：${error instanceof Error ? error.message : "未知错误"}`,
      );
    }
  };

  const toggleSetting = (key: keyof WritingSettings) => {
    const nextValue = !(settings[key] !== false);
    const next = { ...settings, [key]: nextValue };
    onSettingsChange(next);
    const title = settingDefs.find((item) => item.key === key)?.title || key;
    setFeedback(`写作选项已保存：${nextValue ? "已开启" : "已关闭"}「${title}」。`);
  };

  return (
    <ModalDialog
      open
      mode="settings"
      className="modal mode-settings"
      labelledBy="modal-title"
      initialFocus="#model-provider"
      onClose={onClose}
    >
      <div className="modal-head">
        <div>
          <span className="eyebrow">工作台 · 设置</span>
          <h2 id="modal-title">设置</h2>
        </div>
        <button className="round" type="button" onClick={onClose} aria-label="关闭">
          <WhiteIcon name="close" size={14} />
        </button>
      </div>
      <div className="modal-body">
        <section className="settings-sec" aria-label="模型设置">
          <div className="sec-title">
            <WhiteIcon name="gear" size={16} />
            模型设置
          </div>
          <div className="form-grid">
            <label className="field">
              <span>Provider</span>
              <select
                id="model-provider"
                autoFocus
                aria-label="Provider"
                value={provider}
                onChange={(event) => {
                  setProvider(event.target.value);
                  clearTest();
                }}
              >
                {providerOptions.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>模型名</span>
              <input
                id="model-name"
                type="text"
                value={model}
                placeholder="例如 gpt-4o-mini"
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => {
                  setModel(event.target.value);
                  clearTest();
                }}
              />
            </label>
            <label className="field full">
              <span>服务地址</span>
              <input
                id="model-url"
                type="text"
                value={baseUrl}
                placeholder="例如 api.openai.com/v1"
                autoComplete="off"
                spellCheck={false}
                inputMode="url"
                onChange={(event) => {
                  setBaseUrl(event.target.value);
                  clearTest();
                }}
              />
            </label>
            <div className="field full">
              <span>API Key</span>
              <div className="key-row">
                <input
                  id="model-key"
                  type={showKey ? "text" : "password"}
                  value={apiKeyInput}
                  placeholder={
                    keyStatus.configured
                      ? `已保存在系统钥匙串（${keyStatus.masked}），输入新值可替换`
                      : "粘贴 API Key（掩码显示）"
                  }
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="API Key"
                  onChange={(event) => {
                    setApiKeyInput(event.target.value);
                    clearTest();
                  }}
                />
                <button
                  className="btn-soft btn-sm"
                  type="button"
                  data-ux="key-toggle"
                  aria-pressed={showKey}
                  aria-label={showKey ? "隐藏 API Key" : "显示 API Key"}
                  onClick={() => setShowKey((current) => !current)}
                >
                  {showKey ? "隐藏" : "显示"}
                </button>
              </div>
            </div>
          </div>
          <div className="settings-actions">
            <button
              className="btn-soft"
              type="button"
              id="model-test-btn"
              data-ux="model-test"
              disabled={testing}
              onClick={() => void handleTest()}
            >
              {testing ? (
                <>
                  <span className="spinner" />
                  测试中…
                </>
              ) : (
                <>
                  <WhiteIcon name="route" size={14} />
                  测试连接
                </>
              )}
            </button>
            <button
              className="btn-primary"
              type="button"
              id="model-save-btn"
              data-ux="model-save"
              onClick={() => void handleSave()}
            >
              <WhiteIcon name="check" size={14} />
              保存模型设置
            </button>
          </div>
          <div className={`test-result ${testKind}`} id="model-test-result" role="status" aria-live="polite">
            {testing ? (
              <>
                <span className="spinner" />
                <span>正在检查服务地址与模型名…</span>
              </>
            ) : testKind === "ok" ? (
              <>
                <WhiteIcon name="check" size={15} />
                <span>{testText}</span>
              </>
            ) : testKind === "fail" ? (
              <>
                <WhiteIcon name="alert" size={15} />
                <span>{testText}</span>
              </>
            ) : null}
          </div>
          <p className="hint">
            API Key 不写入 localStorage 或明文文件；桌面端存入 macOS 系统钥匙串（服务 com.inkstone.studio.api-key，账户 model-config）
            {isBrowserKeychainFallback() ? "；当前为浏览器预览，仅保存在本次页面内存中。" : "。"}
          </p>
          <p className={`feedback ${feedback && !feedback.startsWith("模型设置保存失败") ? "ok" : feedback ? "err" : ""}`} id="settings-feedback" role="status">
            {feedback}
          </p>
        </section>
        <section className="settings-sec" aria-label="写作">
          <div className="sec-title">
            <WhiteIcon name="paragraph" size={16} />
            写作
          </div>
          {settingDefs.map((item) => (
            <div className="switch-row" key={item.key}>
              <div className="switch-text">
                <strong>{item.title}</strong>
                <small>{item.desc}</small>
              </div>
              <button
                className="switch"
                type="button"
                role="switch"
                aria-checked={settings[item.key] !== false}
                aria-label={item.title}
                data-setting={item.key}
                onClick={() => toggleSetting(item.key)}
              />
            </div>
          ))}
          <p className="detail-note" style={{ marginTop: 8 }}>
            写作选项归属当前作品《{project.title}》，修改后即时生效并保存在本机。
          </p>
        </section>
      </div>
    </ModalDialog>
  );
}
