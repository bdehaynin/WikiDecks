/**
 * lib/early-taps.ts
 * ---------------------------------------------------------------------------
 * A page shows its buttons before its code runs: 2 to 5 seconds on a slow phone. React does not hear
 * a tap made in between, so "Open my pack" did nothing for a new visitor. This keeps the last such
 * tap and gives it again once React has taken the button over.
 */

/** Set on a button that was tapped too early, for its look (see globals.css). */
export const TAPPED_ATTRIBUTE = 'data-tapped';

/** After this long the visitor has moved on: a button that acts by itself would only surprise. */
const KEPT_MS = 12_000;
/** Every part of the page has its code by now. */
const LISTENING_MS = 30_000;

/**
 * Runs in the page's head, before any other code; written for old browsers on purpose. Links work
 * without code, and forms wait for theirs (`useEarlyTyping`), so both are left alone.
 */
export const EARLY_TAPS_SCRIPT = `(function(){var b=null,at=0,timer=0;function ours(e){for(var k in e)if(k.indexOf('__reactProps')===0)return true;return false}function drop(){if(b)b.removeAttribute('${TAPPED_ATTRIBUTE}');b=null;clearInterval(timer)}function look(){if(!b.isConnected||Date.now()-at>${KEPT_MS})return drop();if(!ours(b))return;var e=b;drop();setTimeout(function(){if(e.isConnected)e.click()},50)}function tap(v){var t=v.target,e=t&&t.closest&&t.closest('button,a,[role="button"],[role="tab"]');if(!e)return;drop();if(e.tagName==='A'||(e.form&&e.type==='submit')||ours(e))return;b=e;at=Date.now();e.setAttribute('${TAPPED_ATTRIBUTE}','');timer=setInterval(look,50)}document.addEventListener('click',tap,true);setTimeout(function(){document.removeEventListener('click',tap,true)},${LISTENING_MS})})()`;
