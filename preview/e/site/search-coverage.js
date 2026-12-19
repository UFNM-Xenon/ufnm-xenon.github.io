// Appended to the preview's SEC search bundle; canonical search stays untouched.
function operatingDataCard(data, estimates) {
  const panel = card("Tracked operating data");
  const coverage = operatingCoverage[data.tracker];
  if (coverage) {
    panel.append(elem("p", coverage.name + "’s " + coverage.measure + " is available.", "note"));
    const next = elem("p");
    next.append(link("Explore " + coverage.name + "’s " + coverage.measure + " →", data.tracker));
    panel.append(next);
    if (!estimates.length) panel.append(elem("p", "No sealed call has been issued for this company. Source data alone is not a forecast.", "note"));
  } else {
    panel.append(elem("p", "Not tracked in Quartermark. The reported SEC financials below are separate from our operating-data coverage.", "note"));
    panel.append(link("Browse tracked companies →", "/preview/e/companies/"));
  }
  for (const estimate of estimates) {
    panel.append(elem("strong", formatValue(estimate.value, estimate.unit, false)),
      elem("p", estimate.target + " · " + estimate.period),
      elem("p", estimate.kind, "note"),
      link("Read the sealed call →", estimate.receipt));
  }
  return panel;
}
