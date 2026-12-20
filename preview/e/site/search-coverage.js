// Appended to the preview's SEC search bundle; canonical search stays untouched.
function operatingDataCard(data, estimates, cik) {
  const panel = card("Tracked operating data");
  const coverage = operatingCoverage[data.tracker] || operatingCoverage['sec:' + cik];
  if (coverage && coverage.supplier) {
    const attribution = elem('p');
    attribution.append(link('Source attribution and limits →', '/preview/e/taiwan/'));
    const download = link('Download published observations (JSON) →', '/components/data.json');
    download.download = 'quartermark-observations.json';
    panel.append(elem('p', coverage.name + '’s monthly supplier revenue observations are published in the data downloads. Forward captures only; not backtested. No timestamped call.', 'note'),
      download, attribution);
  } else if (coverage) {
    panel.append(elem("p", coverage.name + "’s " + coverage.measure + " is available.", "note"));
    const next = elem("p");
    next.append(link("Explore " + coverage.name + "’s " + coverage.measure + " →", data.tracker));
    panel.append(next);
    if (!estimates.length) panel.append(elem("p", "No timestamped call has been issued for this company. Source data alone is not a forecast.", "note"));
  } else {
    panel.append(elem("p", "No operating-data signal is published for this company. Reported SEC financials are available below where the filings contain supported data.", "note"));
    panel.append(link("Browse tracked companies →", "/preview/e/companies/"));
  }
  for (const estimate of estimates) {
    const label = estimate.receipt.includes('humana-ma') ? 'Pending CMS-based estimate' : estimate.receipt.includes('draftkings-nj') ? 'Pending NJ gross-revenue estimate' : 'Pending estimate';
    panel.append(elem('p', label, 'kind'),
      elem("strong", formatValue(estimate.value, estimate.unit, false)),
      elem("p", estimate.target + " · " + estimate.period),
      elem("p", estimate.kind + ' · not a reported result', "note"),
      link("Read the timestamped call →", estimate.receipt));
  }
  return panel;
}
