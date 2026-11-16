/** One environment-aware entry point for all server/seed profile generation. */
import { getCardProfile, getCardProfiles, type CardProfileOptions } from '@/lib/wikipedia';
import { getEnvironmentCardProfileOptions } from './catalogue-source-index';

/** Per-call data the caller already has (for example index pageviews). */
export type CardProfileHints = Pick<
  CardProfileOptions,
  | 'knownPageviews'
  | 'pageviewVerification'
  | 'batchSummary'
  | 'profileConcurrency'
  | 'qualityRetries'
  | 'withImageFileCategories'
  | 'prefetchRevisions'
  | 'onMetrics'
  | 'onProfile'
>;

export async function getEnvironmentCardProfile(title: string) {
  const options = await getEnvironmentCardProfileOptions();
  return options.rarityThresholds ? getCardProfile(title, options) : getCardProfile(title);
}

export async function getEnvironmentCardProfiles(
  titles: readonly string[],
  hints: CardProfileHints = {},
) {
  const options = await getEnvironmentCardProfileOptions();
  // Hints apply with or without an active source index; `options` is empty without one.
  const merged = { ...options, ...hints };
  return Object.keys(merged).length ? getCardProfiles(titles, merged) : getCardProfiles(titles);
}
