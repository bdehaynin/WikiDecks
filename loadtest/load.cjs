/* Load test for an ISOLATED copy of WikiDecks. Never the live site.
   U=<database url> BASE=http://localhost:3000 SECRET=<NEXTAUTH_SECRET of the copy>
   node load.cjs play <players> <seconds>      signed-in players, each acting every 4 to 12 s
   node load.cjs arrive <visitors> <seconds>   new visitors, all landing within <seconds> */
const R = process.env.REPO || process.cwd();
const { encode } = require(R + '/node_modules/next-auth/jwt');
const { Pool } = require(R + '/node_modules/pg');
const BASE = process.env.BASE || 'http://localhost:3000',
  [, , mode, N0, S0] = process.argv,
  N = +N0,
  SEC = +S0;
if (/wiki-decks\.com/.test(BASE) || /ep-blue-firefly-b4basz32/.test(process.env.U || '')) {
  console.error('Refused: this is the live site or its database.');
  process.exit(2);
}
const db = new Pool({ connectionString: process.env.U, max: 8 });
const q = async (s, v) => (await db.query(s, v)).rows;
const rnd = (n) => Math.floor(Math.random() * n),
  pick = (a) => a[rnd(a.length)],
  nap = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = 'l' + (process.env.RUNNER || '') + Date.now().toString(36),
  stat = {},
  codes = {};
let recent = [];
let sent = 0,
  failed = 0;
const bases = BASE.split(',');
/** A cookie sent again replaces the old one, as in a browser. */
function keep(u, set) {
  const all = new Map(
    [...(u.jar || '').split('; '), ...set.split('; ')]
      .filter(Boolean)
      .map((x) => [x.slice(0, x.indexOf('=')), x]),
  );
  u.jar = [...all.values()].join('; ');
}
async function hit(u, method, path, body) {
  const t = performance.now(),
    k = method + ' ' + path.replace(/\?.*/, '').replace(/\/[a-z0-9-]{20,}/g, '/ID');
  let s = 0,
    j = {};
  try {
    const r = await fetch(pick(bases) + path, {
      method,
      redirect: 'manual',
      signal: AbortSignal.timeout(30000),
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Mozilla/5.0 LoadTest',
        'x-forwarded-for': u.ip,
        cookie: u.jar || '',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    s = r.status;
    const c = r.headers
      .getSetCookie()
      .map((x) => x.split(';')[0])
      .join('; ');
    if (c) keep(u, c);
    const x = await r.text();
    if (x[0] === '{') j = JSON.parse(x);
  } catch {}
  const ms = performance.now() - t;
  sent++;
  (stat[k] ??= []).push(ms);
  recent.push(ms);
  const bad = s === 0 || s >= 500 || s === 401 || s === 431;
  if (bad) failed++;
  if (bad || s >= 400) {
    const e = k + ' ' + s + ' ' + (j.code || '');
    codes[e] = (codes[e] || 0) + 1;
  }
  return { s, j };
}
const each = (u, l) =>
  Promise.all(l.map((p) => hit(u, ...(p[0] === '!' ? ['POST', p.slice(1), {}] : ['GET', p]))));
const common = [
  '/api/auth/session',
  '/api/prices',
  '/api/notifications',
  '/api/achievements/summary',
  '/api/together?read=settings,steps,gifts,tags,balance',
  '!/api/presence/heartbeat',
];
const page = {
  pack: (u) =>
    hit(u, 'GET', '/pack').then(() =>
      each(u, [
        ...common,
        '/api/packs/boosters',
        '/api/daily',
        '/api/packs/rotation/me',
        '/api/recap?check=1',
      ]),
    ),
  collection: (u) =>
    hit(u, 'GET', '/collection').then(() =>
      each(u, [...common, '/api/collection?stats=1&sort=rarity&limit=50&offset=0&piles=1']),
    ),
  auctions: (u) =>
    hit(u, 'GET', '/auctions').then(() =>
      each(u, [
        ...common,
        '!/api/auctions/settle',
        '/api/auctions?sort=ending&limit=60',
        '/api/auctions?mine=1&sort=ending&limit=60',
        '/api/auctions/bids',
      ]),
    ),
  battle: (u) =>
    hit(u, 'GET', '/battle').then(() =>
      each(u, [...common, '/api/battles', '/api/battles/recent', '/api/trending']),
    ),
  catalog: (u) =>
    hit(u, 'GET', '/catalog').then(() =>
      each(u, [...common, '/api/catalog?sort=rarity&limit=60&offset=0']),
    ),
};
const OFF = 1e6 * (+process.env.RUNNER || 0);
const ip = (n) => {
  const i = n + OFF;
  return `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;
};
let U = [];
async function seed(n) {
  const rows = await q(
    `insert into users(id,username,email,"emailVerifiedAt",coins,"freeBoosters","createdAt","updatedAt") select gen_random_uuid(),$1||g,$1||g||'@example.invalid',now(),5000,10,now()-interval '60 days',now() from generate_series(1,$2::int) g returning id,username`,
    [tag, n],
  );
  U = await Promise.all(
    rows.map(async (r, i) => ({
      id: r.id,
      ip: ip(i + 1),
      jar:
        'next-auth.session-token=' +
        (await encode({
          token: { id: r.id, username: r.username, signedInAt: Date.now(), checkedAt: Date.now() },
          secret: process.env.SECRET || 'local-test-secret-local-test-secret',
        })),
    })),
  );
  await q(
    `insert into user_cards(id,"userId","cardId","acquiredAt") select gen_random_uuid()::text,u.id,c.id,now() from users u, lateral (select id from cards where rarity='COMMON' and u.id is not null limit 40) c where u.username like $1||'%' and random()<.2`,
    [tag],
  );
  await q(
    `insert into friendships(id,"requesterId","addresseeId",status,"updatedAt") select gen_random_uuid(),a.id,b.id,'ACCEPTED',now() from unnest($1::text[]) with ordinality a(id,n) join unnest($1::text[]) with ordinality b(id,n) on b.n=a.n+1`,
    [U.map((u) => u.id)],
  );
  await q('analyze user_cards');
}
async function sums() {
  return (
    await q(
      `with p as(select id,coins from users where username like $1||'%') select (select sum(coins) from p)::int coins,(select count(*) from p where coins<0)::int negative,(select coalesce(sum("currentBid"),0) from auctions where status='ACTIVE' and "highestBidderId" is not null and "sellerId" in(select id from p))::int escrow,(select count(*) from user_cards where "userId" in(select id from p))::int copies,(select coalesce(sum(cost-refunded),0) from pack_purchases where "userId" in(select id from p))::int spent,(select count(*) from pack_purchases where "userId" in(select id from p))::int bought,(select count(*) from player_activities where "userId" in(select id from p) and kind='PACK' and "sourceKey" like 'pack:%')::int free`,
      [tag],
    )
  )[0];
}
async function player(u, i, end) {
  await nap(rnd(8000));
  let cards = [];
  while (Date.now() < end) {
    const k = rnd(100);
    if (k < 18) await page.pack(u);
    else if (k < 30) await hit(u, 'POST', '/api/packs/open-free', {});
    else if (k < 34) await hit(u, 'POST', '/api/packs/purchase', { packId: 'starter-folio' });
    else if (k < 46) {
      await page.collection(u);
      cards = (
        await q(`select id from user_cards where "userId"=$1 and not "inAuction" limit 5`, [u.id])
      ).map((x) => x.id);
    } else if (k < 60) await page.auctions(u);
    else if (k < 66 && cards[0])
      await hit(u, 'POST', '/api/auctions/create', {
        userCardId: pick(cards),
        startingBid: 10,
        durationHours: 24,
      });
    else if (k < 78) {
      const [a] = await q(
        `select id,"currentBid" b from auctions where status='ACTIVE' and "sellerId"<>$1 and "sellerId"=any($2) offset floor(random()*20) limit 1`,
        [u.id, U.map((x) => x.id)],
      );
      if (a)
        await hit(u, 'POST', `/api/auctions/${a.id}/bid`, {
          amount: Math.max(10, a.b + 1 + rnd(10)),
        });
    } else if (k < 84) {
      const f = U[i + 1];
      const [t] = await q(
        `select id from trades where status='PENDING' and "receiverId"=$1 limit 1`,
        [u.id],
      );
      if (t) await hit(u, 'POST', '/api/trades/respond', { tradeId: t.id, action: 'ACCEPT' });
      else if (f && cards[0]) {
        const [c] = await q(
          `select id from user_cards where "userId"=$1 and not "inAuction" limit 1`,
          [f.id],
        );
        if (c)
          await hit(u, 'POST', '/api/trades/create', {
            receiverId: f.id,
            senderCardIds: [pick(cards)],
            receiverCardIds: [c.id],
            senderCoins: rnd(5),
          });
      }
    } else if (k < 92) await page.battle(u);
    else await page.catalog(u);
    await nap(4000 + rnd(8000));
  }
}
async function visitor(i) {
  const u = { ip: ip(500000 + i) },
    name = tag + 'v' + i;
  await nap(Math.random() * SEC * 1000);
  await hit(u, 'GET', '/');
  await each(u, ['/api/auth/session', '/api/prices']);
  await hit(u, 'POST', '/api/visits', { kind: 'visit', source: 'direct' });
  await nap(1000 + rnd(4000));
  await hit(u, 'GET', '/first-pack');
  const g = await hit(u, 'POST', '/api/packs/guest', {});
  if (g.s !== 201) return 0;
  await nap(5000 + rnd(10000));
  if (i % 10 >= 6) return 1;
  const r = await hit(u, 'POST', '/api/auth/register', {
    email: name + '@example.invalid',
    username: name,
    password: 'crowd-pass-1',
    turnstileToken: 'x',
  });
  if (r.s !== 201) return 1;
  const c = await hit(u, 'GET', '/api/auth/csrf');
  const t = performance.now();
  const f = await fetch(pick(bases) + '/api/auth/callback/credentials', {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-forwarded-for': u.ip,
      cookie: u.jar,
    },
    body: new URLSearchParams({
      csrfToken: c.j.csrfToken,
      email: name + '@example.invalid',
      password: 'crowd-pass-1',
      json: 'true',
    }),
  }).catch(() => null);
  sent++;
  (stat['POST sign in'] ??= []).push(performance.now() - t);
  if (!f || f.status >= 500) failed++;
  if (!f) return 2;
  keep(
    u,
    f.headers
      .getSetCookie()
      .map((x) => x.split(';')[0])
      .join('; '),
  );
  await page.pack(u);
  await nap(3000);
  await hit(u, 'POST', '/api/packs/open-free', {});
  await page.collection(u);
  return 3;
}
const pc = (a, p) => a.sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] | 0;
(async () => {
  let lost = '';
  const t0 = Date.now();
  if (mode === 'play') {
    await seed(N);
    const s = await sums(),
      b = Date.now();
    const w = setInterval(
      () => {
        const l = recent.sort((x, y) => x - y);
        recent = [];
        const at = (p) => Math.round(l[Math.floor(l.length * p)] ?? 0);
        console.log(
          `${((Date.now() - b) / 1000) | 0} s, sent ${sent}, failed ${failed}, last 30 s: half ${at(0.5)} ms, 95% ${at(0.95)} ms`,
        );
      },
      30000,
    );
    await Promise.all(U.map((u, i) => player(u, i, b + SEC * 1000)));
    clearInterval(w);
    await nap(2000);
    const a = await sums(),
      packs = a.bought - s.bought + a.free - s.free;
    lost = `coins ${a.coins + a.escrow - (s.coins + s.escrow - (a.spent - s.spent))}, cards ${a.copies - s.copies - 5 * packs}, negative balances ${a.negative} (all must be 0); packs opened ${packs}`;
  } else {
    const d = await Promise.all(Array.from({ length: N }, (_, i) => visitor(i)));
    const [r] = await q(
      `select count(*)::int n,count(*) filter(where c<>10)::int odd from (select u.id,(select count(*) from user_cards x where x."userId"=u.id) c from users u where u.username like $1||'v%') z`,
      [tag],
    );
    lost = `first packs ${d.filter((x) => x > 0).length}/${N}, accounts ${r.n}, accounts without exactly 10 cards ${r.odd}`;
  }
  const sec = (Date.now() - t0) / 1000,
    all = Object.values(stat).flat();
  console.log(
    `\n${mode} ${N}: ${sent} requests in ${sec | 0} s (${(sent / sec).toFixed(1)}/s), failed ${failed} (${((100 * failed) / sent).toFixed(2)}%), half under ${pc(all, 0.5)} ms, 95% under ${pc(all, 0.95)} ms, 99% under ${pc(all, 0.99)} ms`,
  );
  console.log('nothing lost? ' + lost);
  console.table(
    Object.fromEntries(
      Object.entries(stat)
        .map(([k, a]) => [k, { n: a.length, p50: pc(a, 0.5), p95: pc(a, 0.95) }])
        .sort((a, b) => b[1].p95 - a[1].p95)
        .slice(0, 14),
    ),
  );
  console.log(codes);
  const H = (a) => {
    const h = {};
    for (const x of a) {
      const b = Math.ceil(Math.log(Math.max(1, x)) * 20);
      h[b] = (h[b] || 0) + 1;
    }
    return h;
  };
  console.log(
    'RESULT ' +
      JSON.stringify({
        sent,
        failed,
        sec,
        all: H(all),
        by: Object.fromEntries(Object.entries(stat).map(([k, a]) => [k, H(a)])),
        codes,
        lost,
      }),
  );
  if (!process.env.KEEP) {
    await q(`delete from users where username like $1||'%'`, [tag]);
  }
  process.exit();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
