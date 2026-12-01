import { useApiDashboard, useApiWorkspace } from "./api.js";
import { useMockDashboard, useMockWorkspace } from "./mock.js";
import { DATA_SOURCE, type DashboardData, type WorkspaceData } from "./types.js";

export * from "./types.js";

/** The data source is fixed at build time, so the hook order never changes between renders. */
export const useWorkspaceData: (selectedId: string | null, opts: { crmTab: boolean }) => WorkspaceData = DATA_SOURCE === "mock" ? (id) => useMockWorkspace(id) : useApiWorkspace;
export const useDashboardData: () => DashboardData = DATA_SOURCE === "mock" ? useMockDashboard : () => useApiDashboard(24);
