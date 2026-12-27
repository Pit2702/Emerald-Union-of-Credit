function ascii(value: string): string {
  return String(value ?? "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[^\x20-\x7e]/g, "?");
}

function escapeText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrapText(text: string, maxChars: number): string[] {
  const words = ascii(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (!line) line = word;
    else if ((line + " " + word).length <= maxChars) line += " " + word;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

export interface PdfTextOptions {
  size?: number;
  bold?: boolean;
  align?: "left" | "right";
}

export class PdfDoc {
  readonly width = 595.28;
  readonly height = 841.89;
  private pages: string[] = [];
  private ops: string[] = [];
  private pageNumber = 0;

  constructor(public readonly title: string) {}

  addPage(): this {
    if (this.pageNumber > 0) this.pages.push(this.ops.join("\n"));
    this.ops = [];
    this.pageNumber++;
    return this;
  }

  get page(): number {
    return this.pageNumber;
  }

  text(x: number, y: number, value: string, opts: PdfTextOptions = {}): this {
    const size = opts.size ?? 10;
    const clean = ascii(value);
    const width = clean.length * size * (opts.bold ? 0.54 : 0.5);
    const px = opts.align === "right" ? x - width : x;
    this.ops.push(`BT /${opts.bold ? "F2" : "F1"} ${size} Tf 0 0 0 rg ${px.toFixed(2)} ${(this.height - y).toFixed(2)} Td (${escapeText(clean)}) Tj ET`);
    return this;
  }

  right(x: number, y: number, value: string, opts: PdfTextOptions = {}): this {
    return this.text(x, y, value, { ...opts, align: "right" });
  }

  paragraph(x: number, y: number, value: string, maxChars: number, opts: PdfTextOptions = {}): number {
    const size = opts.size ?? 10;
    const lines = wrapText(value, maxChars);
    let cy = y;
    for (const line of lines) {
      this.text(x, cy, line, opts);
      cy += size + 4;
    }
    return cy;
  }

  line(x1: number, y1: number, x2: number, y2: number, gray = 0.7): this {
    this.ops.push(`${gray.toFixed(2)} G 0.6 w ${x1.toFixed(2)} ${(this.height - y1).toFixed(2)} m ${x2.toFixed(2)} ${(this.height - y2).toFixed(2)} l S 0 G`);
    return this;
  }

  finish(): Buffer {
    if (this.pageNumber === 0) this.addPage();
    if (this.ops.length > 0 || this.pages.length < this.pageNumber) {
      this.pages.push(this.ops.join("\n"));
      this.ops = [];
    }
    const pageCount = this.pages.length;
    const objects: string[] = [];
    const kids = this.pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ");
    objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
    objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`;
    objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
    objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
    for (let i = 0; i < pageCount; i++) {
      const pageObj = 5 + i * 2;
      const contentObj = pageObj + 1;
      const content = this.pages[i];
      objects[pageObj] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.width} ${this.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObj} 0 R >>`;
      objects[contentObj] = `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`;
    }
    const parts: string[] = ["%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n"];
    const offsets: number[] = [];
    let position = Buffer.byteLength(parts[0], "latin1");
    for (let i = 1; i < objects.length; i++) {
      offsets[i] = position;
      const chunk = `${i} 0 obj\n${objects[i]}\nendobj\n`;
      parts.push(chunk);
      position += Buffer.byteLength(chunk, "latin1");
    }
    const xrefStart = position;
    const total = objects.length;
    let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
    for (let i = 1; i < total; i++) xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    xref += `trailer\n<< /Size ${total} /Root 1 0 R /Info << /Title (${escapeText(ascii(this.title))}) /Producer (Emerald Union of Credit Core) >> >>\nstartxref\n${xrefStart}\n%%EOF\n`;
    parts.push(xref);
    return Buffer.from(parts.join(""), "latin1");
  }
}
