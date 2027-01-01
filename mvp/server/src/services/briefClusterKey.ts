/**
 * Cluster key the Brief groups articles by.
 * Uses existing `clusterId` when set; otherwise `solo:{articleId}`.
 */
export function briefClusterKey(article: {
  id: string;
  clusterId: string | null;
}): string {
  const clusterId = article.clusterId?.trim();
  return clusterId && clusterId.length > 0 ? clusterId : `solo:${article.id}`;
}
