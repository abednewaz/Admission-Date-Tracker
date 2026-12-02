let swApplyFn: ((reloadPage?: boolean) => Promise<void>) | null = null;

export function setSWUpdater(fn: (reloadPage?: boolean) => Promise<void>) {
  swApplyFn = fn;
}

export async function refreshMobileAppToLatest(): Promise<void> {
  try {
    if (swApplyFn) {
      await swApplyFn(true);
    }
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update().catch(() => {})));
    }
    if ('caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k).catch(() => {})));
    }
  } catch {
    // Fallback to normal reload below
  }
  window.location.reload();
}
