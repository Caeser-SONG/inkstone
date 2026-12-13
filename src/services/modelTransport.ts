import { invoke } from "@tauri-apps/api/core";
import type { ModelConfig } from "../types/story";
import type { EnvironmentKeys } from "./modelProviders";

export function isDesktopRuntime() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function readModelEnvironment(): Promise<EnvironmentKeys> {
  if (!isDesktopRuntime()) return {};
  return invoke<EnvironmentKeys>("read_model_environment").catch(() => ({}));
}

export function modelHeaders(config: Pick<ModelConfig, "provider" | "apiKey">): Record<string, string> {
  return config.provider === "mimo" ? { "api-key": config.apiKey } : { Authorization: `Bearer ${config.apiKey}` };
}

/** Model endpoints may omit browser CORS headers. Desktop calls use the native HTTP transport. */
export function desktopModelFetch(config: Pick<ModelConfig, "provider" | "apiKey">, timeoutSeconds = 180): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.signal.aborted) throw request.signal.reason;
    const response = await invoke<{ status: number; body: string }>("request_model_api", {
      url: request.url,
      apiKey: config.apiKey,
      mimoAuth: config.provider === "mimo",
      timeoutSeconds,
      body: request.method === "POST" ? await request.text() : null,
    });
    if (request.signal.aborted) throw request.signal.reason;
    const stream = request.method === "POST" && response.status < 300 && /(^|\n)data:/.test(response.body);
    const body = [204, 205, 304].includes(response.status) ? null : response.body;
    return new Response(body, { status: response.status, headers: { "Content-Type": stream ? "text/event-stream" : "application/json" } });
  };
}
