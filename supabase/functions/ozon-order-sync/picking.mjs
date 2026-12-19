const statuses = ["awaiting_packaging", "awaiting_deliver"];

export function buildFbsPicking(rows) {
  const groups = Object.fromEntries(statuses.map(status => [status, { shipments: 0, incomplete: 0, products: new Map() }]));
  for (const row of rows) {
    const group = Object.hasOwn(groups, row.status) ? groups[row.status] : null;
    if (!group) continue;
    group.shipments++;
    let incomplete = !Array.isArray(row.products) || row.products.length === 0;
    for (const item of Array.isArray(row.products) ? row.products : []) {
      const article = typeof item?.offer_id === "string" ? item.offer_id.trim() : "";
      const name = typeof item?.name === "string" ? item.name.trim() : "";
      const quantity = Number(item?.quantity ?? 0);
      if (!article || !Number.isSafeInteger(quantity) || quantity <= 0) {
        incomplete = true;
        continue;
      }
      const entry = group.products.get(article) ?? { article, name, quantity: 0 };
      entry.name ||= name;
      entry.quantity += quantity;
      group.products.set(article, entry);
    }
    if (incomplete) group.incomplete++;
  }
  return Object.fromEntries(statuses.map(status => {
    const group = groups[status];
    return [status, {
      shipments: group.shipments,
      incomplete: group.incomplete,
      products: [...group.products.values()].sort((a,b) => a.article.localeCompare(b.article, "ru", {numeric: true})),
    }];
  }));
}
