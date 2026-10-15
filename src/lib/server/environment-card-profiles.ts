/** One environment-aware entry point for all server/seed profile generation. */
import { getCardProfile, getCardProfiles } from '@/lib/wikipedia';
import { getEnvironmentCardProfileOptions } from './catalogue-source-index';

export async function getEnvironmentCardProfile(title: string) {
  const options = await getEnvironmentCardProfileOptions();
  return options.rarityThresholds ? getCardProfile(title, options) : getCardProfile(title);
}

export async function getEnvironmentCardProfiles(titles: readonly string[]) {
  const options = await getEnvironmentCardProfileOptions();
  return options.rarityThresholds ? getCardProfiles(titles, options) : getCardProfiles(titles);
}
