import { useEffect, useState } from 'react'
import { api, type BuildingDetail, type BuildingSummary } from '../api'

/**
 * Full details (files, storeys, georeferencing) of one building. Reloads when the
 * summary from the list changes, e.g. after a file finished processing or a rename.
 */
export function useBuildingDetail(summary: BuildingSummary | undefined) {
  const [detail, setDetail] = useState<BuildingDetail>()
  const signature = summary && JSON.stringify([summary.name, summary.status, summary.fileCount, summary.placement, summary.layers.map((l) => l.status)])
  const id = summary?.id
  useEffect(() => {
    if (!id) return
    let cancelled = false
    api.getBuilding(id).then((d) => !cancelled && setDetail(d), () => undefined)
    return () => {
      cancelled = true
    }
  }, [id, signature])
  return detail?.id === id ? detail : undefined
}
