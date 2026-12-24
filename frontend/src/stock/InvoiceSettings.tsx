import { useState, type FormEvent } from 'react';
import { Card, Field, inputClass, primaryButton, useBusy, type Company, type PageProps } from './shared';

function Row({ company, act }: { company: Company; act: PageProps['act'] }) {
  const [prefix, setPrefix] = useState(company.invoice_series);
  const [digits, setDigits] = useState(String(company.invoice_digits));
  const [busy, run] = useBusy();
  const count = Number(digits);
  const valid = prefix.trim() && Number.isInteger(count) && count >= 1 && count <= 8;
  const changed = prefix !== company.invoice_series || count !== company.invoice_digits;

  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(() =>
      act(`companies/${company.company_id}/invoice-format`, { prefix, digits: count }, 'PUT', `Invoice format saved for ${company.name}.`),
    );
  };

  return (
    <form className="grid gap-3 py-3 sm:grid-cols-[1fr_1fr_120px_1fr_auto] sm:items-end" onSubmit={save}>
      <div className="self-center font-semibold">{company.name}</div>
      <Field label="Prefix">
        <input className={`${inputClass} uppercase`} maxLength={12} value={prefix} onChange={(e) => setPrefix(e.target.value)} />
      </Field>
      <Field label="Digits">
        <input className={inputClass} type="number" min="1" max="8" value={digits} onChange={(e) => setDigits(e.target.value)} />
      </Field>
      <div className="text-sm text-stone-500">
        Looks like
        <div className="py-3 font-mono text-base font-bold text-stone-900">
          {valid ? `${prefix.trim().toUpperCase()}-${'1'.padStart(count, '0')}` : '—'}
        </div>
      </div>
      <button className={primaryButton} disabled={!valid || !changed || busy}>Save</button>
    </form>
  );
}

export function InvoiceSettings({ data, act }: PageProps) {
  return (
    <Card title="Invoice number format">
      <p className="text-sm text-stone-500">
        Each company has its own numbering. A new format applies to new bills; saved bills keep their numbers.
      </p>
      <div className="divide-y divide-stone-100">
        {data.companies.map((c) => (
          <Row key={c.company_id} company={c} act={act} />
        ))}
      </div>
    </Card>
  );
}
