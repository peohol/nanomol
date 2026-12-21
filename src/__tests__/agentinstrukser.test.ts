/**
 * Agentinstruksene (`AGENTS.md`): én felles inngang for alle kodeagenter.
 * Der det finnes en `CLAUDE.md`, leser Claude Code ikke `AGENTS.md`. I
 * prosjekttrådene, der repoet er en tilleggsmappe, lastes `AGENTS.md` ikke
 * automatisk; prosjektfilene i `docs/prosjekter/` pålegger derfor å lese den først.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROT = join(dirname(fileURLToPath(import.meta.url)), '../..')
const UTENFOR = new Set(['node_modules', '.git', 'dist', 'vendor', 'originaldata'])
const les = (sti: string) => readFileSync(join(ROT, sti), 'utf8')

/** Testen går gjennom hele repoet, så testvalget tar den med for alt (docs/testing.md). */
export const LESER = '**'

/** Alle filer med et av navnene i repoet, som stier fra roten. */
function finn(navn: string[], mappe = ROT): string[] {
  return readdirSync(mappe, { withFileTypes: true }).flatMap((f) => {
    if (f.isDirectory()) return UTENFOR.has(f.name) ? [] : finn(navn, join(mappe, f.name))
    return navn.includes(f.name) ? [relative(ROT, join(mappe, f.name))] : []
  })
}

const AGENTFILER = finn(['AGENTS.md'])

describe('agentinstruksene', () => {
  it('har ingen CLAUDE.md som skygger for AGENTS.md', () => {
    expect(AGENTFILER).toContain('AGENTS.md')
    expect(finn(['CLAUDE.md', 'CLAUDE.local.md'])).toEqual([])
  })

  it('lenker bare til filer som finnes', () => {
    for (const fil of AGENTFILER) {
      for (const [, mål] of les(fil).matchAll(/\]\(([^)#\s]+)\)/g)) {
        expect(existsSync(join(ROT, dirname(fil), mål!)), `${fil} → ${mål}`).toBe(true)
      }
    }
  })

  it('nevner alle underordnede AGENTS.md i rotfilen, så agenter uten automatisk innlasting finner dem', () => {
    const rot = les('AGENTS.md')
    for (const fil of AGENTFILER.filter((f) => f !== 'AGENTS.md')) expect(rot).toContain(fil)
  })

  it('holder rotfilen kort, siden den lastes i hver økt', () => {
    expect(les('AGENTS.md').length).toBeLessThan(8000)
  })

  it('lar hver prosjektfil kreve at AGENTS.md leses først, hver prosjektinstruks peke til en prosjektfil som finnes, og hver områdefil nås fra en prosjektfil', () => {
    const etiketter = Object.keys(JSON.parse(les('.github/prosjektansvar.json')).prosjekter) as string[]
    const omradefiler = etiketter.map((e) => `docs/prosjekter/${e.replace(/^ansvar:/, '')}.md`)
    const instrukser = [...les('docs/prosjektinstrukser.md').matchAll(/```text\n(Følg gjeldende instrukser[^\n]*)\n```/g)].map((b) => b[1]!)
    const prosjektfiler = instrukser.map((instruks) => instruks.match(/(docs\/prosjekter\/[a-z]+\.md) på main/)?.[1])
    expect(prosjektfiler).toEqual(['docs/prosjekter/nanomol.md', 'docs/prosjekter/fag.md'])
    for (const fil of prosjektfiler as string[]) {
      const tekst = les(fil)
      expect(tekst, fil).not.toContain('CLAUDE.md')
      // Claude laster ikke AGENTS.md selv i prosjekttrådene, så prosjektfila må kreve at den leses først.
      expect(tekst, fil).toMatch(/^## Les først\n+Første handling i hver oppgave[^\n]*\n?[^\n]*AGENTS\.md/m)
    }
    // Hver områdefil er selv en prosjektfil eller lenket fra inngangsfila til Nanomol, og ber om å lese den først.
    const nanomol = les('docs/prosjekter/nanomol.md')
    for (const fil of omradefiler.filter((f) => !prosjektfiler.includes(f))) {
      expect(nanomol, fil).toContain(`](${fil.split('/').at(-1)})`)
      expect(les(fil), fil).not.toContain('CLAUDE.md')
      expect(les(fil), fil).toMatch(/\[nanomol\.md\]\(nanomol\.md\), som leses først/)
    }
  })
})
