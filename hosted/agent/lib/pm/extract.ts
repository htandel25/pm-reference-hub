/** Get readable text out of an attached file so Claude can summarise it. Ported from app/src/server/extract.ts. */
export type ExtractResult =
  | { kind: "text"; text: string; truncated: boolean }
  | { kind: "use-read-file"; reason: string }
  | { kind: "unsupported"; reason: string };

const MAX_CHARS = 60_000;

function clip(text: string): { text: string; truncated: boolean } {
  const t = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return t.length > MAX_CHARS ? { text: t.slice(0, MAX_CHARS), truncated: true } : { text: t, truncated: false };
}

export function stripHtml(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function extOf(name: string): string {
  const m = /\.[^./\\]+$/.exec(name.toLowerCase());
  return m ? m[0] : "";
}

export async function extractText(name: string, bytes: Uint8Array): Promise<ExtractResult> {
  const ext = extOf(name);
  const buf = Buffer.from(bytes);
  try {
    if ([".pdf", ".png", ".jpg", ".jpeg", ".gif", ".webp"].includes(ext)) {
      return { kind: "use-read-file", reason: "Claude reads PDFs and images directly: use read_file on the attachment path." };
    }
    if ([".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".yaml", ".yml", ".log", ".ics", ".vtt", ".srt"].includes(ext)) {
      return { kind: "text", ...clip(buf.toString("utf8")) };
    }
    if ([".html", ".htm"].includes(ext)) return { kind: "text", ...clip(stripHtml(buf.toString("utf8"))) };
    if (ext === ".docx") {
      const mammoth = await import("mammoth");
      const r = await mammoth.extractRawText({ buffer: buf });
      return { kind: "text", ...clip(r.value) };
    }
    if (ext === ".xlsx") {
      const { default: ExcelJS } = await import("exceljs");
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as never);
      const parts: string[] = [];
      wb.eachSheet((sheet) => {
        parts.push(`## Sheet: ${sheet.name}`);
        sheet.eachRow({ includeEmpty: false }, (row) => {
          const values = (row.values as unknown[]).slice(1).map((v) => {
            if (v == null) return "";
            if (v instanceof Date) return v.toISOString().slice(0, 10);
            if (typeof v === "object") {
              const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
              if (o.richText) return o.richText.map((r) => r.text).join("");
              if (o.text) return o.text;
              if (o.result !== undefined) return String(o.result);
              return "";
            }
            return String(v);
          });
          parts.push(values.join(" | "));
        });
      });
      return { kind: "text", ...clip(parts.join("\n")) };
    }
    if (ext === ".eml") {
      const { simpleParser } = await import("mailparser");
      const mail = await simpleParser(buf);
      const addr = (a: unknown) => {
        if (!a) return "";
        const list = Array.isArray(a) ? a : [a];
        return list.map((x: { text?: string }) => x.text ?? "").join(", ");
      };
      const header = [
        `From: ${addr(mail.from)}`,
        `To: ${addr(mail.to)}`,
        mail.cc ? `Cc: ${addr(mail.cc)}` : "",
        `Date: ${mail.date ? mail.date.toISOString() : ""}`,
        `Subject: ${mail.subject ?? ""}`,
        mail.attachments?.length ? `Attachments: ${mail.attachments.map((a) => a.filename).join(", ")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      const body = mail.text || (mail.html ? stripHtml(mail.html) : "");
      return { kind: "text", ...clip(`${header}\n\n${body}`) };
    }
    if (ext === ".msg") {
      return { kind: "unsupported", reason: "Outlook .msg files can be kept but not read. Ask the PM to also paste the email text, or save it as .eml." };
    }
    if ([".pptx", ".doc", ".xls", ".ppt", ".zip", ".mp4", ".mov", ".mp3"].includes(ext)) {
      return { kind: "unsupported", reason: `PM Hub can keep ${ext} files but can't read inside them.` };
    }
    if (!buf.subarray(0, 4096).includes(0)) return { kind: "text", ...clip(buf.toString("utf8")) };
    return { kind: "unsupported", reason: "PM Hub can keep this file but can't read inside it." };
  } catch (err) {
    return { kind: "unsupported", reason: `Couldn't read the file: ${(err as Error).message}` };
  }
}
