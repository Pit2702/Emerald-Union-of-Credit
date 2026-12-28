export type Rgb = [number, number, number];

function hex(value: string): Rgb {
  const clean = value.replace("#", "");
  return [parseInt(clean.slice(0, 2), 16) / 255, parseInt(clean.slice(2, 4), 16) / 255, parseInt(clean.slice(4, 6), 16) / 255];
}

export const COLORS = {
  green: hex("#0b4a30"),
  green2: hex("#0f6742"),
  green3: hex("#178052"),
  greenDark: hex("#073824"),
  mint: hex("#e4f0e8"),
  mintLight: hex("#f2f8f4"),
  zebra: hex("#f5f9f7"),
  gold: hex("#c9a54e"),
  gold2: hex("#f0dc9e"),
  goldLight: hex("#fbf3dc"),
  cream: hex("#fff9e3"),
  ink: hex("#16211b"),
  muted: hex("#54645a"),
  line: hex("#b6c9bc"),
  line2: hex("#d7e2da"),
  white: hex("#ffffff"),
  danger: hex("#a32626"),
  ok: hex("#0c6b3f"),
  blue: hex("#1d5598"),
} as const;

function ascii(value: string): string {
  return String(value ?? "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2022\u00b7]/g, "-")
    .replace(/\u20ac/g, "EUR ")
    .replace(/\u00a3/g, "GBP ")
    .replace(/[^\x20-\x7e\xa0-\xff]/g, "?");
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

function rgb(color: Rgb): string {
  return `${color[0].toFixed(3)} ${color[1].toFixed(3)} ${color[2].toFixed(3)}`;
}

export interface PdfTextOptions {
  size?: number;
  bold?: boolean;
  align?: "left" | "right";
  color?: Rgb;
}

export interface PdfRectOptions {
  fill?: Rgb;
  stroke?: Rgb;
  lineWidth?: number;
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

  static widthOf(value: string, size: number, bold = false): number {
    return ascii(value).length * size * (bold ? 0.54 : 0.5);
  }

  rect(x: number, y: number, w: number, h: number, opts: PdfRectOptions = {}): this {
    const py = (this.height - y - h).toFixed(2);
    if (opts.fill) this.ops.push(`${rgb(opts.fill)} rg ${x.toFixed(2)} ${py} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
    if (opts.stroke) this.ops.push(`${rgb(opts.stroke)} RG ${(opts.lineWidth ?? 0.6).toFixed(2)} w ${x.toFixed(2)} ${py} ${w.toFixed(2)} ${h.toFixed(2)} re S`);
    return this;
  }

  text(x: number, y: number, value: string, opts: PdfTextOptions = {}): this {
    const size = opts.size ?? 10;
    const clean = ascii(value);
    const width = PdfDoc.widthOf(value, size, Boolean(opts.bold));
    const px = opts.align === "right" ? x - width : x;
    const color = opts.color ?? COLORS.ink;
    this.ops.push(`BT /${opts.bold ? "F2" : "F1"} ${size} Tf ${rgb(color)} rg ${px.toFixed(2)} ${(this.height - y).toFixed(2)} Td (${escapeText(clean)}) Tj ET`);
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

  line(x1: number, y1: number, x2: number, y2: number, color: Rgb | number = COLORS.line, lineWidth = 0.6): this {
    const strokeColor = typeof color === "number" ? ([color, color, color] as Rgb) : color;
    this.ops.push(`${rgb(strokeColor)} RG ${lineWidth.toFixed(2)} w ${x1.toFixed(2)} ${(this.height - y1).toFixed(2)} m ${x2.toFixed(2)} ${(this.height - y2).toFixed(2)} l S`);
    return this;
  }

  brandMark(x: number, y: number, size: number): this {
    this.rect(x, y, size, size, { fill: COLORS.gold });
    this.rect(x + size * 0.12, y + size * 0.12, size * 0.76, size * 0.76, { fill: COLORS.green });
    this.rect(x + size * 0.34, y + size * 0.34, size * 0.32, size * 0.32, { fill: COLORS.gold2 });
    return this;
  }

  brandHeader(subtitle: string, rightMain = "", rightSmall = "Online banking, kept outside the game"): this {
    const w = this.width;
    this.rect(0, 0, w, 108, { fill: COLORS.green });
    this.rect(0, 0, w, 6, { fill: COLORS.gold });
    this.rect(0, 108, w, 3, { fill: COLORS.gold });
    this.brandMark(44, 30, 38);
    this.text(94, 48, "Emerald Union of Credit", { size: 19, bold: true, color: COLORS.white });
    this.text(94, 68, subtitle, { size: 10.5, color: COLORS.gold2 });
    if (rightMain) this.right(w - 44, 50, rightMain, { size: 12, bold: true, color: COLORS.white });
    if (rightSmall) this.right(w - 44, 68, rightSmall, { size: 8, color: COLORS.mint });
    return this;
  }

  brandFooter(left: string): this {
    const w = this.width;
    this.rect(0, this.height - 30, w, 30, { fill: COLORS.greenDark });
    this.rect(0, this.height - 30, w, 2, { fill: COLORS.gold });
    this.text(44, this.height - 11, left, { size: 8, color: COLORS.mint });
    this.right(w - 44, this.height - 11, `Page ${this.page}`, { size: 8, bold: true, color: COLORS.gold2 });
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
