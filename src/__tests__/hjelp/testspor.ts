/**
 * Testoppsettet for sporet av hva testene leser (`scripts/testspor.mjs`,
 * `docs/testing.md`). Med `NANOMOL_TESTSPOR` satt til en mappe skriver hver
 * testfil det den og prosessene den starter, leste, til en egen fil der,
 * med testfilens sti på første linje, og hvor lenge testfila tok, til en fil
 * ved siden av (`.varighet`), som delene i CI fordeles etter
 * (`scripts/testvarigheter.ts`). Uten variabelen gjør den ingenting.
 */
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, expect } from 'vitest'

const mappe = process.env.NANOMOL_TESTSPOR
const testfil = expect.getState().testPath

if (mappe && testfil) {
  // Uten den globale `URL`, som jsdom bytter ut.
  const rot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
  const SPOR = resolve(rot, 'scripts/testspor.mjs')
  const fil = resolve(mappe, `${createHash('sha1').update(testfil).digest('hex')}.spor`)
  writeFileSync(fil, `test ${relative(rot, testfil)}\n`)
  const { sporTil } = (await import(/* @vite-ignore */ SPOR)) as { sporTil: (fil: string) => { lagre: () => void } }
  const spor = sporTil(fil)
  process.env.NANOMOL_TESTSPOR_FIL = fil
  if (!process.env.NODE_OPTIONS?.includes(SPOR)) process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --import=${SPOR}`.trim()
  // Fra oppsettet til siste opprydding: importen, før- og etterarbeidet og testene.
  // Klokka hentes nå: en test som lar en falsk klokke stå, skal ikke gi et galt tall.
  const na = process.hrtime.bigint.bind(process.hrtime)
  const start = na()
  afterAll(() => {
    spor.lagre()
    writeFileSync(fil.replace(/\.spor$/, '.varighet'), `${relative(rot, testfil)} ${(Number(na() - start) / 1e9).toFixed(1)}\n`)
  })
}
