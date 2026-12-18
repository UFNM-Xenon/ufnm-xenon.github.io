/* Preview-only presentation. Never changes or writes archived research data. */
(() => {
  const icons = {
    overview: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
    tracker: '<path d="M3 17 8 12l4 3 8-10M15 5h5v5M3 21h18"/>',
    record: '<path d="M5 3h14v18H5zM8 8h8M8 12h8M8 16h5"/>',
    method: '<path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/>',
    verify: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
    data: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 4 16 4 16 0V5M4 12v7c0 4 16 4 16 0v-7"/>'
  };
  const icon = (key) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">${icons[key]}</svg>`;
  const routes = [
    ["/", "Overview", "overview", "01"],
    ["/search/", "Company search", "search", "02"],
    ["/components/", "Component tracker", "tracker", "03"],
    ["/track-record/", "EPS pilot record", "record", "04"],
    ["/methodology/", "Methodology", "method", "05"],
    ["/components/data/", "Data explorer", "data", "06"],
    ["/verify/", "Verify receipts", "verify", "07"],
    ["/research/", "EPS research pilot", "record", "08"]
  ];
  function start() {
    if (document.querySelector(".terminal-rail")) return;
    document.body.classList.add("terminal-ready");
    const path = location.pathname.replace(/^\/preview\/b(?=\/)/, "");
    const home = path === "/" || path === "/index.html";
    if (home) document.body.classList.add("terminal-home");
    if (path.startsWith("/components/") || path.startsWith("/verify/")) {
      routes[4][0] = "/components/methodology/";
    }
    const section = [...routes].sort((a,b) => b[0].length-a[0].length)
      .find(([href]) => href !== "/" && path.startsWith(href)) || routes[0];
    const rail = document.createElement("aside");
    rail.className = "terminal-rail";
    rail.setAttribute("aria-label", "Research workspace");
    rail.innerHTML = `<a class="terminal-logo" href="/" aria-label="KPI signals home"><span class="terminal-logomark" aria-hidden="true">k<span>↗</span></span><span>KPI signals<small>RESEARCH WORKSPACE</small></span></a>
      <div class="terminal-workspace"><span class="terminal-workspace-symbol">K</span><div>Public research<small>Official data workspace</small></div><span aria-hidden="true">⌄</span></div>
      <p class="terminal-nav-label">WORKSPACE</p><nav aria-label="Workspace navigation">${routes.map(([href,label,key,num]) => `<a href="${href}"${section[0]===href ? ' aria-current="page"' : ''}>${icon(key)}<span>${label}</span><small>${num}</small></a>`).join("")}</nav>
      <div class="terminal-rail-bottom"><div class="terminal-preview-label"><span></span> DESIGN PREVIEW B</div><p>Research, in the open.</p><small>Experimental research.<br>Not investment advice.</small><a href="https://ufnm-xenon.github.io/">View current live site ↗</a></div>`;
    document.body.prepend(rail);
    const bar = document.createElement("div");
    bar.className = "terminal-topbar";
    bar.innerHTML = `<div><span class="terminal-breadcrumb">Workspace</span><span class="terminal-slash">/</span><strong>${home ? "Overview" : section[1]}</strong></div><div><span class="terminal-snapshot"><i></i> PUBLIC RESEARCH</span><span class="terminal-option">B</span></div>`;
    rail.after(bar);
    const banner = document.createElement("div");
    banner.className = "terminal-preview-banner";
    banner.innerHTML = '<span><strong>DESIGN PREVIEW B</strong> <span>A different view. The live site is unchanged.</span></span><a data-live-site href="/">Open live site ↗</a>';
    bar.before(banner);
    rail.querySelector('.terminal-rail-bottom>a').setAttribute('data-live-site', '');

    // The Next snapshot hydrates its own body. Keep additions outside its main
    // subtree and wait for load/idle so the archived app retains its controls.
    if (home) enhanceHome();
    if (path === "/research/" || path.startsWith("/track-record/")) {
      const note = document.createElement("p");
      note.className = "terminal-legacy-note";
      note.innerHTML = 'SEPARATE EPS RESEARCH PILOT · This pilot record does not include component tracker calls. <a href="/components/">See the two sealed tracker estimates →</a>';
      document.querySelector("main")?.prepend(note);
    }
    document.querySelectorAll('body > main').forEach(main => {
      main.id ||= "content";
      // Preserve original page-specific navigation as a compact secondary row.
    });
  }

  function enhanceHome() {
    const hero = document.querySelector(".hero");
    if (!hero) return;
    const deck = document.createElement("section");
    deck.className = "terminal-launch";
    deck.setAttribute("aria-label", "Research tools");
    deck.innerHTML = `<a class="terminal-launch-card terminal-launch-search" href="/search/"><div class="terminal-launch-icon">${icon("search")}</div><div><span class="terminal-label">THE FILING DIRECTORY</span><h2>Start with a company.</h2><p>Search SEC filings. Trace the numbers to the source.</p></div><span class="terminal-open" aria-hidden="true">↗</span><span class="terminal-faux-input">Company name or ticker <b>Search ↗</b></span></a>
      <a class="terminal-launch-card terminal-launch-tracker" href="/components/"><div class="terminal-launch-icon">${icon("tracker")}</div><div><span class="terminal-label">THE COMPONENT TRACKER</span><h2>Follow the early data.</h2><p>Sealed estimates. Public receipts. Measured outcomes.</p></div><span class="terminal-open" aria-hidden="true">↗</span><span class="terminal-tool-foot"><i></i> EXPERIMENTAL · SOURCE-LINKED <b>Open tracker →</b></span></a>`;
    hero.after(deck);
    const intro = document.querySelector(".hero-copy");
    if (intro) {
      // This is an extra entry point, not a fabricated chart or performance claim.
      const tag = document.createElement("div");
      tag.className = "terminal-hero-tag";
      tag.textContent = "FILINGS → DRIVERS → EVIDENCE";
      intro.append(tag);
    }
    const title = document.querySelector("#covered-companies .section-title");
    if (title) {
      const label = document.createElement("span");
      label.className = "terminal-directory-label";
      label.textContent = `PILOT COVERAGE / ${document.querySelectorAll('.company-entry').length} LISTINGS`;
      title.append(label);
    }
  }

  window.addEventListener("load", () => {
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 0));
    idle(start);
  }, {once:true});
})();
