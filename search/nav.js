function addCompanySearchLink() {
  const nav = document.querySelector('header nav[aria-label="Main navigation"]');
  if (!nav || nav.querySelector('a[href="/search/"]')) return;
  const link = document.createElement("a");
  link.href = "/search/";
  link.textContent = "Company search";
  nav.append(link);
}

window.addEventListener("load", () => {
  const afterHydration = window.requestIdleCallback ?? requestAnimationFrame;
  afterHydration.call(window, addCompanySearchLink);
});
