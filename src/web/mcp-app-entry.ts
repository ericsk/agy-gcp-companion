import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import type { CompanionBootstrapResponse } from "../core/types.ts";
import { bootCompanionApp } from "./app.ts";
import type { McpAppBridge } from "./mcp-app-bridge.ts";

declare const __APP_VERSION__: string;

interface ToolResultLike {
  isError?: boolean;
  structuredContent?: unknown;
  content?: Array<{ type?: string; text?: string }>;
}

interface HostContextLike {
  theme?: "light" | "dark";
  styles?: {
    variables?: Record<string, string | undefined>;
  };
}

// Held strictly in module closure memory (never persisted to browser storage)
let uiSessionToken: string | null = null;
let pendingBootstrap: CompanionBootstrapResponse | null = null;
let hasBooted = false;
let initialToolResultArrived = false;
let resolveInitialToolResult: (() => void) | null = null;
const initialToolResultPromise = new Promise<void>((resolve) => {
  resolveInitialToolResult = resolve;
});
const refreshListeners = new Set<() => void>();

// Antigravity caps concurrent in-flight tools/call requests at 4 per MCP App.
// Keep concurrency strictly <= 3 via a FIFO queue.
const MAX_IN_FLIGHT_TOOLS = 3;
let inFlightCount = 0;
const pendingQueue: Array<() => void> = [];

function drainQueue(): void {
  while (inFlightCount < MAX_IN_FLIGHT_TOOLS && pendingQueue.length > 0) {
    const next = pendingQueue.shift();
    if (next) next();
  }
}

function enqueueToolCall<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      inFlightCount++;
      task().then(
        (value) => {
          inFlightCount--;
          drainQueue();
          resolve(value);
        },
        (err) => {
          inFlightCount--;
          drainQueue();
          reject(err);
        }
      );
    };
    if (inFlightCount < MAX_IN_FLIGHT_TOOLS) {
      run();
    } else {
      pendingQueue.push(run);
    }
  });
}

function extractStructuredPayload(result: ToolResultLike): Record<string, unknown> | null {
  if (
    result.structuredContent &&
    typeof result.structuredContent === "object" &&
    !Array.isArray(result.structuredContent)
  ) {
    return result.structuredContent as Record<string, unknown>;
  }
  if (Array.isArray(result.content)) {
    for (const block of result.content) {
      if (block && block.type === "text" && typeof block.text === "string") {
        const trimmed = block.text.trim();
        if (trimmed.startsWith("{")) {
          try {
            const parsed = JSON.parse(trimmed) as unknown;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              return parsed as Record<string, unknown>;
            }
          } catch {
            // Fall through to plain-text fallback
          }
        }
      }
    }
  }
  return null;
}

function extractTextContent(result: ToolResultLike): string | null {
  if (!Array.isArray(result.content)) return null;
  const parts = result.content
    .filter((block) => block && block.type === "text" && typeof block.text === "string")
    .map((block) => block.text!.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join("\n") : null;
}

function applyHostContext(ctx: HostContextLike | undefined): void {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

const appVersion = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "1.3.0";
const app = new App({ name: "GCP Companion", version: appVersion }, {});

// Register all host handlers BEFORE calling app.connect() so no notification is missed.
app.ontoolinput = () => {
  // Initial skeleton shell is already rendered while waiting for ontoolresult.
};

app.ontoolresult = (result) => {
  const payload = extractStructuredPayload(result as ToolResultLike);
  if (payload) {
    if (typeof payload.uiSessionToken === "string" && payload.uiSessionToken.length > 0) {
      uiSessionToken = payload.uiSessionToken;
    }
    if (payload.bootstrap && typeof payload.bootstrap === "object") {
      pendingBootstrap = payload.bootstrap as CompanionBootstrapResponse;
      if (hasBooted) {
        for (const listener of refreshListeners) {
          try {
            listener();
          } catch {
            // Ignore listener errors during external refresh
          }
        }
      }
    }
  }
  if (!initialToolResultArrived) {
    initialToolResultArrived = true;
    resolveInitialToolResult?.();
  }
};

app.onhostcontextchanged = (ctx) => {
  applyHostContext(ctx as HostContextLike);
};

let connectPromise: Promise<void>;
let pendingTokenFetch: Promise<void> | null = null;

async function invokeUiAction<T>(
  action: string,
  payload?: Record<string, unknown>
): Promise<T> {
  const args: Record<string, unknown> = { action };
  if (payload !== undefined) {
    args.payload = payload;
  }
  if (uiSessionToken) {
    args.uiSessionToken = uiSessionToken;
  }

  const res = await enqueueToolCall(() =>
    app.callServerTool({
      name: "gcp_companion_ui_action",
      arguments: args,
    })
  );
  const typedRes = res as ToolResultLike;
  const parsed = extractStructuredPayload(typedRes);

  if (typedRes.isError) {
    const errMsg =
      (typeof parsed?.error === "string" && parsed.error) ||
      extractTextContent(typedRes) ||
      "MCP App tool call failed.";
    throw new Error(errMsg);
  }

  if (parsed && typeof parsed.uiSessionToken === "string" && parsed.uiSessionToken.length > 0) {
    uiSessionToken = parsed.uiSessionToken;
  }

  return (parsed ?? {}) as T;
}

async function ensureUiSessionToken(): Promise<void> {
  if (uiSessionToken) return;
  if (!pendingTokenFetch) {
    pendingTokenFetch = invokeUiAction<Record<string, unknown>>("bootstrap", {
      forceRefresh: false,
    })
      .then(() => undefined)
      .finally(() => {
        pendingTokenFetch = null;
      });
  }
  await pendingTokenFetch;
}

async function openExternalLink(url: string): Promise<boolean> {
  if (!url.startsWith("https://") && !url.startsWith("http://")) {
    return false;
  }
  await connectPromise;
  if (!app.getHostCapabilities()?.openLinks) {
    return false;
  }
  const res = await app.openLink({ url });
  return !res?.isError;
}

// Intercept clicks on external https:// links and route through host openLink capability
if (typeof document !== "undefined") {
  document.addEventListener("click", (ev: MouseEvent) => {
    const target = ev.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest("a");
    if (!(anchor instanceof HTMLAnchorElement)) return;
    const href = anchor.getAttribute("href") || anchor.href;
    if (!href || !href.startsWith("https://")) return;
    if (app.getHostCapabilities()?.openLinks) {
      ev.preventDefault();
      void app.openLink({ url: anchor.href }).catch(() => {
        // Ignore host openLink errors
      });
    }
  });
}

const bridge: McpAppBridge = {
  callUiAction: async <T>(
    action: string,
    payload?: Record<string, unknown>,
    isMutation = false
  ): Promise<T> => {
    await connectPromise;
    if (isMutation && !uiSessionToken) {
      await ensureUiSessionToken();
    }
    return invokeUiAction<T>(action, payload);
  },
  consumeInitialBootstrap: (): CompanionBootstrapResponse | null => {
    const next = pendingBootstrap;
    pendingBootstrap = null;
    return next;
  },
  openExternalLink,
  onExternalRefresh: (listener: () => void): (() => void) => {
    refreshListeners.add(listener);
    return () => {
      refreshListeners.delete(listener);
    };
  },
};

(window as unknown as { __AGY_MCP_APP_BRIDGE__?: McpAppBridge }).__AGY_MCP_APP_BRIDGE__ = bridge;

connectPromise = app.connect().then(() => {
  applyHostContext(app.getHostContext() as HostContextLike | undefined);
});

void connectPromise
  .then(async () => {
    if (!initialToolResultArrived) {
      await Promise.race([
        initialToolResultPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 50)),
      ]);
    }
    hasBooted = true;
    bootCompanionApp();
  })
  .catch((err) => {
    console.error("[GCP Companion MCP App] Failed to connect to host:", err);
    hasBooted = true;
    bootCompanionApp();
  });
