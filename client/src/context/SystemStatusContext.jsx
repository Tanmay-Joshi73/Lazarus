import { createContext, useCallback, useContext, useState } from "react";

const SystemStatusContext = createContext(null);

const ATTENTION_STATUSES = new Set([
  "DOWN",
  "NEEDS_ATTENTION",
  "DEGRADED",
  "FAILED"
]);

export const SystemStatusProvider = ({ children }) => {
  const [attentionCount, setAttentionCount] = useState(0);

  const reportMonitors = useCallback((monitors = []) => {
    const count = monitors.filter((m) =>
      ATTENTION_STATUSES.has(String(m?.currentStatus || "").toUpperCase())
    ).length;
    setAttentionCount(count);
  }, []);

  return (
    <SystemStatusContext.Provider value={{ attentionCount, reportMonitors }}>
      {children}
    </SystemStatusContext.Provider>
  );
};

export const useSystemStatus = () => {
  const ctx = useContext(SystemStatusContext);
  if (!ctx) {
    return { attentionCount: 0, reportMonitors: () => {} };
  }
  return ctx;
};

