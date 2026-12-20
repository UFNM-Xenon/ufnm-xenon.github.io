// Keep shared UI bindings out of the classic-script search namespace.
(() => {
const menu = document.querySelector('.menu');
const navigation = document.querySelector('#navigation');
const setMenuOpen = open => {
  menu.setAttribute('aria-expanded', String(open));
  navigation.classList.toggle('open', open);
};
menu.addEventListener('click', () => {
  setMenuOpen(menu.getAttribute('aria-expanded') !== 'true');
});
[menu, navigation].forEach(control => control.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || menu.getAttribute('aria-expanded') !== 'true' || !menu.getClientRects().length) return;
  event.preventDefault();
  setMenuOpen(false);
  menu.focus();
}));

// The Contents rail moves above the article on narrow screens. Keep the
// introduction visible, leaving the native disclosure available on demand.
if (window.matchMedia('(max-width: 899px)').matches) {
  document.querySelectorAll('.toc details').forEach(contents => { contents.open = false; });
}

// Reveal quarter tables explicitly instead of relying on browser auto-open.
const revealIssuerQuarters = () => {
  const table = document.getElementById('issuer-quarter-table');
  const disclosure = table?.closest('details');
  if (window.location.hash !== '#issuer-quarter-table' || !disclosure) return;
  disclosure.open = true;
  table.scrollIntoView({block: 'start'});
};
window.addEventListener('hashchange', revealIssuerQuarters);
// Clicking the current fragment again does not dispatch hashchange.
document.querySelectorAll('a[href$="#issuer-quarter-table"]').forEach(link => {
  link.addEventListener('click', event => {
    if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && link.href === window.location.href) revealIssuerQuarters();
  });
});
revealIssuerQuarters();

document.querySelectorAll('[data-copy]').forEach(button => {
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      button.textContent = 'Copied';
      setTimeout(() => { button.textContent = 'Copy'; }, 1500);
    } catch { button.textContent = 'Select and copy'; }
  });
});
document.querySelectorAll('pre').forEach(pre => {
  const wrap = document.createElement('div');
  wrap.className = 'code-block';
  pre.before(wrap);
  wrap.append(pre);
  const button = document.createElement('button');
  button.textContent = pre.dataset.copyUrl ? 'Copy JSON text' : 'Copy';
  button.setAttribute('aria-label', pre.dataset.copyUrl ? 'Copy receipt JSON text' : 'Copy command or text');
  button.addEventListener('click', async () => {
    try {
      if (pre.dataset.copyUrl) {
        const payload = fetch(pre.dataset.copyUrl).then(response => {
          if (!response.ok) throw new Error('Receipt unavailable');
          return response.text();
        });
        if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
          // Call write within the click gesture, including on WebKit.
          await navigator.clipboard.write([new ClipboardItem({
            'text/plain': payload.then(text => new Blob([text], {type: 'text/plain'}))
          })]);
        } else {
          await navigator.clipboard.writeText(await payload);
        }
      } else {
        await navigator.clipboard.writeText(pre.textContent);
      }
      button.textContent = 'Copied';
    } catch { button.textContent = pre.dataset.copyUrl ? 'Use exact JSON link' : 'Select and copy'; }
  });
  wrap.append(button);
  if (pre.dataset.copyUrl) {
    const note = document.createElement('p');
    note.className = 'small';
    const download = document.createElement('a');
    download.href = pre.dataset.copyUrl;
    download.download = '';
    download.textContent = 'Download exact receipt bytes';
    note.append(download, ' for fingerprint verification; clipboard line endings can change.');
    wrap.after(note);
  }
});

const directory = document.querySelector('[data-company-directory]');
if (directory) {
  const input = directory.querySelector('#tracked-query');
  const rows = [...directory.querySelectorAll('[data-company-name]')];
  const groups = [...directory.querySelectorAll('[data-company-group]')];
  const status = directory.querySelector('#directory-status');
  const empty = directory.querySelector('#directory-empty');
  const coverage = directory.querySelectorAll('.coverage-summary, .coverage-links');
  const inspect = document.querySelector('[data-company-step]');
  const normalize = value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const filter = () => {
    const terms = normalize(input.value).split(/\s+/).filter(Boolean);
    const blank = !input.value.trim();
    let shown = 0;
    rows.forEach(row => {
      const words = normalize(row.dataset.companyName).split(/\s+/);
      row.hidden = !blank && (!terms.length || !terms.every(term => words.some(word => word.startsWith(term))));
      if (!row.hidden) shown += 1;
    });
    groups.forEach(group => { group.hidden = ![...group.querySelectorAll('[data-company-name]')].some(row => !row.hidden); });
    coverage.forEach(element => { element.hidden = !blank; });
    const matches = rows.filter(row => !row.hidden);
    inspect.href = matches.length === 1 ? matches[0].querySelector('a').href : '/preview/e/companies/#tracked-companies';
    status.textContent = shown + (shown === 1 ? ' company shown.' : ' companies shown.');
    empty.hidden = shown !== 0;
    empty.querySelector('a').href = '/preview/e/search/?' + new URLSearchParams({q: input.value.trim()});
  };
  directory.querySelector('.directory-filter').hidden = false;
  input.addEventListener('input', filter);
  input.addEventListener('search', filter);
  directory.querySelectorAll('.coverage-links a').forEach(anchor => anchor.addEventListener('click', () => {
    input.value = '';
    filter();
  }));
  filter();
}

document.querySelectorAll('.chart-module').forEach(module => {
  const tabs = [...module.querySelectorAll('[role=tab]')];
  const activate = tab => {
    tabs.forEach(other => { other.setAttribute('aria-selected', String(other === tab)); other.tabIndex = other === tab ? 0 : -1; });
    module.querySelectorAll('[role=tabpanel]').forEach(panel => { panel.hidden = panel.id !== tab.getAttribute('aria-controls'); });
  };
  tabs.forEach((tab, index) => {
    tab.tabIndex = index ? -1 : 0;
    const panel = document.getElementById(tab.getAttribute('aria-controls'));
    panel.setAttribute('aria-labelledby', tab.id);
    tab.addEventListener('click', () => activate(tab));
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1) : tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      activate(next); next.focus();
    });
  });
  const readout = module.querySelector('.chart-readout');
  module.querySelectorAll('.chart-point').forEach(point => {
    const show = () => {
      if (point.dataset.period) {
        select.value = point.dataset.period;
        inspectMonth();
      } else readout.textContent = point.dataset.readout;
    };
    point.addEventListener('pointerenter', show);
    point.addEventListener('click', event => { event.preventDefault(); show(); });
  });
  const select = module.querySelector('.chart-selector');
  const inspectMonth = () => {
    // Reuse the source-linked table row instead of copying every fingerprint
    // into all chart options. This keeps the complete archive lightweight.
    const row = [...module.querySelectorAll('tr[data-period]')].find(row => row.dataset.period === select.value);
    const source = row?.querySelector('a.prov');
    if (!source) {
      // Existing NJ bars keep their original, self-contained readout values.
      readout.textContent = select.value;
      return;
    }
    const label = module.dataset.unit === 'USD' ? 'NJ gross revenue' : 'CMS contract aggregate';
    let text = `${row.querySelector('th').textContent} · ${label} ${source.textContent} · captured ${source.dataset.seen} · SHA-256 ${source.dataset.sha}`;
    const issuer = row.querySelector('[data-accepted]');
    if (issuer) {
      const ratio = Number(source.textContent.replaceAll(',', '')) / Number(issuer.textContent.replaceAll(',', ''));
      text += ` · ${module.dataset.issuerLabel || 'Issuer quarter-end result'} ${issuer.textContent} · CMS/issuer ${ratio.toFixed(4)}× (scope may differ) · SEC accepted ${issuer.dataset.accepted}; earliest public release time unverified`;
    }
    readout.textContent = text;
  };
  select?.addEventListener('change', inspectMonth);
  if (select) {
    select.selectedIndex = select.options.length - 1;
    inspectMonth();
  }
});

const dialog = document.querySelector('.provenance-dialog');
const detail = dialog.querySelector('.provenance-content');
let opener;
function paragraph(label, value) {
  const p = document.createElement('p');
  p.className = 'small';
  p.textContent = label + value;
  detail.append(p);
}
function showSource(element) {
  opener = element;
  detail.replaceChildren();
  if (element.dataset.derived) {
    paragraph('Calculation: ', element.dataset.derived);
    const a = document.createElement('a');
    a.href = element.dataset.sourceUrl;
    const sourceLabels = {
      '/components/data.json': 'Monthly observations JSON',
      '/preview/e/data/issuer-actuals.json': 'Original-filing issuer audit JSON',
      '/preview/e/data/cms-sensitivity.json': 'Historical comparison and baseline JSON',
      '/preview/e/data/cms-contract-drivers.json': 'Monthly contract contribution JSON',
      '/preview/e/data/cms-contract-ledger.json': 'Contract contribution ledger',
      '/api/v1/scoreboard.json': 'Scoreboard JSON'
    };
    a.textContent = sourceLabels[a.pathname] ||
      (a.pathname.startsWith('/receipts/') && a.pathname.endsWith('.json') ? 'Original receipt JSON' :
        a.pathname.endsWith('.json') ? 'Source JSON' : 'Open source data');
    detail.append(a);
  } else {
    paragraph('Source: ', element.dataset.source || 'Exact sealed receipt');
    const a = document.createElement('a'); a.href = element.href; a.textContent = 'Open original source ↗'; detail.append(a);
    if (element.dataset.accepted) {
      paragraph('Issuer period end: ', element.dataset.period);
      paragraph('SEC accepted: ', element.dataset.accepted);
      paragraph('Exhibit dateline: ', element.dataset.dateline);
      paragraph('Definition: ', element.dataset.definition);
      paragraph('', 'Earliest public release time is unverified. SEC acceptance and the exhibit dateline are not that timestamp.');
    } else {
      paragraph('Captured: ', element.dataset.seen || 'See the timestamped payload and metadata');
      paragraph('', 'Capture time is not the original release time.');
    }
    if (element.dataset.sha) {
      const fingerprint = document.createElement('p');
      fingerprint.className = 'small';
      const code = document.createElement('code');
      code.textContent = element.dataset.sha;
      fingerprint.append('SHA-256: ', code);
      detail.append(fingerprint);
    }
  }
  dialog.showModal();
}
document.querySelectorAll('.prov,.derived').forEach(element => {
  element.addEventListener('click', event => { event.preventDefault(); showSource(element); });
  element.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); showSource(element); } });
});
dialog.querySelector('.close-dialog').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
dialog.addEventListener('close', () => opener?.focus());

// Generated SEC result tables keep their exact filing links and use mobile cards.
const company = document.querySelector('#company');
if (company) new MutationObserver(() => {
  company.querySelectorAll('table').forEach(table => {
    const labels = [...table.querySelectorAll('thead th')].map(th => th.textContent);
    table.querySelectorAll('tbody tr').forEach(row => [...row.cells].forEach((cell,i) => { cell.dataset.label = labels[i] || ''; }));
  });
}).observe(company, {childList:true, subtree:true});
})();
