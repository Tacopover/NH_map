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
