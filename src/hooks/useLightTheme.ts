import { useEffect, useState } from 'react';

/** Follows the app theme class on <html>, so canvas-like visuals can match light or dark mode. */
export function useLightTheme() {
  const read = () => document.documentElement.classList.contains('light-theme');
  const [light, setLight] = useState(read);
  useEffect(() => {
    const obs = new MutationObserver(() => setLight(read()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return light;
}
