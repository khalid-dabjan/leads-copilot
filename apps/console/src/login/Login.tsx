import { useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "../components/ui.js";

/** One passcode field, nothing else. In the mock any passcode opens the workspace. */
export function Login() {
  const [code, setCode] = useState("");
  const navigate = useNavigate();
  return (
    <div className="flex h-full items-center justify-center bg-zinc-50">
      <form
        className="w-[340px] rounded-xl border border-zinc-200 bg-white p-6 shadow-sm"
        onSubmit={(e) => {
          e.preventDefault();
          navigate("/");
        }}
      >
        <Wordmark />
        <p className="mt-4 text-[13px] text-zinc-600">This is a demo with synthetic data. Enter the passcode you were given.</p>
        <label className="mt-4 block text-xs font-medium text-zinc-700" htmlFor="passcode">
          Passcode
        </label>
        <input
          id="passcode"
          type="password"
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className="mt-1.5 h-9 w-full rounded-md border border-zinc-200 px-3 text-sm outline-none ring-teal-700/15 focus:border-teal-700 focus:ring-4"
        />
        <Button variant="primary" type="submit" className="mt-4 h-9 w-full">
          Open console
        </Button>
      </form>
    </div>
  );
}

export function Wordmark() {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="flex size-6 items-center justify-center rounded-md bg-teal-700 text-[11px] font-bold text-white">LC</span>
      <span className="text-[14px] font-semibold tracking-tight">Lead Copilot</span>
    </span>
  );
}
