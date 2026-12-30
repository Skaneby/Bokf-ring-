import React from 'react';
import { Account, Transaction } from '../../db';
import { formatCurrency } from '../../lib/utils';
import { Card, Row, TotalRow, buildBalMap } from './shared';

interface Props {
  accounts: Account[];
  transactions: Transaction[];
}

export function BalansTab({ accounts, transactions }: Props) {
  const bal = buildBalMap(transactions);
  const nonZero = (id: number) => Math.abs(bal.get(id) ?? 0) >= 0.005;
  const assets = accounts.filter(a => a.type === 'asset' && nonZero(a.id));
  const liab   = accounts.filter(a => (a.type === 'liability' || a.type === 'equity') && nonZero(a.id));
  const totalA = assets.reduce((sum, a) => sum + (bal.get(a.id) ?? 0), 0);
  const totalL = liab.reduce((sum, a) => sum - (bal.get(a.id) ?? 0), 0);
  const netIncome = accounts.reduce((sum, a) => {
    const b = bal.get(a.id) ?? 0;
    if (a.type === 'revenue') return sum - b;
    if (a.type === 'expense') return sum - b;
    return sum;
  }, 0);

  return (
    <div className="grid gap-5 md:grid-cols-2">
      <Card title="Tillgångar">
        {assets.map(a => (
          <Row key={a.id} label={`${a.id} ${a.name}`} value={formatCurrency(bal.get(a.id) ?? 0)} />
        ))}
        <TotalRow label="Summa tillgångar" value={formatCurrency(totalA)} />
      </Card>

      <Card title="Eget kapital & Skulder">
        {liab.map(a => (
          <Row key={a.id} label={`${a.id} ${a.name}`} value={formatCurrency(-(bal.get(a.id) ?? 0))} />
        ))}
        <Row label="Beräknat resultat" value={formatCurrency(netIncome)} subtle />
        <TotalRow label="Summa eget kap. & skulder" value={formatCurrency(totalL + netIncome)} />
      </Card>
    </div>
  );
}
