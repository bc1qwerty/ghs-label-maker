import { useSyncExternalStore } from "react";

// The browser's install offer (beforeinstallprompt) comes once per page session. The settings menu mounts its items
// only while open, so the offer is held here at module level (App imports this at startup).
// Fleet rule (2026-12-03): «Install app» in settings, after the theme and before the tip link, only while an offer is held.
type Offer = Event & { prompt: () => Promise<void>; userChoice: Promise<unknown> };

let offer: Offer | null = null;
const subs = new Set<() => void>();
const emit = () => { for (const f of subs) f(); };

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); offer = e as Offer; emit(); });
  window.addEventListener("appinstalled", () => { offer = null; emit(); });
}

export function useInstallOffer(): boolean {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => !!offer, () => false);
}

export async function install(): Promise<void> {
  const o = offer;
  if (!o) return;
  offer = null;
  emit();
  try { await o.prompt(); await o.userChoice; } catch { /* closed */ }
}
