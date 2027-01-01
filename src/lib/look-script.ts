/**
 * Look-only branch, never to be merged: answers every `/api` read in the browser from made-up data
 * (`public/look.json`), so the signed-in windows can be looked at on a preview without an account.
 */
const SCRIPT = `(function(){var f=window.fetch,A=f('/look.json').then(function(r){return r.json()});
function J(b,s){return new Response(JSON.stringify(b),{status:s||200,headers:{'Content-Type':'application/json'}})}
window.fetch=function(u,o){var s=typeof u==='string'?u:(u.url||String(u));if(s.indexOf(location.origin)===0)s=s.slice(location.origin.length);if(s.indexOf('/api/')!==0)return f.apply(window,arguments);
var m=((o&&o.method)||'GET').toUpperCase();return A.then(function(a){var p=s.split('?')[0];if(p==='/api/together'){var r={};decodeURIComponent(s.split('read=')[1]||'').split(',').forEach(function(n){if(a.group[n])r[n]=a.group[n]});return J(r)}
if(p==='/api/auth/session'&&/group\\/GUEST/.test(location.pathname))return J({});if(m!=='GET'){var w=a.writes[p];return w?J(w):J({error:'Sample data only.'},409)}
if(p==='/api/auctions'&&/[?&]q=[^&]/.test(s))return J({auctions:[],hasMore:false});if(p==='/api/catalog'&&/limit=4(&|$)/.test(s))return J(Object.assign({},a.path[p],{cards:a.path[p].cards.slice(0,4)}));var b=a.exact[s];if(b===undefined)b=a.path[p];if(b===undefined){var k=Object.keys(a.pattern).find(function(x){return new RegExp('^'+x+'$').test(p)});if(k)b=a.pattern[k]}
if(b===undefined){console.warn('LOOK MISS '+s);return J({error:'No sample for '+p},404)}return J(b)})}})()`;

export const LOOK_SCRIPT = process.env.VERCEL_ENV === 'production' ? '' : SCRIPT.replace(/\n/g, '');
