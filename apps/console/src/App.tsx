import { useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Route, Routes, useLocation } from "react-router";
import { AppShell } from "./components/AppShell.js";
import { DATA_SOURCE } from "./data/index.js";
import { useEvents } from "./data/events.js";
import { Login } from "./login/Login.js";
import { MockStoreProvider } from "./mock/store.js";
import { RunsDashboard } from "./runs/RunsDashboard.js";
import { Workspace } from "./workspace/Workspace.js";

/** Live updates for every signed-in screen: one SSE stream that marks the matching queries stale. */
function Live({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { pathname } = useLocation();
  useEvents(qc, DATA_SOURCE === "api" && pathname !== "/login");
  return <>{children}</>;
}

export default function App() {
  const routes = (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        path="/runs"
        element={
          <AppShell>
            <RunsDashboard />
          </AppShell>
        }
      />
      <Route
        path="/"
        element={
          <AppShell>
            <Workspace />
          </AppShell>
        }
      />
    </Routes>
  );
  return DATA_SOURCE === "mock" ? <MockStoreProvider>{routes}</MockStoreProvider> : <Live>{routes}</Live>;
}
