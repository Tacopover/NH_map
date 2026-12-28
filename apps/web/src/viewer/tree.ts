import type { SpatialTreeItem } from '@thatopen/fragments'

/** One row of the spatial tree. */
export interface TreeNode {
  key: string
  modelId: string
  /** file: a whole IFC file; class: a group of elements of one class; item: one IFC object. */
  kind: 'file' | 'class' | 'item'
  /** IFC class in capitals, as the viewer file stores it (e.g. IFCWALL). */
  category: string
  localId: number | null
  children: TreeNode[]
  /** The objects with geometry in this node, itself included. */
  ids: number[]
  parent?: TreeNode
}

/** Levels of the building itself: shown as they are, not grouped by class. */
const SPATIAL = new Set(['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY'])

/**
 * Turn the file's structure into tree rows. The viewer file alternates class groups and
 * objects; the groups are only kept for elements ("IfcWall (12)").
 */
export function buildTree(modelId: string, root: SpatialTreeItem, withGeometry: Set<number>): TreeNode {
  const file: TreeNode = { key: modelId, modelId, kind: 'file', category: '', localId: null, children: [], ids: [] }

  const add = (parent: TreeNode, item: SpatialTreeItem, category: string) => {
    if (item.localId === null) {
      const cls = item.category ?? category
      let target = parent
      if (!SPATIAL.has(cls)) {
        target = { key: `${parent.key}/${cls}`, modelId, kind: 'class', category: cls, localId: null, children: [], ids: [], parent }
        parent.children.push(target)
      }
      for (const child of item.children ?? []) add(target, child, cls)
      if (target !== parent) push(parent.ids, target.ids)
      return
    }
    const node: TreeNode = {
      key: `${modelId}/${item.localId}`,
      modelId,
      kind: 'item',
      category: item.category ?? category,
      localId: item.localId,
      children: [],
      ids: withGeometry.has(item.localId) ? [item.localId] : [],
      parent,
    }
    parent.children.push(node)
    for (const child of item.children ?? []) add(node, child, node.category)
    push(parent.ids, node.ids)
  }
  add(file, root, '')
  return file
}

/** Append without spreading: files can hold more elements than a call can take arguments. */
function push(target: number[], more: number[]) {
  for (const id of more) target.push(id)
}

/** Put the storeys of a building in order of height, lowest first. */
export function sortStoreys(root: TreeNode, elevations: Map<number, number>): void {
  const height = (n: TreeNode) => elevations.get(n.localId ?? -1) ?? Infinity
  const stack = [root]
  while (stack.length) {
    const node = stack.pop()!
    if (node.category === 'IFCBUILDINGSTOREY') continue
    // Array sorting is stable, so rows without a height keep their order, after the others.
    node.children.sort((a, b) => (height(a) === height(b) ? 0 : height(a) - height(b)))
    stack.push(...node.children)
  }
}

/** All rows from the top down to this node, without the node itself. */
export function ancestors(node: TreeNode): TreeNode[] {
  const list: TreeNode[] = []
  for (let p = node.parent; p; p = p.parent) list.unshift(p)
  return list
}

/** Every single object in the tree by its local id. */
export function indexTree(root: TreeNode): Map<number, TreeNode> {
  const index = new Map<number, TreeNode>()
  const stack = [root]
  while (stack.length) {
    const node = stack.pop()!
    if (node.localId !== null) index.set(node.localId, node)
    for (const child of node.children) stack.push(child)
  }
  return index
}
