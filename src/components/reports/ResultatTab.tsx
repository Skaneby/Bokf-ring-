import React from 'react';
import { Account, Transaction } from '../../db';
import { formatCurrency } from '../../lib/utils';
import { RESULT_EXCLUDED_ACCOUNTS } from '../../lib/yearEnd';
import { Card, Row, TotalRow, buildBalMap } from './shared';

interface Props {
  accounts: Account[];
  transactions: Transaction[];
}

export function ResultatTab({ accounts, transactions }: Props) {
  const bal = buildBalMap(transactions);
  const nonZero = (id: number) => Math.abs(bal.get(id) ?? 0) >= 0.005;
  const revenues = accounts.filter(a => a.type === 'revenue' && nonZero(a.id));
  // 8999 (årsavslutets resultatdisposition) exkluderas — annars skulle
  // ett avslutat års resultaträkning visa 0
  const expenses = accounts.filter(a => a.type === 'expense' && !RESULT_EXCLUDED_ACCOUNTS.has(a.id) && nonZero(a.id));
  const totalRev = revenues.reduce((sum, a) => sum - (bal.get(a.id) ?? 0), 0);
  const totalExp = expenses.reduce((sum, a) => sum + (bal.get(a.id) ?? 0), 0);
  const result = totalRev - totalExp;

  return (
    <div className="space-y-5">
      <Card title="Intäkter">
        {revenues.map(a => (
          <Row key={a.id} label={`${a.id} ${a.name}`} value={formatCurrency(-(bal.get(a.id) ?? 0))} />
        ))}
        <TotalRow label="Summa intäkter" value={formatCurrency(totalRev)} />
      </Card>

      <Card title="Kostnader">
        {expenses.map(a => (
          <Row key={a.id} label={`${a.id} ${a.name}`} value={formatCurrency(bal.get(a.id) ?? 0)} />
        ))}
        <TotalRow label="Summa kostnader" value={formatCurrency(totalExp)} />
      </Card>

      <div className="flex items-baseline justify-between rounded-xl border-2 border-slate-900 bg-white p-5">
        <span className="font-semibold text-slate-900">Årets resultat</span>
        <span className={`text-2xl font-bold tabular-nums ${result >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
          {formatCurrency(result)}
        </span>
      </div>
    </div>
  );
}
