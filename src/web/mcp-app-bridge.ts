import type { CompanionBootstrapResponse } from "../core/types.ts";

export interface McpAppBridge {
  callUiAction<T>(
    action: string,
    payload?: Record<string, unknown>,
    isMutation?: boolean
  ): Promise<T>;
  consumeInitialBootstrap(): CompanionBootstrapResponse | null;
  openExternalLink(url: string): Promise<boolean>;
  onExternalRefresh(listener: () => void): () => void;
}

interface BridgeGlobalScope {
  __AGY_MCP_APP_BRIDGE__?: McpAppBridge;
}

export function getMcpAppBridge(): McpAppBridge | null {
  if (typeof window !== "undefined") {
    const winBridge = (window as unknown as BridgeGlobalScope).__AGY_MCP_APP_BRIDGE__;
    if (winBridge) return winBridge;
  }
  const globalBridge = (globalThis as unknown as BridgeGlobalScope).__AGY_MCP_APP_BRIDGE__;
  return globalBridge ?? null;
}

export function isMcpAppMode(): boolean {
  return getMcpAppBridge() !== null;
}

export function consumeInitialMcpBootstrap(): CompanionBootstrapResponse | null {
  const bridge = getMcpAppBridge();
  if (!bridge) return null;
  return bridge.consumeInitialBootstrap();
}

export async function callMcpUiAction<T>(
  action: string,
  payload?: Record<string, unknown>,
  isMutation = false
): Promise<T> {
  const bridge = getMcpAppBridge();
  if (!bridge) {
    throw new Error("MCP App bridge is not initialized.");
  }
  return bridge.callUiAction<T>(action, payload, isMutation);
}

export async function openMcpExternalLink(url: string): Promise<boolean> {
  const bridge = getMcpAppBridge();
  if (!bridge) return false;
  return bridge.openExternalLink(url);
}

export function subscribeMcpExternalRefresh(listener: () => void): () => void {
  const bridge = getMcpAppBridge();
  if (!bridge) return () => {};
  return bridge.onExternalRefresh(listener);
}
