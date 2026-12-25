/**
 * lib/email-document.ts
 * ---------------------------------------------------------------------------
 * The page around every email. The dark background sits on an inner block as
 * well as on `body`: some mail apps drop what is set on `body`, which left
 * near-white text on their own white page.
 */

export function emailDocument(
  maxWidth: number,
  content: string,
  textStyle = '',
  background = '#0f172a',
): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:${background}">
<div style="background:${background};color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,sans-serif">
<div style="max-width:${maxWidth}px;margin:0 auto;padding:32px 24px;overflow-wrap:break-word;${textStyle}">
${content}
</div></div></body></html>`;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * A short email with one button, in the colors of the site. `smallPrint` is
 * HTML: escape what goes in it. The name is text beside the logo, because many
 * mail apps hide pictures until the reader allows them.
 */
export function brandedEmail(email: {
  appUrl: string;
  heading: string;
  body: string;
  cta: string;
  link: string;
  smallPrint: string;
}): string {
  const { appUrl, heading, body, cta, link, smallPrint } = email;
  return emailDocument(
    480,
    `<p style="margin:0 0 20px;font-size:20px;font-weight:700;color:#f1f5f9;text-align:center"><img src="${escapeHtml(appUrl)}/icons/icon-192.png" width="36" height="36" alt="" style="vertical-align:middle;margin-right:10px;border-radius:8px">Wiki<span style="color:#38bdf8">Decks</span></p>
<div style="background:#343b42;border:1px solid #4b545d;border-radius:16px;padding:28px 24px">
<h1 style="font-size:20px;line-height:1.3;margin:0 0 12px;color:#f1f5f9">${escapeHtml(heading)}</h1>
<p style="font-size:15px;line-height:1.6;margin:0 0 24px;color:#d5dde5">${escapeHtml(body)}</p>
<p style="margin:0"><a href="${escapeHtml(link)}" style="display:block;background:#0276b6;color:#fff;text-align:center;text-decoration:none;padding:13px 18px;border-radius:10px;font-weight:600;font-size:15px">${escapeHtml(cta)}</a></p>
</div>
<div style="padding:20px 4px 0;font-size:12px;line-height:1.6;color:#a9b4c0">${smallPrint}</div>`,
    '',
    '#23292f',
  );
}
