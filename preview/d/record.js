// Preserve wide source tables without horizontal page overflow. Tables remain
// keyboard-scrollable and retain all of the original evidence and links.
document.querySelectorAll("table").forEach(table => {
  if (table.parentElement.classList.contains("table-scroll")) return;
  const scroll = document.createElement("div");
  scroll.className = "table-scroll";
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", table.caption?.textContent || "Scrollable data table");
  table.before(scroll);
  scroll.append(table);
});
