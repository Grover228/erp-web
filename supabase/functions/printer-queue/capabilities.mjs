export function supportedPrintJobTypes(body) {
  const types = ["qr", "test"];
  const protocol = Number(body?.agentProtocol);
  if (Number.isInteger(protocol) && protocol >= 2 && body?.supportsChzLabels === true) types.push("chz_labels");
  if (Number.isInteger(protocol) && protocol >= 3 && body?.supportsProductLabels === true) types.push("product_labels");
  return types;
}
