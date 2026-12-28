import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../strings'
import { ChevronIcon } from '../ui/icons'
import { ancestors, type TreeNode } from './tree'

/** Rows shown at once under one parent; large groups get a "show more" row. */
const PAGE = 100

interface Props {
  roots: TreeNode[]
  selected?: TreeNode
  /** Text for a row; undefined while the name isn't loaded yet. */
  label: (node: TreeNode) => string
  /** Asks for the names of these rows, just before they show. */
  onNamesNeeded: (nodes: TreeNode[]) => void
  onSelect: (node: TreeNode) => void
}

/** The building's structure: file, project, building, storeys, then elements by class. */
export function ModelTree({ roots, selected, label, onNamesNeeded, onSelect }: Props) {
  // Open or closed by hand; other rows are open down to the storeys.
  const [toggled, setToggled] = useState<Map<string, boolean>>(new Map())
  const [limits, setLimits] = useState<Map<string, number>>(new Map())
  const container = useRef<HTMLDivElement>(null)

  // A selection made in the 3D view opens the tree down to that element.
  const [revealed, setRevealed] = useState<string>()
  if (selected && selected.key !== revealed) {
    setRevealed(selected.key)
    const path = ancestors(selected)
    setToggled((old) => new Map([...old, ...path.map((n) => [n.key, true] as const)]))
    setLimits((old) => {
      const next = new Map(old)
      for (const node of [...path, selected]) {
        const index = node.parent?.children.indexOf(node) ?? 0
        if (index >= (next.get(node.parent?.key ?? '') ?? PAGE)) next.set(node.parent!.key, index + 20)
      }
      return next
    })
  }
  useEffect(() => {
    container.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const isOpen = (node: TreeNode) => toggled.get(node.key) ?? isAboveStoreys(node)
  const visibleChildren = (node: TreeNode) => node.children.slice(0, limits.get(node.key) ?? PAGE)

  // All rows on screen, top to bottom.
  const rows = useMemo(() => {
    const list: { node: TreeNode; depth: number; more?: number }[] = []
    const add = (node: TreeNode, depth: number) => {
      list.push({ node, depth })
      if (!isOpen(node)) return
      const shown = visibleChildren(node)
      for (const child of shown) add(child, depth + 1)
      if (shown.length < node.children.length) list.push({ node, depth: depth + 1, more: node.children.length - shown.length })
    }
    // With a single file its own row adds nothing.
    for (const root of roots.length === 1 ? roots[0].children : roots) add(root, 0)
    return list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roots, toggled, limits])

  useEffect(() => {
    onNamesNeeded(rows.filter((r) => !r.more && r.node.kind === 'item').map((r) => r.node))
  }, [rows, onNamesNeeded])

  return (
    <div className="model-tree" ref={container}>
      {rows.map(({ node, depth, more }) => {
        const indent = { paddingLeft: depth * 14 }
        if (more) {
          return (
            <div key={`${node.key}/more`} className="tree-row" style={indent}>
              <span className="tree-toggle" />
              <button
                className="link-button"
                onClick={() => setLimits((old) => new Map(old).set(node.key, (old.get(node.key) ?? PAGE) + 5 * PAGE))}
              >
                {t.viewer.more(more)}
              </button>
            </div>
          )
        }
        const text = label(node)
        const open = isOpen(node)
        const current = node === selected
        return (
          <div key={node.key} className={current ? 'tree-row selected' : 'tree-row'} style={indent}>
            {node.children.length ? (
              <button
                className={open ? 'tree-toggle open' : 'tree-toggle'}
                aria-expanded={open}
                aria-label={open ? t.viewer.collapse(text) : t.viewer.expand(text)}
                onClick={() => setToggled((old) => new Map(old).set(node.key, !open))}
              >
                <ChevronIcon dir="right" />
              </button>
            ) : (
              <span className="tree-toggle" />
            )}
            <button className="tree-label" aria-current={current} title={text} onClick={() => onSelect(node)}>
              {text}
            </button>
          </div>
        )
      })}
    </div>
  )
}

/** Files, projects, sites and buildings start open, so the storeys show right away. */
function isAboveStoreys(node: TreeNode): boolean {
  return node.kind === 'file' || (node.kind === 'item' && ['IFCPROJECT', 'IFCSITE', 'IFCBUILDING'].includes(node.category))
}
