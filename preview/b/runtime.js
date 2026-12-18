/* Route only the design audition; archives and API responses stay untouched. */
(() => {
  const prefix = "/preview/b";
  const livePath = location.pathname.replace(/^\/preview\/b(?=\/)/, "");
  const source = new URL(livePath + location.search, location.origin);
  const resourceTypes = /\.(?:json|csv|tsv|txt|xml|pdf|png|jpe?g|gif|svg|ico|webp|js|css|woff2?|ttf|zip|ots|tsr|tsq|sha256|md)$/i;
  function previewURL(value) {
    const url = new URL(value, source);
    if (url.origin !== location.origin || resourceTypes.test(url.pathname) || url.pathname.startsWith(prefix + "/")) return url.href;
    url.pathname = prefix + url.pathname;
    return url.href;
  }
  const originalFetch = window.fetch;
  window.fetch = function(input, init) {
    // Only relative reads require rebasing (the company directory uses them).
    if (typeof input === "string" && !/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(input)) input = new URL(input, source).href;
    return originalFetch.call(this, input, init);
  };
  for (const method of ["pushState", "replaceState"]) {
    const original = history[method];
    history[method] = function(state, unused, url) {
      return original.call(this, state, unused, url == null ? url : previewURL(url));
    };
  }
  function routeLink(link) {
    if (link.hasAttribute("data-live-site") || link.hasAttribute("download")) return;
    const href = link.getAttribute("href");
    if (!href || href.startsWith("#") || /^(?:mailto|tel|javascript|data):/i.test(href)) return;
    let next = previewURL(href);
    // The archived EPS pilot's home is now /research/, not the new overview.
    // Keep its original brand/Explore links useful, without redirecting the
    // preview workspace's own Overview or explicit live-site escape links.
    const legacy = document.querySelector("header .brand small")?.textContent.trim() === "RESEARCH PILOT";
    if (legacy && !link.closest(".terminal-rail, .terminal-preview-banner, .terminal-topbar")) {
      const url = new URL(next);
      if (url.origin === location.origin && [prefix + "/", prefix + "/index.html"].includes(url.pathname)) {
        url.pathname = prefix + "/research/";
        if (link.textContent.includes("Explore companies") && !url.hash) url.hash = "covered-companies";
        next = url.href;
      }
    }
    // Compare the attribute, not .href: SVG links expose SVGAnimatedString.
    if (href !== next) link.setAttribute("href", next);
  }
  function routeAll(root) {
    if (root.matches?.("a[href]")) routeLink(root);
    root.querySelectorAll?.("a[href]").forEach(routeLink);
  }
  // Capture phase runs before the original search result handler reads href.
  document.addEventListener("click", event => {
    const link = event.target.closest?.("a[href]");
    if (link) routeLink(link);
  }, true);
  window.addEventListener("load", () => {
    routeAll(document);
    new MutationObserver(records => {
      for (const record of records) {
        if (record.type === "attributes") routeLink(record.target);
        else record.addedNodes.forEach(routeAll);
      }
    }).observe(document.body, {subtree:true,childList:true,attributes:true,attributeFilter:["href"]});
  }, {once:true});
})();
