import { cn } from '@/lib/cn';

/** The bar behind a page's section tabs: every page with sections uses this one look. */
export const SECTION_TABS =
  'flex w-full gap-1 rounded-xl bg-surface-sunken p-1 ring-1 ring-inset ring-surface-border sm:w-fit';

/** One tab in that bar. */
export function sectionTab(active: boolean): string {
  return cn(
    'flex-1 whitespace-nowrap rounded-lg px-1.5 py-1.5 text-center text-sm font-medium transition-colors max-[359px]:px-0.5 max-[359px]:text-xs sm:flex-none sm:px-3',
    active ? 'bg-surface-raised text-ink shadow' : 'text-ink-muted hover:text-ink-body',
  );
}
