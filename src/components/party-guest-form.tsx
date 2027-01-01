'use client';

import { useId, useState } from 'react';
import Link from 'next/link';

import { authLandingUrl } from '@/lib/auth-entry';
import { readGuestName } from '@/lib/party-guest';
import { USERNAME_MAX_LENGTH } from '@/lib/username';

/** A friend who opened a group battle's link without an account gives a name and plays. */
export function PartyGuestForm({
  code,
  busy,
  full,
  onJoin,
}: {
  code: string;
  busy: boolean;
  full: boolean;
  onJoin: (name: string) => void;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const id = useId();
  return (
    <form
      className="space-y-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const read = readGuestName(name);
        setError(read.ok ? '' : read.error);
        if (read.ok) onJoin(read.name);
      }}
    >
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        Your name
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={USERNAME_MAX_LENGTH}
          autoComplete="nickname"
          autoCapitalize="words"
          spellCheck={false}
          enterKeyHint="go"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className="min-w-0 flex-1 rounded-lg border border-surface-border bg-surface-sunken p-3 text-ink"
        />
        <button className="btn-primary" disabled={busy || full}>
          Join group
        </button>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
      <p className="text-sm text-ink-muted">
        No account needed. Already a player?{' '}
        <Link href={authLandingUrl('login', `/battle/group/${code}`)} className="underline">
          Sign in
        </Link>
      </p>
    </form>
  );
}
