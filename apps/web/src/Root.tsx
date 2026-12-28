import { lazy, Suspense } from 'react'

// Two screens: the map (/) and the detail viewer (/building/<id>/viewer). Each loads only
// its own 3D engine, and going from one to the other is a normal page load, which frees
// all memory of the previous one.
const MapScreen = lazy(() => import('./App'))
const ViewerScreen = lazy(() => import('./viewer/ViewerApp'))

export default function Root() {
  const viewerId = location.pathname.match(/^\/building\/([^/]+)\/viewer\/?$/)?.[1]
  return <Suspense>{viewerId ? <ViewerScreen buildingId={decodeURIComponent(viewerId)} /> : <MapScreen />}</Suspense>
}
