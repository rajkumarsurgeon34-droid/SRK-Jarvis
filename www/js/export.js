// Export results as Word (.docx), PDF (via print) or Markdown — large, dark, printable text.
import { marked } from "../vendor/marked.esm.js";
import { saveFile, savePdf, textToB64, blobToB64 } from "./native.js";

const safeName = (s) => (String(s || "SRK Jarvis").replace(/[^A-Za-z0-9 _.-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "SRK Jarvis");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Markdown -> safe HTML (raw HTML in model output is shown as text, never run)
const renderer = new marked.Renderer();
renderer.html = (t) => esc(typeof t === "string" ? t : t.text || "");
renderer.link = function (tok) {
  const href = tok.href || "", text = this.parser.parseInline(tok.tokens);
  return /^https?:\/\//i.test(href) ? `<a href="${esc(href)}" target="_blank" rel="noopener">${text}</a>` : text;
};
renderer.image = (tok) => esc(tok.text || "");
export function mdToHtml(md) { return marked.parse(String(md || ""), { renderer, gfm: true, breaks: false }); }

export function buildMarkdown(title, run) {
  let md = `# ${title}\n\n`;
  if (run.topic) md += `**Topic:** ${run.topic}\n\n`;
  md += `## Final result\n\n${run.final || ""}\n\n`;
  if (run.steps && run.steps.length > 1) {
    md += `---\n\n## Team work\n\n`;
    for (const s of run.steps) {
      md += `### ${s.title}\n\n${s.text}\n\n`;
      if (s.sources && s.sources.length) md += "Sources:\n" + s.sources.map((x) => `- [${x.title}](${x.url})`).join("\n") + "\n\n";
    }
  }
  md += `\n_Made with SRK Jarvis — ShazVerse Technologies_\n`;
  return md;
}

export async function exportMarkdown(title, md) {
  return saveFile(safeName(title) + ".md", textToB64(md), "text/markdown");
}

export async function exportPdf(title, md) {
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
  body{font-family:Georgia,"Times New Roman",serif;font-size:14pt;line-height:1.55;color:#000;margin:18mm 16mm}
  h1{font-size:24pt}h2{font-size:19pt;margin-top:1.2em}h3{font-size:16pt}h1,h2,h3{font-family:Arial,Helvetica,sans-serif;color:#000}
  table{border-collapse:collapse;width:100%;margin:.6em 0}td,th{border:1px solid #000;padding:5px 7px;font-size:12.5pt}th{background:#e6e6e6}
  pre,code{font-family:Consolas,monospace;font-size:11.5pt;background:#f0f0f0}pre{padding:8px;white-space:pre-wrap}
  a{color:#000}hr{border:0;border-top:1px solid #000}
  </style></head><body>${mdToHtml(md)}</body></html>`;
  return savePdf(safeName(title) + ".pdf", html);
}

// ---------- Word (.docx) using the docx library (global `docx`)
function inlineRuns(tokens, D, style = {}) {
  const out = [];
  for (const t of tokens || []) {
    if (t.type === "strong") out.push(...inlineRuns(t.tokens, D, Object.assign({}, style, { bold: true })));
    else if (t.type === "em") out.push(...inlineRuns(t.tokens, D, Object.assign({}, style, { italics: true })));
    else if (t.type === "codespan") out.push(new D.TextRun(Object.assign({ text: t.text, font: "Consolas" }, style)));
    else if (t.type === "link") out.push(...inlineRuns(t.tokens, D, Object.assign({}, style, { underline: {} })));
    else if (t.type === "br") out.push(new D.TextRun({ text: "", break: 1 }));
    else if (t.tokens) out.push(...inlineRuns(t.tokens, D, style));
    else out.push(new D.TextRun(Object.assign({ text: decode(t.text != null ? t.text : t.raw || "") }, style)));
  }
  return out;
}
function decode(s) { return String(s).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'"); }

function blocks(tokens, D, level = 0) {
  const out = [];
  const H = [D.HeadingLevel.HEADING_1, D.HeadingLevel.HEADING_2, D.HeadingLevel.HEADING_3, D.HeadingLevel.HEADING_4, D.HeadingLevel.HEADING_5, D.HeadingLevel.HEADING_6];
  for (const t of tokens) {
    if (t.type === "heading") out.push(new D.Paragraph({ heading: H[t.depth - 1], children: inlineRuns(t.tokens, D) }));
    else if (t.type === "paragraph" || t.type === "text") out.push(new D.Paragraph({ children: inlineRuns(t.tokens || [{ type: "text", text: t.text }], D), spacing: { after: 120 } }));
    else if (t.type === "list") {
      t.items.forEach((it, i) => {
        const kids = [];
        for (const sub of it.tokens) {
          if (sub.type === "list") continue;
          kids.push(...inlineRuns(sub.tokens || [{ type: "text", text: sub.text || "" }], D));
        }
        const p = t.ordered
          ? new D.Paragraph({ children: [new D.TextRun({ text: `${(t.start || 1) + i}. ` }), ...kids], indent: { left: 360 * (level + 1), hanging: 360 } })
          : new D.Paragraph({ children: kids, bullet: { level: Math.min(level, 8) } });
        out.push(p);
        for (const sub of it.tokens) if (sub.type === "list") out.push(...blocks([sub], D, level + 1));
      });
    } else if (t.type === "code") {
      for (const line of t.text.split("\n")) out.push(new D.Paragraph({ children: [new D.TextRun({ text: line || " ", font: "Consolas", size: 20 })], shading: { fill: "EEEEEE", type: D.ShadingType.CLEAR, color: "auto" } }));
    } else if (t.type === "blockquote") out.push(...blocks(t.tokens, D, level).map((p) => p));
    else if (t.type === "hr") out.push(new D.Paragraph({ border: { bottom: { style: D.BorderStyle.SINGLE, size: 6, color: "000000", space: 1 } } }));
    else if (t.type === "table") {
      const cell = (c, head) => new D.TableCell({ children: [new D.Paragraph({ children: inlineRuns(c.tokens, D, head ? { bold: true } : {}) })], shading: head ? { fill: "E6E6E6", type: D.ShadingType.CLEAR, color: "auto" } : undefined });
      const rows = [new D.TableRow({ tableHeader: true, children: t.header.map((c) => cell(c, true)) }), ...t.rows.map((r) => new D.TableRow({ children: r.map((c) => cell(c, false)) }))];
      out.push(new D.Table({ rows, width: { size: 100, type: D.WidthType.PERCENTAGE } }));
      out.push(new D.Paragraph({ children: [] }));
    }
  }
  return out;
}

export async function exportDocx(title, md) {
  const D = window.docx;
  if (!D) throw new Error("Word export not loaded");
  const doc = new D.Document({
    creator: "SRK Jarvis", title,
    styles: {
      default: { document: { run: { font: "Calibri", size: 28, color: "000000" }, paragraph: { spacing: { line: 300 } } } }, // 14 pt, black
      paragraphStyles: [
        { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 44, bold: true, color: "000000" }, paragraph: { spacing: { before: 240, after: 160 } } },
        { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 36, bold: true, color: "000000" }, paragraph: { spacing: { before: 240, after: 120 } } },
        { id: "Heading3", name: "Heading 3", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 32, bold: true, color: "000000" }, paragraph: { spacing: { before: 200, after: 100 } } },
      ],
    },
    sections: [{ children: blocks(marked.lexer(md), D) }],
  });
  const blob = await D.Packer.toBlob(doc);
  return saveFile(safeName(title) + ".docx", await blobToB64(blob), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
}
