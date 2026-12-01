import { useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "../components/ui.js";
import { DATA_SOURCE } from "../data/index.js";

/** One passcode field, nothing else. The API answers with a session cookie (D23); the mock lets anyone in. */
export function Login() {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  const submit = async () => {
    if (DATA_SOURCE === "mock") return navigate("/");
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: code }) });
      if (res.ok) return navigate("/");
      setError(res.status === 429 ? "Too many attempts. Wait a minute and try again." : res.status === 401 ? "That passcode is not right." : "The console could not reach the API.");
    } catch {
      setError("The console could not reach the API.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full items-center justify-center bg-zinc-50">
      <form
        className="w-[340px] rounded-xl border border-zinc-200 bg-white p-6 shadow-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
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
          aria-invalid={error !== null}
          className="mt-1.5 h-9 w-full rounded-md border border-zinc-200 px-3 text-sm outline-none ring-teal-700/15 focus:border-teal-700 focus:ring-4"
        />
        {error && <p className="mt-2 text-xs text-critical">{error}</p>}
        <Button variant="primary" type="submit" className="mt-4 h-9 w-full" disabled={busy || code === ""}>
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
