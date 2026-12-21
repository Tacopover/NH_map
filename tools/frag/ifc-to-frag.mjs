// Convert an IFC file to That Open Fragments (.frag) for the detail viewer.
// Usage: node ifc-to-frag.mjs input.ifc output.frag
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as FRAGS from '@thatopen/fragments'

const [input, output] = process.argv.slice(2)
if (!input || !output) {
  console.error('usage: node ifc-to-frag.mjs input.ifc output.frag')
  process.exit(2)
}

const here = dirname(fileURLToPath(import.meta.url))
const importer = new FRAGS.IfcImporter()
importer.wasm = { absolute: true, path: join(here, 'node_modules/web-ifc') + '/' }
// Some exporters (Revit) have inconsistent face winding.
importer.doubleSidedMaterials = true

const started = Date.now()
const bytes = new Uint8Array(await readFile(input))
const frag = await importer.process({ bytes, raw: false })
await writeFile(output, frag)
console.log(JSON.stringify({ bytes: frag.byteLength, seconds: (Date.now() - started) / 1000 }))
