import "@fontsource-variable/inter";
import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/ibm-plex-sans-arabic/500.css";
import "@fontsource/ibm-plex-sans-arabic/600.css";
import "./styles.css";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import App from "./App.js";
import { AuthError } from "./data/client.js";

/** A 401 anywhere means the session is gone: back to the passcode. */
const toLogin = (e: unknown) => {
  if (e instanceof AuthError && window.location.pathname !== "/login") window.location.assign("/login");
};

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: toLogin }),
  mutationCache: new MutationCache({ onError: toLogin }),
  defaultOptions: {
    // SSE keeps data fresh; refetching on focus is a cheap backstop after the laptop sleeps.
    queries: { staleTime: 10_000, retry: (n, e) => !(e instanceof AuthError) && n < 2 },
  },
});

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
