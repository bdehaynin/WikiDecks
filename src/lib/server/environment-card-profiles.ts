/** One environment-aware entry point for all server/seed profile generation. */
import { getCardProfile, getCardProfiles } from '@/lib/wikipedia';
import {
  getEnvironmentCardProfileOptions,
  type SourceIndexArticle,
} from './catalogue-source-index';

export async function getEnvironmentCardProfile(title: string) {
  const options = await getEnvironmentCardProfileOptions();
  return options.rarityThresholds ? getCardProfile(title, options) : getCardProfile(title);
}

export async function getEnvironmentCardProfiles(titles: readonly string[]) {
  const options = await getEnvironmentCardProfileOptions();
  return options.rarityThresholds ? getCardProfiles(titles, options) : getCardProfiles(titles);
}

/** Batch hydration of articles sampled from the verified source snapshot. */
export async function getSourceIndexCardProfiles(articles: readonly SourceIndexArticle[]) {
  const options = await getEnvironmentCardProfileOptions();
  if (!options.sourceIndexSnapshotId) throw new Error('Source index is not active.');
  return getCardProfiles(
    articles.map((article) => article.wikiTitle),
    {
      ...options,
      sourceIndexPageviews: new Map(articles.map((article) => [article.pageId, article.views])),
    },
  );
}
