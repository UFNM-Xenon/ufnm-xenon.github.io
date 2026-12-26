// Instant SEC + IEX peer comparison tables, summary statistics, and CSV export.
const QuartermarkPeers = (() => {
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const compact = new Intl.NumberFormat('en-US', {notation: 'compact', maximumFractionDigits: 1});
  const money = value => !finite(value) ? '—' : (value < 0 ? '−$' : '$') + compact.format(Math.abs(value));
  const multiple = value => finite(value) ? value.toFixed(1) + '×' : '—';
  const percent = value => finite(value) ? (100 * value).toFixed(1) + '%' : '—';
  const signedPercent = value => !finite(value) ? '—' : (value > 0 ? '+' : value < 0 ? '−' : '') + (100 * Math.abs(value)).toFixed(1) + '%';
  const signedPoints = value => !finite(value) ? '—' : (value > 0 ? '+' : value < 0 ? '−' : '') + (100 * Math.abs(value)).toFixed(1) + ' pp';

  const columns = [
    {key: 'market_cap', label: 'Mkt cap', format: money, kind: 'money'},
    {key: 'ev', label: 'EV', format: money, kind: 'money'},
    {key: 'ev_rev', label: 'EV / Rev', format: multiple, kind: 'multiple'},
    {key: 'ev_ebitda', label: 'EV / EBITDA', format: multiple, kind: 'multiple'},
    {key: 'pe', label: 'P / E', format: multiple, kind: 'multiple'},
    {key: 'fcf_yield', label: 'FCF yield', format: percent, kind: 'rate'},
    {key: 'gross_margin', label: 'Gross', format: percent, kind: 'rate'},
    {key: 'ebit_margin', label: 'EBIT', format: percent, kind: 'rate'},
    {key: 'ebitda_margin', label: 'EBITDA', format: percent, kind: 'rate'},
    {key: 'rev_growth', label: 'Rev YoY', format: percent, kind: 'rate'},
    {key: 'rev_cagr_3y', label: '3Y CAGR', format: percent, kind: 'rate'},
  ];

  const statKeys = columns.map(col => col.key);

  function metricScore(row) {
    let count = 0;
    for (const key of ['ev_rev', 'ev_ebitda', 'pe', 'gross_margin', 'ebit_margin', 'rev_growth']) {
      if (finite(row[key])) count++;
    }
    return count;
  }

  function sizeDistance(target, peer) {
    if (target && finite(target.market_cap) && target.market_cap > 0 && finite(peer.market_cap) && peer.market_cap > 0) {
      return Math.abs(Math.log(peer.market_cap / target.market_cap));
    }
    if (target && finite(target.revenue) && target.revenue > 0 && finite(peer.revenue) && peer.revenue > 0) {
      return Math.abs(Math.log(peer.revenue / target.revenue)) + 0.5;
    }
    return Infinity;
  }

  // Select peers from the 2-digit SIC shard: prefer 4-digit SIC, broadening to 3-digit then 2-digit if fewer than 4 peers.
  function selectPeers(companies, targetCik, sic, descriptions = {}, limit = 10) {
    const target = companies.find(row => row.cik === targetCik) || null;
    const others = companies.filter(row => row.cik !== targetCik);
    let tier = 'sic4';
    let pool = sic ? others.filter(row => row.sic === sic) : [];
    let label = sic ? 'SIC ' + sic + (descriptions[sic] ? ' · ' + descriptions[sic] : '') : 'Custom peer set';
    if (sic && pool.length < 4) {
      const sic3 = others.filter(row => row.sic.slice(0, 3) === sic.slice(0, 3));
      if (sic3.length > pool.length) {
        pool = sic3;
        tier = 'sic3';
        label = 'SIC ' + sic.slice(0, 3) + 'x industry group (broadened from SIC ' + sic + ')';
      }
    }
    if (sic && pool.length < 4) {
      if (others.length > pool.length) {
        pool = others;
        tier = 'sic2';
        label = 'SIC ' + sic.slice(0, 2) + 'xx major group (broadened from SIC ' + sic + ')';
      }
    }

    const ranked = [...pool].sort((a, b) => {
      const aHas = metricScore(a) > 0 ? 0 : 1;
      const bHas = metricScore(b) > 0 ? 0 : 1;
      if (aHas !== bHas) return aHas - bHas;
      const da = sizeDistance(target, a), db = sizeDistance(target, b);
      if (da !== db) return da - db;
      const sa = finite(a.market_cap) ? a.market_cap : (finite(a.revenue) ? a.revenue : -1);
      const sb = finite(b.market_cap) ? b.market_cap : (finite(b.revenue) ? b.revenue : -1);
      if (sa !== sb) return sb - sa;
      return a.ticker.localeCompare(b.ticker);
    });

    return {
      target,
      allPeers: ranked,
      peers: limit > 0 ? ranked.slice(0, limit) : ranked,
      tier,
      label,
    };
  }

  function medianOf(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function meanOf(values) {
    if (!values.length) return null;
    return values.reduce((acc, v) => acc + v, 0) / values.length;
  }

  function peerStats(peers) {
    const med = {}, avg = {};
    for (const key of statKeys) {
      const values = peers.map(row => row[key]).filter(finite);
      med[key] = medianOf(values);
      avg[key] = meanOf(values);
    }
    return {median: med, mean: avg};
  }

  function targetVsMedian(target, med) {
    const spread = {};
    for (const col of columns) {
      const t = target?.[col.key], m = med?.[col.key];
      if (!finite(t) || !finite(m)) {
        spread[col.key] = null;
      } else if (col.kind === 'rate') {
        spread[col.key] = t - m;
      } else if (m > 0) {
        spread[col.key] = t / m - 1;
      } else {
        spread[col.key] = null;
      }
    }
    return spread;
  }

  function sortPeers(peers, key, dir = 'desc') {
    if (!key) return [...peers];
    const sign = dir === 'asc' ? 1 : -1;
    return [...peers].sort((a, b) => {
      const av = a[key], bv = b[key];
      const af = finite(av), bf = finite(bv);
      if (af !== bf) return af ? -1 : 1;
      if (af && bf && av !== bv) return (av - bv) * sign;
      return a.ticker.localeCompare(b.ticker);
    });
  }

  function peersCsvRows(target, peers, stats, spread, meta) {
    const headers = ['Role', 'Ticker', 'Company', 'Exchange', 'SIC', 'As of', 'Last IEX trade',
      ...columns.map(col => col.label)];
    const rowOf = (role, rec) => [
      role, rec.ticker || '', rec.name || '', rec.exchange || '', rec.sic || '', rec.as_of || '',
      finite(rec.price) ? rec.price : '',
      ...columns.map(col => finite(rec[col.key]) ? rec[col.key] : ''),
    ];
    const summaryRow = (role, values) => [
      role, '', '', '', '', '', '',
      ...columns.map(col => finite(values?.[col.key]) ? values[col.key] : ''),
    ];
    const rows = [headers];
    if (target) rows.push(rowOf('Target', target));
    for (const peer of peers) rows.push(rowOf('Peer', peer));
    rows.push(summaryRow('Peer median', stats.median));
    rows.push(summaryRow('Peer mean', stats.mean));
    if (target) rows.push(summaryRow('Target vs median', spread));
    if (meta?.label) rows.push(['Peer group', meta.label]);
    if (meta?.attribution) rows.push(['Attribution', meta.attribution]);
    return rows;
  }

  function formatSpread(col, value) {
    if (!finite(value)) return '—';
    return col.kind === 'rate' ? signedPoints(value) : signedPercent(value);
  }

  function render(panel, state, helpers) {
    const {elem, link, download, csvText, date, iexAttribution, iexTerms, iexScope, loadIndex, loadPeerShard, selectCompany, peersIndex} = helpers;
    const {cik, ticker, companyName, sic, shard} = state;

    const selected = selectPeers(shard?.companies || [], cik, sic, peersIndex?.sics || {}, 10);
    const target = selected.target;
    const defaultTop = selected.peers;
    const allDefault = selected.allPeers;

    let showAll = false;
    let added = [];
    let removed = new Set();
    let sortKey = null;
    let sortDir = 'desc';
    let noteText = '';

    const section = elem('section', undefined, 'driver-context peer-comps');
    panel.replaceChildren(section);

    function activePeers() {
      const base = showAll ? allDefault : defaultTop;
      const list = [];
      const seen = new Set(target ? [target.cik] : [cik]);
      for (const peer of [...base, ...added]) {
        if (seen.has(peer.cik) || removed.has(peer.cik)) continue;
        seen.add(peer.cik);
        list.push(peer);
      }
      return sortKey ? sortPeers(list, sortKey, sortDir) : list;
    }

    function isCustomized() {
      return added.length > 0 || removed.size > 0;
    }

    async function handleAdd(input, statusEl) {
      const raw = input.value.trim().toUpperCase();
      if (!raw) return;
      statusEl.textContent = 'Looking up ' + raw + '…';
      try {
        const indexRows = await loadIndex();
        const match = indexRows.find(row => row[0].toUpperCase() === raw);
        if (!match) {
          statusEl.textContent = raw + ' is not in the SEC company index.';
          return;
        }
        const peerCik = match[2];
        if (peerCik === cik) {
          statusEl.textContent = raw + ' is already the target company.';
          return;
        }
        const peerSic = peersIndex?.by_cik?.[peerCik];
        if (!peerSic) {
          statusEl.textContent = raw + ' has no published peer comparison metrics.';
          return;
        }
        const peerShard = await loadPeerShard(peerSic.slice(0, 2));
        const record = peerShard.companies.find(row => row.cik === peerCik);
        if (!record) {
          statusEl.textContent = raw + ' has no published peer comparison metrics.';
          return;
        }
        removed.delete(peerCik);
        if (!added.some(row => row.cik === peerCik) && !(showAll ? allDefault : defaultTop).some(row => row.cik === peerCik)) {
          added.push(record);
        }
        input.value = '';
        noteText = 'Added ' + record.ticker + ' (' + record.name + ').';
        draw();
      } catch {
        statusEl.textContent = 'Could not load data for ' + raw + '.';
      }
    }

    function draw() {
      section.replaceChildren();
      const peers = activePeers();
      const stats = peerStats(peers);
      const spread = targetVsMedian(target, stats.median);

      section.append(elem('h3', 'Peer comparison · ' + selected.label));
      const metaParts = [
        peers.length + ' peer' + (peers.length === 1 ? '' : 's') +
          (!isCustomized() && allDefault.length > peers.length ? ' (closest ' + peers.length + ' of ' + allDefault.length + ' by size)' : ''),
        peersIndex?.price_through ? 'IEX prices through ' + date(peersIndex.price_through) : '',
      ].filter(Boolean);
      section.append(elem('p', metaParts.join(' · '), 'small'));

      // Controls bar: size toggle, inline add-peer, reset, CSV export.
      const controls = elem('div', undefined, 'peer-controls');
      if (allDefault.length > 10) {
        const toggleBtn = elem('button', showAll ? 'Top 10 by size' : 'Show all ' + allDefault.length + ' peers');
        toggleBtn.type = 'button';
        toggleBtn.addEventListener('click', () => { showAll = !showAll; draw(); });
        controls.append(toggleBtn);
      }

      const addForm = elem('form', undefined, 'peer-add');
      const addInput = elem('input');
      addInput.type = 'text';
      addInput.placeholder = 'Add ticker (e.g. AMD)';
      addInput.setAttribute('aria-label', 'Add peer ticker');
      addInput.autocomplete = 'off';
      addInput.spellcheck = false;
      const addBtn = elem('button', 'Add peer');
      addBtn.type = 'submit';
      addForm.append(addInput, addBtn);
      const addStatus = elem('p', noteText, 'small peer-status');
      addStatus.setAttribute('role', 'status');
      addForm.addEventListener('submit', event => {
        event.preventDefault();
        noteText = '';
        handleAdd(addInput, addStatus);
      });
      controls.append(addForm);

      if (isCustomized()) {
        const resetBtn = elem('button', 'Reset peers');
        resetBtn.type = 'button';
        resetBtn.addEventListener('click', () => {
          added = [];
          removed = new Set();
          noteText = '';
          draw();
        });
        controls.append(resetBtn);
      }

      const csvBtn = elem('button', 'Download Comps CSV');
      csvBtn.type = 'button';
      csvBtn.addEventListener('click', () => {
        const rows = peersCsvRows(target, peers, stats, spread, {label: selected.label, attribution: iexAttribution});
        download('quartermark-' + ticker.toLowerCase() + '-peers.csv', 'text/csv;charset=utf-8', csvText(rows));
      });
      controls.append(csvBtn);
      section.append(controls, addStatus);

      if (!target && !peers.length) {
        section.append(elem('p', 'No SEC industry peers with comparable financial metrics were found for ' + companyName + '. Add tickers above to build a custom comp table.', 'small'));
      } else {
        const wrap = elem('div', undefined, 'table-scroll research-table peer-table');
        wrap.tabIndex = 0;
        wrap.setAttribute('role', 'region');
        wrap.setAttribute('aria-label', 'Peer comparison table');
        const table = elem('table');
        table.createCaption().textContent = 'Trailing 4-quarter multiples, margins, and growth · click column headers to sort';

        const headRow = table.createTHead().insertRow();
        const coHead = elem('th', 'Company');
        coHead.scope = 'col';
        headRow.append(coHead);
        for (const col of columns) {
          const th = elem('th');
          th.scope = 'col';
          const btn = elem('button', col.label + (sortKey === col.key ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''), 'peer-sort');
          btn.type = 'button';
          if (sortKey === col.key) th.setAttribute('aria-sort', sortDir === 'desc' ? 'descending' : 'ascending');
          btn.addEventListener('click', () => {
            if (sortKey === col.key) sortDir = sortDir === 'desc' ? 'asc' : 'desc';
            else { sortKey = col.key; sortDir = 'desc'; }
            draw();
          });
          th.append(btn);
          headRow.append(th);
        }

        const body = table.createTBody();

        function appendCompanyRow(rec, isTarget) {
          const tr = body.insertRow();
          if (isTarget) tr.className = 'peer-target';
          const th = elem('th');
          th.scope = 'row';
          if (isTarget) {
            th.append(elem('strong', rec.ticker), elem('small', rec.name + ' · Target'));
          } else {
            const base = typeof location !== 'undefined' ? location.pathname : '/';
            const href = base + '?' + new URLSearchParams({q: rec.ticker, cik: rec.cik, ticker: rec.ticker});
            const anchor = link(rec.ticker, href);
            anchor.addEventListener('click', event => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              selectCompany(anchor);
            });
            const removeBtn = elem('button', '×', 'peer-remove');
            removeBtn.type = 'button';
            removeBtn.title = 'Remove ' + rec.ticker + ' from peers';
            removeBtn.setAttribute('aria-label', 'Remove ' + rec.ticker + ' from peers');
            removeBtn.addEventListener('click', () => {
              removed.add(rec.cik);
              noteText = 'Removed ' + rec.ticker + '.';
              draw();
            });
            const topLine = elem('span', undefined, 'peer-name-row');
            topLine.append(anchor, removeBtn);
            th.append(topLine, elem('small', rec.name));
          }
          tr.append(th);
          for (const col of columns) {
            const td = tr.insertCell();
            td.textContent = col.format(rec[col.key]);
          }
        }

        if (target) appendCompanyRow(target, true);
        for (const peer of peers) appendCompanyRow(peer, false);

        function appendSummaryRow(label, values, formatter, cls) {
          const tr = body.insertRow();
          tr.className = cls;
          const th = elem('th', label);
          th.scope = 'row';
          tr.append(th);
          for (const col of columns) {
            const td = tr.insertCell();
            td.textContent = formatter(col, values[col.key]);
          }
        }

        if (peers.length) {
          appendSummaryRow('Peer median', stats.median, (col, v) => col.format(v), 'total-row peer-summary');
          appendSummaryRow('Peer mean', stats.mean, (col, v) => col.format(v), 'peer-summary');
          if (target) {
            appendSummaryRow('Target vs. median', spread, (col, v) => formatSpread(col, v), 'peer-summary peer-spread');
          }
        }

        wrap.append(table);
        section.append(wrap);
      }

      section.append(
        elem('p', 'Peers are matched by SEC 4-digit SIC (broadened to 3- or 2-digit SIC when fewer than 4 direct peers exist) and ranked by size proximity. Multiples use the last eligible IEX trade × cover-page shares and trailing 4-quarter USD SEC Company Facts; 20-F filers, multi-class listings, and missing inputs stay blank (—). Peer medians and means exclude the target company.', 'small'),
        elem('p', iexScope, 'small'),
      );
      const attribution = elem('p', undefined, 'small');
      attribution.append(link(iexAttribution, iexTerms));
      section.append(attribution);
    }

    draw();
  }

  const api = {columns, selectPeers, peerStats, targetVsMedian, sortPeers, peersCsvRows, render};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
