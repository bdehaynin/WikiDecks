/**
 * lib/page-errors.ts
 * ---------------------------------------------------------------------------
 * A script error in a player's browser shows nowhere else: the page tells the
 * server, which writes one line in its log. No account, address or search text
 * goes with it, and nothing is saved in the database.
 */

export const PAGE_ERRORS_URL = '/api/page-errors';

/** A page that fails in a loop says the first few things only. */
const MOST_PER_PAGE = 3;

/**
 * Runs in the page's head, before any other code: a browser that cannot read the site's code at
 * all (the page then stays blank) is heard too. Written for old browsers on purpose.
 */
export const PAGE_ERRORS_SCRIPT = `(function(){var n=0,s={};function t(e,p){try{var m=String(e&&e.message?(e.name||'Error')+': '+e.message:e||'').slice(0,300);var k=(String(e&&e.stack||'').slice(0,1400)+(p?' '+p:''));if(!m||s[m]||n>=${MOST_PER_PAGE}||!window.fetch)return;s[m]=1;n++;fetch('${PAGE_ERRORS_URL}',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:m,stack:k,page:location.pathname}),keepalive:true})['catch'](function(){})}catch(x){}}addEventListener('error',function(e){if(e.message)t(e.error||e.message,(e.filename||'')+':'+e.lineno+':'+e.colno)});addEventListener('unhandledrejection',function(e){t(e.reason)});window.__pageError=t})()`;

declare global {
  interface Window {
    __pageError?: (error: unknown) => void;
  }
}

/** For an error that React caught: the browser does not announce those by itself. */
export function reportPageError(error: unknown): void {
  window.__pageError?.(error);
}

/** Nobody can fix these: a lost connection, a page left early, an old tab after a release. */
const NOT_OURS =
  /^(Error: )?(Uncaught )?Script error\.?$|ResizeObserver loop|AbortError|aborted|Failed to fetch|Load failed|NetworkError|network connection was lost|ChunkLoadError|Loading (CSS )?chunk|dynamically imported module|Importing a module script failed/i;
/** Browser extensions and the in-app browsers of social networks run their own code in the page. */
const FOREIGN_CODE =
  /(chrome|moz|safari|safari-web|webkit-masked)-extension:|webkit\.messageHandlers|instantSearchSDKJSBridge|_AutofillCallbackHandler|__gCrWeb|ethereum/i;
const ROBOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit/i;

const text = (value: unknown, most: number) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, most) : '';

/** What could name a person: an email, or what follows `?` in an address. */
const anonymous = (value: string) =>
  value.replace(/[^\s@"'<>]+@[^\s@"'<>]+/g, '[email]').replace(/\?[\w%.~-]+=[^\s:)"']*/g, '');

/** `/battle/abc123` and `/battle/def456` are the same page. */
export function pagePattern(path: string): string {
  return path
    .split(/[?#]/)[0]!
    .split('/')
    .map((part) => (/\d/.test(part) || part.length > 24 ? ':id' : part.replace(/[^\w-]/g, '')))
    .join('/')
    .slice(0, 80);
}

/** `Safari 17 on iPhone`: enough to try the same browser. */
export function browserName(agent: string): string {
  const [, name, version] =
    /(Edg|OPR|SamsungBrowser|Firefox|FxiOS|CriOS|Chrome)\/(\d+)/.exec(agent) ??
    /(Version)\/(\d+(?:\.\d+)?).*Safari/.exec(agent) ??
    [];
  const device = (/iPhone|iPad|Android|Windows|CrOS/.exec(agent) ??
    /Mac OS X|Linux/.exec(agent))?.[0];
  const known: Record<string, string> = { Version: 'Safari', Edg: 'Edge', OPR: 'Opera' };
  return `${name ? `${known[name] ?? name} ${version}` : 'unknown browser'} on ${device ?? 'unknown device'}`;
}

/** The site's own files in a stack trace, innermost first. */
function places(stack: string): string {
  // The browser also says where by itself, which a stack often repeats.
  const found = stack.match(/\/_next\/static\/[\w./()%[\]-]+?\.js(?:\?[^\s:]*)?:\d+:\d+/g) ?? [];
  return [...new Set(found)]
    .slice(0, 3)
    .map((place) => place.replace('/_next/static/', '').replace(/\?[^:]*/, ''))
    .join(' < ');
}

/** The line to log, or null for what is not worth one. */
export function pageErrorLine(
  body: { message?: unknown; stack?: unknown; page?: unknown } | null,
  agent: string,
): string | null {
  const message = text(body?.message, 300);
  const stack = typeof body?.stack === 'string' ? body.stack.slice(0, 1500) : '';
  if (!message || NOT_OURS.test(message) || ROBOT.test(agent)) return null;
  if (FOREIGN_CODE.test(message) || FOREIGN_CODE.test(stack)) return null;
  const where = places(stack);
  return [
    anonymous(message),
    `page ${pagePattern(text(body?.page, 200)) || '/'}`,
    browserName(agent),
    ...(where ? [`at ${where}`] : []),
  ].join(' | ');
}
