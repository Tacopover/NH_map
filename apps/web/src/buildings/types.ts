export type BuildingStatus = 'placed' | 'needs_placement' | 'processing' | 'error'

/** What the building list needs. The full model comes with the API in Phase 2. */
export interface BuildingSummary {
  id: string
  name: string
  status: BuildingStatus
  fileCount: number
}
