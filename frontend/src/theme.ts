/** Light or dark, and the colour the owner wants for buttons and highlights. Kept per computer. */
import { useSyncExternalStore } from 'react';

export type Mode = 'light' | 'dark';
export type Theme = { mode: Mode; accent: string };

export const DEFAULT_ACCENT = '#1d4ed8';
export const ACCENTS = [
  { name: 'Blue', colour: DEFAULT_ACCENT },
  { name: 'Green', colour: '#047857' },
  { name: 'Teal', colour: '#0f766e' },
  { name: 'Purple', colour: '#6d28d9' },
  { name: 'Red', colour: '#b91c1c' },
  { name: 'Orange', colour: '#c2410c' },
  { name: 'Slate', colour: '#334155' },
];

const KEY = 'darya-theme';

function read(): Theme {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Theme>;
    return {
      mode: saved.mode === 'dark' ? 'dark' : 'light',
      accent: /^#[0-9a-f]{6}$/i.test(saved.accent ?? '') ? saved.accent! : DEFAULT_ACCENT,
    };
  } catch {
    return { mode: 'light', accent: DEFAULT_ACCENT };
  }
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (parts: number[]) => `#${parts.map((p) => Math.round(p).toString(16).padStart(2, '0')).join('')}`;
const luminance = (colour: string) => {
  const [r, g, b] = rgb(colour).map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

/** The chosen colour, darkened or lightened until text in it can be read on the background. */
function readable(colour: string, background: string, towards: string) {
  let result = colour;
  for (let step = 1; step <= 20 && contrast(result, background) < 4.5; step++) {
    result = hex(rgb(colour).map((c, i) => c + (rgb(towards)[i] - c) * (step / 20)));
  }
  return result;
}

let theme = read();
const listeners = new Set<() => void>();

function apply() {
  const root = document.documentElement;
  const dark = theme.mode === 'dark';
  root.classList.toggle('dark', dark);
  root.style.setProperty('--accent', theme.accent);
  // Black or white writing on a button, whichever shows better on this colour.
  root.style.setProperty('--on-accent', contrast(theme.accent, '#ffffff') >= contrast(theme.accent, '#111111') ? '#ffffff' : '#111111');
  // Paper is always light, so the light and dark versions are kept separately.
  root.style.setProperty('--accent-on-light', readable(theme.accent, '#ffffff', '#000000'));
  root.style.setProperty('--accent-on-dark', readable(theme.accent, '#1b2027', '#ffffff'));
}

export function setTheme(change: Partial<Theme>) {
  theme = { ...theme, ...change };
  localStorage.setItem(KEY, JSON.stringify(theme));
  apply();
  listeners.forEach((tell) => tell());
}

export const useTheme = () =>
  useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => theme,
  );

apply();
