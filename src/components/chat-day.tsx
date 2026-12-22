import { chatDay } from '@/lib/format';

/** The day above the first message of each day, in guild chat and conversations. */
export function ChatDay({ value, previous }: { value: string; previous?: string }) {
  const day = chatDay(value, previous);
  return day ? <p className="my-3 text-center text-xs text-ink-muted">{day}</p> : null;
}
