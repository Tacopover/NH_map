/** Client for the NH Map API (services/api). */

export type BuildingStatus = 'placed' | 'needs_placement' | 'processing' | 'error'
export type ModelStatus = 'queued' | 'reading' | 'geometry' | 'tiles' | 'viewer' | 'done' | 'error'
export type PlacementSource = 'map_conversion' | 'rd_coordinates' | 'site_latlon' | 'manual'

/** A file's nudge relative to its building, in the building's own (rotated) axes. */
export interface Offset {
  x: number
  y: number
  z: number
  rotationDeg: number
}

export interface BuildingPlacement {
  rdX: number
  rdY: number
  napZ: number
  rotationDeg: number
  source: PlacementSource
  /** Ellipsoidal height minus NAP at this spot (NLGEO2018). */
  geoidOffset: number
  geoidExact: boolean
}

/** What the map needs to draw one IFC file. */
export interface ModelLayer {
  id: string
  fileName: string
  status: ModelStatus
  discipline: string | null
  tilesetUrl: string | null
  offset: Offset
  /** Outline seen from above, metres around the building origin. */
  footprint: [number, number][] | null
}

export interface BuildingSummary {
  id: string
  name: string
  status: BuildingStatus
  fileCount: number
  placement: BuildingPlacement | null
  layers: ModelLayer[]
}

export interface Storey {
  global_id: string
  name: string
  elevation: number | null
}

export interface ModelInfo {
  id: string
  buildingId: string
  fileName: string
  fileSize: number
  status: ModelStatus
  error: string | null
  schema: string | null
  projectName: string | null
  discipline: string | null
  georefSource: PlacementSource | null
  georeference: { rdX: number; rdY: number; napZ: number; rotationDeg: number } | null
  storeys: Storey[]
  grossFloorArea: number | null
  elementCount: number | null
  shellElementCount: number | null
  tilesBytes: number | null
  footprint: [number, number][] | null
  bounds: [[number, number, number], [number, number, number]] | null
  processingSeconds: number | null
  offset: Offset
  tilesetUrl: string | null
  fragUrl: string | null
  /** File for the detail viewer; null while the IFC itself is still being processed. */
  viewerStatus: 'running' | 'done' | 'error' | null
  /** Why the viewer file could not be made. */
  viewerError: string | null
}

export interface BuildingDetail extends BuildingSummary {
  nameIsAuto: boolean
  origin: [number, number, number] | null
  models: ModelInfo[]
}

export interface ElementInfo {
  globalId: string
  modelId: string
  ifcClass: string
  name: string | null
  typeName: string | null
  storey: string | null
  attributes: Record<string, unknown>
  psets: Record<string, Record<string, unknown>>
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`
    try {
      detail = (await res.json()).detail ?? detail
    } catch {
      /* not JSON */
    }
    throw new Error(detail)
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

export const api = {
  listBuildings: () => request<BuildingSummary[]>('GET', '/api/buildings'),
  getBuilding: (id: string) => request<BuildingDetail>('GET', `/api/buildings/${id}`),
  createBuilding: (name?: string) => request<BuildingDetail>('POST', '/api/buildings', { name }),
  updateBuilding: (
    id: string,
    patch: { name?: string; placement?: Omit<BuildingPlacement, 'source' | 'geoidOffset' | 'geoidExact'> & { source?: PlacementSource } },
  ) =>
    request<BuildingDetail>('PATCH', `/api/buildings/${id}`, patch),
  updateModel: (id: string, patch: { discipline?: string; offset?: Offset }) =>
    request<ModelInfo>('PATCH', `/api/models/${id}`, patch),
  /** NAP -> ellipsoid offset at an RD point (NLGEO2018). */
  geoid: (rdX: number, rdY: number) =>
    request<{ geoidOffset: number; geoidExact: boolean }>('GET', `/api/geo/geoid?rdX=${rdX.toFixed(1)}&rdY=${rdY.toFixed(1)}`),
  /** Make the missing viewer files again, without a new upload. */
  retryViewerFiles: (id: string) => request<BuildingDetail>('POST', `/api/buildings/${id}/viewer-files`),
  deleteBuilding: (id: string) => request<void>('DELETE', `/api/buildings/${id}`),
  /** IFC classes in a file, spelled as in the IFC schema (IfcWallStandardCase). */
  getClasses: (modelId: string) => request<string[]>('GET', `/api/models/${modelId}/classes`),
  getElement: (modelId: string, globalId: string) =>
    request<ElementInfo>('GET', `/api/models/${modelId}/elements/${encodeURIComponent(globalId)}`),

  /** Upload IFC files to a building; reports upload progress 0..1 per file. */
  uploadFile(buildingId: string, file: File, onProgress: (fraction: number) => void): Promise<ModelInfo> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', `/api/buildings/${buildingId}/models`)
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress(1)
          resolve(JSON.parse(xhr.responseText)[0])
        } else {
          let detail = `${xhr.status} ${xhr.statusText}`
          try {
            detail = JSON.parse(xhr.responseText).detail ?? detail
          } catch {
            /* not JSON */
          }
          reject(new Error(detail))
        }
      }
      xhr.onerror = () => reject(new Error('Network error'))
      const form = new FormData()
      form.append('files', file)
      xhr.send(form)
    })
  },
}
