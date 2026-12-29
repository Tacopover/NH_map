import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type BuildingDetail, type ElementInfo, type ModelInfo } from '../api'
import { PropertyView } from '../inspect/PropertyView'
import { t } from '../strings'
import { ChevronIcon } from '../ui/icons'
import { LoadingBar } from '../ui/LoadingBar'
import { ToastProvider } from '../ui/Toasts'
import { useToast } from '../ui/toastContext'
import { BuildingScene, type PickedElement } from './buildingScene'
import { ModelTree } from './ModelTree'
import { indexTree, type TreeNode } from './tree'

/** How far one file is: 0..1 while downloading, then preparing, ready or failed. */
type FileState = number | 'preparing' | 'ready' | 'failed'

interface Info {
  key: string
  element?: ElementInfo
}

export default function ViewerApp({ buildingId }: { buildingId: string }) {
  return (
    <ToastProvider>
      <Viewer buildingId={buildingId} />
    </ToastProvider>
  )
}

function Viewer({ buildingId }: { buildingId: string }) {
  const toast = useToast()
  const container = useRef<HTMLDivElement>(null)
  const scene = useRef<BuildingScene>(undefined)
  const [building, setBuilding] = useState<BuildingDetail>()
  const [problem, setProblem] = useState<string>()
  const [files, setFiles] = useState<Record<string, FileState>>({})
  const [trees, setTrees] = useState<TreeNode[]>([])
  const index = useRef(new Map<string, Map<number, TreeNode>>())
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const [selected, setSelected] = useState<TreeNode>()
  const [isolated, setIsolated] = useState(false)
  const [info, setInfo] = useState<Info>()
  // Object names by tree key; '' means asked for, but the IFC has none.
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map())
  const asked = useRef(new Set<string>())
  const [classes, setClasses] = useState<ReadonlyMap<string, string>>(new Map())

  // Latest click handler, so the 3D view never sees stale state.
  const onPickRef = useRef<(hit: PickedElement | undefined) => void>(() => undefined)
  // Don't take the camera away from someone who is already looking around.
  const userMoved = useRef(false)

  // Load the building and all its files.
  useEffect(() => {
    let cancelled = false
    const setFile = (id: string, state: FileState) => !cancelled && setFiles((old) => ({ ...old, [id]: state }))

    async function loadFile(view: BuildingScene, m: ModelInfo, origin: [number, number, number]): Promise<TreeNode | undefined> {
      setFile(m.id, 0)
      try {
        const tree = await view.load(m, origin, (f) => setFile(m.id, f < 1 ? Math.floor(f * 20) / 20 : 'preparing'))
        if (cancelled) return
        index.current.set(m.id, indexTree(tree))
        setFile(m.id, 'ready')
        api.getClasses(m.id).then(
          (list) => !cancelled && setClasses((old) => new Map([...old, ...list.map((c) => [c.toUpperCase(), c] as const)])),
          () => undefined, // the tree falls back to a simpler spelling
        )
        return tree
      } catch (e) {
        if (cancelled) return
        console.error(`Could not load ${m.fileName}`, e)
        setFile(m.id, 'failed')
        toast(t.viewer.fileFailed(m.fileName), 'error')
      }
    }

    async function start() {
      let detail: BuildingDetail
      try {
        detail = await api.getBuilding(buildingId)
      } catch (e) {
        if (!cancelled) setProblem(/not found/i.test((e as Error).message) ? t.viewer.notFound : t.viewer.unavailable)
        return
      }
      if (cancelled) return
      setBuilding(detail)
      document.title = `${detail.name} – ${t.appName}`
      const usable = detail.models.filter((m) => m.fragUrl)
      if (!usable.length || !detail.origin) {
        setProblem(t.viewer.noFiles)
        return
      }
      let view: BuildingScene
      try {
        view = new BuildingScene(container.current!)
      } catch (e) {
        console.error(e)
        setProblem(t.viewer.noWebgl)
        return
      }
      scene.current = view
      // For debugging and end-to-end tests.
      ;(window as unknown as { nhViewer: BuildingScene }).nhViewer = view
      view.onPick = (hit) => onPickRef.current(hit)
      let shown = false
      await Promise.all(
        usable.map(async (m) => {
          const tree = await loadFile(view, m, detail.origin!)
          if (!tree || cancelled) return
          // Keep the order of the file list, whichever file is ready first.
          setTrees((old) => usable.flatMap((u) => [...old, tree].find((x) => x.modelId === u.id) ?? []))
          if (!shown) {
            shown = true
            await view.fit(undefined, false)
          }
        }),
      )
      if (shown && !cancelled && !userMoved.current) await view.fit(undefined, false)
    }
    start()
    return () => {
      cancelled = true
      scene.current?.dispose()
      scene.current = undefined
    }
  }, [buildingId, toast])

  const select = useCallback((node: TreeNode | undefined) => {
    setSelected(node)
    scene.current?.highlight(node && { modelId: node.modelId, ids: node.ids })
  }, [])

  useEffect(() => {
    onPickRef.current = (hit) => select(hit && index.current.get(hit.modelId)?.get(hit.localId))
  }, [select])

  // Properties of a single selected object.
  const infoKey = selected?.kind === 'item' ? selected.key : undefined
  useEffect(() => {
    if (!selected || !infoKey) return
    let cancelled = false
    const load = async (): Promise<ElementInfo | undefined> => {
      const guid = await scene.current?.globalId(selected.modelId, selected.localId!)
      return guid ? api.getElement(selected.modelId, guid) : undefined
    }
    load().then(
      (element) => !cancelled && setInfo({ key: infoKey, element }),
      () => !cancelled && setInfo({ key: infoKey }), // e.g. the project itself, which has no properties here
    )
    return () => {
      cancelled = true
    }
  }, [selected, infoKey])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && select(undefined)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [select])

  const loadNames = useCallback((nodes: TreeNode[]) => {
    const byModel = new Map<string, TreeNode[]>()
    for (const node of nodes) {
      if (asked.current.has(node.key)) continue
      asked.current.add(node.key)
      byModel.set(node.modelId, [...(byModel.get(node.modelId) ?? []), node])
    }
    for (const [modelId, list] of byModel) {
      scene.current?.names(modelId, list.map((n) => n.localId!)).then(
        (found) => setNames((old) => new Map([...old, ...list.map((n) => [n.key, found.get(n.localId!) ?? ''] as const)])),
        (e) => console.error('Could not read names', e),
      )
    }
  }, [])

  const className = (category: string) => classes.get(category) ?? `Ifc${category.slice(3, 4)}${category.slice(4).toLowerCase()}`
  const fileName = (modelId: string) => building?.models.find((m) => m.id === modelId)?.fileName ?? ''
  const label = (node: TreeNode): string => {
    if (node.kind === 'file') return fileName(node.modelId)
    if (node.kind === 'class') return `${className(node.category)} (${node.children.length.toLocaleString('nl-NL')})`
    return names.get(node.key) || className(node.category)
  }

  const showAll = () => {
    for (const id of hidden) scene.current?.setFileVisible(id, true)
    setHidden(new Set())
    setIsolated(false)
    scene.current?.showAll()
  }
  const toggleFile = (id: string, visible: boolean) => {
    scene.current?.setFileVisible(id, visible)
    setHidden((old) => {
      const next = new Set(old)
      if (visible) next.delete(id)
      else next.add(id)
      return next
    })
    if (!visible && selected?.modelId === id) select(undefined)
  }

  const states = Object.values(files)
  const busy = !problem && (!building || states.some((s) => typeof s === 'number' || s === 'preparing'))
  const current = info && info.key === infoKey ? info : undefined
  const markMoved = () => {
    userMoved.current = true
  }

  return (
    <div className="app viewer">
      <header className="viewer-bar">
        <a className="secondary-button" href={building ? `/?building=${building.id}` : '/'} title={t.viewer.toMapHint}>
          <ChevronIcon dir="left" />
          {t.viewer.toMap}
        </a>
        <h1>{building?.name}</h1>
        <div className="spacer" />
        <button className="secondary-button" disabled={!trees.length} title={t.viewer.fitHint} onClick={() => scene.current?.fit()}>
          {t.viewer.fit}
        </button>
        <button
          className="secondary-button"
          disabled={!selected?.ids.length}
          title={t.viewer.isolateHint}
          onClick={() => {
            setIsolated(true)
            scene.current?.isolate({ modelId: selected!.modelId, ids: selected!.ids })
            // It is all there is to see now, so show it in its own colours.
            scene.current?.highlight(undefined)
          }}
        >
          {t.viewer.isolate}
        </button>
        <button className="secondary-button" disabled={!isolated && !hidden.size} title={t.viewer.showAllHint} onClick={showAll}>
          {t.viewer.showAll}
        </button>
      </header>

      <aside className="viewer-side left" aria-label={t.viewer.model}>
        <h2 className="section-title">{t.viewer.files}</h2>
        <ul className="file-list toggles">
          {building?.models.map((m) => (
            <li key={m.id}>
              <label>
                <input
                  type="checkbox"
                  aria-label={t.inspect.showFile(m.fileName)}
                  checked={files[m.id] === 'ready' && !hidden.has(m.id)}
                  disabled={files[m.id] !== 'ready'}
                  onChange={(e) => toggleFile(m.id, e.target.checked)}
                />
                <span className="file-name" title={m.fileName}>
                  {m.fileName}
                </span>
              </label>
              <span className="chips">
                {m.discipline && <span className="chip">{m.discipline}</span>}
                <FileStatus model={m} state={files[m.id]} />
              </span>
            </li>
          ))}
        </ul>
        {trees.length > 0 && (
          <>
            <h2 className="section-title">{t.viewer.model}</h2>
            <ModelTree
              roots={trees}
              selected={selected}
              label={label}
              onNamesNeeded={loadNames}
              onSelect={(node) => {
                markMoved()
                select(node)
                if (node.ids.length) scene.current?.fit({ modelId: node.modelId, ids: node.ids })
              }}
            />
          </>
        )}
      </aside>

      <main className="viewer-canvas" ref={container} onPointerDown={markMoved} onWheel={markMoved}>
        <LoadingBar active={busy} />
        {problem && <p className="viewer-message card">{problem}</p>}
        {trees.length > 0 && <p className="viewer-hint muted small">{t.viewer.hint}</p>}
      </main>

      <aside className="viewer-side right" aria-label={t.viewer.properties}>
        <h2 className="section-title">{t.viewer.properties}</h2>
        {!selected ? (
          <p className="muted empty-props">{t.viewer.noSelection}</p>
        ) : (
          <>
            {selected.kind !== 'item' || (current && !current.element) ? (
              <p className="selection-title">{label(selected)}</p>
            ) : current?.element ? (
              <PropertyView key={current.key} element={current.element} fileName={fileName(selected.modelId)} />
            ) : (
              <p className="muted">{t.inspect.loading}</p>
            )}
            {selected.ids.length !== 1 && (
              <p className="muted small">{selected.ids.length ? t.viewer.selected(selected.ids.length) : t.viewer.noGeometry}</p>
            )}
          </>
        )}
      </aside>
    </div>
  )
}

function FileStatus({ model, state }: { model: ModelInfo; state?: FileState }) {
  if (state === 'ready') return model.elementCount == null ? null : <span className="muted small">{t.inspect.elements(model.elementCount)}</span>
  if (state === 'failed') return <span className="chip chip-error">{t.viewer.failed}</span>
  if (state === 'preparing') return <span className="chip">{t.viewer.preparing}</span>
  if (typeof state === 'number') return <span className="chip">{t.viewer.loadingFile(Math.round(state * 100))}</span>
  if (model.fragUrl) return null
  const processing = (model.status !== 'done' && model.status !== 'error') || model.viewerStatus === 'running'
  return <span className={processing ? 'chip' : 'chip chip-error'} title={model.viewerError ?? undefined}>{processing ? t.viewer.notReady : t.viewer.noFile}</span>
}
