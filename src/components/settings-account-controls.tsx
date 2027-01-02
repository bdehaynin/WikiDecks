'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Download,
  EyeOff,
  Flower2,
  Heart,
  Loader2,
  Lock,
  Mail,
  Moon,
  Snowflake,
  Sun,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  ApiError,
  errorMessage,
  getUserSettings,
  setUserSettings,
  updateUsername,
  getBlockedPlayers,
  type BlockedPlayer,
} from '@/lib/api-client';
import { nextUsernameChangeAt, parseUsername, USERNAME_MAX_LENGTH } from '@/lib/username';
import { parseBlockedWords } from '@/lib/content-preferences';
import {
  EMAIL_PREFERENCE_DEFAULTS,
  EMAIL_PREFERENCE_LABELS,
  EMAIL_PREFERENCE_LIST,
  type EmailPreferenceKey,
  type EmailPreferences,
} from '@/lib/email-preferences';
import type { SeasonId } from '@/lib/seasons';
import {
  useArtworkBlur,
  useBlockedWords,
  useSeasonalThemeEnabled,
  useStreamingMode,
} from '@/lib/settings';
import { disableWebPush, enableWebPush, getWebPushState, type WebPushState } from '@/lib/web-push';
import { isStandaloneDisplay, OPEN_INSTALL_PROMPT_EVENT } from '@/lib/pwa';
import { BlockPlayerButton } from '@/components/block-player-button';
import { Switch } from '@/components/switch';
import { useTheme } from '@/components/theme-provider';
import { useActiveSeason } from '@/components/seasonal-decorations';
import { useToast } from '@/components/toast-provider';

export function UsernameEditor({
  current,
  changedAt,
  onRenamed,
}: {
  current: string;
  changedAt?: string | null;
  onRenamed: () => void;
}) {
  const [draft, setDraft] = useState(current);
  const [availability, setAvailability] = useState('');
  const [feedback, setFeedback] = useState('');
  const [saving, setSaving] = useState(false);
  const [serverNextAt, setServerNextAt] = useState<string | null>(null);
  const { notify } = useToast();
  const nextAt = nextUsernameChangeAt(changedAt);
  const deadline = serverNextAt ? new Date(serverNextAt) : nextAt;
  const cooldown = deadline !== null && deadline.getTime() > Date.now();
  const parsed = parseUsername(draft);
  useEffect(() => {
    setDraft(current);
  }, [current]);
  // The welcome bubble links straight to this field.
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (window.location.hash !== '#account-username') return;
    field.current?.scrollIntoView({ block: 'center' });
    field.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    setAvailability('');
    setFeedback('');
    if (draft.trim() === current || !parseUsername(draft).ok || draft.includes('@') || cooldown)
      return;
    const controller = new AbortController();
    setAvailability('checking');
    const timer = setTimeout(() => {
      void fetch(`/api/auth/username-available?u=${encodeURIComponent(draft.trim())}&self=1`, {
        signal: controller.signal,
        cache: 'no-store',
      })
        .then(async (response) => {
          if (response.status === 401) throw new Error('Your session has expired. Sign in again.');
          if (!response.ok) throw new Error('Could not check this username. Try again.');
          const result = (await response.json()) as { state: string };
          if (controller.signal.aborted) return;
          setAvailability(result.state);
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) {
            setAvailability('error');
            setFeedback(errorMessage(error, 'Could not check username.'));
          }
        });
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [draft, current, cooldown]);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!parsed.ok || availability !== 'available' || saving || cooldown) return;
    setSaving(true);
    setFeedback('');
    try {
      const result = await updateUsername(parsed.username);
      notify(`You are now ${result.username}.`, 'success');
      onRenamed();
    } catch (error) {
      setFeedback(errorMessage(error, 'Could not save username.'));
      if (error instanceof ApiError && error.body?.code === 'USERNAME_CHANGE_COOLDOWN') {
        setServerNextAt(
          (error.body as unknown as { nextAllowedAt?: string }).nextAllowedAt ?? null,
        );
      }
    } finally {
      setSaving(false);
    }
  }
  const hint = draft.includes('@')
    ? 'The @ symbol is not allowed here.'
    : !parsed.ok
      ? 'Use 3–24 letters, numbers, underscores or hyphens.'
      : availability === 'taken'
        ? 'That username is already taken.'
        : availability === 'blocked'
          ? 'This username contains a word that is not allowed.'
          : availability === 'checking'
            ? 'Checking availability…'
            : availability === 'available'
              ? 'Username available.'
              : '';
  return (
    <form onSubmit={(e) => void save(e)} className="space-y-2">
      <label htmlFor="account-username" className="block text-sm font-medium text-ink-body">
        Username
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          ref={field}
          id="account-username"
          autoComplete="username"
          value={draft}
          maxLength={USERNAME_MAX_LENGTH}
          disabled={saving || cooldown}
          onChange={(e) => setDraft(e.target.value)}
          aria-describedby="username-feedback"
          className="min-w-0 flex-1 rounded-xl border border-surface-border bg-surface-sunken px-3 py-2.5 text-sm text-ink"
        />
        <button
          type="submit"
          className="btn-primary"
          disabled={saving || cooldown || availability !== 'available'}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      <p
        id="username-feedback"
        role={feedback ? 'alert' : 'status'}
        className={`text-xs ${availability === 'available' && !feedback ? 'text-emerald-700 dark:text-emerald-300' : 'text-ink-muted'}`}
      >
        {feedback ||
          (cooldown && deadline
            ? `You can change your username again on ${deadline.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}.`
            : hint || 'You can change your username once every seven days.')}
      </p>
    </form>
  );
}

export function ContentPreferences() {
  const [blur, setBlur] = useArtworkBlur();
  const [words, setWords] = useBlockedWords();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { notify } = useToast();
  async function persist(next: { blurArtwork?: boolean; blockedWords?: string[] }) {
    if (busy) return;
    const previousBlur = blur;
    const previousWords = words;
    if (next.blurArtwork !== undefined) setBlur(next.blurArtwork);
    if (next.blockedWords) setWords(next.blockedWords);
    setBusy(true);
    setError('');
    try {
      const result = await setUserSettings(next);
      setBlur(result.settings.blurArtwork);
      setWords(result.settings.blockedWords);
      if (next.blockedWords) setDraft('');
    } catch (cause) {
      setBlur(previousBlur);
      setWords(previousWords);
      const message = errorMessage(cause, 'Could not save content preferences.');
      setError(message);
      notify(message);
    } finally {
      setBusy(false);
    }
  }
  function add(event: React.FormEvent) {
    event.preventDefault();
    try {
      const next = parseBlockedWords([...words, draft]);
      if (next.length === words.length) {
        setError('That word is already blocked, or the input contains no words.');
        return;
      }
      void persist({ blockedWords: next });
    } catch (cause) {
      setError(errorMessage(cause, 'Invalid blocked word.'));
    }
  }
  return (
    <section className="panel space-y-5 p-5 sm:p-6" aria-label="Sensitive content">
      <h2 className="flex items-center gap-2 font-semibold text-ink">
        <EyeOff className="h-4 w-4 text-[var(--violet-text)]" aria-hidden />
        Sensitive content
      </h2>
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm text-ink-body">
          Blur sensitive images
          <span className="mt-1 block text-xs leading-relaxed text-ink-muted">
            Blur flagged card artwork and images matching your blocked words.
          </span>
        </span>
        <Switch
          label="Blur sensitive card artwork"
          checked={blur}
          disabled={busy}
          onChange={() => void persist({ blurArtwork: !blur })}
          onTrackClassName="bg-blue-500"
        />
      </div>
      <div className="border-t border-surface-border pt-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium text-ink-body">Blocked words</h3>
          <span className="text-xs text-ink-muted">{words.length}/200</span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-ink-muted">
          Also blur cards whose title, categories or summary contains one of these words. Active
          while sensitive-image blurring is enabled.
        </p>
        <form onSubmit={add} className="mt-3 flex gap-2">
          <input
            aria-label="Add a blocked word"
            placeholder="Add a word…"
            value={draft}
            disabled={busy || words.length >= 200}
            onChange={(e) => setDraft(e.target.value)}
            className="min-w-0 flex-1 rounded-xl border border-surface-border bg-surface-sunken px-3 py-2.5 text-sm text-ink"
          />
          <button
            type="submit"
            disabled={busy || !draft.trim() || words.length >= 200}
            className="btn-primary"
          >
            Add
          </button>
        </form>
        <ul className="mt-3 flex max-h-48 flex-wrap gap-2 overflow-y-auto">
          {words.map((word) => (
            <li
              key={word}
              className="flex items-center gap-1 rounded-full bg-blue-500/10 pl-3 text-xs text-blue-700 dark:text-blue-200"
            >
              <span>{word}</span>
              <button
                type="button"
                aria-label={`Remove ${word}`}
                disabled={busy}
                onClick={() => void persist({ blockedWords: words.filter((w) => w !== word) })}
                className="rounded-full p-2 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="h-3 w-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        {!words.length ? <p className="mt-3 text-xs text-ink-muted">No blocked words.</p> : null}
      </div>
      {error ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
    </section>
  );
}

type PrivacyKey = 'allowStrangerMessages' | 'allowStrangerChallenges';

const PRIVACY_ROWS: { key: PrivacyKey; label: string; off: string }[] = [
  {
    key: 'allowStrangerMessages',
    label: 'Anyone can send me messages',

    off: 'Only friends can start a conversation. Players you wrote to can still reply.',
  },
  {
    key: 'allowStrangerChallenges',
    label: 'Anyone can challenge me',

    off: 'Only friends can challenge you to a battle.',
  },
];

/** Who outside the friends list can message or challenge this player (trades are friends-only). */
export function PrivacySettings() {
  const [values, setValues] = useState<Record<PrivacyKey, boolean> | null>(null);
  const [streaming, setStreaming] = useStreamingMode();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { notify } = useToast();
  useEffect(() => {
    let cancelled = false;
    getUserSettings()
      .then(({ settings }) => {
        if (cancelled) return;
        setValues({
          allowStrangerMessages: settings.allowStrangerMessages ?? true,
          allowStrangerChallenges: settings.allowStrangerChallenges ?? true,
        });
      })
      .catch((cause) => {
        if (!cancelled) setError(errorMessage(cause, 'Could not load privacy settings.'));
      });
    return () => {
      cancelled = true;
    };
  }, []);
  async function toggle(key: PrivacyKey) {
    if (!values || busy) return;
    const previous = values;
    const next = { ...values, [key]: !values[key] };
    setValues(next);
    setBusy(true);
    setError('');
    try {
      const { settings } = await setUserSettings({ [key]: next[key] });
      setValues({
        allowStrangerMessages: settings.allowStrangerMessages ?? next.allowStrangerMessages,
        allowStrangerChallenges: settings.allowStrangerChallenges ?? next.allowStrangerChallenges,
      });
    } catch (cause) {
      setValues(previous);
      const message = errorMessage(cause, 'Could not save privacy settings.');
      setError(message);
      notify(message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel space-y-5 p-5 sm:p-6" aria-label="Privacy">
      <h2 className="flex items-center gap-2 font-semibold text-ink">
        <Lock className="h-4 w-4 text-[var(--violet-text)]" aria-hidden />
        Privacy
      </h2>
      {PRIVACY_ROWS.map((row, index) => (
        <div
          key={row.key}
          className={`flex items-center justify-between gap-4 ${
            index ? 'border-t border-surface-border pt-4' : ''
          }`}
        >
          <span className="text-sm text-ink-body">
            {row.label}
            {values && !values[row.key] ? (
              <span className="mt-1 block text-xs leading-relaxed text-ink-muted">{row.off}</span>
            ) : null}
          </span>
          <Switch
            label={row.label}
            checked={values ? values[row.key] : true}
            disabled={busy || !values}
            onChange={() => void toggle(row.key)}
            onTrackClassName="bg-blue-500"
          />
        </div>
      ))}
      <p className="text-xs leading-relaxed text-ink-muted">
        Friends can always message, challenge and trade with you.
      </p>
      <div className="flex items-center justify-between gap-4 border-t border-surface-border pt-4">
        <span className="text-sm text-ink-body">
          Streaming mode
          <span className="mt-1 block text-xs leading-relaxed text-ink-muted">
            Hides your email, maximum bids and message previews on this device.
          </span>
        </span>
        <Switch
          label="Streaming mode"
          checked={streaming}
          onChange={() => setStreaming(!streaming)}
          onTrackClassName="bg-blue-500"
        />
      </div>
      {error ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
      <BlockedPlayers />
    </section>
  );
}

/** The players this one has blocked; nothing at all when there are none. */
function BlockedPlayers() {
  const [players, setPlayers] = useState<BlockedPlayer[]>([]);
  useEffect(() => {
    let current = true;
    getBlockedPlayers()
      .then((result) => {
        if (current) setPlayers(result.players);
      })
      .catch(() => {
        // The rest of the settings still work without this list.
      });
    return () => {
      current = false;
    };
  }, []);
  if (players.length === 0) return null;
  return (
    <div className="border-t border-surface-border pt-4">
      <h3 className="text-sm text-ink-body">Blocked players</h3>
      <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
        {players.map((player) => (
          <li key={player.userId} className="flex items-center justify-between gap-3">
            <span translate="no" className="min-w-0 truncate text-sm text-ink-secondary">
              {player.username}
            </span>
            <BlockPlayerButton
              userId={player.userId}
              username={player.username}
              blocked
              onChange={() =>
                setPlayers((list) => list.filter((entry) => entry.userId !== player.userId))
              }
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function NotificationSettings() {
  const [state, setState] = useState<WebPushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    void getWebPushState()
      .then((next) => {
        if (current) setState(next);
      })
      .catch(() => {
        if (current) setError('Could not load notification settings.');
      });
    return () => {
      current = false;
    };
  }, []);
  async function toggle() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (state === 'enabled') await disableWebPush();
      else await enableWebPush();
      setState(await getWebPushState());
    } catch (cause) {
      setError(errorMessage(cause, 'Could not update notifications.'));
    } finally {
      setBusy(false);
    }
  }
  if (state === 'unsupported') return null;
  return (
    <section className="panel space-y-3 p-5 sm:p-6" aria-label="Notifications">
      <h2 className="flex items-center gap-2 font-semibold text-ink">
        <Bell className="h-4 w-4 text-blue-700 dark:text-blue-300" aria-hidden />
        Notifications
      </h2>
      {state === 'denied' ? (
        <p className="text-sm text-ink-muted">
          Notifications are blocked. Allow them in your browser or device settings, then reload this
          page.
        </p>
      ) : state === 'unconfigured' ? (
        <p className="text-sm text-ink-muted">
          Push notifications are not configured for this deployment yet.
        </p>
      ) : (
        <div className="flex items-center justify-between gap-3 text-sm text-ink-body">
          <span>
            Battle, guild and marketplace alerts
            <span className="mt-1 block text-xs text-ink-muted">
              Receive notifications on this device, even when WikiDecks is closed.
            </span>
          </span>
          {/* The same switch as every other on/off setting on this page. */}
          <Switch
            label="Push notifications"
            checked={state === 'enabled'}
            disabled={busy || state === null}
            onChange={() => void toggle()}
            onTrackClassName="bg-blue-500"
          />
        </div>
      )}
      {state !== null && state !== 'enabled' && !isStandaloneDisplay() ? (
        <button
          type="button"
          className="btn-ghost text-xs"
          onClick={() => window.dispatchEvent(new Event(OPEN_INSTALL_PROMPT_EVENT))}
        >
          <Download className="h-4 w-4" aria-hidden />
          Install WikiDecks
        </button>
      ) : null}
      {busy ? (
        <Loader2
          className="h-4 w-4 animate-spin text-ink-muted"
          aria-label="Updating notifications"
        />
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** Which notification emails the player gets. Each email also links to unsubscribe. */
export function EmailSettings() {
  const [values, setValues] = useState<EmailPreferences | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { notify } = useToast();
  useEffect(() => {
    let cancelled = false;
    getUserSettings()
      .then(({ settings }) => {
        if (cancelled) return;
        setValues(
          Object.fromEntries(
            EMAIL_PREFERENCE_LIST.map((key) => [
              key,
              settings[key] ?? EMAIL_PREFERENCE_DEFAULTS[key],
            ]),
          ) as EmailPreferences,
        );
      })
      .catch((cause) => {
        if (!cancelled) setError(errorMessage(cause, 'Could not load email settings.'));
      });
    return () => {
      cancelled = true;
    };
  }, []);
  async function toggle(key: EmailPreferenceKey) {
    if (!values || busy) return;
    const previous = values;
    const next = { ...values, [key]: !values[key] };
    setValues(next);
    setBusy(true);
    setError('');
    try {
      const { settings } = await setUserSettings({ [key]: next[key] });
      setValues({ ...next, [key]: settings[key] ?? next[key] });
    } catch (cause) {
      setValues(previous);
      const message = errorMessage(cause, 'Could not save email settings.');
      setError(message);
      notify(message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel space-y-5 p-5 sm:p-6" aria-label="Emails">
      <h2 className="flex items-center gap-2 font-semibold text-ink">
        <Mail className="h-4 w-4 text-blue-700 dark:text-blue-300" aria-hidden />
        Emails
      </h2>
      {EMAIL_PREFERENCE_LIST.map((key, index) => (
        <div
          key={key}
          className={`flex items-center justify-between gap-4 ${
            index ? 'border-t border-surface-border pt-4' : ''
          }`}
        >
          <span className="text-sm text-ink-body">
            {EMAIL_PREFERENCE_LABELS[key].label}
            {EMAIL_PREFERENCE_LABELS[key].detail ? (
              <span className="mt-1 block text-xs leading-relaxed text-ink-muted">
                {EMAIL_PREFERENCE_LABELS[key].detail}
              </span>
            ) : null}
          </span>
          <Switch
            label={`${EMAIL_PREFERENCE_LABELS[key].label} emails`}
            checked={values ? values[key] : EMAIL_PREFERENCE_DEFAULTS[key]}
            disabled={busy || !values}
            onChange={() => void toggle(key)}
            onTrackClassName="bg-blue-500"
          />
        </div>
      ))}
      <p className="text-xs leading-relaxed text-ink-muted">
        Every email has an unsubscribe link. Account emails, such as password resets, are always
        sent when you ask for them.
      </p>
      {error ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
    </section>
  );
}

export function AppearanceSwitch() {
  const { preference, setPreference } = useTheme();
  const dark = preference === 'dark';
  return (
    <div className="flex items-center justify-between gap-3 text-sm text-ink-body">
      <span className="inline-flex min-w-0 flex-wrap items-center gap-2">
        {dark ? (
          <Moon className="h-4 w-4 text-[var(--violet-text)]" aria-hidden />
        ) : (
          <Sun className="h-4 w-4 text-[var(--pro-text)]" aria-hidden />
        )}
        Dark mode
        <span className="text-xs text-ink-muted">Saved on this device</span>
      </span>
      <Switch
        label="Dark mode"
        checked={dark}
        onChange={() => setPreference(dark ? 'light' : 'dark')}
      />
    </div>
  );
}

const SEASON_ICONS: Record<SeasonId, { Icon: LucideIcon; tint: string }> = {
  holidays: { Icon: Snowflake, tint: 'text-sky-400' },
  valentine: { Icon: Heart, tint: 'text-rose-400' },
  blossom: { Icon: Flower2, tint: 'text-pink-400' },
};

/**
 * Seasonal decorations switch, shown only while a season runs (outside one
 * there is nothing to turn off). Device-only, like dark mode.
 */
export function SeasonalThemeSwitch() {
  const season = useActiveSeason();
  const [enabled, setEnabled] = useSeasonalThemeEnabled();
  if (!season) return null;
  const { Icon, tint } = SEASON_ICONS[season.id];
  return (
    <div className="flex items-center justify-between gap-3 text-sm text-ink-body">
      <span className="inline-flex flex-wrap items-center gap-x-2">
        <Icon className={`h-4 w-4 ${tint}`} aria-hidden />
        {season.label}
        <span className="block w-full pl-6 text-xs text-ink-muted">
          {season.description} Saved on this device.
        </span>
      </span>
      <Switch label={season.label} checked={enabled} onChange={() => setEnabled(!enabled)} />
    </div>
  );
}
