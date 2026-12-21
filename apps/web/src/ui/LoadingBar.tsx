import { t } from '../strings'

/** Thin animated bar at the top of the map while tiles stream in. */
export function LoadingBar({ active }: { active: boolean }) {
  return (
    <div className={active ? 'loading-bar active' : 'loading-bar'} role="progressbar" aria-label={t.loading} aria-busy={active}>
      <div />
    </div>
  )
}
