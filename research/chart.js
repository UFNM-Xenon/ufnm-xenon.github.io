// One-series line chart on one axis. Missing periods break the line rather than being bridged.
const NS = "http://www.w3.org/2000/svg";
const svg = (name, attrs, text) => {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
};
const time = period => Date.parse(period);

function ticks(low, high, count = 4) {
  const raw = (high - low) / count || Math.abs(high) || 1, size = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(n => n * size).find(n => n >= raw);
  const list = [];
  for (let value = Math.floor(low / step) * step; value < high + step; value += step) list.push(Number(value.toPrecision(12)));
  return list;
}

export function lineChart({ rows, format, dateLabel, title, subtitle, color = "var(--accent)", domain, zero = false, height = 280, maxGap = 100 }) {
  const figure = document.createElement("figure"), caption = document.createElement("figcaption"), note = document.createElement("span");
  note.textContent = " " + subtitle;
  caption.append(title, note);
  const plot = document.createElement("div");
  plot.className = "plot";
  figure.append(caption, plot);
  const draw = () => {
    const width = Math.max(300, plot.clientWidth || 1000), pad = { left: 68, right: 14, top: 10, bottom: 26 };
    const values = rows.map(row => row.value);
    const marks = ticks(Math.min(...values, ...(zero ? [0] : [])), Math.max(...values, ...(zero ? [0] : [])));
    const [from, to] = (domain ?? [rows[0].period, rows.at(-1).period]).map(time);
    const x = period => pad.left + (width - pad.left - pad.right) * (to === from ? .5 : (time(period) - from) / (to - from));
    const y = value => height - pad.bottom - (height - pad.top - pad.bottom) * (value - marks[0]) / (marks.at(-1) - marks[0]);
    const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, height, role: "img", tabindex: 0,
      "aria-label": `${title}. ${rows.length} points from ${dateLabel(rows[0].period)} to ${dateLabel(rows.at(-1).period)}. Latest ${format(rows.at(-1).value)}. Use arrow keys to read values.` });
    for (const mark of marks) {
      root.append(svg("line", { x1: pad.left, x2: width - pad.right, y1: y(mark), y2: y(mark), stroke: zero && mark === 0 ? "var(--strong)" : "var(--grid)" }),
        svg("text", { x: pad.left - 10, y: y(mark) + 4, "text-anchor": "end" }, format(mark, true)));
    }
    const first = new Date(from).getUTCFullYear(), last = new Date(to).getUTCFullYear(), every = Math.ceil((last - first + 1) / Math.max(3, Math.floor(width / 90)));
    let labelled = 0;
    for (let year = first; year <= last; year += every) {
      const at = Date.UTC(year, 0, 1);
      if (at < from) continue;
      const px = x(new Date(at).toISOString());
      if (px > width - 24) continue;
      root.append(svg("line", { x1: px, x2: px, y1: height - pad.bottom, y2: height - pad.bottom + 5, stroke: "var(--strong)" }), svg("text", { x: px, y: height - 6, "text-anchor": "middle" }, year));
      labelled++;
    }
    if (!labelled) root.append(svg("text", { x: x(rows[0].period), y: height - 6 }, dateLabel(rows[0].period)));
    let path = "";
    rows.forEach((row, i) => { path += (i && time(row.period) - time(rows[i - 1].period) <= maxGap * 864e5 ? "L" : "M") + x(row.period).toFixed(1) + " " + y(row.value).toFixed(1); });
    root.append(svg("path", { d: path, fill: "none", stroke: color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    if (rows.length <= 16) for (const row of rows) root.append(svg("circle", { cx: x(row.period), cy: y(row.value), r: 4, fill: color, stroke: "#fff", "stroke-width": 2 }));
    const guide = svg("line", { y1: pad.top, y2: height - pad.bottom, stroke: "var(--strong)", visibility: "hidden" });
    const dot = svg("circle", { r: 5, fill: color, stroke: "#fff", "stroke-width": 2, visibility: "hidden" });
    root.append(guide, dot);
    const tip = document.createElement("div");
    tip.className = "tip"; tip.hidden = true;
    let active = rows.length - 1;
    const show = index => {
      active = Math.max(0, Math.min(rows.length - 1, index));
      const row = rows[active], px = x(row.period), value = document.createElement("strong");
      value.textContent = format(row.value);
      tip.replaceChildren(value, dateLabel(row.period));
      tip.hidden = false;
      for (const [key, v] of [["x1", px], ["x2", px], ["visibility", "visible"]]) guide.setAttribute(key, v);
      for (const [key, v] of [["cx", px], ["cy", y(row.value)], ["visibility", "visible"]]) dot.setAttribute(key, v);
      const scale = root.clientWidth / width || 1;
      tip.style.left = Math.max(0, Math.min(plot.clientWidth - tip.offsetWidth, px * scale + (px > width / 2 ? -tip.offsetWidth - 12 : 12))) + "px";
    };
    const hide = () => { tip.hidden = true; guide.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); };
    root.addEventListener("pointermove", event => {
      const box = root.getBoundingClientRect(), at = (event.clientX - box.left) * width / box.width;
      show(rows.reduce((best, row, i) => Math.abs(x(row.period) - at) < Math.abs(x(rows[best].period) - at) ? i : best, 0));
    });
    root.addEventListener("pointerleave", hide);
    root.addEventListener("focus", () => show(active));
    root.addEventListener("blur", hide);
    root.addEventListener("keydown", event => {
      const move = { ArrowLeft: active - 1, ArrowRight: active + 1, Home: 0, End: rows.length - 1 }[event.key];
      if (move !== undefined) { event.preventDefault(); show(move); }
    });
    plot.replaceChildren(root, tip);
  };
  let width = -1;
  new ResizeObserver(() => { if (plot.clientWidth !== width) { width = plot.clientWidth; draw(); } }).observe(plot);
  return figure;
}
