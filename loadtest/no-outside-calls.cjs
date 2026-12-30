const real = globalThis.fetch;
globalThis.fetch = function (i, o) {
  const u = String(i?.url ?? i);
  if (/wikipedia|wikimedia|wikidata|resend\.com|anthropic/.test(u))
    return Promise.resolve(new Response('{}', { status: 503 }));
  return real(i, o);
};
