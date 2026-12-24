const searchPrefix = "";
const operatingCoverage = {"/components/company/alhc/": {"name": "Alignment", "measure": "monthly enrollment"}, "/components/company/cnc/": {"name": "Centene", "measure": "monthly enrollment"}, "/components/company/cvs/": {"name": "CVS / Aetna", "measure": "monthly enrollment"}, "/components/company/elv/": {"name": "Elevance", "measure": "monthly enrollment"}, "/components/company/hum/": {"name": "Humana", "measure": "monthly enrollment"}, "/components/company/unh/": {"name": "UnitedHealth", "measure": "monthly enrollment"}, "/components/company/czr/": {"name": "Caesars", "measure": "New Jersey gaming revenue"}, "/components/company/dkng/": {"name": "DraftKings", "measure": "New Jersey gaming revenue"}, "/components/company/flut/": {"name": "Flutter / FanDuel", "measure": "New Jersey gaming revenue"}, "/components/company/betmgm/": {"name": "BetMGM joint venture", "measure": "New Jersey gaming revenue"}, "sec:0001046179": {"name": "TSMC", "supplier": true}};
// Read the existing published SEC API only when a reader searches.
(() => {
  const metrics = ['Revenue', 'Operating income', 'Net income', 'Diluted EPS'];
  const normalize = value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  function rankedCompanies(rows, value) {
    const term = normalize(value);
    if (!term) return [];
    const terms = term.split(' ');
    const matches = new Map();
    for (const row of rows) {
      const [ticker, name, cik] = row;
      const symbol = normalize(ticker), title = normalize(name);
      const rank = symbol === term ? 0 : title === term ? 1 : symbol.startsWith(term) ? 2 :
        title.startsWith(term) ? 3 : terms.every(part => (title + ' ' + symbol).includes(part)) ? 4 : 5;
      if (rank < (matches.get(cik)?.rank ?? 5)) matches.set(cik, {row, rank});
    }
    const found = [...matches.values()];
    return (found.some(match => match.rank === 0) ? found.filter(match => match.rank < 4) : found)
      .sort((a, b) => a.rank - b.rank || a.row[1].localeCompare(b.row[1])).map(match => match.row);
  }

  function periods(data, kind) {
    return [...(data.history?.[kind] || [])].sort((a, b) => b[0].localeCompare(a[0]));
  }

  function latestPeriod(data) {
    const candidates = [];
    for (const kind of ['Quarter', 'Annual']) {
      const latest = periods(data, kind)[0];
      if (latest) candidates.push({kind, end: latest[0], values: latest[1]});
    }
    return candidates.sort((a, b) => b.end.localeCompare(a.end))[0] || null;
  }

  // Pure data-selection helpers are exercised by Node without a browser or network.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {normalize, rankedCompanies, latestPeriod};
    return;
  }

  const query = document.querySelector('#query');
  const results = document.querySelector('#results');
  const searchStatus = document.querySelector('#search-status');
  const company = document.querySelector('#company');
  const companyStatus = document.querySelector('#company-status');
  const amount = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});
  const compact = new Intl.NumberFormat('en-US', {notation: 'compact', maximumFractionDigits: 2});
  const date = value => new Intl.DateTimeFormat('en-GB', {dateStyle: 'medium', timeZone: 'UTC'}).format(new Date(value + 'T00:00:00Z'));
  let indexPromise, generation = 0;

  function elem(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function link(text, href) {
    const element = elem('a', text);
    element.href = href;
    return element;
  }

  async function getJSON(path, options) {
    const response = await fetch(path, options);
    if (!response.ok) throw new Error('Data unavailable');
    return response.json();
  }

  function loadIndex() {
    if (!indexPromise) indexPromise = getJSON('/search/index.json').catch(error => {
      indexPromise = null;
      throw error;
    });
    return indexPromise;
  }

  function reset() {
    results.replaceChildren();
    results.hidden = true;
    searchStatus.textContent = '';
    companyStatus.textContent = '';
    company.replaceChildren();
    company.hidden = true;
    document.title = 'Quartermark';
    document.body.classList.toggle('has-query', Boolean(query.value.trim()));
  }

  function renderResults(matches) {
    for (const [ticker, name, cik, exchange] of matches.slice(0, 10)) {
      const url = new URL(location.href);
      url.search = new URLSearchParams({q: query.value.trim(), cik, ticker});
      const choice = link('', url.pathname + url.search);
      choice.append(elem('span', name), elem('small', [ticker, exchange].filter(Boolean).join(' · ')));
      const item = elem('li');
      item.append(choice);
      results.append(item);
    }
    results.hidden = !matches.length;
    searchStatus.textContent = !matches.length ? 'No SEC-listed company found.' :
      matches.length > 10 ? 'First 10 matches. Keep typing to narrow the search.' :
        matches.length === 1 ? '1 match found.' : matches.length + ' matches found.';
  }

  async function search(submit = false) {
    const current = ++generation;
    const url = new URL(location.href);
    const fromCompany = url.searchParams.has('cik');
    url.search = query.value.trim() ? new URLSearchParams({q: query.value.trim()}) : '';
    // Keep the selected company in Back history when a new search starts.
    if (fromCompany) history.pushState(null, '', url.pathname + url.search);
    else history.replaceState(null, '', url.pathname + url.search);
    reset();
    if (!query.value.trim()) return;
    searchStatus.textContent = 'Searching…';
    try {
      const rows = await loadIndex();
      if (current !== generation) return;
      const matches = rankedCompanies(rows, query.value);
      searchStatus.textContent = '';
      renderResults(matches);
      const exact = matches.filter(row => normalize(row[0]) === normalize(query.value));
      if (submit && (exact.length === 1 || matches.length === 1)) {
        const selected = (exact[0] || matches[0])[2];
        selectCompany([...results.querySelectorAll('a')].find(choice => new URL(choice.href).searchParams.get('cik') === selected));
      }
    } catch {
      if (current === generation) searchStatus.textContent = 'Search unavailable. Try again.';
    }
  }

  function formatValue(value, unit, short = true) {
    const formatter = short && Math.abs(value) >= 100000 && !unit.endsWith('/shares') ? compact : amount;
    return formatter.format(value) + ' ' + unit.replace('/shares', '/share');
  }

  const revenueLabels = {
    Revenues: 'Filer’s total line', Revenue: 'Filer’s total line',
    RevenueFromContractWithCustomerExcludingAssessedTax: 'Customer contracts, excluding tax',
    RevenueFromContractWithCustomerIncludingAssessedTax: 'Customer contracts, including tax',
    RevenueFromContractsWithCustomers: 'Customer contracts', SalesRevenueNet: 'Net sales',
  };

  function appendFact(target, metric, fact) {
    if (!fact) { target.append(elem('span', '—')); return; }
    const [value, unit, concept, path] = fact;
    const source = link(formatValue(value, unit), 'https://www.sec.gov' + path);
    source.title = formatValue(value, unit, false) + ' · ' + concept + ' · Original filing';
    target.append(source);
    if (metric === 'Revenue') target.append(elem('small', revenueLabels[concept.split(':')[1]] || concept, 'revenue-concept'));
  }

  function historyTable(data, kind) {
    const wrap = elem('div', undefined, 'table-scroll');
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', kind === 'Quarter' ? 'Quarterly results' : 'Annual results');
    const table = elem('table');
    const head = table.createTHead().insertRow();
    table.createCaption().textContent = kind === 'Quarter' ? 'Quarterly results' : 'Annual results';
    for (const label of ['Period ended', ...metrics]) {
      const cell = elem('th', label); cell.scope = 'col'; head.append(cell);
    }
    const body = table.createTBody();
    for (const [end, values] of periods(data, kind)) {
      const row = body.insertRow(), label = elem('th', date(end));
      label.scope = 'row'; row.append(label);
      for (const metric of metrics) appendFact(row.insertCell(), metric, values[metric]);
    }
    wrap.append(table);
    return wrap;
  }

  function operatingData(data, estimates, cik) {
    const coverage = operatingCoverage[data.tracker] || operatingCoverage['sec:' + cik];
    const panel = elem('section', undefined, 'result-operating');
    if (!coverage && !estimates.length) {
      panel.append(elem('p', 'Operating signal: not available.', 'small'));
      return panel;
    }
    if (coverage?.supplier) panel.append(link('Monthly supplier revenue →', '/components/data.json'),
      elem('span', 'Forward captures only · not backtested', 'small'), link('Source and licence', searchPrefix + '/taiwan/'));
    else if (coverage) panel.append(link(coverage.measure + ' →', searchPrefix + data.tracker));
    for (const estimate of estimates) {
      const label = estimate.receipt.includes('humana-ma') ? 'CMS-based estimate' :
        estimate.receipt.includes('draftkings-nj') ? 'NJ gross-revenue estimate' : 'Estimate';
      panel.append(link(label + ': ' + formatValue(estimate.value, estimate.unit, false) + ' · pending →', searchPrefix + estimate.receipt));
    }
    return panel;
  }

  function renderCompany(data, cik, ticker, estimates) {
    const chosen = data.aliases.find(row => row[0] === ticker) || data.aliases.find(row => row[2]) || data.aliases[0];
    const title = elem('h2', chosen[1]); title.id = 'company-title'; title.tabIndex = -1;
    const latest = latestPeriod(data);
    company.append(title, elem('p', [chosen[0], chosen[2]].filter(Boolean).join(' · '), 'listing'));
    if (!latest) {
      company.append(elem('p', 'No supported financial results in the published SEC data.', 'small'), operatingData(data, estimates, cik));
    } else {
      company.append(elem('p', 'Reported · ' + (latest.kind === 'Quarter' ? 'Quarter' : 'Year') + ' ended ' + date(latest.end), 'small'));
      const overview = elem('div'); overview.id = 'result-overview';
      const stats = elem('dl', undefined, 'result-metrics');
      for (const metric of metrics) {
        const group = elem('div'), value = elem('dd');
        appendFact(value, metric, latest.values[metric]);
        group.append(elem('dt', metric), value); stats.append(group);
      }
      overview.append(stats, operatingData(data, estimates, cik));
      const historyPanel = elem('div'); historyPanel.id = 'result-history'; historyPanel.hidden = true;
      const controls = elem('div', undefined, 'result-controls');
      const buttons = ['Overview', 'History'].map(label => {
        const button = elem('button', label); button.type = 'button';
        button.setAttribute('aria-controls', label === 'Overview' ? overview.id : historyPanel.id);
        button.setAttribute('aria-pressed', String(label === 'Overview'));
        controls.append(button);
        button.addEventListener('click', () => {
          const isOverview = label === 'Overview';
          overview.hidden = !isOverview; historyPanel.hidden = isOverview;
          buttons.forEach(other => other.setAttribute('aria-pressed', String(other === button)));
          if (!isOverview && !historyPanel.hasChildNodes()) {
            const kinds = ['Quarter', 'Annual'].filter(kind => periods(data, kind).length);
            const switcher = elem('div', undefined, 'period-controls'), content = elem('div');
            const periodButtons = kinds.map(kind => {
              const option = elem('button', kind === 'Quarter' ? 'Quarterly' : 'Annual'); option.type = 'button';
              option.setAttribute('aria-pressed', String(kind === kinds[0]));
              option.addEventListener('click', () => {
                periodButtons.forEach(other => other.setAttribute('aria-pressed', String(other === option)));
                content.replaceChildren(historyTable(data, kind));
              });
              switcher.append(option); return option;
            });
            content.append(historyTable(data, kinds[0]));
            historyPanel.append(switcher, content, elem('p', 'Values link to original SEC filings. — means unavailable.', 'small'));
          }
        });
        return button;
      });
      company.append(controls, overview, historyPanel);
    }
    company.hidden = false;
    document.title = chosen[1] + ' · Quartermark';
    title.focus({preventScroll: true});
  }

  async function activeEstimates(estimates) {
    if (!estimates?.length) return [];
    try {
      const scoreboard = await getJSON('/api/v1/scoreboard.json', {cache: 'no-cache'});
      const active = new Set(scoreboard.receipts.filter(row => row.headline && row.status === 'Pending' && row.estimate)
        .map(row => '/components/receipts/' + row.id + '/'));
      return estimates.filter(estimate => active.has(estimate.receipt));
    } catch { return []; }
  }

  async function loadCompany() {
    const current = ++generation;
    reset();
    const params = new URLSearchParams(location.search), cik = params.get('cik');
    document.body.classList.add('has-query');
    if (!/^\d{10}$/.test(cik || '')) { companyStatus.textContent = 'Company not found. Search above.'; return; }
    companyStatus.textContent = 'Loading company…';
    try {
      const shard = (Number(cik) % 256).toString(16).padStart(2, '0');
      const data = (await getJSON('/search/data/' + shard + '.json'))[cik];
      const estimates = await activeEstimates(data?.estimates);
      if (current !== generation) return;
      companyStatus.textContent = '';
      if (data) renderCompany(data, cik, params.get('ticker'), estimates);
      else companyStatus.textContent = 'Company not found. Search above.';
    } catch {
      if (current === generation) companyStatus.textContent = 'Company data unavailable. Search again to retry.';
    }
  }

  function selectCompany(selected) {
    history.pushState(null, '', selected.href);
    loadCompany();
  }

  function restore() {
    const params = new URLSearchParams(location.search);
    query.value = params.get('q') || params.get('ticker') || '';
    if (params.has('cik')) loadCompany();
    else search();
  }

  document.querySelector('#search-form').addEventListener('submit', event => { event.preventDefault(); search(true); });
  query.addEventListener('input', () => search());
  // Chromium also fires `search` after Enter/submit. Only use it for clearing;
  // otherwise it erases the company just selected by the submit handler.
  query.addEventListener('search', () => { if (!query.value.trim()) search(); });
  results.addEventListener('click', event => {
    const selected = event.target.closest('a');
    if (!selected || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault(); selectCompany(selected);
  });
  window.addEventListener('popstate', restore);
  restore();
})();
