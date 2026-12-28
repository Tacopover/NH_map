import { expect, test } from 'vitest'
import { ancestors, buildTree, indexTree, sortStoreys } from './tree'

// The shape viewer files have: class groups (localId null) and objects take turns.
const structure = {
  category: 'IFCPROJECT',
  localId: null,
  children: [
    {
      category: null,
      localId: 1,
      children: [
        {
          category: 'IFCBUILDINGSTOREY',
          localId: null,
          children: [
            {
              category: null,
              localId: 2,
              children: [
                { category: 'IFCWALL', localId: null, children: [{ category: null, localId: 10 }, { category: null, localId: 11 }] },
                {
                  category: 'IFCSTAIR',
                  localId: null,
                  children: [
                    { category: null, localId: 20, children: [{ category: 'IFCRAILING', localId: null, children: [{ category: null, localId: 21 }] }] },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}
const tree = buildTree('m', structure, new Set([10, 11, 21]))

test('building levels are shown directly, elements are grouped by class', () => {
  const project = tree.children[0]
  expect([project.kind, project.category, project.localId]).toEqual(['item', 'IFCPROJECT', 1])
  const storey = project.children[0]
  expect([storey.kind, storey.category]).toEqual(['item', 'IFCBUILDINGSTOREY'])
  expect(storey.children.map((c) => [c.kind, c.category, c.children.length])).toEqual([
    ['class', 'IFCWALL', 2],
    ['class', 'IFCSTAIR', 1],
  ])
})

test('each row knows the objects with geometry under it', () => {
  expect(tree.ids).toEqual([10, 11, 21])
  // A stair without its own geometry still selects its parts.
  expect(indexTree(tree).get(20)!.ids).toEqual([21])
})

test('storeys are sorted by height', () => {
  const storeys = [2, 3, 4].map((localId) => ({ category: null, localId }))
  const file = buildTree('m', { category: 'IFCBUILDINGSTOREY', localId: null, children: storeys }, new Set())
  sortStoreys(file, new Map([[2, 6], [3, -1.2]]))
  expect(file.children.map((n) => n.localId)).toEqual([3, 2, 4])
})

test('ancestors run from the file down', () => {
  const wall = indexTree(tree).get(11)!
  expect(ancestors(wall).map((n) => n.key)).toEqual(['m', 'm/1', 'm/2', 'm/2/IFCWALL'])
})
