/* Payment helpers shared by sales, expenses and table sessions.
   A payment is either one method (Cash/UPI/Card) or "Split" across several. */

/** Form fields for choosing a payment method, with optional split amounts. */
const PAYMENT_FIELDS = [
  { name: 'pm', label: 'Payment method', type: 'select', options: PAYMENT_CHOICES },
  { name: 'Cash', label: 'Split: Cash amount', type: 'number', optional: true },
  { name: 'UPI', label: 'Split: UPI amount', type: 'number', optional: true },
  { name: 'Card', label: 'Split: Card amount', type: 'number', optional: true },
];

/** Turn submitted form values into [{ m, a }]. Rejects the save if the amount or split is invalid. */
function buildPayments(values) {
  const amount = +values.amt;
  if (!(amount > 0)) reject('Enter a valid positive amount');
  if (values.pm !== 'Split') return [{ m: values.pm, a: amount }];

  const parts = PAYMENT_METHODS.map((m) => ({ m, a: +values[m] || 0 })).filter((p) => p.a > 0);
  const splitTotal = parts.reduce((t, p) => t + p.a, 0);
  if (Math.abs(splitTotal - amount) > 0.01) reject(`Split amounts must add up to ${money(amount)}`);
  return parts;
}

/** Remove the temporary split inputs from a record before it is stored. */
function stripSplitFields(record) {
  PAYMENT_METHODS.forEach((m) => delete record[m]);
  return record;
}

/** 'Cash' for a single payment, 'Split' otherwise. */
const paymentLabel = (payments) => (payments.length > 1 ? 'Split' : payments[0].m);

/** Form values for an existing record, with its split amounts filled in. */
function withSplitValues(record) {
  if (!record) return {};
  const values = { ...record };
  const payments = paymentsOf(record);
  if (payments.length > 1) {
    values.pm = 'Split';
    payments.forEach((p) => (values[p.m] = p.a));
  }
  return values;
}
