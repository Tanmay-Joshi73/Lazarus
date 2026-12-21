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
  const [monitors, setMonitors] = useState([]);

  // Pages report the freshest monitor list they fetched; the sidebar renders from it.
  const reportMonitors = useCallback((list = []) => {
    const count = list.filter((m) =>
      ATTENTION_STATUSES.has(String(m?.currentStatus || "").toUpperCase())
    ).length;
    setAttentionCount(count);
    setMonitors(list);
  }, []);

  return (
    <SystemStatusContext.Provider value={{ attentionCount, monitors, reportMonitors }}>
      {children}
    </SystemStatusContext.Provider>
  );
};

export const useSystemStatus = () => {
  const ctx = useContext(SystemStatusContext);
  if (!ctx) {
    return { attentionCount: 0, monitors: [], reportMonitors: () => {} };
  }
  return ctx;
};

