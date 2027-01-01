import { jsonLdScript } from './card-seo';
import { FRAME_READS, groupPath, type GroupedRead } from './grouped-requests';

/**
 * Runs in the page's head. Every page waits to know who is signed in before it asks for its own
 * content, so the question goes out with the HTML instead of after all the code has loaded. The
 * first `useSession` request takes that answer; every later one goes to the server as usual, and
 * so does the first if the early one failed, or if its answer waited more than 30 seconds.
 *
 * Not a `<link rel="preload">`: Firefox and Safari do not reuse it for this request, and ask twice.
 */
export const SESSION_URL = '/api/auth/session';

export const EARLY_SESSION_SCRIPT = `(function(){var f=window.fetch;if(!f)return;var m=Object.create(null);function ask(u,h){m[u]=[Date.now(),f(u,{headers:h}).then(function(r){r.arrivedAt=Date.now();return r.ok?r:null},function(){return null})]}ask('${SESSION_URL}',{'Content-Type':'application/json'});window.__askEarly=function(u){ask(u,{Accept:'application/json'})};window.fetch=function(u,o){var e=typeof u==='string'&&m[u];if(e&&!(o&&o.method&&o.method!=='GET')){delete m[u];if(Date.now()-e[0]<3e4)return e[1].then(function(r){return r||f.call(window,u,o)})}return f.apply(window,arguments)}})()`;

/**
 * The same head start for a page's own first request, in a script of that page. Only a page opened
 * by its address runs it: React does not run the scripts of a page reached by a link inside the site.
 */
export function askEarlyScript(url: string): string {
  return `window.__askEarly&&__askEarly(${jsonLdScript(url)})`;
}

/** For a page built once for every address: only asked when the address adds nothing (`?q=`). */
export function askEarlyAtPlainAddressScript(url: string): string {
  return `location.search||${askEarlyScript(url)}`;
}

/** The same for the small reads the page is about to make together (see `createEarlyGroup`). */
export function askGroupEarlyScript(names: readonly GroupedRead[]): string {
  return `if(window.__askEarly){${askEarlyScript(groupPath(names))};window.__earlyGroup=[${jsonLdScript(names)},Date.now()]}`;
}

/** A signed-in page's own first request, and the small reads its frame makes with it. */
export function askWithFrameScript(url: string, more: readonly GroupedRead[] = []): string {
  return `${askEarlyScript(url)};${askGroupEarlyScript([...FRAME_READS, ...more])}`;
}
