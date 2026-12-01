import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { z } from "zod";
import { api } from "../data/client.js";
import { NavLink, useNavigate } from "react-router";
import { DATA_SOURCE } from "../data/index.js";
import { Wordmark } from "../login/Login.js";
import { cx } from "./ui.js";

export function AppShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const signOut = async () => {
    if (DATA_SOURCE === "api") await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
    navigate("/login");
  };
  const tab = ({ isActive }: { isActive: boolean }) => cx("flex h-12 items-center border-b-2 px-1 text-[13px] font-medium", isActive ? "border-teal-700 text-zinc-900" : "border-transparent text-zinc-500 hover:text-zinc-800");
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-8 border-b border-zinc-200 bg-white px-4">
        <Wordmark />
        <nav className="flex gap-5">
          <NavLink to="/" end className={tab}>
            Workspace
          </NavLink>
          <NavLink to="/runs" className={tab}>
            Runs
          </NavLink>
        </nav>
        <div className="ml-auto flex items-center gap-3 text-xs text-zinc-500">
          <span>Dune &amp; Co. Properties</span>
          <span className="rounded-full border border-zinc-200 px-2 py-0.5 text-[11px]">Demo, synthetic data</span>
          {DATA_SOURCE === "api" && <ResetDemo />}
          <button onClick={() => void signOut()} className="hover:text-zinc-800">
            Sign out
          </button>
        </div>
      </header>
      <main className="min-h-0 flex-1">{children}</main>
    </div>
  );
}

/** In demo mode: put the recorded demo back (D25), for another take. Two clicks, no browser dialog. */
function ResetDemo() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const me = useQuery({ queryKey: ["me"], queryFn: () => api("/api/auth/me", z.object({ demoMode: z.boolean() })), staleTime: Infinity });
  const [state, setState] = useState<"idle" | "confirm" | "busy">("idle");
  if (!me.data?.demoMode) return null;
  const reset = async () => {
    setState("busy");
    try {
      await api("/api/demo/reset", z.unknown(), { method: "POST" });
      await qc.invalidateQueries();
      navigate("/");
    } finally {
      setState("idle");
    }
  };
  if (state === "idle")
    return (
      <button onClick={() => setState("confirm")} className="hover:text-zinc-800">
        Reset demo
      </button>
    );
  return (
    <span className="inline-flex items-center gap-3">
      <span className="text-zinc-600">Replace all conversations with the demo?</span>
      <button onClick={() => void reset()} disabled={state === "busy"} className="font-medium text-teal-800 hover:underline disabled:opacity-50">
        {state === "busy" ? "Resetting" : "Reset"}
      </button>
      {state === "confirm" && (
        <button onClick={() => setState("idle")} className="hover:text-zinc-800">
          Cancel
        </button>
      )}
    </span>
  );
}
