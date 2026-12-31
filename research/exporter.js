// Exports for a pitch or a model: CSV, a multi-sheet .xlsx and a cited Markdown summary. No library, no upload.

const encoder = new TextEncoder();

// Spreadsheet programs run cells that start with these characters as formulas.
export function safeCell(value) {
  return typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? "'" + value : value;
}

export function toCSV(rows) {
  return "\uFEFF" + rows.map(row => row.map(cell => {
    const text = cell === null || cell === undefined ? "" : String(safeCell(cell));
    return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
  }).join(",")).join("\r\n") + "\r\n";
}

const escapeXML = text => String(text).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

function column(index) {
  let name = "";
  for (let n = index + 1; n; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
  return name;
}

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xEDB88320 : crc >>> 1;
  }
  return ~crc >>> 0;
}

// Uncompressed ZIP container.
function zip(files) {
  const parts = [], directory = [];
  let offset = 0;
  const header = (signature, fields) => {
    const view = new DataView(new ArrayBuffer(4 + fields.reduce((n, [size]) => n + size, 0)));
    view.setUint32(0, signature, true);
    let at = 4;
    for (const [size, value] of fields) { size === 2 ? view.setUint16(at, value, true) : view.setUint32(at, value, true); at += size; }
    return new Uint8Array(view.buffer);
  };
  for (const [name, text] of files) {
    const title = encoder.encode(name), body = encoder.encode(text), crc = crc32(body);
    const common = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x21], [4, crc], [4, body.length], [4, body.length], [2, title.length], [2, 0]];
    const local = header(0x04034b50, common);
    parts.push(local, title, body);
    directory.push(header(0x02014b50, [[2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), title);
    offset += local.length + title.length + body.length;
  }
  const size = directory.reduce((n, part) => n + part.length, 0);
  parts.push(...directory, header(0x06054b50, [[2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, offset], [2, 0]]));
  const output = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) { output.set(part, at); at += part.length; }
  return output;
}

export function toXLSX(sheets) {
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const files = sheets.map(({ rows }, i) => [`xl/worksheets/sheet${i + 1}.xml`, `${head}<worksheet ${ns}><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="30" width="24" customWidth="1"/></cols><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${row.map((cell, c) => {
    if (cell === null || cell === undefined || cell === "") return "";
    const ref = `r="${column(c)}${r + 1}"${r ? "" : ' s="1"'}`;
    return typeof cell === "number" && Number.isFinite(cell) ? `<c ${ref}><v>${cell}</v></c>` :
      `<c ${ref} t="inlineStr"><is><t xml:space="preserve">${escapeXML(cell)}</t></is></c>`;
  }).join("")}</row>`).join("")}</sheetData></worksheet>`]);
  const names = sheets.map(({ name }) => escapeXML(name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31)));
  return zip([
    ["[Content_Types].xml", `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${head}<workbook ${ns} xmlns:r="${rel}"><sheets>${names.map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", `${head}<styleSheet ${ns}><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0"/><xf fontId="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...files,
  ]);
}

export const STANCE = { supports: "Supports", contradicts: "Contradicts", inconclusive: "Inconclusive" };
const EVIDENCE_HEAD = ["Company", "Thesis or question", "Stance (analyst)", "Observation", "Operating driver", "Relationship", "Dataset", "Original source",
  "Source URL", "Observation date", "Data retrieved", "What it cannot show", "Limitations", "Analyst note"];

export function evidenceRows(thesis) {
  return [EVIDENCE_HEAD, ...thesis.evidence.map(item => [thesis.company, thesis.question, STANCE[item.stance], item.observation, item.driver, item.relationship,
    item.dataset, item.provider, item.url, item.period, item.retrieved, item.cannot, item.limitations, item.note])];
}

// The analyst's own table: one row per piece of evidence, grouped by the assumption it bears on.
export const MATRIX_HEAD = ["Investment assumption", "Evidence", "Source", "Observation date", "Implication", "Limitation"];
export function matrixRows(thesis) {
  const row = (name, item) => [name, item.observation, [item.provider, item.url].filter(Boolean).join(", "), item.period, item.implication || `${STANCE[item.stance]} (your reading)`, [item.cannot && "Cannot show: " + item.cannot, item.limitations].filter(Boolean).join(" ")];
  const known = thesis.assumptions ?? [], ids = new Set(known.map(item => item.id));
  return [MATRIX_HEAD, ...known.flatMap(item => { const held = thesis.evidence.filter(row => row.assumption === item.id); return held.length ? held.map(e => row(item.text, e)) : [[item.text, "No evidence attached yet", "", "", "", item.gap ?? ""]]; }),
    ...thesis.evidence.filter(item => !ids.has(item.assumption)).map(item => row("Not assigned", item))];
}

export function workbook(thesis) {
  return toXLSX([
    { name: "Assumptions", rows: matrixRows(thesis) },
    { name: "Evidence", rows: evidenceRows(thesis) },
    { name: "Data", rows: [["Dataset", "Series", "Unit", "Period end", "Value", "Source URL"],
      ...thesis.evidence.flatMap(item => (item.data?.rows ?? []).map(([period, value, url]) => [item.dataset, item.data.series, item.data.unit, period, value, url || item.url]))] },
    { name: "Notes", rows: [["Field", "Text"], ["Company", thesis.company], ["Thesis or question", thesis.question], ["Notes", thesis.notes], ["Unresolved questions", thesis.unresolved ?? ""],
      ["Exported", new Date().toISOString()], ["Method", "Observations are source data or arithmetic on it. Rows marked “AI assistant” are AI wording around cited facts. Stance and notes are the analyst’s."]] },
  ]);
}

const md = text => String(text ?? "").replace(/([\\`*_[\]<>|#])/g, "\\$1").replace(/\s*\n\s*/g, " ");

export function toMarkdown(thesis) {
  const lines = [`# ${md(thesis.company)}: research evidence`, "", `**Question:** ${md(thesis.question)}`, "", `Exported ${new Date().toISOString().slice(0, 10)} from Quartermark. Observations come from the cited sources. Stance and notes are the analyst’s.`, ""];
  if (thesis.notes) lines.push("## Notes", "", ...thesis.notes.split(/\n+/).map(line => md(line) + "\n"));
  if (thesis.assumptions?.length) lines.push("## Assumptions and evidence", "", ...matrixRows(thesis).flatMap((row, i) => ["| " + row.map(md).join(" | ") + " |", ...(i ? [] : ["|" + " --- |".repeat(row.length)])]), "");
  if (thesis.unresolved) lines.push("## Unresolved questions", "", ...thesis.unresolved.split(/\n+/).map(line => "- " + md(line)), "");
  const sources = [];
  const cite = item => { const key = item.provider + "\n" + item.url; if (!sources.includes(key)) sources.push(key); return sources.indexOf(key) + 1; };
  for (const [stance, title] of [["supports", "Supporting evidence"], ["contradicts", "Contradicting evidence"], ["inconclusive", "Inconclusive evidence"]]) {
    const items = thesis.evidence.filter(item => item.stance === stance);
    lines.push(`## ${title}`, "");
    if (!items.length) lines.push(stance === "contradicts" ? "None recorded. Look for some before relying on this thesis." : "None recorded.", "");
    for (const item of items) {
      lines.push(`- **${md(item.observation)}** [${cite(item)}]`, `  - ${md(item.relationship)} for ${md(item.driver.toLowerCase())}. Period ended ${md(item.period)}. Retrieved ${md(item.retrieved)}.`,
        `  - Cannot show: ${md(item.cannot)}`);
      if (item.note) lines.push(`  - Analyst note: ${md(item.note)}`);
    }
    lines.push("");
  }
  lines.push("## Sources", "", ...sources.map((key, i) => { const [provider, url] = key.split("\n"); return `${i + 1}. ${md(provider)}. <${url}>`; }), "");
  return lines.join("\n");
}
