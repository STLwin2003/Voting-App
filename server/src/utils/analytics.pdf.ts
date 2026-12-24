import type { AnalyticsReport } from "./analytics.types.js";

const PAGE_WIDTH = 595.28; // A4 width in pt
const PAGE_HEIGHT = 841.89; // A4 height in pt
const MARGIN = 40;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const FOOTER_Y = 28;

const TYPE_LABELS: Record<string, string> = {
  ROUND_1: "Round 1",
  ROUND_2: "Round 2",
  TIE_BREAK: "Tie-break",
  ROUND_2_RUNOFF: "Round 2 Runoff",
};

export class PdfUnicodeUnsupportedError extends Error {
  readonly unsupportedChars: string[];
  constructor(unsupportedChars: string[]) {
    const sample = unsupportedChars.slice(0, 8).join(", ");
    super(
      `PDF export currently uses standard WinAnsi Helvetica fonts and cannot render non-Latin-1 characters (${sample}) without an embedded Unicode font and text shaper (e.g., Myanmar Unicode). Use UTF-8 CSV export for full Unicode fidelity.`,
    );
    this.name = "PdfUnicodeUnsupportedError";
    this.unsupportedChars = unsupportedChars;
  }
}

function normalizeTypography(value: string): string {
  return value
    .replaceAll("\u2014", "-")
    .replaceAll("\u2013", "-")
    .replaceAll("\u2018", "'")
    .replaceAll("\u2019", "'")
    .replaceAll("\u201c", '"')
    .replaceAll("\u201d", '"')
    .replaceAll("\u00b7", " | ")
    .replaceAll("\u2026", "...");
}

/**
 * Returns unique characters that cannot be represented in PDF standard WinAnsiEncoding.
 * Never silently replaces unsupported glyphs with question marks.
 */
export function findUnsupportedPdfChars(value: string): string[] {
  const normalized = normalizeTypography(value);
  const bad = new Set<string>();
  for (const ch of normalized) {
    const code = ch.codePointAt(0) ?? 0;
    const isAsciiPrintable = code >= 0x20 && code <= 0x7e;
    const isLatin1Supplement = code >= 0xa0 && code <= 0xff;
    if (!isAsciiPrintable && !isLatin1Supplement) {
      bad.add(ch);
    }
  }
  return [...bad];
}

/**
 * Verifies every dynamic text field in the report can be encoded in WinAnsi
 * before generating the PDF, preventing silent '?' glyph substitution.
 */
export function assertPdfEncodable(report: AnalyticsReport): void {
  const fields: string[] = [];
  if (report.selectedSession) {
    fields.push(report.selectedSession.eventName, report.selectedSession.name, report.selectedSession.type, report.selectedSession.status);
  }
  for (const row of report.candidates) {
    fields.push(row.bibNumber, row.name, row.majorName, row.resultState, row.eventName, row.sessionName);
  }
  for (const major of report.majorBreakdown) {
    fields.push(major.majorName);
  }
  for (const note of report.limitations) {
    fields.push(note);
  }
  const unsupported = new Set<string>();
  for (const field of fields) {
    for (const ch of findUnsupportedPdfChars(field)) unsupported.add(ch);
  }
  if (unsupported.size > 0) {
    throw new PdfUnicodeUnsupportedError([...unsupported]);
  }
}

/**
 * Sanitizes WinAnsi-safe text and escapes PDF literal string delimiters.
 * Throws PdfUnicodeUnsupportedError if unsupported characters are encountered.
 */
export function sanitizePdfText(value: string): string {
  const normalized = normalizeTypography(value);
  const unsupported = findUnsupportedPdfChars(normalized);
  if (unsupported.length > 0) {
    throw new PdfUnicodeUnsupportedError(unsupported);
  }
  return normalized
    .replaceAll("\\", "\\\\")
    .replaceAll("(", "\\(")
    .replaceAll(")", "\\)");
}

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 3) return text.slice(0, maxChars);
  return `${text.slice(0, maxChars - 3)}...`;
}

function wrapText(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word.length > maxChars ? word.slice(0, maxChars) : word;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

function rgb(hex: string): string {
  const clean = hex.replace("#", "");
  const r = (parseInt(clean.slice(0, 2), 16) / 255).toFixed(3);
  const g = (parseInt(clean.slice(2, 4), 16) / 255).toFixed(3);
  const b = (parseInt(clean.slice(4, 6), 16) / 255).toFixed(3);
  return `${r} ${g} ${b}`;
}

class PdfPageBuilder {
  private ops: string[] = [];

  rectFill(x: number, y: number, w: number, h: number, hex: string) {
    this.ops.push(`q ${rgb(hex)} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f Q`);
  }

  line(x1: number, y1: number, x2: number, y2: number, hex: string, width = 0.6) {
    this.ops.push(`q ${rgb(hex)} RG ${width.toFixed(2)} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`);
  }

  text(x: number, y: number, value: string, size: number, font: "F1" | "F2" = "F1", hex = "#182235") {
    this.ops.push(`q ${rgb(hex)} rg BT /${font} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${sanitizePdfText(value)}) Tj ET Q`);
  }

  build(): string {
    return this.ops.join("\n");
  }
}

function assemblePdf(pageStreams: string[]): Buffer {
  const objects: string[] = [];
  const addObject = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObject(""); // placeholder 1
  const pagesId = addObject(""); // placeholder 2
  const fontRegularId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const fontBoldId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");

  const pageIds: number[] = [];
  for (const stream of pageStreams) {
    const contentId = addObject(
      `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`,
    );
    const pageId = addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_WIDTH.toFixed(2)} ${PAGE_HEIGHT.toFixed(2)}] ` +
        `/Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let pdf = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, "latin1");
}

function drawCandidateTableHeader(page: PdfPageBuilder, y: number): number {
  const rowH = 20;
  page.rectFill(MARGIN, y - rowH + 4, CONTENT_WIDTH, rowH, "#121c2d");
  const ty = y - 10;
  page.text(MARGIN + 6, ty, "Rank", 8, "F2", "#f5f3ef");
  page.text(MARGIN + 42, ty, "Bib", 8, "F2", "#f5f3ef");
  page.text(MARGIN + 92, ty, "Candidate", 8, "F2", "#f5f3ef");
  page.text(MARGIN + 225, ty, "Major", 8, "F2", "#f5f3ef");
  page.text(MARGIN + 318, ty, "Cat.", 8, "F2", "#f5f3ef");
  page.text(MARGIN + 362, ty, "Votes", 8, "F2", "#f5f3ef");
  page.text(MARGIN + 412, ty, "Share", 8, "F2", "#f5f3ef");
  page.text(MARGIN + 455, ty, "Status", 8, "F2", "#f5f3ef");
  return y - rowH - 2;
}

function drawHeaderBanner(page: PdfPageBuilder, report: AnalyticsReport, isContinuation: boolean): number {
  page.rectFill(0, PAGE_HEIGHT - 76, PAGE_WIDTH, 76, "#121c2d");
  page.rectFill(0, PAGE_HEIGHT - 80, PAGE_WIDTH, 4, "#cfb174");
  page.text(MARGIN, PAGE_HEIGHT - 34, "CAMPUS CROWN - UNIVERSITY VOTING SYSTEM", 15, "F2", "#ffffff");
  page.text(
    MARGIN,
    PAGE_HEIGHT - 54,
    isContinuation ? "Election Results Report (Continued)" : "Official Election Analytics & Results Report",
    10,
    "F1",
    "#e8d5ab",
  );
  const badgeText = report.resultSummaryLabel;
  const badgeColor = report.isFinalized ? "#246349" : report.resultSummaryLabel === "EMPTY" ? "#616978" : "#9c6c18";
  page.rectFill(PAGE_WIDTH - MARGIN - 96, PAGE_HEIGHT - 56, 96, 22, badgeColor);
  page.text(PAGE_WIDTH - MARGIN - 86, PAGE_HEIGHT - 49, truncate(badgeText, 12), 8.5, "F2", "#ffffff");
  return PAGE_HEIGHT - 102;
}

function drawFooter(page: PdfPageBuilder, pageNumber: number, totalPages: number, generatedAt: string) {
  page.line(MARGIN, FOOTER_Y + 14, PAGE_WIDTH - MARGIN, FOOTER_Y + 14, "#d8dce2", 0.6);
  page.text(MARGIN, FOOTER_Y, `Generated ${generatedAt} | Server-authoritative report | No voter identities included`, 7.5, "F1", "#626c7b");
  page.text(PAGE_WIDTH - MARGIN - 54, FOOTER_Y, `Page ${pageNumber} of ${totalPages}`, 7.5, "F2", "#182235");
}

export function generateAnalyticsPdf(report: AnalyticsReport): {
  filename: string;
  buffer: Buffer;
} {
  assertPdfEncodable(report);
  const pages: PdfPageBuilder[] = [];
  let page = new PdfPageBuilder();
  pages.push(page);
  let y = drawHeaderBanner(page, report, false);

  const ensureSpace = (needed: number, repeatCandidateHeader = false) => {
    if (y - needed < FOOTER_Y + 28) {
      page = new PdfPageBuilder();
      pages.push(page);
      y = drawHeaderBanner(page, report, true);
      if (repeatCandidateHeader) {
        y = drawCandidateTableHeader(page, y);
      }
    }
  };

  // Report status notice banner
  const bannerBg = report.isFinalized ? "#e4f3e9" : "#fbf3e0";
  const bannerInk = report.isFinalized ? "#1d4d39" : "#694d19";
  const bannerText = report.isFinalized
    ? "FINALIZED: All displayed result scopes have confirmed winners."
    : report.resultSummaryLabel === "EMPTY"
      ? "NO RESULTS: No candidate rows match the selected filters."
      : `${report.resultSummaryLabel}: Unconfirmed, pending, or tied scopes are NOT officially finalized.`;
  page.rectFill(MARGIN, y - 22, CONTENT_WIDTH, 22, bannerBg);
  page.text(MARGIN + 8, y - 14, truncate(bannerText, 95), 8.5, "F2", bannerInk);
  y -= 34;

  // Event & session metadata
  const session = report.selectedSession;
  page.text(MARGIN, y, "Event:", 9, "F2", "#626c7b");
  page.text(MARGIN + 68, y, truncate(session?.eventName ?? "All events", 65), 9, "F1");
  y -= 14;
  page.text(MARGIN, y, "Session:", 9, "F2", "#626c7b");
  page.text(
    MARGIN + 68,
    y,
    session ? truncate(`${session.name} (${TYPE_LABELS[session.type] ?? session.type} | ${session.status})`, 70) : "None selected",
    9,
    "F1",
  );
  y -= 14;
  page.text(MARGIN, y, "Filters:", 9, "F2", "#626c7b");
  const filterParts: string[] = [];
  if (report.filters.category) filterParts.push(`Category=${report.filters.category}`);
  if (report.filters.type) filterParts.push(`Type=${report.filters.type}`);
  if (report.filters.resultState) filterParts.push(`State=${report.filters.resultState}`);
  if (report.filters.majorId) filterParts.push(`MajorId=${report.filters.majorId.slice(0, 8)}...`);
  page.text(MARGIN + 68, y, filterParts.length ? truncate(filterParts.join(", "), 72) : "All eligible records", 9, "F1");
  y -= 20;

  // KPI strip
  const kpis: Array<[string, string]> = [
    ["Registered", report.overview.registeredStudents.toLocaleString()],
    ["Ballots Cast", session ? report.overview.ballotsCast.toLocaleString() : "-"],
    ["Participants", session ? report.overview.distinctParticipants.toLocaleString() : "-"],
    ["Confirmed", report.overview.confirmedWinners.toLocaleString()],
    ["Ties", report.overview.unresolvedTies.toLocaleString()],
    ["Turnout", "Unavailable"],
  ];
  const cardW = (CONTENT_WIDTH - 25) / kpis.length;
  for (let i = 0; i < kpis.length; i += 1) {
    const cx = MARGIN + i * (cardW + 5);
    page.rectFill(cx, y - 36, cardW, 36, "#f5f3ef");
    page.line(cx, y - 36, cx + cardW, y - 36, "#cfb174", 1.2);
    page.text(cx + 6, y - 13, kpis[i]![0], 7.5, "F1", "#626c7b");
    page.text(cx + 6, y - 28, kpis[i]![1], 10.5, "F2", "#121c2d");
  }
  y -= 52;

  // Candidate rankings table
  page.text(MARGIN, y, "Candidate Rankings", 11, "F2", "#121c2d");
  y -= 10;
  y = drawCandidateTableHeader(page, y);

  if (report.candidates.length === 0) {
    page.rectFill(MARGIN, y - 24, CONTENT_WIDTH, 24, "#faf9f6");
    page.text(MARGIN + 10, y - 15, "No candidates match the selected reporting scope.", 9, "F1", "#626c7b");
    y -= 34;
  } else {
    for (let i = 0; i < report.candidates.length; i += 1) {
      const row = report.candidates[i]!;
      const rowH = 18;
      ensureSpace(rowH + 6, true);
      if (row.confirmedWinner) {
        page.rectFill(MARGIN, y - rowH + 4, CONTENT_WIDTH, rowH, "#edf7f0");
      } else if (row.isTied) {
        page.rectFill(MARGIN, y - rowH + 4, CONTENT_WIDTH, rowH, "#fdf7e8");
      } else if (i % 2 === 1) {
        page.rectFill(MARGIN, y - rowH + 4, CONTENT_WIDTH, rowH, "#faf9f6");
      }
      const ty = y - 9;
      page.text(MARGIN + 6, ty, row.rank !== null ? `#${row.rank}` : "-", 8, "F2");
      page.text(MARGIN + 42, ty, truncate(row.bibNumber, 9), 8, "F1");
      page.text(MARGIN + 92, ty, truncate(row.name, 26), 8, row.confirmedWinner ? "F2" : "F1");
      page.text(MARGIN + 225, ty, truncate(row.majorName, 18), 8, "F1");
      page.text(MARGIN + 318, ty, row.category === "KING" ? "King" : "Queen", 8, "F1");
      page.text(MARGIN + 362, ty, row.votes.toLocaleString(), 8, "F2");
      page.text(MARGIN + 412, ty, row.voteShare !== null ? `${(row.voteShare * 100).toFixed(1)}%` : "-", 8, "F1");
      const statusText = row.confirmedWinner ? "WINNER" : row.isTied ? "TIED" : truncate(row.resultState, 11);
      page.text(MARGIN + 455, ty, statusText, 7.5, "F2", row.confirmedWinner ? "#246349" : row.isTied ? "#7a5514" : "#626c7b");
      page.line(MARGIN, y - rowH + 4, PAGE_WIDTH - MARGIN, y - rowH + 4, "#e6e8ec", 0.4);
      y -= rowH;
    }
    y -= 16;
  }

  // Major breakdown table
  if (report.majorBreakdown.length > 0) {
    ensureSpace(58);
    page.text(MARGIN, y, "Votes by Major", 11, "F2", "#121c2d");
    y -= 10;
    const headerH = 18;
    page.rectFill(MARGIN, y - headerH + 4, CONTENT_WIDTH, headerH, "#263650");
    page.text(MARGIN + 6, y - 9, "Major", 8, "F2", "#ffffff");
    page.text(MARGIN + 260, y - 9, "Votes", 8, "F2", "#ffffff");
    page.text(MARGIN + 335, y - 9, "Candidates", 8, "F2", "#ffffff");
    page.text(MARGIN + 420, y - 9, "Confirmed Winners", 8, "F2", "#ffffff");
    y -= headerH + 2;
    for (let i = 0; i < report.majorBreakdown.length; i += 1) {
      const m = report.majorBreakdown[i]!;
      const rowH = 16;
      ensureSpace(rowH + 4);
      if (i % 2 === 1) page.rectFill(MARGIN, y - rowH + 4, CONTENT_WIDTH, rowH, "#faf9f6");
      page.text(MARGIN + 6, y - 8, truncate(m.majorName, 45), 8, "F1");
      page.text(MARGIN + 260, y - 8, m.votes.toLocaleString(), 8, "F2");
      page.text(MARGIN + 335, y - 8, String(m.candidateCount), 8, "F1");
      page.text(MARGIN + 420, y - 8, String(m.confirmedWinners), 8, "F1");
      y -= rowH;
    }
    y -= 14;
  }

  // Notes & limitations
  if (report.limitations.length > 0) {
    const wrappedNotes = report.limitations.map((note) => wrapText(`- ${note}`, 108));
    const totalLines = wrappedNotes.reduce((sum, lines) => sum + lines.length, 0);
    ensureSpace(24 + totalLines * 11);
    page.text(MARGIN, y, "Data Integrity & Limitations", 9.5, "F2", "#694d19");
    y -= 12;
    for (const lines of wrappedNotes) {
      for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
        ensureSpace(12);
        page.text(lineIndex === 0 ? MARGIN + 8 : MARGIN + 14, y, lines[lineIndex]!, 7.5, "F1", "#626c7b");
        y -= 10.5;
      }
    }
  }

  const totalPages = pages.length;
  for (let i = 0; i < totalPages; i += 1) {
    drawFooter(pages[i]!, i + 1, totalPages, report.generatedAt);
  }

  const dateStamp = report.generatedAt.slice(0, 10);
  return {
    filename: `campus-crown-results-${dateStamp}.pdf`,
    buffer: assemblePdf(pages.map((p) => p.build())),
  };
}
