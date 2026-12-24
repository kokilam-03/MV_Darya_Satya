import { useState } from 'react';
import { PurchaseForm } from './PurchaseForm';
import { lookup, mt, type PageProps } from './shared';

export function StockInPage({ data, act }: PageProps) {
  const name = lookup(data);
  // A new key clears the form after a purchase is saved.
  const [saved, setSaved] = useState(0);

  return (
    <PurchaseForm
      key={saved}
      data={data}
      title="Add purchased stock"
      submitLabel="Confirm and add stock"
      onSubmit={async (draft) => {
        const ok = await act('purchases', draft, 'POST', `${mt(draft.quantity)} added to ${name.warehouse(draft.warehouse_id)}. The bill is in Bills.`);
        if (ok) setSaved((n) => n + 1);
      }}
    />
  );
}
