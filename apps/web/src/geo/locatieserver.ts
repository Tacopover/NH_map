/** PDOK Locatieserver: free address and place search for the Netherlands. */
const BASE = 'https://api.pdok.nl/bzk/locatieserver/search/v3_1'

export interface PlaceResult {
  id: string
  label: string
  type: string
  lon: number
  lat: number
}

const TYPES = ['adres', 'weg', 'postcode', 'woonplaats', 'gemeente']

function parsePoint(wkt: string): [number, number] {
  const [lon, lat] = wkt.replace(/^POINT\(|\)$/g, '').split(' ').map(Number)
  return [lon, lat]
}

/** Search places in Noord-Holland. Throws on network errors. */
export async function searchPlaces(query: string, signal?: AbortSignal): Promise<PlaceResult[]> {
  const params = new URLSearchParams({
    q: query,
    fl: 'id,weergavenaam,type,centroide_ll',
    rows: '7',
  })
  params.append('fq', 'provincienaam:Noord-Holland')
  params.append('fq', `type:(${TYPES.join(' OR ')})`)
  const res = await fetch(`${BASE}/free?${params}`, { signal })
  if (!res.ok) throw new Error(`Locatieserver ${res.status}`)
  const data = await res.json()
  return data.response.docs.map((d: Record<string, string>) => {
    const [lon, lat] = parsePoint(d.centroide_ll)
    return { id: d.id, label: d.weergavenaam, type: d.type, lon, lat }
  })
}

export interface NearestAddress {
  label: string
  /** Distance (m) from the point to the address. */
  distance: number
}

const reverseCache = new Map<string, Promise<NearestAddress | null>>()

/** Nearest address to a point (PDOK reverse geocoding), cached per ~10 m. */
export function nearestAddress(lon: number, lat: number): Promise<NearestAddress | null> {
  const key = `${lon.toFixed(4)},${lat.toFixed(4)}`
  let hit = reverseCache.get(key)
  if (!hit) {
    const params = new URLSearchParams({ lon: String(lon), lat: String(lat), type: 'adres', rows: '1', fl: 'weergavenaam,afstand' })
    hit = fetch(`${BASE}/reverse?${params}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Locatieserver ${r.status}`))))
      .then((data) => {
        const doc = data.response.docs[0]
        return doc ? { label: doc.weergavenaam as string, distance: Number(doc.afstand) } : null
      })
    hit.catch(() => reverseCache.delete(key))
    reverseCache.set(key, hit)
  }
  return hit
}
