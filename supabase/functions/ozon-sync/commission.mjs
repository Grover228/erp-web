// Compatibility with the two documented-by-observation Ozon accrual shapes.
// A present legacy zero is authoritative; never add both commission fields.
export function commissionMoneyField(commission) {
  return commission?.sale_commission ?? commission?.commission;
}
