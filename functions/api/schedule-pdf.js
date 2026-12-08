// A small PDF writer for the schedule the parish secretary receives by email.
// Workers have no browser to print with, so this lays out plain text pages
// (US Letter, the built-in Helvetica fonts) and writes the PDF file by hand.

const W = 612, H = 792, M = 54;           // page size and margin, in points
const WIN = { "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "…": 0x85, "€": 0x80 };

// Text in WinAnsi (what Helvetica uses here), escaped for a PDF string.
function pdfText(s) {
  let out = "";
  for (const ch of String(s ?? "").normalize("NFC")) {
    let c = WIN[ch] ?? ch.codePointAt(0);
    if (c > 0xff || (c >= 0x7f && c < 0xa0 && !Object.values(WIN).includes(c))) c = 0x3f; // "?"
    if (c === 0x28 || c === 0x29 || c === 0x5c) out += "\\" + String.fromCharCode(c);
    else if (c < 0x20 || c > 0x7e) out += "\\" + c.toString(8).padStart(3, "0");
    else out += String.fromCharCode(c);
  }
  return out;
}

// Rough Helvetica widths (in thousandths of the font size), enough to wrap lines sensibly.
function width(s, size, bold) {
  let w = 0;
  for (const ch of String(s)) {
    if ("il.,;:'|!".includes(ch)) w += 250;
    else if ("ftjrI ()[]-".includes(ch)) w += 320;
    else if ("mwMW@".includes(ch)) w += 850;
    else if (ch >= "A" && ch <= "Z") w += 680;
    else w += 540;
  }
  return (w * size * (bold ? 1.06 : 1)) / 1000;
}

function wrap(text, size, bold, max) {
  const words = String(text).split(/\s+/).filter(Boolean), lines = [];
  let line = "";
  for (const w of words) {
    const t = line ? line + " " + w : w;
    if (line && width(t, size, bold) > max) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

// blocks: [{ text, size, bold, indent, gap, rule, keep }] laid out top to bottom.
// `keep` is how many points must fit on the page before the block starts (keeps a heading with what follows).
export function makePdf({ title, subtitle, footer, blocks }) {
  const pages = [];
  let ops = [], y = H - M;
  const newPage = () => { if (ops.length) pages.push(ops); ops = []; y = H - M; };
  const put = (t, x, size, bold, grey) => ops.push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${grey ? "0.4 g" : "0 g"} ${x.toFixed(1)} ${y.toFixed(1)} Td (${pdfText(t)}) Tj ET`);

  y -= 20; put(title, M, 20, true); y -= 18;
  if (subtitle) { put(subtitle, M, 11, false, true); y -= 10; }
  ops.push(`0.6 G 0.8 w ${M} ${y.toFixed(1)} m ${W - M} ${y.toFixed(1)} l S`); y -= 14;

  for (const b of blocks) {
    const size = b.size || 10, lead = size * 1.3, indent = b.indent || 0;
    const lines = wrap(b.text, size, b.bold, W - 2 * M - indent);
    const need = (b.gap || 0) + lines.length * lead + (b.keep || 0);
    if (y - need < M + 20) newPage();
    else y -= b.gap || 0;
    if (b.rule) { ops.push(`0.85 G 0.5 w ${M} ${(y + 4).toFixed(1)} m ${W - M} ${(y + 4).toFixed(1)} l S`); y -= 8; }
    for (const l of lines) { y -= size; put(l, M + indent, size, b.bold, b.grey); y -= lead - size; }
  }
  newPage();

  // Page numbers and the footer.
  pages.forEach((p, i) => {
    const t = `${footer ? footer + "   ·   " : ""}Page ${i + 1} of ${pages.length}`;
    p.push(`BT /F1 8 Tf 0.4 g ${M} ${M - 22} Td (${pdfText(t)}) Tj ET`);
  });

  // Objects: 1 catalog, 2 pages, 3 Helvetica, 4 Helvetica-Bold, then a page and its content for each page.
  const objs = [];
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ");
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  pages.forEach((p, i) => {
    const stream = p.join("\n");
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Every character is a single byte (0-255), so this is the file itself.
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

export function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
