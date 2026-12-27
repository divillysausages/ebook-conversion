import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { licences, PANDOC, TYPST } from '../../../scripts/licences.ts'
import { host } from '../../cli/host.ts'
import { loadPandoc } from '../../core/pandoc.ts'
import { loadTypst } from '../../core/typst.ts'

test('the licences say which versions are on the page, and where their source code is', async () => {
  assert.equal((await loadPandoc(await host.pandoc())).version, PANDOC)
  const typst = await loadTypst(await host.typst(), [await host.font('merriweather/Regular.ttf')])
  typst.layout({ '/main.typ': `#assert.eq(sys.version, version(${TYPST.replaceAll('.', ', ')}))#metadata(())<marks>` }, new Map()).free()
  assert.ok(licences().includes(`https://github.com/jgm/pandoc/tree/${PANDOC}`))
})

test('the licences cover every package on the page', () => {
  const { dependencies } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'))
  for (const name of [...Object.keys(dependencies), 'svelte', 'pdfjs-dist', 'fzstd']) assert.ok(licences().includes(`\n${name}\n====`) || name.includes('typst'), name)
  assert.doesNotMatch(licences(), /={3,}\n\n\s*\n\n/, 'one is empty')
})
