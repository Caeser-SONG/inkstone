import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { CheckCircle, WarningCircle, X } from "@phosphor-icons/react";
import { SelectField } from "./SelectField";
import { testModelConnection } from "../services/model";
import {
  emptyProfile, modelProviders, providerIds, resolveModelSettings, selectedModelProvider,
  type EnvironmentKeys, type ModelProfile, type ModelProvider, type ModelSettingsData,
} from "../services/modelProviders";

const environmentHints: Partial<Record<ModelProvider, string>> = {
  deepseek: "DEEPSEEK_API_KEY",
  kimi: "MOONSHOT_API_KEY / KIMI_API_KEY",
  mimo: "MIMO_API_KEY",
  minimax: "MINIMAX_API_KEY",
};

export function ModelSettings({ settings, environment, onClose, onSaved }: {
  settings: ModelSettingsData;
  environment: EnvironmentKeys;
  onClose: () => void;
  onSaved: (settings: ModelSettingsData) => void;
}) {
  const [draft, setDraft] = useState(settings);
  const [models, setModels] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string }>();
  const requestId = useRef(0);
  const modelSuggestionsId = useId();
  const provider = selectedModelProvider(draft, environment);
  const profile = draft.profiles[provider] ?? emptyProfile;
  const effective = resolveModelSettings(draft, environment);
  const custom = provider === "custom";
  const fromEnvironment = !custom && !profile.apiKey.trim() ? environment[provider] : undefined;
  const usingEnvironment = Boolean(fromEnvironment);
  const automaticConfig = useMemo(() => resolveModelSettings({ ...settings, provider }, environment), [settings, provider, environment]);

  function resetTest() {
    requestId.current += 1;
    setTesting(false);
    setResult(undefined);
    setModels([]);
  }

  function setProfile(patch: Partial<ModelProfile>) {
    setDraft((current) => ({
      ...current, provider,
      profiles: { ...current.profiles, [provider]: { ...profile, ...patch } },
    }));
  }

  function validation() {
    if (!effective.apiKey) return "请填写 API Key。";
    if (!effective.baseUrl) return "请填写接口地址。";
    try {
      const url = new URL(effective.baseUrl);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
        return "请输入不带账号、查询参数或片段的 HTTP(S) 接口根地址。";
    } catch {
      return "请输入有效的接口根地址。";
    }
    return "";
  }

  const loadModels = useCallback(async (config: Parameters<typeof testModelConnection>[0]) => {
    const id = ++requestId.current;
    setTesting(true);
    setResult(undefined);
    try {
      const found = await testModelConnection(config);
      if (id !== requestId.current) return;
      setModels(found);
      setResult({ ok: true, text: `连接成功，找到 ${found.length} 个模型。` });
    } catch (error) {
      if (id !== requestId.current) return;
      setModels([]);
      setResult({ ok: false, text: error instanceof Error ? error.message : String(error) });
    } finally {
      if (id === requestId.current) setTesting(false);
    }
  }, []);

  useEffect(() => {
    if (usingEnvironment && automaticConfig.apiKey) void loadModels(automaticConfig);
    return () => { requestId.current += 1; };
  }, [automaticConfig, loadModels, usingEnvironment]);

  function test() {
    const issue = validation();
    if (issue) setResult({ ok: false, text: issue });
    else void loadModels(effective);
  }

  function save() {
    const invalidModel = !effective.model || (!custom && models.length > 0 && !models.includes(effective.model));
    const issue = effective.apiKey ? validation() || (invalidModel ? "请选择或填写模型名称。" : "") : "";
    if (issue) {
      setResult({ ok: false, text: issue });
      return;
    }
    onSaved({
      ...draft, provider,
      profiles: {
        ...draft.profiles,
        [provider]: { apiKey: profile.apiKey.trim(), model: effective.model, baseUrl: custom ? effective.baseUrl : "" },
      },
    });
  }

  return <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
    <section className="settings-modal model-settings" role="dialog" aria-modal="true" aria-labelledby="settings-title"
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
      <header>
        <div><h2 id="settings-title">模型设置</h2></div>
        <button type="button" onClick={onClose} aria-label="关闭模型设置"><X size={19} /></button>
      </header>
      <div className="model-settings-fields">
        <label>服务商
          <SelectField value={provider} onChange={(event) => {
            setDraft({ ...draft, provider: event.target.value as ModelProvider });
            resetTest();
          }}>
            {providerIds.map((id) => <option key={id} value={id}>
              {modelProviders[id].label}{environment[id] ? " · 已读取 Key" : ""}
            </option>)}
          </SelectField>
        </label>
        {custom && <label>接口地址
          <input value={profile.baseUrl} placeholder="https://example.com/v1" spellCheck={false}
            onChange={(event) => { setProfile({ baseUrl: event.target.value }); resetTest(); }} />
        </label>}
        <div className="model-key-field">
          <label>API Key
            <input type="password" autoComplete="off" spellCheck={false}
              placeholder={fromEnvironment ? "已从环境变量读取" : "粘贴 API Key"}
              value={profile.apiKey} onChange={(event) => { setProfile({ apiKey: event.target.value }); resetTest(); }} />
          </label>
          {!custom && <small>{fromEnvironment ? `已使用 ${fromEnvironment.name}${fromEnvironment.source ? `（${fromEnvironment.source}）` : ""}，手填可覆盖。`
            : `支持环境变量 ${environmentHints[provider]}。`}</small>}
        </div>
        <label>模型
          {custom ? <>
            <input value={profile.model} list={models.length ? modelSuggestionsId : undefined}
              placeholder="填写模型 ID，或测试连接后选择"
              onChange={(event) => setProfile({ model: event.target.value })} />
            {models.length > 0 && <datalist id={modelSuggestionsId}>
              {models.map((id) => <option key={id} value={id} />)}
            </datalist>}
          </> : <SelectField value={models.includes(effective.model) ? effective.model : ""}
            disabled={!models.length} onChange={(event) => setProfile({ model: event.target.value })}>
            <option value="" disabled>{testing ? "正在获取模型…" : models.length ? "请选择模型" : "请先测试连接获取模型列表"}</option>
            {models.map((id) => <option key={id} value={id}>{id}</option>)}
          </SelectField>}
        </label>
        {!custom && effective.model && !models.includes(effective.model) && <small>已保存模型：{effective.model}</small>}
        <label>自动整理频率
          <SelectField value={draft.agentInterval}
            onChange={(event) => setDraft({ ...draft, agentInterval: Number(event.target.value) })}>
            <option value={0}>仅在保存时整理</option>
            <option value={5}>每 5 分钟</option>
            <option value={15}>每 15 分钟</option>
            <option value={30}>每 30 分钟</option>
          </SelectField>
        </label>
        {result && <p role={result.ok ? "status" : "alert"} className={result.ok ? "connection-ok" : "connection-error"}>
          {result.ok ? <CheckCircle size={17} weight="fill" /> : <WarningCircle size={17} weight="fill" />}
          {result.text}
        </p>}
      </div>
      <footer>
        <button type="button" className="secondary-action" onClick={() => void test()} disabled={testing}>
          {testing ? "正在测试…" : "测试连接"}
        </button>
        <button type="button" className="primary-action" onClick={save} disabled={testing}>保存配置</button>
      </footer>
    </section>
  </div>;
}
