// Cached — Intl.NumberFormat-konstruktion är dyr och anropas per rapportrad
const sekFormat = new Intl.NumberFormat('sv-SE', {
  style: 'currency',
  currency: 'SEK',
});

export function formatCurrency(amount: number) {
  const clean = Math.abs(amount) < 0.005 ? 0 : amount;
  return sekFormat.format(clean);
}
