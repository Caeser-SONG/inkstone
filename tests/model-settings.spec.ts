import { expect, test } from "@playwright/test";

test("uses environment keys per provider without putting them in saved settings", async ({ page }) => {
  await page.addInitScript(() => {
    const storageKey = "inkstone.model-config";
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      value: { invoke: async (command: string, args: Record<string, string> = {}) => {
        if (command === "load_native_store") {
          const stored = localStorage.getItem(storageKey);
          return { migrated: true, entries: stored ? { [storageKey]: stored } : {}, databasePath: "", workspacePath: "" };
        }
        if (command === "read_model_environment") {
          return {
            deepseek: { name: "DEEPSEEK_API_KEY", value: "fake-deepseek-env", source: ".zshrc" },
            mimo: { name: "MIMO_API_KEY", value: "tp-fake-env" },
          };
        }
        if (command === "put_native_entry" && args.key === storageKey) localStorage.setItem(storageKey, args.value);
        if (command === "request_model_api") {
          const deepseek = args.url === "https://api.deepseek.com/v1/models" &&
            args.apiKey === "fake-deepseek-env" && !args.mimoAuth;
          const mimo = args.url === "https://token-plan-cn.xiaomimimo.com/v1/models" &&
            args.apiKey === "tp-fake-env" && args.mimoAuth;
          if (args.url === "https://api.minimax.cn/v1/models" && args.apiKey === "fake-minimax-manual") {
            return { status: 404, body: "{}" };
          }
          if (!deepseek && !mimo) return { status: 401, body: "{}" };
          return { status: 200, body: JSON.stringify({ data: [
            { id: deepseek ? "deepseek-example" : "mimo-example" },
            { id: "not-a-text-model", output_modalities: ["image"] },
          ] }) };
        }
      } },
    });
  });

  await page.goto("/");
  const openSettings = () => page.getByRole("button", { name: "模型与偏好设置" }).click();
  await openSettings();
  const settings = page.getByRole("dialog", { name: "模型设置" });
  const provider = settings.getByLabel("服务商");
  const key = settings.getByLabel("API Key");
  const model = settings.getByRole("combobox", { name: "模型", exact: true });
  const testConnection = () => settings.getByRole("button", { name: "测试连接" }).click();
  await expect(provider).toHaveValue("deepseek");
  await expect(key).toBeEmpty();
  await expect(settings.getByText("已使用 DEEPSEEK_API_KEY", { exact: false })).toBeVisible();
  await expect(settings.getByLabel("接口地址")).toHaveCount(0);
  await expect(settings.getByText(".zshrc", { exact: false })).toBeVisible();
  await expect(settings.getByRole("status")).toContainText("找到 1 个模型");
  await expect(model).toHaveValue("");
  await expect(model.locator("option")).toHaveCount(2);
  await model.selectOption("deepseek-example");

  await provider.selectOption("mimo");
  await expect(key).toBeEmpty();
  await expect(settings.getByRole("status")).toContainText("找到 1 个模型");
  await expect(model).toHaveValue("");
  await model.selectOption("mimo-example");
  await provider.selectOption("kimi");
  await expect(key).toBeEmpty();
  await expect(settings.getByLabel("接口地址")).toHaveCount(0);
  await expect(model).toBeDisabled();
  await expect(model.locator("option")).toHaveCount(1);
  await provider.selectOption("minimax");
  await key.fill("fake-minimax-manual");
  await testConnection();
  await expect(settings.getByRole("alert")).toContainText("未提供 /models");
  await expect(model).toBeDisabled();
  await expect(model.locator("option")).toHaveCount(1);

  await provider.selectOption("custom");
  await expect(key).toBeEmpty();
  await expect(settings.getByLabel("接口地址")).toBeEditable();
  await provider.selectOption("mimo");
  await expect(settings.getByRole("status")).toContainText("找到 1 个模型");
  await expect(model).toHaveValue("mimo-example");
  await settings.getByRole("button", { name: "保存配置" }).click();
  await expect(settings).toBeHidden();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("inkstone.model-config"))).toContain("mimo-example");
  const stored = await page.evaluate(() => localStorage.getItem("inkstone.model-config"));
  expect(stored).not.toContain("fake-deepseek-env");
  expect(stored).not.toContain("tp-fake-env");
  await page.reload();
  await openSettings();
  await expect(provider).toHaveValue("mimo");
  await expect(model).toHaveValue("mimo-example");
});
