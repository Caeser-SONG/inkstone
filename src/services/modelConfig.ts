import { invoke } from "@tauri-apps/api/core";
import type { ModelConfig } from "../types/story";
import { readModelConfig, saveModelConfig } from "./storage";
import { readApiKey, saveApiKey, apiKeyStatus, type KeyStatus } from "./keychain";

export const providerOptions: [string, string][] = [
  ["openai-compatible", "OpenAI 兼容"],
  ["anthropic", "Anthropic"],
  ["deepseek", "DeepSeek"],
  ["custom", "自定义"],
];

export function normalizeProvider(provider: string) {
  const value = String(provider || "").trim();
  if (providerOptions.some(([id]) => id === value)) return value;
  const lower = value.toLowerCase();
  if (lower.includes("deepseek")) return "deepseek";
  if (lower.includes("anthropic") || lower.includes("claude")) return "anthropic";
  if (lower.includes("moonshot") || lower.includes("openai") || lower.includes("兼容")) return "openai-compatible";
  return "custom";
}

export function normalizeBaseUrl(input: string) {
  const trimmed = String(input || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function isTauriRuntime() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Moves legacy plaintext apiKey out of inkstone.model-config into Keychain / memory stub. */
export async function migrateModelSecrets(): Promise<void> {
  const stored = readModelConfig();
  const legacyKey = String(stored.apiKey || "").trim();
  if (!legacyKey) {
    if (stored.provider !== normalizeProvider(stored.provider)) saveModelConfig({ ...stored, provider: normalizeProvider(stored.provider), apiKey: "" });
    return;
  }
  try {
    await saveApiKey(legacyKey);
    saveModelConfig({ ...stored, provider: normalizeProvider(stored.provider), apiKey: "" });
  } catch (error) {
    console.error("无法将旧 API Key 迁移到系统钥匙串", error);
    saveModelConfig({ ...stored, provider: normalizeProvider(stored.provider), apiKey: "" });
  }
}

export function readGlobalModelConfig(): ModelConfig {
  const stored = readModelConfig();
  return { ...stored, provider: normalizeProvider(stored.provider), apiKey: "" };
}

export async function getModelConfigWithKey(): Promise<ModelConfig> {
  const stored = readGlobalModelConfig();
  const key = (await readApiKey().catch(() => "")) || String(readModelConfig().apiKey || "");
  return { ...stored, apiKey: key };
}

export async function getModelKeyStatus(): Promise<KeyStatus> {
  return apiKeyStatus().catch(() => ({ configured: false, masked: "" }));
}

export async function saveGlobalModelConfig(config: ModelConfig, newApiKey?: string): Promise<KeyStatus> {
  const provider = normalizeProvider(config.provider);
  let status = await getModelKeyStatus();
  if (newApiKey !== undefined && newApiKey.trim()) {
    status = await saveApiKey(newApiKey.trim());
  }
  saveModelConfig({ provider, model: config.model.trim(), baseUrl: normalizeBaseUrl(config.baseUrl), apiKey: "", agentInterval: config.agentInterval ?? 15 });
  return status;
}

export type ProbeOutcome = { ok: boolean; message: string };

/** Real connection probe: GET /models with auth header; never uses a local simulation. */
export async function probeModelConnection(input: {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  fallbackKey?: string;
}): Promise<ProbeOutcome> {
  const url = normalizeBaseUrl(input.baseUrl);
  const key = (input.apiKey || input.fallbackKey || "").trim();
  const name = input.model.trim();
  if (!url || !key || !name) {
    return { ok: false, message: "请先填写服务地址、API Key 与模型名。" };
  }
  const provider = normalizeProvider(input.provider);
  if (isTauriRuntime()) {
    try {
      const result = await invoke<{ ok: boolean; status: number; message: string }>("test_model_connection", {
        provider,
        baseUrl: url,
        apiKey: key,
      });
      return {
        ok: result.ok,
        message: result.ok ? `连接成功 · 模型 ${name} 可用` : `连接失败：${result.message}`,
      };
    } catch (error) {
      return { ok: false, message: `连接失败：${error instanceof Error ? error.message : String(error)}` };
    }
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);
  const headers: Record<string, string> =
    provider === "anthropic"
      ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
      : { Authorization: `Bearer ${key}` };
  try {
    const response = await fetch(`${url}/models`, { method: "GET", headers, signal: controller.signal });
    if (!response.ok) {
      return { ok: false, message: `连接失败：服务返回 HTTP ${response.status}` };
    }
    return { ok: true, message: `连接成功 · 模型 ${name} 可用` };
  } catch {
    return { ok: false, message: "连接失败：无法访问服务地址，请检查地址是否正确。" };
  } finally {
    window.clearTimeout(timer);
  }
}
