/**
 * Runs in the page's head. Every page waits to know who is signed in before it asks for its own
 * content, so the question goes out with the HTML instead of after all the code has loaded. The
 * first `useSession` request takes that answer; every later one goes to the server as usual, and
 * so does the first if the early one failed.
 *
 * Not a `<link rel="preload">`: Firefox and Safari do not reuse it for this request, and ask twice.
 */
export const SESSION_URL = '/api/auth/session';

export const EARLY_SESSION_SCRIPT = `(function(){var f=window.fetch;if(!f)return;var e=f('${SESSION_URL}',{headers:{'Content-Type':'application/json'}}).then(function(r){return r.ok?r:null},function(){return null});window.fetch=function(u,o){if(e&&u==='${SESSION_URL}'){var p=e;e=null;return p.then(function(r){return r||f.call(window,u,o)})}return f.apply(window,arguments)}})()`;
