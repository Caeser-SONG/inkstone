import type { ModelConfig } from "../types/story";

export const modelProviders = {
  deepseek: { label: "DeepSeek", url: "https://api.deepseek.com/v1" },
  kimi: { label: "Kimi", url: "https://api.moonshot.cn/v1" },
  mimo: { label: "小米 MiMo", url: "https://api.xiaomimimo.com/v1" },
  minimax: { label: "MiniMax", url: "https://api.minimax.cn/v1" },
  custom: { label: "OpenAI 兼容接口", url: "" },
};

export type ModelProvider = keyof typeof modelProviders;
export const providerIds = Object.keys(modelProviders) as ModelProvider[];
export type EnvironmentKeys = Partial<Record<ModelProvider, { name: string; value: string; source?: string }>>;
export type ModelProfile = { apiKey: string; model: string; baseUrl: string };
export type ModelSettingsData = {
  provider?: ModelProvider;
  profiles: Partial<Record<ModelProvider, ModelProfile>>;
  agentInterval: number;
};

export const defaultModelSettings: ModelSettingsData = { profiles: {}, agentInterval: 15 };
export const emptyProfile: ModelProfile = { apiKey: "", model: "", baseUrl: "" };

export function selectedModelProvider(settings: ModelSettingsData, environment: EnvironmentKeys): ModelProvider {
  return settings.provider ?? providerIds.find((id) => environment[id]?.value) ?? "deepseek";
}

export function resolveModelSettings(settings: ModelSettingsData, environment: EnvironmentKeys): ModelConfig {
  const provider = selectedModelProvider(settings, environment);
  const profile = settings.profiles[provider] ?? emptyProfile;
  const apiKey = profile.apiKey.trim() || (provider === "custom" ? "" : environment[provider]?.value.trim()) || "";
  const baseUrl = provider === "custom" ? profile.baseUrl.trim()
    : provider === "mimo" && /^(?:tp|ttp)-/.test(apiKey) ? "https://token-plan-cn.xiaomimimo.com/v1"
    : modelProviders[provider].url;
  const model = profile.model.trim();
  return { provider, apiKey, baseUrl: baseUrl.replace(/\/+$/, ""), model, agentInterval: settings.agentInterval };
}

export function migrateModelSettings(data: Partial<ModelConfig> & Partial<Omit<ModelSettingsData, "provider">>): ModelSettingsData {
  const agentInterval = data.agentInterval ?? defaultModelSettings.agentInterval;
  if (data.profiles) {
    const provider = providerIds.find((id) => id === data.provider);
    return { provider, profiles: data.profiles, agentInterval };
  }
  if (!data.apiKey && !data.model && !data.baseUrl) return { profiles: {}, agentInterval };
  const providerByLabel: Record<string, ModelProvider> = {
    "Moonshot AI": "kimi", "Kimi": "kimi", "DeepSeek": "deepseek", "MiniMax": "minimax", "MiMo": "mimo",
  };
  const baseUrl = (data.baseUrl || "").trim().replace(/\/+$/, "");
  const preset = providerIds.find((id) => id !== "custom" && modelProviders[id].url === baseUrl);
  const provider = data.provider === "OpenAI 兼容接口" || data.provider === "本地 Ollama" ? "custom"
    : preset ?? (!baseUrl && data.provider ? providerByLabel[data.provider] : undefined) ?? "custom";
  const defaultMoonshot = provider === "kimi" && data.model === "moonshot-k2";
  // The previous untouched default should let a detected environment key select a provider.
  const selected = provider === "kimi" && defaultMoonshot && !data.apiKey ? undefined : provider;
  return {
    provider: selected,
    profiles: { [provider]: { baseUrl, apiKey: data.apiKey || "", model: defaultMoonshot ? "" : data.model || "" } },
    agentInterval,
  };
}
