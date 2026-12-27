// Runs Typst's WebAssembly build (typst.ts).
import initialise, { TypstCompilerBuilder } from '@myriaddreamin/typst-ts-web-compiler'
import { charactersIn } from './fonts.ts'

/** Something the template points out, and where it ended up: on which page, and how many points from the top and left. */
export interface Mark { kind: string, data: unknown, page: number, y: number, x: number }

export interface Layout {
  marks: Mark[]
  pdf(): Uint8Array
  free(): void
}

export interface Typst {
  /** The code points that its fonts have. */
  characters: Set<number>
  /** Lays out /main.typ. Throws a TypstError if it can't. */
  layout(sources: Record<string, string>, images: Map<string, Uint8Array>): Layout
}

export class TypstError extends Error {}

/** Diagnostics come back as objects in this format. */
const FULL_DIAGNOSTICS = 3
const PAGED = 0
const PDF = 1

let ready: Promise<unknown> | undefined

export async function loadTypst(module: WebAssembly.Module, fonts: Uint8Array[]): Promise<Typst> {
  await (ready ??= initialise({ module_or_path: module }))
  const builder = new TypstCompilerBuilder()
  builder.set_dummy_access_model()
  for (const font of fonts) await builder.add_raw_font(font)
  const compiler = await builder.build()

  return {
    characters: charactersIn(fonts),
    layout(sources, images) {
      compiler.reset_shadow()
      for (const [path, text] of Object.entries(sources)) compiler.add_source(path, text)
      for (const [path, bytes] of images) compiler.map_shadow(path, bytes)
      const world = compiler.snapshot(undefined, '/main.typ', undefined)
      const check = (result: { diagnostics?: Diagnostic[], hasError?: boolean } | undefined) => {
        const errors = (result?.diagnostics ?? []).filter(({ severity }) => severity === 'error')
        if (result?.hasError) {
          world.free()
          throw new TypstError(errors.map(({ message, path, range }) => `${message} (${path} ${range})`).join('\n'))
        }
      }
      check(world.compile(PAGED, FULL_DIAGNOSTICS))
      const [rows] = JSON.parse(world.query(PAGED, '<marks>', 'value')) as [string, unknown, number, number, number][][]
      return {
        marks: rows!.map(([kind, data, page, y, x]) => ({ kind, data, page, y, x })),
        pdf() {
          const artifact = world.get_artifact(PDF, FULL_DIAGNOSTICS)
          check(artifact)
          return artifact.result as Uint8Array
        },
        free: () => world.free(),
      }
    },
  }
}

interface Diagnostic { severity: string, message: string, path: string, range: string }
