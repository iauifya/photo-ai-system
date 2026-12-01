import { eventHandler, setHeader } from 'h3'
import { requireCurrentUser } from '../../auth/current-user'
import { listAlbums } from '../../repositories/collections'
import { getDatabasePool } from '../../utils/db'
import { normalizeApiContractError } from '../../utils/api-error'

export default eventHandler(async event => {
  try {
    setHeader(event, 'Cache-Control', 'private, no-store')
    const user = await requireCurrentUser(event)
    const db = getDatabasePool()
    const [tags, albums] = await Promise.all([
      db.query<{ label: string }>(
        `SELECT t.name AS label FROM public.photo_tags pt
         JOIN tags t ON t.id=pt.tag_id
         JOIN public.photos p ON p.id=pt.photo_id AND p.user_id=pt.user_id
         WHERE pt.user_id=$1 AND p.status='active' AND pt.is_active
           AND (t.owner_user_id IS NULL OR t.owner_user_id=$1)
         UNION
         SELECT s.text FROM public.ai_tag_suggestions s
         JOIN public.photos p ON p.id=s.photo_id AND p.user_id=s.user_id
         WHERE s.user_id=$1 AND p.status='active' AND s.is_active
         ORDER BY label`, [user.id]),
      listAlbums(db, user.id)
    ])
    return { tags: tags.rows.map(row => row.label), albums }
  } catch (error) { return normalizeApiContractError(event, error) }
})
