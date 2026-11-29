/** Whether a viewer may load or mutate one story (shared, owned, or admin). */
export function mayAddressStory(
  ownerUserId: string | null,
  viewer: { userId: string | null; admin: boolean },
): boolean {
  if (viewer.admin) return true;
  if (ownerUserId === null) return true;
  return ownerUserId === viewer.userId;
}