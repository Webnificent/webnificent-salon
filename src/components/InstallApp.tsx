"use client";

import { useEffect, useState } from "react";

type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

/**
 * "Get the app" for a salon's clients. Registers the service worker, then offers the browser's own
 * install prompt (Android/Chrome/Edge), or short instructions on iPhone where Safari has no prompt.
 * Hidden once the page is already running as an installed app.
 */
export function InstallApp({ salonName, variant = "button" }: { salonName: string; variant?: "button" | "card" }) {
  const [evt, setEvt] = useState<PromptEvent | null>(null);
  const [ios, setIos] = useState(false);
  const [installed, setInstalled] = useState(true);
  const [help, setHelp] = useState(false);

  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
    setInstalled(standalone);
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
    const on = (e: Event) => { e.preventDefault(); setEvt(e as PromptEvent); };
    const done = () => { setInstalled(true); setEvt(null); };
    window.addEventListener("beforeinstallprompt", on);
    window.addEventListener("appinstalled", done);
    return () => { window.removeEventListener("beforeinstallprompt", on); window.removeEventListener("appinstalled", done); };
  }, []);

  if (installed || (!evt && !ios)) return null;
  const install = async () => {
    if (evt) { await evt.prompt(); await evt.userChoice; setEvt(null); } else setHelp((h) => !h);
  };
  const steps = help && (
    <p className="mt-2 rounded-lg bg-white/95 p-3 text-left text-xs text-gray-800 shadow">
      On iPhone: tap the <strong>Share</strong> button <span aria-hidden>⬆︎</span> at the bottom of Safari, then <strong>Add to Home Screen</strong>.
    </p>
  );

  if (variant === "card") {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-4 text-sm">
        <p className="font-semibold">Get the {salonName} app</p>
        <p className="mt-0.5 text-gray-600">Add it to your home screen to rebook in one tap and see your appointments.</p>
        <button onClick={install} className="mt-3 rounded-lg border border-gray-300 px-3 py-1.5 font-medium">Add to home screen</button>
        {steps}
      </div>
    );
  }
  return (
    <div>
      <button onClick={install} className="rounded-lg bg-white/15 px-3 py-1.5 text-sm font-medium hover:bg-white/25">Get the app</button>
      {steps}
    </div>
  );
}
