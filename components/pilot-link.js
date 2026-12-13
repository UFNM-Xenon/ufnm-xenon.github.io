function addTrackerLink() {
  const hero = document.querySelector(".hero-copy");
  if (!hero || hero.querySelector('a[href="/components/"]')) return;
  const block = document.createElement("p");
  const link = document.createElement("a");
  link.href = "/components/";
  link.textContent = "New: Explore the Component Tracker ↗";
  block.append(link);
  hero.append(block);
}

window.addEventListener("load", () => {
  const afterHydration = window.requestIdleCallback ?? requestAnimationFrame;
  afterHydration.call(window, addTrackerLink);
});
