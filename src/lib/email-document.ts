/**
 * lib/email-document.ts
 * ---------------------------------------------------------------------------
 * The page around every email. The dark background sits on an inner block as
 * well as on `body`: some mail apps drop what is set on `body`, which left
 * near-white text on their own white page.
 */

export function emailDocument(maxWidth: number, content: string, textStyle = ''): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#0f172a">
<div style="background:#0f172a;color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,sans-serif">
<div style="max-width:${maxWidth}px;margin:0 auto;padding:32px 24px;overflow-wrap:break-word;${textStyle}">
${content}
</div></div></body></html>`;
}
