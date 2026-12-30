-- NEWS-479 sample: shared stories' entries and Breaking items, newest first, topped up
-- with CFP headlines to 1,000. One JSON object per line. Read only.
-- Private stories (they have an owner), removed rows, branches of either, and anything linked to either are left out,
-- so the report can be read outside the VPS.
WITH shared AS (
  SELECT s.id, s.title FROM stories s LEFT JOIN stories h ON h.id = s.hub_id
   WHERE s.owner_user_id IS NULL AND s.removed_at IS NULL
     AND h.owner_user_id IS NULL AND h.removed_at IS NULL
), items AS (
  SELECT 'entry' AS kind, e.id, e.story_id, s.title AS story_title, e.headline AS title,
         concat_ws(E'\n', e.body, array_to_string(e.changes, E'\n')) AS text,
         e.occurred_at AS at, 0 AS tier
    FROM story_entries e JOIN shared s ON s.id = e.story_id
   WHERE e.removed_at IS NULL
  UNION ALL
  SELECT 'breaking', b.id, b.story_id, s.title, b.headline, '', b.occurred_at, 0
    FROM breaking_items b LEFT JOIN shared s ON s.id = b.story_id
   WHERE b.removed_at IS NULL AND NOT b.admin_only AND (b.story_id IS NULL OR s.id IS NOT NULL)
  UNION ALL
  SELECT 'cfp', c.id, c.story_id, s.title, c.title, '', c.roundup_at, 1
    FROM cfp_roundup_items c LEFT JOIN shared s ON s.id = c.story_id
   WHERE c.removed_at IS NULL AND (c.story_id IS NULL OR s.id IS NOT NULL)
), picked AS (
  SELECT * FROM items ORDER BY tier, at DESC, id LIMIT 1000
)
SELECT json_build_object('kind', kind, 'id', id, 'story', story_id, 'storyTitle', story_title,
                         'title', title, 'text', text)
  FROM picked ORDER BY tier, at DESC, id;
