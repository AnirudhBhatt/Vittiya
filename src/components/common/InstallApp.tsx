import React, { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { Modal } from '../ui';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as unknown as { standalone?: boolean }).standalone === true;

function platform(): 'mac-safari' | 'mac' | 'windows' | 'other' {
  const ua = navigator.userAgent;
  const mac = /Macintosh|Mac OS X/.test(ua);
  if (mac && /Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua)) return 'mac-safari';
  if (mac) return 'mac';
  if (/Windows/.test(ua)) return 'windows';
  return 'other';
}

/** "Install app" for Windows and macOS: one click in Chrome and Edge, a short guide elsewhere. */
export const InstallApp: React.FC<{ compact?: boolean }> = ({ compact }) => {
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(isStandalone);
  const [help, setHelp] = useState(false);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallPromptEvent);
    };
    const onInstalled = () => setInstalled(true);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (installed) return null;

  const install = async () => {
    if (prompt) {
      await prompt.prompt();
      const { outcome } = await prompt.userChoice;
      if (outcome === 'accepted') setInstalled(true);
      setPrompt(null);
    } else setHelp(true);
  };

  const p = platform();
  return (
    <>
      <button onClick={install} className={`btn-ghost text-xs flex items-center gap-1.5 shrink-0 ${compact ? 'px-2.5 py-1' : ''}`} title="Install VITTIYA as an app on Windows or Mac">
        <Download className="w-3.5 h-3.5" /> Install app
      </button>
      <Modal open={help} onClose={() => setHelp(false)} title="Install VITTIYA on your computer">
        <div className="space-y-3 text-sm text-[var(--text-secondary)]">
          {p === 'mac-safari' && <p><b className="text-[var(--text-primary)]">Safari on Mac:</b> open the <b>File</b> menu (or the Share button) and choose <b>Add to Dock</b>. VITTIYA then opens in its own window from the Dock and Launchpad.</p>}
          {(p === 'windows' || p === 'mac' || p === 'other') && (
            <>
              <p><b className="text-[var(--text-primary)]">Chrome:</b> click the install icon at the right end of the address bar, or open the ⋮ menu → <b>Cast, save and share</b> → <b>Install page as app</b>.</p>
              <p><b className="text-[var(--text-primary)]">Microsoft Edge:</b> open the … menu → <b>Apps</b> → <b>Install this site as an app</b>.</p>
              <p><b className="text-[var(--text-primary)]">Safari on Mac:</b> <b>File</b> → <b>Add to Dock</b>.</p>
              <p><b className="text-[var(--text-primary)]">Firefox:</b> desktop install is not supported; VITTIYA, including voice, works fully in the browser tab.</p>
            </>
          )}
          <p>The app gets its own window, a {p.startsWith('mac') ? 'Dock' : 'Start menu and taskbar'} icon, and shortcuts to Talk to VITTIYA, Paper Trading and IPOs. Data stays live; nothing extra to download or pay for.</p>
          <div className="flex justify-end"><button className="btn-ghost text-xs flex items-center gap-1" onClick={() => setHelp(false)}><X className="w-3.5 h-3.5" /> Close</button></div>
        </div>
      </Modal>
    </>
  );
};
