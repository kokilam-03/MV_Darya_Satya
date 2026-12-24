import type { Order } from './shared';

const STATUS = {
  NEW: ['New', 'bg-amber-100 text-amber-900'],
  IN_DISPATCH: ['In dispatch', 'bg-indigo-100 text-indigo-900'],
  DELIVERED: ['Delivered', 'bg-emerald-100 text-emerald-900'],
  CANCELLED: ['Cancelled', 'bg-stone-200 text-stone-600'],
} as const;

export const Badge = ({ status }: { status: Order['status'] }) => (
  <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATUS[status][1]}`}>{STATUS[status][0]}</span>
);
