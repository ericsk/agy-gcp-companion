                                                                   

                               
                  
                   
                                      
                        
                
                                                               
                                                  
                                                      
 

                             
                                        
 

export function getMcpAppBridge()                      {
  if (typeof window !== "undefined") {
    const winBridge = (window                                ).__AGY_MCP_APP_BRIDGE__;
    if (winBridge) return winBridge;
  }
  const globalBridge = (globalThis                                ).__AGY_MCP_APP_BRIDGE__;
  return globalBridge ?? null;
}

export function isMcpAppMode()          {
  return getMcpAppBridge() !== null;
}

export function consumeInitialMcpBootstrap()                                    {
  const bridge = getMcpAppBridge();
  if (!bridge) return null;
  return bridge.consumeInitialBootstrap();
}

export async function callMcpUiAction   (
  action        ,
  payload                          ,
  isMutation = false
)             {
  const bridge = getMcpAppBridge();
  if (!bridge) {
    throw new Error("MCP App bridge is not initialized.");
  }
  return bridge.callUiAction   (action, payload, isMutation);
}

export async function openMcpExternalLink(url        )                   {
  const bridge = getMcpAppBridge();
  if (!bridge) return false;
  return bridge.openExternalLink(url);
}

export function subscribeMcpExternalRefresh(listener            )             {
  const bridge = getMcpAppBridge();
  if (!bridge) return () => {};
  return bridge.onExternalRefresh(listener);
}
