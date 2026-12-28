import { Check, Moon, Sun } from 'lucide-react';
import { ACCENTS, DEFAULT_ACCENT, setTheme, useTheme, type Mode } from '../theme';
import { Card, quietButton } from './shared';

const MODES: Array<{ id: Mode; label: string; icon: typeof Sun }> = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
];

export function Appearance() {
  const theme = useTheme();
  const custom = !ACCENTS.some((a) => a.colour === theme.accent);

  return (
    <Card title="Theme and colour">
      <div className="text-sm font-semibold text-stone-600">Theme</div>
      <div className="mt-2 flex flex-wrap gap-2">
        {MODES.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" aria-pressed={theme.mode === id} onClick={() => setTheme({ mode: id })}
            className={`inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm font-semibold ${theme.mode === id ? 'border-blue-700 bg-blue-50 text-blue-700' : 'border-stone-300 text-stone-600 hover:bg-stone-100'}`}>
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>

      <div className="mt-5 text-sm font-semibold text-stone-600">Colour</div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {ACCENTS.map((a) => (
          <button key={a.colour} type="button" title={a.name} aria-label={a.name} aria-pressed={theme.accent === a.colour} onClick={() => setTheme({ accent: a.colour })}
            className="grid h-9 w-9 place-items-center rounded-full border border-stone-300 text-white" style={{ background: a.colour }}>
            {theme.accent === a.colour && <Check className="h-4 w-4" />}
          </button>
        ))}
        <label className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-semibold ${custom ? 'border-blue-700 text-blue-700' : 'border-stone-300 text-stone-600'}`}>
          <input type="color" className="h-6 w-8 cursor-pointer border-0 bg-transparent p-0" value={theme.accent} onChange={(e) => setTheme({ accent: e.target.value })} />
          My own colour
        </label>
        <button type="button" className={quietButton} onClick={() => setTheme({ mode: 'light', accent: DEFAULT_ACCENT })}>Reset</button>
      </div>
      <p className="mt-4 text-xs text-stone-500">Saved on this computer. Printed bills and reports stay light.</p>
    </Card>
  );
}
