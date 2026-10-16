'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  Castle,
  Check,
  CircleHelp,
  Clock3,
  Coins,
  Gift,
  House,
  Loader2,
  MessageCircle,
  Search,
  Swords,
  Trophy,
  Users,
} from 'lucide-react';
import {
  getGuildHome,
  manageGuild,
  getCatalogue,
  toDisplayCard,
  setGuildWishlist,
  giftWishlistCard,
  joinGuild,
  leaveGuild,
  errorMessage,
  type GuildHome,
  type MyGuild,
  type PurchasedCard,
  type CatalogueSort,
} from '@/lib/api-client';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';
import type { DisplayCard } from '@/lib/card-types';
import { computePower, RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import { WikiCard } from './wiki-card';
import { useVisiblePolling } from '@/lib/use-visible-polling';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { ModalShell } from './modal-shell';

const CONTROL =
  'w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-white';
const GUILD_CATALOG_PAGE_SIZE = 60;
const TABS = ['home', 'chat', 'members', 'leaderboard'] as const;
type Tab = (typeof TABS)[number];

type GuildWishlistCard = NonNullable<GuildHome['home']>['wishlist'][number];

function toGuildWishlistCard(wish: GuildWishlistCard): DisplayCard {
  const rarity = wish.rarity as RarityTier;
  return {
    id: wish.cardId,
    wikiTitle: wish.wikiTitle,
    displayTitle: wish.title,
    snippet: wish.snippet,
    imageUrl: wish.imageUrl,
    pageUrl: wish.pageUrl,
    rarity,
    rarityLabel: RARITY_LABELS[rarity],
    raritySlug: RARITY_SLUGS[rarity],
    atk: wish.atk,
    def: wish.def,
    power: computePower(wish.atk, wish.def, rarity),
    pageviews: wish.pageviews,
    categories: wish.categories,
    isSensitive: wish.isSensitive,
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
  };
}

export function GuildInvitations({ onChanged }: { onChanged: () => void }) {
  const [data, setData] = useState<GuildHome | null>(null);
  const [link, setLink] = useState<{ guildId: string; name: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setData(await getGuildHome());
    } catch (e) {
      setError(errorMessage(e, 'Could not load invitations.'));
    }
  }, []);
  useVisiblePolling(load, 30_000);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('invite'))
      setLink({ guildId: params.get('invite')!, name: params.get('name') || 'this guild' });
  }, []);
  async function respond(guildId: string, accept: boolean) {
    setBusy(true);
    setError('');
    try {
      if (accept) await joinGuild(guildId);
      else await manageGuild({ action: 'decline', guildId });
      setLink(null);
      window.history.replaceState(null, '', '/guilds');
      await load();
      if (accept) onChanged();
    } catch (e) {
      setError(errorMessage(e, 'Could not respond to the invitation.'));
    } finally {
      setBusy(false);
    }
  }
  const invitations =
    data?.invitations.map((i) => ({ guildId: i.guildId, name: i.guild.name })) ?? [];
  if (link && !invitations.some((i) => i.guildId === link.guildId)) invitations.unshift(link);
  return (
    <div className="space-y-3">
      {error ? (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      ) : null}
      {invitations.map((i) => (
        <section key={i.guildId} className="panel flex flex-wrap items-center gap-3 p-4">
          <p className="flex-1 text-sm text-white">
            You have been invited to join <strong>{i.name}</strong>.
          </p>
          <button
            className="btn-primary"
            disabled={busy}
            onClick={() => void respond(i.guildId, true)}
          >
            Accept
          </button>
          <button
            className="btn-ghost"
            disabled={busy}
            onClick={() => void respond(i.guildId, false)}
          >
            Decline
          </button>
        </section>
      ))}
    </div>
  );
}

export function GuildHubDashboard({
  guild,
  onChanged,
  chat,
}: {
  guild: MyGuild;
  onChanged: () => void;
  chat: ReactNode;
}) {
  const selfId = useSession().data?.user?.id;
  const [data, setData] = useState<GuildHome | null>(null);
  const [tab, setTab] = useState<Tab>('home');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<'edit' | 'invite' | 'wishlist' | null>(null);
  const [showRules, setShowRules] = useState(false);
  const [name, setName] = useState(guild.name);
  const [description, setDescription] = useState(guild.description ?? '');
  const [copied, setCopied] = useState(false);
  const load = useCallback(async () => {
    try {
      const next = await getGuildHome();
      setData(next);
      if (!next.home) onChanged();
    } catch (e) {
      setError(errorMessage(e, 'Could not refresh the guild.'));
    }
  }, [onChanged]);
  useVisiblePolling(load, 15_000);
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('tab');
    if (TABS.includes(value as Tab)) setTab(value as Tab);
  }, []);
  async function act(input: Record<string, unknown>) {
    setBusy(true);
    setError('');
    try {
      await manageGuild(input);
      await load();
      onChanged();
      setModal(null);
    } catch (e) {
      setError(errorMessage(e, 'Could not update the guild.'));
    } finally {
      setBusy(false);
    }
  }
  async function donate(copyId: string, wishlistId: string) {
    setBusy(true);
    setError('');
    try {
      await giftWishlistCard(copyId, wishlistId);
      await load();
    } catch (e) {
      setError(errorMessage(e, 'Could not give the card.'));
    } finally {
      setBusy(false);
    }
  }
  async function leave() {
    if (
      !window.confirm(
        guild.memberCount === 1
          ? 'Leaving will dissolve this guild. Continue?'
          : 'Leave the guild?',
      )
    )
      return;
    setBusy(true);
    setError('');
    try {
      await leaveGuild();
      onChanged();
    } catch (e) {
      setError(errorMessage(e, 'Could not leave the guild.'));
    } finally {
      setBusy(false);
    }
  }
  function selectTab(next: Tab) {
    setTab(next);
    window.history.replaceState(null, '', `/guilds?tab=${next}`);
  }
  const home = data?.home;
  const score = data?.board.entries.find((e) => e.guildId === guild.id);
  const reset = data ? Math.max(0, new Date(data.board.weekEnd).getTime() - Date.now()) : 0;
  const mine = (kind: string) => home?.mine.find((m) => m.kind === kind)?._sum.points ?? 0;
  const mineCount = (kind: string) => home?.mine.find((m) => m.kind === kind)?._count ?? 0;
  const contributions = [
    {
      kind: 'BATTLE',
      title: 'Player wins',
      icon: <Swords className="h-5 w-5" aria-hidden />,
      iconClass: 'bg-rose-500/15 text-rose-400',
      guildPoints: (score?.battles ?? 0) * 500,
      guildDetail: `${formatNumber(score?.battles ?? 0)} wins`,
      memberPoints: mine('BATTLE'),
      memberDetail: `${formatNumber(mineCount('BATTLE'))} wins`,
    },
    {
      kind: 'AUCTION',
      title: 'Auction sales',
      icon: <Coins className="h-5 w-5" aria-hidden />,
      iconClass: 'bg-amber-500/15 text-amber-400',
      guildPoints: score?.auctions ?? 0,
      guildDetail: 'WikiCoins earned',
      memberPoints: mine('AUCTION'),
      memberDetail: `${formatNumber(mineCount('AUCTION'))} sales`,
    },
    {
      kind: 'GIFT',
      title: 'Guild gifts',
      icon: <Gift className="h-5 w-5" aria-hidden />,
      iconClass: 'bg-emerald-500/15 text-emerald-400',
      guildPoints: score?.influence ?? 0,
      guildDetail: `${formatNumber(score?.gifts ?? 0)} cards given`,
      memberPoints: mine('GIFT'),
      memberDetail: `${formatNumber(mineCount('GIFT'))} cards given`,
    },
  ];
  return (
    <div className="space-y-4">
      <header className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <Castle className="h-7 w-7 shrink-0 text-emerald-400" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className="text-2xl font-bold tracking-tight text-white">{guild.name}</h2>
              {guild.role === 'LEADER' ? (
                <button
                  className="text-sm font-semibold text-emerald-400 transition-colors hover:text-emerald-300"
                  onClick={() => {
                    setName(guild.name);
                    setDescription(guild.description ?? '');
                    setModal('edit');
                  }}
                >
                  Edit
                </button>
              ) : null}
            </div>
            <p className="mt-1 line-clamp-1 text-sm text-slate-400">
              {guild.description || 'Collect, compete, and share cards together.'}
            </p>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-3">
            <span className="text-sm text-slate-400">{guild.memberCount} members</span>
            <button className="btn-primary" onClick={() => setModal('invite')}>
              <Users className="h-4 w-4" aria-hidden /> Invite
            </button>
          </div>
        </div>
        <nav
          aria-label="Guild sections"
          className="grid grid-cols-2 gap-1 rounded-xl bg-surface-raised p-1 sm:grid-cols-4"
        >
          {TABS.map((t) => (
            <button
              key={t}
              onClick={() => selectTab(t)}
              aria-current={tab === t ? 'page' : undefined}
              className={cn(
                'flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                tab === t
                  ? 'bg-emerald-400 text-slate-950'
                  : 'text-slate-400 hover:bg-surface/70 hover:text-white',
              )}
            >
              {t === 'home' ? <House className="h-4 w-4" aria-hidden /> : null}
              {t === 'chat' ? <MessageCircle className="h-4 w-4" aria-hidden /> : null}
              {t === 'members' ? <Users className="h-4 w-4" aria-hidden /> : null}
              {t === 'leaderboard' ? <Trophy className="h-4 w-4" aria-hidden /> : null}
              {t === 'members'
                ? `Members (${guild.memberCount})`
                : t.charAt(0).toUpperCase() + t.slice(1)}
            </button>
          ))}
        </nav>
      </header>
      {error ? (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      ) : null}
      {!data ? (
        <p role="status" className="text-slate-400">
          Loading guild activity…
        </p>
      ) : null}
      {tab === 'home' ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 py-1">
            <p className="text-sm text-slate-400">
              This week — standings, contributions, and support between members.
            </p>
            <button
              type="button"
              className="inline-flex items-center gap-2 text-sm text-emerald-400 hover:text-emerald-300"
              onClick={() => setShowRules(true)}
            >
              <CircleHelp className="h-4 w-4" aria-hidden /> How it works
            </button>
          </div>
          <section className="panel space-y-5 p-5" aria-label="This week">
            <div className="flex flex-wrap items-center gap-4 border-b border-surface-border pb-5">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-surface-border bg-surface-raised text-slate-400">
                <Trophy className="h-7 w-7" aria-hidden />
              </div>
              <div>
                <p className="text-sm text-slate-400">This week</p>
                <p className="text-3xl font-bold leading-none text-white">
                  {formatNumber(score?.score ?? 0)}{' '}
                  <span className="text-base text-slate-400">pts</span>
                </p>
              </div>
              <div className="ml-auto flex flex-wrap gap-2">
                <span className="inline-flex items-center gap-2 rounded-full border border-surface-border px-3 py-1.5 text-xs text-slate-400">
                  <Clock3 className="h-4 w-4" aria-hidden /> Reset in{' '}
                  {Math.floor(reset / 86_400_000)}d {Math.floor(reset / 3_600_000) % 24}h
                </span>
                <span className="inline-flex items-center gap-2 rounded-full border border-surface-border px-3 py-1.5 text-xs text-slate-400">
                  <Users className="h-4 w-4" aria-hidden /> {guild.memberCount} members
                </span>
              </div>
            </div>
            <div className="grid gap-3 lg:grid-cols-3">
              {contributions.map((item) => (
                <article key={item.kind} className="rounded-xl border border-surface-border p-4">
                  <h3 className="flex items-center gap-3 border-b border-surface-border pb-3 font-semibold text-slate-200">
                    <span
                      className={cn(
                        'flex h-9 w-9 items-center justify-center rounded-lg',
                        item.iconClass,
                      )}
                    >
                      {item.icon}
                    </span>
                    {item.title}
                  </h3>
                  <div className="space-y-2 pt-3 text-sm">
                    <p className="flex items-center justify-between gap-3 text-slate-400">
                      <span>Guild</span>
                      <span className="text-right">
                        <strong className="text-slate-200">
                          {formatNumber(item.guildPoints)} pts
                        </strong>
                        <span className="ml-2 text-xs">({item.guildDetail})</span>
                      </span>
                    </p>
                    <p className="flex items-center justify-between gap-3 text-emerald-400">
                      <span>You</span>
                      <span className="text-right">
                        <strong>{formatNumber(item.memberPoints)} pts</strong>
                        <span className="ml-2 text-xs text-emerald-500">({item.memberDetail})</span>
                      </span>
                    </p>
                  </div>
                  {item.kind === 'GIFT' && home?.donors.length ? (
                    <div className="mt-3 flex flex-wrap gap-2 border-t border-surface-border pt-3">
                      {home.donors.map((donor) => (
                        <span
                          key={donor.username}
                          className="rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-300"
                        >
                          {donor.username} · {formatNumber(donor.points)}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
            <p className="text-xs text-slate-500">
              {formatNumber(home?.lifetimeInfluence ?? 0)} lifetime influence
            </p>
          </section>
          <section className="panel space-y-4 p-5" aria-label="Guild wishlist">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="flex items-center gap-2 font-semibold text-white">
                <Gift className="h-5 w-5 text-emerald-400" aria-hidden /> Wishlist
              </h3>
              <button className="btn-primary" onClick={() => setModal('wishlist')}>
                {home?.wishlist.some((wish) => wish.userId === selfId)
                  ? 'Change my request'
                  : 'Set my request'}
              </button>
            </div>
            <p className="text-xs text-slate-400">
              Ask for one card at a time. A guildmate can gift it if they have a spare.
              <span className="ml-1 text-emerald-300">
                Green outline means a spare is available.
              </span>
            </p>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {home?.wishlist.map((w) => (
                <article key={w.id} className="min-w-0 space-y-2">
                  <p className="truncate text-xs text-slate-400">
                    {w.userId === selfId ? 'My request' : w.username}
                    {w.receivedToday ? ' · received today' : ''}
                  </p>
                  <WikiCard
                    card={toGuildWishlistCard(w)}
                    interactive={false}
                    action={null}
                    className={
                      w.copyId
                        ? 'ring-2 ring-emerald-400 ring-offset-2 ring-offset-surface'
                        : undefined
                    }
                  />
                  {w.userId === selfId ? (
                    <button
                      className="btn-ghost"
                      disabled={busy}
                      onClick={() => void act({ action: 'clear-wishlist' })}
                    >
                      Remove request
                    </button>
                  ) : (
                    <button
                      className={cn('btn-primary w-full', !w.copyId && 'opacity-60')}
                      disabled={busy || !w.copyId}
                      onClick={() => w.copyId && void donate(w.copyId, w.id)}
                    >
                      {w.copyId ? 'Give a spare' : 'No spare available'}
                    </button>
                  )}
                </article>
              ))}
            </div>
            {!home?.wishlist.length ? (
              <p className="text-sm text-slate-500">No requests yet.</p>
            ) : null}
          </section>
          <section className="panel space-y-3 p-5">
            <h3 className="font-semibold text-white">Recent activity</h3>
            {home?.activity.map((a) => (
              <p key={a.id} className="text-sm text-slate-400">
                <strong className="text-slate-200">{a.author.username}</strong> {a.content}{' '}
                <time className="text-xs" dateTime={String(a.createdAt)}>
                  {new Date(a.createdAt).toLocaleString()}
                </time>
              </p>
            ))}
            {!home?.activity.length ? (
              <p className="text-sm text-slate-500">No activity yet.</p>
            ) : null}
          </section>
        </>
      ) : null}
      {tab === 'chat' ? chat : null}
      {tab === 'members' ? (
        <section className="panel space-y-4 p-5" aria-label="Member roster">
          {guild.roster.map((m) => (
            <div
              key={m.userId}
              className="flex flex-wrap items-center gap-2 border-b border-surface-border pb-3"
            >
              <div className="flex-1">
                <Link
                  href={`/profile?userId=${encodeURIComponent(m.userId)}`}
                  className="font-medium text-white"
                >
                  {m.username}
                </Link>
                <p className="text-xs text-slate-500">
                  {m.role} · Joined {new Date(m.joinedAt).toLocaleDateString()}
                </p>
              </div>
              {m.userId !== selfId ? (
                <>
                  <Link
                    href={`/messages?with=${encodeURIComponent(m.userId)}`}
                    className="btn-ghost"
                  >
                    Message
                  </Link>
                  <Link href="/friends" className="btn-ghost">
                    Friends
                  </Link>
                  {guild.role === 'LEADER' ? (
                    <>
                      <button
                        className="btn-ghost"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm(`Make ${m.username} the leader?`))
                            void act({ action: 'transfer', userId: m.userId });
                        }}
                      >
                        Transfer leadership
                      </button>
                      <button
                        className="btn-ghost text-red-300"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm(`Kick ${m.username} from the guild?`))
                            void act({ action: 'kick', userId: m.userId });
                        }}
                      >
                        Kick
                      </button>
                    </>
                  ) : null}
                </>
              ) : null}
            </div>
          ))}
          {guild.role === 'LEADER' && guild.memberCount > 1 ? (
            <p className="text-xs text-amber-300">
              Transfer leadership to a member before leaving.
            </p>
          ) : null}
          <button
            className="btn-ghost text-red-300"
            disabled={busy || (guild.role === 'LEADER' && guild.memberCount > 1)}
            onClick={() => void leave()}
          >
            Leave guild
          </button>
        </section>
      ) : null}
      {tab === 'leaderboard' ? (
        <section className="panel space-y-4 p-5">
          <h3 className="font-semibold text-white">Weekly guild leaderboard</h3>
          <details className="text-sm text-slate-400">
            <summary className="cursor-pointer">How it works</summary>
            <p className="mt-2">
              Resets Monday at 00:00 UTC. Each player win earns 500 points, auction proceeds earn 1
              point per coin, and gifts earn influence: C 100 · PC 200 · R 300 · SR 500 · UR 1,000 ·
              L 2,000. The top three guilds receive 100 / 50 / 25 WikiCoins per member on Monday.
              Collection power does not contribute.
            </p>
          </details>
          <ol className="space-y-3">
            {data?.board.entries.map((e, index) => (
              <li
                key={e.guildId}
                className={`flex justify-between gap-3 rounded-lg p-3 ${e.guildId === guild.id ? 'bg-blue-500/10 text-blue-200' : 'text-slate-300'}`}
              >
                <span>
                  {index + 1}. {e.name}
                </span>
                <strong>{formatNumber(e.score)} pts</strong>
              </li>
            ))}
          </ol>
          {!data?.board.entries.length ? (
            <p className="text-sm text-slate-500">No guild has scored this week yet.</p>
          ) : null}
        </section>
      ) : null}
      {modal === 'edit' ? (
        <ModalShell title="Edit guild" onClose={() => setModal(null)}>
          {error ? (
            <p role="alert" className="text-sm text-red-300">
              {error}
            </p>
          ) : null}
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void act({ action: 'edit', name, description });
            }}
          >
            <label className="block text-sm text-slate-300">
              Name
              <input
                className={CONTROL}
                value={name}
                onChange={(e) => setName(e.target.value)}
                minLength={3}
                maxLength={30}
                required
              />
            </label>
            <label className="block text-sm text-slate-300">
              Description
              <textarea
                className={CONTROL}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={200}
              />
            </label>
            <button className="btn-primary" disabled={busy}>
              Save
            </button>
          </form>
        </ModalShell>
      ) : null}
      {modal === 'invite' ? (
        <ModalShell title="Invite friends" onClose={() => setModal(null)}>
          {error ? (
            <p role="alert" className="text-sm text-red-300">
              {error}
            </p>
          ) : null}
          <div className="space-y-3">
            <button
              className="btn-primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(
                    `${window.location.origin}/guilds?invite=${encodeURIComponent(guild.id)}&name=${encodeURIComponent(guild.name)}`,
                  );
                  setCopied(true);
                } catch {
                  setError('Could not copy the invitation link.');
                }
              }}
            >
              {copied ? 'Link copied' : 'Copy invite link'}
            </button>
            {home?.friends.map((f) => (
              <div key={f.id} className="flex items-center justify-between text-sm text-white">
                <span>{f.username}</span>
                <button
                  className="btn-ghost"
                  disabled={busy}
                  onClick={() => void act({ action: 'invite', userId: f.id })}
                >
                  Invite
                </button>
              </div>
            ))}
            {!home?.friends.length ? (
              <p className="text-sm text-slate-400">
                No friends to invite.{' '}
                <Link href="/friends" className="text-blue-300">
                  Add friends
                </Link>{' '}
                first.
              </p>
            ) : null}
          </div>
        </ModalShell>
      ) : null}
      {modal === 'wishlist' ? (
        <GuildRequestPicker
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            void load();
          }}
        />
      ) : null}
      {showRules ? (
        <ModalShell title="Weekly guild leaderboard" onClose={() => setShowRules(false)}>
          <div className="space-y-3 text-sm text-slate-300">
            <p>
              The leaderboard resets every Monday at 00:00 UTC. A guild’s score combines all
              eligible members’ activity for the current week.
            </p>
            <ul className="list-inside list-disc space-y-1 text-slate-400">
              <li>Player wins against other players: 500 points each.</li>
              <li>Auction sales: 1 point for each WikiCoin earned.</li>
              <li>Wishlist gifts: points based on the card’s rarity.</li>
            </ul>
            <p className="text-slate-400">
              The top three guilds receive 100, 50, and 25 WikiCoins per eligible member.
            </p>
          </div>
        </ModalShell>
      ) : null}
    </div>
  );
}

function GuildRequestPicker({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const requestId = useRef(0);
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search);
  const [sort, setSort] = useState<CatalogueSort>('rarity');
  const [cards, setCards] = useState<PurchasedCard[]>([]);
  const [selected, setSelected] = useState<PurchasedCard | null>(null);
  const [offset, setOffset] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const id = ++requestId.current;
    setCards([]);
    setOffset(0);
    setTotalCount(0);
    setSelected(null);
    setLoading(true);
    setError('');
    void getCatalogue({ q, sort, limit: GUILD_CATALOG_PAGE_SIZE, offset: 0 })
      .then((r) => {
        if (id !== requestId.current) return;
        setCards(r.cards);
        setOffset(r.cards.length);
        setTotalCount(r.totalCount);
      })
      .catch((e) => {
        if (id === requestId.current)
          setError(errorMessage(e, 'Could not load the card catalogue.'));
      })
      .finally(() => {
        if (id === requestId.current) setLoading(false);
      });
    return () => {
      requestId.current += 1;
    };
  }, [q, sort]);
  async function loadMore() {
    if (loading || busy) return;
    const id = requestId.current;
    setLoading(true);
    setError('');
    try {
      const result = await getCatalogue({ q, sort, limit: GUILD_CATALOG_PAGE_SIZE, offset });
      if (id !== requestId.current) return;
      setCards((current) => [...current, ...result.cards]);
      setOffset((current) => current + result.cards.length);
      setTotalCount(result.totalCount);
    } catch (cause) {
      if (id === requestId.current) setError(errorMessage(cause, 'Could not load more cards.'));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }
  async function confirm() {
    if (!selected || busy) return;
    setBusy(true);
    setError('');
    try {
      await setGuildWishlist(selected.id);
      onSaved();
    } catch (e) {
      setError(errorMessage(e, 'Could not save the request.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <ModalShell
      title="Choose a card"
      onClose={busy ? () => {} : onClose}
      className="flex max-h-[92vh] max-w-7xl flex-col overflow-hidden p-0"
    >
      <div className="border-b border-surface-border px-5 pb-4">
        <p className="text-sm text-slate-400">
          Add one card to the guild wishlist. You can change your request later.
        </p>
      </div>
      <div className="flex flex-wrap gap-3 border-b border-surface-border px-5 py-4">
        <label className="relative min-w-0 flex-1 basis-48">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
            aria-hidden
          />
          <input
            className={cn(CONTROL, 'py-3 pl-10')}
            type="search"
            aria-label="Search cards to request"
            placeholder="Search the catalogue…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <select
          className={cn(CONTROL, 'w-auto min-w-28')}
          aria-label="Sort cards"
          value={sort}
          onChange={(event) => setSort(event.target.value as CatalogueSort)}
        >
          <option value="rarity">Rarity</option>
          <option value="name-asc">Name: A–Z</option>
        </select>
      </div>
      {error ? (
        <p role="alert" className="mx-5 mt-3 text-sm text-red-300">
          {error}
        </p>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5" aria-busy={loading}>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {cards.map((card) => {
            const isSelected = selected?.id === card.id;
            return (
              <li key={card.id} className="min-w-0">
                <div className="relative">
                  <WikiCard
                    card={toDisplayCard(card)}
                    className={cn(
                      isSelected && 'ring-2 ring-emerald-400 ring-offset-2 ring-offset-surface',
                    )}
                    onSelect={() => setSelected(card)}
                    selectLabel={`Select ${card.displayTitle}`}
                  />
                  {isSelected ? (
                    <span className="pointer-events-none absolute right-2 top-2 z-10 rounded-full bg-emerald-400 p-1 text-slate-950 shadow">
                      <Check className="h-4 w-4" aria-hidden />
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
        {loading && !cards.length ? (
          <div className="flex justify-center p-8" role="status">
            <Loader2 className="h-5 w-5 animate-spin text-slate-400" aria-label="Loading cards" />
          </div>
        ) : null}
        {!loading && !cards.length ? (
          <p className="py-10 text-center text-sm text-slate-400">No matching cards.</p>
        ) : null}
        {cards.length < totalCount ? (
          <div className="flex justify-center pt-4">
            <button
              className="btn-ghost"
              disabled={loading || busy}
              onClick={() => void loadMore()}
            >
              {loading ? 'Loading…' : 'Load more cards'}
            </button>
          </div>
        ) : null}
      </div>
      <div className="flex justify-end gap-3 border-t border-surface-border px-5 py-4">
        <button className="btn-ghost" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button className="btn-primary" disabled={!selected || busy} onClick={() => void confirm()}>
          {busy ? 'Saving…' : 'Confirm'}
        </button>
      </div>
    </ModalShell>
  );
}
