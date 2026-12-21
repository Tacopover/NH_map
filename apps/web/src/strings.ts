/** All user-facing text in one place, so a Dutch translation can be added later. */
export const t = {
  appName: 'NH Map',
  search: {
    placeholder: 'Search address or place…',
    noResults: 'No results in Noord-Holland',
    failed: 'Address search is not available right now',
  },
  baseLayer: { label: 'Base layer', map: 'Map', aerial: 'Aerial' },
  addBuilding: 'Add building',
  addBuildingSoon: 'Uploading IFC files comes in the next phase',
  buildings: {
    title: 'Buildings',
    filter: 'Filter by name…',
    empty: 'No buildings yet',
    emptyHint: 'Add your first building to place it on the map.',
    noMatch: 'No buildings match this filter',
    collapse: 'Hide building list',
    expand: 'Show building list',
    files: (n: number) => (n === 1 ? '1 file' : `${n} files`),
    status: {
      placed: 'Placed',
      needs_placement: 'Needs placement',
      processing: 'Processing',
      error: 'Error',
    },
  },
  controls: {
    home: 'Province view',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    north: 'Reset to north',
    rd: 'RD',
  },
  loading: 'Loading map data',
  errors: {
    mapFailed: 'The map could not be loaded. Check your connection and reload the page.',
    tileFailed: (source: string) => `Some map data could not be loaded (${source}).`,
  },
}
