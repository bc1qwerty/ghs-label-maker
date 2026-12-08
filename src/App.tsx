import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Sun, Moon, Settings, Download, Coins, MessageSquare } from "lucide-react";
import { install, useInstallOffer } from "@/lib/install-offer";

// 쪽마다 따로 받는다. 한 묶음(412KB)이던 때는 약관·개인정보·인쇄 쪽도 홈의 라벨 도구 코드를
// 통째로 받았다(그 쪽에서 안 쓰는 JS ~230KB, 2026-11-12). 셸(React·라우터·쿼리·UI)만 메인 묶음에.
const Home = React.lazy(() => import("@/pages/home"));
const Terms = React.lazy(() => import("@/pages/terms"));
const Privacy = React.lazy(() => import("@/pages/privacy"));
const PrintLabel = React.lazy(() => import("@/pages/print-label"));
const NotFound = React.lazy(() => import("@/pages/not-found"));

const queryClient = new QueryClient();

function Router() {
  return (
    <React.Suspense fallback={null}>
      <Switch>
        <Route path="/" component={Home} />
        <Route path="/terms" component={Terms} />
        <Route path="/privacy" component={Privacy} />
        {/* /print 는 server/index.js 에서 200+noindex 로 따로 준다(SPA_ROUTES 와 별개) */}
        <Route path="/print" component={PrintLabel} />
        <Route component={NotFound} />
      </Switch>
    </React.Suspense>
  );
}

function App() {
  const [isDark, setIsDark] = React.useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("theme");
      if (saved) return saved === "dark";
    } catch {}
    return true; // 함대 기본은 어둡게(2026-12-01). 라이트는 고른 사람만.
  });

  React.useEffect(() => {
    const root = document.documentElement;
    // .light 도 붙인다. index.html 의 상단 띠가 OS 다크 규칙을 이것으로 끈다.
    root.classList.toggle("dark", isDark);
    root.classList.toggle("light", !isDark);
    // The shared login widget reads data-theme; without it its button stayed dark-styled on the light bar.
    root.setAttribute("data-theme", isDark ? "dark" : "light");
  }, [isDark]);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const canInstall = useInstallOffer();
  const [settingsMount, setSettingsMount] = useState<HTMLElement | null>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setSettingsMount(document.getElementById("ghs-settings-mount")); }, []);
  useEffect(() => {
    if (!settingsOpen) return;
    const down = (e: PointerEvent) => { if (!settingsRef.current?.contains(e.target as Node)) setSettingsOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setSettingsOpen(false); };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key); };
  }, [settingsOpen]);

  const toggleTheme = () => {
    setIsDark((prev) => {
      const next = !prev;
      try { localStorage.setItem("theme", next ? "dark" : "light"); } catch {}
      return next;
    });
  };

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base="">
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>

      {/* Settings gear in the top bar (index.html #ghs-settings-mount): theme and the tip link. It replaced the floating theme button. */}
      {settingsMount && createPortal(
        <div ref={settingsRef} className="relative">
          <button
            onClick={() => setSettingsOpen((v) => !v)}
            aria-label="Settings"
            aria-expanded={settingsOpen}
            aria-controls={settingsOpen ? "ghs-settings" : undefined}
            className="flex items-center justify-center w-9 h-9 rounded-full border border-border bg-card text-foreground hover:bg-accent transition-colors"
          >
            <Settings className="w-4 h-4" />
          </button>
          {settingsOpen && (
            <div id="ghs-settings" className="absolute right-0 top-full mt-2 z-50 min-w-56 rounded-lg border border-border bg-card text-foreground p-1 shadow-md">
              <button onClick={toggleTheme} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-left hover:bg-accent transition-colors">
                {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                {isDark ? "Switch to light mode" : "Switch to dark mode"}
              </button>
              {canInstall && (
                <button onClick={() => { setSettingsOpen(false); install(); }} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-left hover:bg-accent transition-colors"><Download className="w-4 h-4" />Install app</button>
              )}
              <a href="https://api.txid.uk/tip?src=ghs&lang=en" rel="noopener" className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent transition-colors"><Coins className="w-4 h-4" />Send a tip</a>
              <a href="https://api.txid.uk/contact?src=ghs&lang=en" rel="noopener" className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent transition-colors"><MessageSquare className="w-4 h-4" />Contact</a>
            </div>
          )}
        </div>,
        settingsMount,
      )}
    </QueryClientProvider>
  );
}

export default App;
