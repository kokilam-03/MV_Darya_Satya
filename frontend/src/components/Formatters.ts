export function fmtNum(val: number | null | undefined, decimals = 2): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function fmtInt(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return Math.round(val).toLocaleString('en-US');
}

export function fmtINR(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  const abs = Math.abs(val);
  if (abs >= 1e7) {
    return `₹${(val / 1e7).toFixed(2)} Cr`;
  }
  if (abs >= 1e5) {
    return `₹${(val / 1e5).toFixed(2)} L`;
  }
  return `₹${val.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

export function fmtINRFull(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return `₹${val.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const STATUS_COLORS = {
  neutral: {
    badge: 'bg-slate-100 text-slate-700 border-slate-200',
    border: 'border-slate-200',
    text: 'text-slate-700',
  },
  success: {
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    border: 'border-emerald-200',
    text: 'text-emerald-700',
  },
  warning: {
    badge: 'bg-amber-50 text-amber-800 border-amber-200',
    border: 'border-amber-200',
    text: 'text-amber-800',
  },
  critical: {
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
    border: 'border-rose-200',
    text: 'text-rose-700',
  },
  info: {
    badge: 'bg-teal-50 text-teal-800 border-teal-200',
    border: 'border-teal-200',
    text: 'text-teal-800',
  },
};
