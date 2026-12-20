import { invoke } from "@tauri-apps/api/core";

export const KEYCHAIN_SERVICE = "com.inkstone.studio.api-key";
export const KEYCHAIN_ACCOUNT = "model-config";

export type KeyStatus = { configured: boolean; masked: string };

// Browser preview fallback: an in-memory stub only; it never writes the key to localStorage.
let memoryKey = "";

function isTauriRuntime() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function saveApiKey(apiKey: string): Promise<KeyStatus> {
  const value = apiKey.trim();
  if (!value) throw new Error("API Key 不能为空。");
  if (isTauriRuntime()) return invoke<KeyStatus>("save_model_api_key", { apiKey: value });
  memoryKey = value;
  return { configured: true, masked: "••••••••" };
}

export async function readApiKey(): Promise<string> {
  if (isTauriRuntime()) {
    const value = await invoke<string | null>("read_model_api_key");
    return value ?? "";
  }
  return memoryKey;
}

export async function apiKeyStatus(): Promise<KeyStatus> {
  if (isTauriRuntime()) return invoke<KeyStatus>("model_api_key_status");
  return { configured: Boolean(memoryKey), masked: memoryKey ? "••••••••" : "" };
}

export async function deleteApiKey(): Promise<KeyStatus> {
  if (isTauriRuntime()) return invoke<KeyStatus>("delete_model_api_key");
  memoryKey = "";
  return { configured: false, masked: "" };
}

export function isBrowserKeychainFallback() {
  return !isTauriRuntime();
}
