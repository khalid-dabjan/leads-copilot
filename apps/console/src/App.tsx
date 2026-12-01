import { Route, Routes } from "react-router";
import { AppShell } from "./components/AppShell.js";
import { Login } from "./login/Login.js";
import { MockStoreProvider } from "./mock/store.js";
import { RunsDashboard } from "./runs/RunsDashboard.js";
import { Workspace } from "./workspace/Workspace.js";

export default function App() {
  return (
    <MockStoreProvider>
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
    </MockStoreProvider>
  );
}
