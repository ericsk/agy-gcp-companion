import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CompanionService } from "../src/core/companion-service.ts";
import { CompanionStore } from "../src/core/store.ts";
import {
  GcpCompanionMcpHandler,
  MCP_APP_RESOURCE_MIME,
  MCP_APP_RESOURCE_URI,
} from "../src/mcp/server.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("Compiled Stdio MCP Server (dist/mcp-server.mjs)", () => {
  let tmpDir: string;

  before(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "agy-mcp-test-"));
    const store = new CompanionStore(tmpDir);
    store.savePreferences({
      pinnedProjects: ["acme-ai-assistant-prod"],
      billingExportTables: {},
      cacheTtlMs: 6 * 3_600_000,
      maskEmails: true,
      gcloudPathOverride: null,
      quotaProjectOverride: null,
      demoMode: true,
    });
  });

  after(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("handles initialize, tools/list, resources/read, and tools/call over Stdio", async () => {
    const proc = spawn(process.execPath, [join(ROOT, "dist", "mcp-server.mjs")], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        AGY_GCP_COMPANION_STORE_DIR: tmpDir,
      },
    });

    const responses = new Map<number, Record<string, unknown>>();
    let lineBuffer = "";

    proc.stdout.on("data", (chunk: Buffer) => {
      lineBuffer += chunk.toString("utf-8");
      let idx: number;
      while ((idx = lineBuffer.indexOf("\n")) !== -1) {
        const line = lineBuffer.slice(0, idx).trim();
        lineBuffer = lineBuffer.slice(idx + 1);
        if (line) {
          const parsed = JSON.parse(line) as { id?: number } & Record<string, unknown>;
          if (typeof parsed.id === "number") {
            responses.set(parsed.id, parsed);
          }
        }
      }
    });

    const sendRpc = (id: number, method: string, params?: Record<string, unknown>) => {
      proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    };

    const waitForId = async (id: number): Promise<Record<string, unknown>> => {
      for (let i = 0; i < 100; i++) {
        const hit = responses.get(id);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error(`Timed out waiting for MCP response id=${id}`);
    };

    try {
      sendRpc(1, "initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0.0" },
      });
      const initRes = (await waitForId(1)) as {
        result: { protocolVersion: string; serverInfo: { name: string; version: string } };
      };
      assert.equal(initRes.result.protocolVersion, "2025-03-26");
      assert.equal(initRes.result.serverInfo.name, "agy-gcp-companion");
      assert.equal(initRes.result.serverInfo.version, "1.3.0");

      // Notification without id should not produce a response
      proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

      sendRpc(2, "tools/list");
      const listRes = (await waitForId(2)) as {
        result: { tools: Array<{ name: string; annotations?: { destructiveHint?: boolean } }> };
      };
      const toolNames = listRes.result.tools.map((t) => t.name);
      assert.ok(toolNames.includes("gcp_companion_status"));
      assert.ok(toolNames.includes("gcp_list_projects"));
      assert.ok(toolNames.includes("gcp_get_billing_summary"));
      assert.ok(toolNames.includes("gcp_get_project_cost_breakdown"));
      assert.ok(toolNames.includes("gcp_set_active_project"));
      assert.ok(toolNames.includes("gcp_set_project_billing_account"));
      const billingTool = listRes.result.tools.find((t) => t.name === "gcp_set_project_billing_account");
      assert.equal(billingTool?.annotations?.destructiveHint, true);

      sendRpc(3, "tools/call", {
        name: "gcp_get_billing_summary",
        arguments: {},
      });
      const summaryRes = (await waitForId(3)) as {
        result: { isError: boolean; content: Array<{ text: string }> };
      };
      assert.equal(summaryRes.result.isError, false);
      const summaryData = JSON.parse(summaryRes.result.content[0].text) as {
        configured: boolean;
        totalsByCurrency: Array<{ currency: string; currentMonthNetCost: number }>;
      };
      assert.equal(summaryData.configured, true);
      assert.ok(summaryData.totalsByCurrency[0].currentMonthNetCost > 0);

      sendRpc(4, "tools/call", {
        name: "gcp_get_project_cost_breakdown",
        arguments: { projectId: "acme-ai-assistant-prod" },
      });
      const breakdownRes = (await waitForId(4)) as {
        result: { isError: boolean; content: Array<{ text: string }> };
      };
      assert.equal(breakdownRes.result.isError, false);
      const breakdownData = JSON.parse(breakdownRes.result.content[0].text) as {
        spend: { topServices: Array<{ serviceName: string }> };
      };
      assert.equal(breakdownData.spend.topServices[0].serviceName, "Vertex AI");

      // Invalid project ID should return graceful tool error (isError: true) without crashing MCP process
      sendRpc(5, "tools/call", {
        name: "gcp_set_active_project",
        arguments: { projectId: "--malicious-flag" },
      });
      const errRes = (await waitForId(5)) as {
        result: { isError: boolean; content: Array<{ text: string }> };
      };
      assert.equal(errRes.result.isError, true);

      sendRpc(6, "resources/read", { uri: "gcp-companion://overview" });
      const resRead = (await waitForId(6)) as {
        result: { contents: Array<{ text: string }> };
      };
      const overviewResource = JSON.parse(resRead.result.contents[0].text) as {
        auth: { activeAccount: string };
      };
      // Verify PII masking is respected in MCP output too when maskEmails is enabled
      assert.ok(overviewResource.auth.activeAccount.includes("***"));

      // Two-step billing account switch: Step 1 (no confirm) returns read-only preview
      sendRpc(7, "tools/call", {
        name: "gcp_set_project_billing_account",
        arguments: {
          projectId: "legacy-hackathon-2025",
          billingAccountId: "01F4D9-22B801-55CA09",
        },
      });
      const previewRes = (await waitForId(7)) as {
        result: { isError: boolean; content: Array<{ text: string }> };
      };
      assert.equal(previewRes.result.isError, false);
      const previewData = JSON.parse(previewRes.result.content[0].text) as {
        status: string;
        currentBillingAccount: { id: string | null };
        targetBillingAccount: { id: string; displayName: string };
      };
      assert.equal(previewData.status, "confirmation_required");
      assert.equal(previewData.currentBillingAccount.id, null);
      assert.equal(previewData.targetBillingAccount.id, "01F4D9-22B801-55CA09");

      // Step 2: confirm: true applies the change and updates project list
      sendRpc(8, "tools/call", {
        name: "gcp_set_project_billing_account",
        arguments: {
          projectId: "legacy-hackathon-2025",
          billingAccountId: "01F4D9-22B801-55CA09",
          confirm: true,
        },
      });
      const applyRes = (await waitForId(8)) as {
        result: { isError: boolean; content: Array<{ text: string }> };
      };
      assert.equal(applyRes.result.isError, false);
      const applyData = JSON.parse(applyRes.result.content[0].text) as {
        applied: boolean;
        billingAccountId: string;
        billingEnabled: boolean;
        consoleBillingUrl: string;
      };
      assert.equal(applyData.applied, true);
      assert.equal(applyData.billingAccountId, "01F4D9-22B801-55CA09");
      assert.equal(applyData.billingEnabled, true);
      assert.ok(applyData.consoleBillingUrl.includes("01F4D9-22B801-55CA09"));

      // Step 3: Unlinking via empty string is blocked cleanly
      sendRpc(9, "tools/call", {
        name: "gcp_set_project_billing_account",
        arguments: {
          projectId: "legacy-hackathon-2025",
          billingAccountId: "",
          confirm: true,
        },
      });
      const unlinkErrRes = (await waitForId(9)) as {
        result: { isError: boolean; content: Array<{ text: string }> };
      };
      assert.equal(unlinkErrRes.result.isError, true);
    } finally {
      proc.stdin.end();
      proc.kill("SIGTERM");
    }
  });

  it("supports Content-Length framed JSON-RPC messages over Stdio", async () => {
    const proc = spawn(process.execPath, [join(ROOT, "dist", "mcp-server.mjs")], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        AGY_GCP_COMPANION_STORE_DIR: tmpDir,
      },
    });

    try {
      const clPayload = JSON.stringify({ jsonrpc: "2.0", id: 77, method: "ping" });
      const clFrame = `Content-Length: ${Buffer.byteLength(clPayload, "utf-8")}\r\n\r\n${clPayload}`;
      let rawStdout = "";
      proc.stdout.on("data", (c: Buffer) => {
        rawStdout += c.toString("utf-8");
      });
      proc.stdin.write(clFrame);
      for (let i = 0; i < 60 && !rawStdout.includes('"id":77'); i++) {
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.ok(rawStdout.startsWith("Content-Length:"));
      assert.ok(rawStdout.includes('"id":77'));
    } finally {
      proc.stdin.end();
      proc.kill("SIGTERM");
    }
  });

  it("advertises MCP App UI extension, panel/bridge tools, and HTML resource over Stdio", async () => {
    const customHtmlPath = join(tmpDir, "stdio-app.html");
    writeFileSync(customHtmlPath, "\uFEFF<!doctype html><html><body><h1>Stdio App</h1></body></html>", "utf-8");

    const proc = spawn(process.execPath, [join(ROOT, "dist", "mcp-server.mjs")], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        AGY_GCP_COMPANION_STORE_DIR: tmpDir,
        GCP_COMPANION_APP_HTML: customHtmlPath,
      },
    });

    const responses = new Map<number, Record<string, unknown>>();
    let lineBuffer = "";

    proc.stdout.on("data", (chunk: Buffer) => {
      lineBuffer += chunk.toString("utf-8");
      let idx: number;
      while ((idx = lineBuffer.indexOf("\n")) !== -1) {
        const line = lineBuffer.slice(0, idx).trim();
        lineBuffer = lineBuffer.slice(idx + 1);
        if (line) {
          const parsed = JSON.parse(line) as { id?: number } & Record<string, unknown>;
          if (typeof parsed.id === "number") {
            responses.set(parsed.id, parsed);
          }
        }
      }
    });

    const sendRpc = (id: number, method: string, params?: Record<string, unknown>) => {
      proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    };

    const waitForId = async (id: number): Promise<Record<string, unknown>> => {
      for (let i = 0; i < 100; i++) {
        const hit = responses.get(id);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error(`Timed out waiting for MCP response id=${id}`);
    };

    try {
      sendRpc(1, "initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {
          extensions: {
            "io.modelcontextprotocol/ui": { mimeTypes: [MCP_APP_RESOURCE_MIME] },
          },
        },
        clientInfo: { name: "antigravity-test-host", version: "1.0.0" },
      });
      const initRes = (await waitForId(1)) as {
        result: {
          capabilities: {
            extensions?: Record<string, unknown>;
          };
        };
      };
      assert.deepEqual(initRes.result.capabilities.extensions, {
        "io.modelcontextprotocol/ui": {},
      });

      sendRpc(2, "tools/list");
      const toolsRes = (await waitForId(2)) as {
        result: {
          tools: Array<{
            name: string;
            _meta?: Record<string, unknown>;
          }>;
        };
      };
      const names = toolsRes.result.tools.map((t) => t.name);
      assert.ok(names.includes("gcp_companion_panel"));
      assert.ok(names.includes("gcp_companion_ui_action"));

      sendRpc(3, "resources/read", { uri: MCP_APP_RESOURCE_URI });
      const htmlRes = (await waitForId(3)) as {
        result: {
          contents: Array<{
            uri: string;
            mimeType: string;
            text: string;
            _meta?: { ui?: { prefersBorder?: boolean; csp?: { connectDomains: string[]; resourceDomains: string[] } } };
          }>;
        };
      };
      assert.equal(htmlRes.result.contents[0].uri, MCP_APP_RESOURCE_URI);
      assert.equal(htmlRes.result.contents[0].mimeType, MCP_APP_RESOURCE_MIME);
      assert.equal(htmlRes.result.contents[0].text, "<!doctype html><html><body><h1>Stdio App</h1></body></html>");
      assert.equal(htmlRes.result.contents[0]._meta?.ui?.prefersBorder, false);
      assert.deepEqual(htmlRes.result.contents[0]._meta?.ui?.csp, {
        connectDomains: [],
        resourceDomains: [],
      });

      sendRpc(4, "tools/call", {
        name: "gcp_companion_panel",
        arguments: {},
      });
      const panelRes = (await waitForId(4)) as {
        result: {
          isError: boolean;
          content: Array<{ type: string; text: string }>;
          structuredContent: {
            bootstrap: { auth: { authenticated: boolean }; spendConfigured: boolean };
            uiSessionToken?: string;
          };
        };
      };
      assert.equal(panelRes.result.isError, false);
      assert.equal(panelRes.result.structuredContent.bootstrap.auth.authenticated, true);
      assert.equal(typeof panelRes.result.structuredContent.uiSessionToken, "string");
      assert.ok((panelRes.result.structuredContent.uiSessionToken ?? "").length >= 32);
    } finally {
      proc.stdin.end();
      proc.kill("SIGTERM");
    }
  });
});

describe("GcpCompanionMcpHandler MCP App Protocol", () => {
  let tmpDir: string;
  let originalEnvHtml: string | undefined;

  const createDemoHandler = (options?: { appHtmlPath?: string }): GcpCompanionMcpHandler => {
    const storeDir = mkdtempSync(join(tmpDir, "store-"));
    const store = new CompanionStore(storeDir);
    store.savePreferences({
      pinnedProjects: ["acme-ai-assistant-prod"],
      billingExportTables: {},
      cacheTtlMs: 6 * 3_600_000,
      maskEmails: true,
      gcloudPathOverride: null,
      quotaProjectOverride: null,
      demoMode: true,
    });
    const service = new CompanionService({ store });
    return new GcpCompanionMcpHandler(service, options);
  };

  before(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "agy-mcp-app-unit-"));
    originalEnvHtml = process.env.GCP_COMPANION_APP_HTML;
    delete process.env.GCP_COMPANION_APP_HTML;
  });

  after(() => {
    if (originalEnvHtml === undefined) {
      delete process.env.GCP_COMPANION_APP_HTML;
    } else {
      process.env.GCP_COMPANION_APP_HTML = originalEnvHtml;
    }
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("advertises UI extension and exposes gcp_companion_panel + gcp_companion_ui_action when client supports MCP Apps", async () => {
    const handler = createDemoHandler();

    const initRes = await handler.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {
          extensions: {
            "io.modelcontextprotocol/ui": {},
          },
        },
      },
    });
    assert.ok(initRes && initRes.result);
    const initResult = initRes.result as {
      capabilities: { extensions?: Record<string, unknown> };
    };
    assert.deepEqual(initResult.capabilities.extensions, {
      "io.modelcontextprotocol/ui": {},
    });

    const listRes = await handler.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    const tools = (
      listRes?.result as {
        tools: Array<{
          name: string;
          inputSchema: { required?: string[] };
          annotations?: Record<string, unknown>;
          _meta?: Record<string, unknown>;
        }>;
      }
    ).tools;

    // 9 original tools + gcp_companion_panel + gcp_companion_ui_action = 11
    assert.equal(tools.length, 11);

    const panelTool = tools.find((t) => t.name === "gcp_companion_panel");
    assert.ok(panelTool, "gcp_companion_panel should be listed");
    assert.equal(panelTool.inputSchema.required, undefined);
    assert.deepEqual(panelTool.annotations, {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    });
    assert.deepEqual(panelTool._meta, {
      ui: {
        resourceUri: "ui://gcp-companion/app.html",
      },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "GCP Companion" },
          { type: "global", title: "GCP Companion" },
        ],
      },
    });

    const uiActionTool = tools.find((t) => t.name === "gcp_companion_ui_action");
    assert.ok(uiActionTool, "gcp_companion_ui_action should be listed for MCP App hosts");
    assert.deepEqual(uiActionTool._meta, {
      ui: {
        visibility: ["app"],
      },
    });
  });

  it("hides gcp_companion_ui_action and omits UI extension when client does not support MCP Apps", async () => {
    const handler = createDemoHandler();

    const initRes = await handler.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
      },
    });
    const initResult = initRes?.result as {
      capabilities: { extensions?: Record<string, unknown> };
    };
    assert.equal(initResult.capabilities.extensions, undefined);

    const listRes = await handler.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    const tools = (listRes?.result as { tools: Array<{ name: string }> }).tools;
    const names = tools.map((t) => t.name);
    // 9 original tools + gcp_companion_panel = 10
    assert.equal(tools.length, 10);
    assert.ok(names.includes("gcp_companion_panel"));
    assert.ok(!names.includes("gcp_companion_ui_action"));

    // Calling gcp_companion_panel without UI capability omits uiSessionToken
    const panelCall = await handler.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "gcp_companion_panel", arguments: {} },
    });
    const panelResult = panelCall?.result as {
      isError: boolean;
      structuredContent: { bootstrap: unknown; uiSessionToken?: string };
    };
    assert.equal(panelResult.isError, false);
    assert.ok(panelResult.structuredContent.bootstrap);
    assert.equal(panelResult.structuredContent.uiSessionToken, undefined);
  });

  it("handles notifications/initialized and notifications/cancelled without returning responses", async () => {
    const handler = createDemoHandler();
    assert.equal(
      await handler.handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" }),
      null
    );
    assert.equal(
      await handler.handleMessage({
        jsonrpc: "2.0",
        method: "notifications/cancelled",
        params: { requestId: 99 },
      }),
      null
    );
    assert.equal(
      await handler.handleMessage({
        jsonrpc: "2.0",
        id: null,
        method: "notifications/cancelled",
      }),
      null
    );
  });

  it("lists and reads ui://gcp-companion/app.html with CSP metadata, options.appHtmlPath, env override, BOM stripping, and fallback", async () => {
    const optHtmlPath = join(tmpDir, "option-app.html");
    const envHtmlPath = join(tmpDir, "env-app.html");
    writeFileSync(optHtmlPath, "\uFEFF<!doctype html><html><body>Option HTML</body></html>", "utf-8");
    writeFileSync(envHtmlPath, "\uFEFF<!doctype html><html><body>Env Override HTML</body></html>", "utf-8");

    const handler = createDemoHandler({ appHtmlPath: optHtmlPath });

    // resources/list includes ui://gcp-companion/app.html + 3 JSON resources
    const listRes = await handler.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "resources/list",
    });
    const resources = (
      listRes?.result as {
        resources: Array<{ uri: string; mimeType: string }>;
      }
    ).resources;
    assert.equal(resources.length, 4);
    const uiResource = resources.find((r) => r.uri === MCP_APP_RESOURCE_URI);
    assert.ok(uiResource);
    assert.equal(uiResource.mimeType, MCP_APP_RESOURCE_MIME);

    // Reads options.appHtmlPath and strips leading UTF-8 BOM
    const optRead = await handler.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "resources/read",
      params: { uri: MCP_APP_RESOURCE_URI },
    });
    const optContent = (
      optRead?.result as {
        contents: Array<{
          uri: string;
          mimeType: string;
          text: string;
          _meta: { ui: { prefersBorder: boolean; csp: { connectDomains: string[]; resourceDomains: string[] } } };
        }>;
      }
    ).contents[0];
    assert.equal(optContent.uri, MCP_APP_RESOURCE_URI);
    assert.equal(optContent.mimeType, MCP_APP_RESOURCE_MIME);
    assert.equal(optContent.text, "<!doctype html><html><body>Option HTML</body></html>");
    assert.equal(optContent._meta.ui.prefersBorder, false);
    assert.deepEqual(optContent._meta.ui.csp, {
      connectDomains: [],
      resourceDomains: [],
    });

    // GCP_COMPANION_APP_HTML takes precedence over options.appHtmlPath
    process.env.GCP_COMPANION_APP_HTML = `  ${envHtmlPath}  `;
    try {
      const envRead = await handler.handleMessage({
        jsonrpc: "2.0",
        id: 3,
        method: "resources/read",
        params: { uri: MCP_APP_RESOURCE_URI },
      });
      const envContent = (envRead?.result as { contents: Array<{ text: string }> }).contents[0];
      assert.equal(envContent.text, "<!doctype html><html><body>Env Override HTML</body></html>");
    } finally {
      delete process.env.GCP_COMPANION_APP_HTML;
    }

    // Fallback HTML when no built file exists
    const fallbackHandler = createDemoHandler({ appHtmlPath: join(tmpDir, "missing-app.html") });
    const fallbackRead = await fallbackHandler.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "resources/read",
      params: { uri: MCP_APP_RESOURCE_URI },
    });
    const fallbackContent = (fallbackRead?.result as { contents: Array<{ text: string }> })
      .contents[0];
    assert.ok(fallbackContent.text.startsWith("<!doctype html>"));
  });

  it("executes gcp_companion_panel with {} returning masked concise summary, bootstrap, and uiSessionToken", async () => {
    const handler = createDemoHandler();
    await handler.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: { extensions: { "io.modelcontextprotocol/ui": {} } },
      },
    });

    const res = await handler.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "gcp_companion_panel", arguments: {} },
    });
    const result = res?.result as {
      isError: boolean;
      content: Array<{ type: string; text: string }>;
      structuredContent: {
        bootstrap: {
          auth: { authenticated: boolean; activeAccount: string; maskedActiveAccount: string };
          preferences: { maskEmails: boolean; demoMode: boolean };
          spendConfigured: boolean;
        };
        uiSessionToken: string;
      };
    };

    assert.equal(result.isError, false);
    assert.equal(result.content[0].type, "text");
    assert.ok(Buffer.byteLength(result.content[0].text, "utf-8") < 64 * 1024);

    const summary = JSON.parse(result.content[0].text) as {
      authenticated: boolean;
      activeAccount: string;
      spendConfigured: boolean;
    };
    assert.equal(summary.authenticated, true);
    assert.equal(summary.spendConfigured, true);
    assert.ok(summary.activeAccount.includes("***"), "concise summary must respect maskEmails");

    assert.equal(result.structuredContent.bootstrap.auth.authenticated, true);
    assert.equal(result.structuredContent.bootstrap.preferences.demoMode, true);
    assert.match(result.structuredContent.uiSessionToken, /^[a-f0-9]{48}$/);
  });

  it("handles gcp_companion_ui_action read actions, blocks unauthenticated mutations, and executes authorized mutations", async () => {
    const handler = createDemoHandler();
    await handler.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: { extensions: { "io.modelcontextprotocol/ui": {} } },
      },
    });

    const callUiAction = async (
      id: number,
      action: string,
      payload?: Record<string, unknown>,
      uiSessionToken?: string
    ) => {
      const res = await handler.handleMessage({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: {
          name: "gcp_companion_ui_action",
          arguments: {
            action,
            ...(payload ? { payload } : {}),
            ...(uiSessionToken !== undefined ? { uiSessionToken } : {}),
          },
        },
      });
      return res?.result as {
        isError: boolean;
        content: Array<{ type: string; text: string }>;
        structuredContent?: Record<string, unknown>;
      };
    };

    // 1. Read actions succeed without uiSessionToken
    const bootRes = await callUiAction(2, "bootstrap");
    assert.equal(bootRes.isError, false);
    const token = bootRes.structuredContent?.uiSessionToken as string;
    assert.match(token, /^[a-f0-9]{48}$/);
    assert.deepEqual(JSON.parse(bootRes.content[0].text), bootRes.structuredContent);

    const projectsRes = await callUiAction(3, "projects");
    assert.equal(projectsRes.isError, false);
    assert.ok(Array.isArray(projectsRes.structuredContent?.projects));
    assert.ok((projectsRes.structuredContent?.projects as unknown[]).length > 0);

    const billingRes = await callUiAction(4, "billing");
    assert.equal(billingRes.isError, false);
    assert.ok(Array.isArray(billingRes.structuredContent?.billingAccounts));

    const budgetsRes = await callUiAction(5, "budgets");
    assert.equal(budgetsRes.isError, false);
    assert.ok(typeof budgetsRes.structuredContent?.budgetsByAccount === "object");

    const spendRes = await callUiAction(6, "spend");
    assert.equal(spendRes.isError, false);
    assert.equal((spendRes.structuredContent?.spend as { configured: boolean }).configured, true);

    const overviewRes = await callUiAction(7, "overview");
    assert.equal(overviewRes.isError, false);
    assert.ok(overviewRes.structuredContent?.summary);

    const breakdownRes = await callUiAction(8, "project_breakdown", {
      projectId: "acme-ai-assistant-prod",
    });
    assert.equal(breakdownRes.isError, false);
    assert.equal(
      (breakdownRes.structuredContent?.spend as { topServices: Array<{ serviceName: string }> })
        .topServices[0].serviceName,
      "Vertex AI"
    );

    const discoverRes = await callUiAction(9, "discover_export_tables", {
      hostProjectId: "acme-ai-assistant-prod",
    });
    assert.equal(discoverRes.isError, false);
    assert.ok(Array.isArray(discoverRes.structuredContent?.tables));
    assert.ok((discoverRes.structuredContent?.tables as unknown[]).length > 0);

    // 2. Mutation actions MUST fail when uiSessionToken is missing or wrong
    const missingTokenRes = await callUiAction(10, "pin_project", {
      projectId: "acme-analytics-staging",
      pinned: true,
    });
    assert.equal(missingTokenRes.isError, true);
    assert.equal(
      (JSON.parse(missingTokenRes.content[0].text) as { error: string }).error,
      "Invalid or missing UI session token."
    );

    const wrongTokenRes = await callUiAction(
      11,
      "update_preferences",
      { maskEmails: false },
      "0".repeat(48)
    );
    assert.equal(wrongTokenRes.isError, true);
    assert.equal(
      (JSON.parse(wrongTokenRes.content[0].text) as { error: string }).error,
      "Invalid or missing UI session token."
    );

    const shortTokenRes = await callUiAction(
      12,
      "set_active_project",
      { projectId: "acme-analytics-staging" },
      "short"
    );
    assert.equal(shortTokenRes.isError, true);
    assert.equal(
      (JSON.parse(shortTokenRes.content[0].text) as { error: string }).error,
      "Invalid or missing UI session token."
    );

    // 3. Mutation actions SUCCEED with valid uiSessionToken
    const pinRes = await callUiAction(
      13,
      "pin_project",
      { projectId: "acme-analytics-staging", pinned: true },
      token
    );
    assert.equal(pinRes.isError, false);
    const pinOverview = pinRes.structuredContent?.overview as {
      preferences: { pinnedProjects: string[] };
    };
    assert.ok(pinOverview.preferences.pinnedProjects.includes("acme-analytics-staging"));

    const prefRes = await callUiAction(
      14,
      "update_preferences",
      { maskEmails: false, locale: "ja" },
      token
    );
    assert.equal(prefRes.isError, false);
    const prefOverview = prefRes.structuredContent?.overview as {
      preferences: { maskEmails: boolean; locale: string };
    };
    assert.equal(prefOverview.preferences.maskEmails, false);
    assert.equal(prefOverview.preferences.locale, "ja");

    // Progressive cloud-context preference update returns { bootstrap }
    const progressivePrefRes = await callUiAction(
      15,
      "update_preferences",
      { demoMode: true, progressive: true },
      token
    );
    assert.equal(progressivePrefRes.isError, false);
    assert.ok(progressivePrefRes.structuredContent?.bootstrap);

    // Active project switch returns activeProject + overview
    const switchProjectRes = await callUiAction(
      16,
      "set_active_project",
      { projectId: "acme-analytics-staging" },
      token
    );
    assert.equal(switchProjectRes.isError, false);
    assert.equal(switchProjectRes.structuredContent?.activeProject, "acme-analytics-staging");
    assert.ok(switchProjectRes.structuredContent?.overview);

    // Billing account link via UI action
    const billingLinkRes = await callUiAction(
      17,
      "set_project_billing",
      { projectId: "legacy-hackathon-2025", billingAccountId: "01F4D9-22B801-55CA09" },
      token
    );
    assert.equal(billingLinkRes.isError, false);
    assert.equal(billingLinkRes.structuredContent?.billingAccountId, "01F4D9-22B801-55CA09");
    assert.ok(billingLinkRes.structuredContent?.overview);

    // Unknown action returns graceful error
    const unknownRes = await callUiAction(18, "not_a_real_action", {}, token);
    assert.equal(unknownRes.isError, true);
    assert.ok(
      (JSON.parse(unknownRes.content[0].text) as { error: string }).error.includes(
        "Unknown UI action"
      )
    );
  });
});
