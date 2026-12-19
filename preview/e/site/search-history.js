// Keep the URL as the source of truth without adding an entry per keystroke.
function updateSearchQuery() {
  const url = new URL(location.href);
  if (query.value.trim()) url.searchParams.set('q', query.value);
  else url.searchParams.delete('q');
  history.replaceState(history.state, '', url);
  renderResults();
}

function restoreSearch() {
  query.value = new URLSearchParams(location.search).get("q") || "";
  renderResults();
  loadCompany();
}
