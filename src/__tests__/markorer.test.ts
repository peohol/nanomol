/**
 * Oppmerksomhetsmarkørene (#738): tekstene og at stilene alltid er lastet.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { antall, arter, beskrivelse, kunneIkkeSjekkes, linje, oppfolging, opplisting, settOvenfra, usett } from '../components/markor/markering'

const kilde = (sti: string) => readFileSync(fileURLToPath(new URL(sti, import.meta.url)), 'utf8')

describe('markeringene', () => {
  it('har to arter, med det som krever oppfølging først', () => {
    expect(arter([usett('a'), oppfolging('b')])).toEqual(['oppfolging', 'usett'])
    expect(arter([usett('a')])).toEqual(['usett'])
    expect(arter([])).toEqual([])
  })

  it('bruker den korte teksten over der markeringen ble utløst', () => {
    expect(settOvenfra(oppfolging('FEST og PubChem bør ses over', '2 datakilder bør ses over'))).toEqual(oppfolging('2 datakilder bør ses over'))
    expect(settOvenfra(usett('Nye kommentarer på én idé'))).toEqual(usett('Nye kommentarer på én idé'))
  })

  it('holder linja under et valg kort', () => {
    expect(linje(['A'])).toBe('A')
    expect(linje(['A', 'B'])).toBe('A · B')
    expect(linje(['A', 'B', 'C', 'D'])).toBe('A · B · 2 til')
  })

  it('beskriver alt for skjermlesere, med artens navn, uten å gjenta samme tekst', () => {
    expect(beskrivelse([usett('Nye kommentarer på 2 idéer'), oppfolging('1 invitasjon venter på svar'), oppfolging('1 invitasjon venter på svar')])).toBe(
      'Krever oppfølging: 1 invitasjon venter på svar. Nytt: Nye kommentarer på 2 idéer.',
    )
    expect(beskrivelse([])).toBe('')
  })

  it('gjør en sjekk som feilet til noe som krever oppfølging', () => {
    expect(kunneIkkeSjekkes('Invitasjonene')).toEqual(oppfolging('Invitasjonene kunne ikke sjekkes'))
  })

  it('teller og lister på norsk', () => {
    expect(antall(1, 'invitasjon', 'invitasjoner')).toBe('1 invitasjon')
    expect(antall(3, 'invitasjon', 'invitasjoner')).toBe('3 invitasjoner')
    expect(opplisting(['A', 'B', 'C'])).toBe('A, B og C')
    expect(opplisting(['A'])).toBe('A')
  })
})

describe('stilene for markørene', () => {
  it('lastes alltid fra main.tsx, ikke med en funksjon som lastes ved behov', () => {
    expect(kilde('../main.tsx')).toContain("import './styles/markorer.css'")
    // Ingen andre stilark definerer markørene, så de aldri avhenger av hva som er åpnet.
    const andre = readdirSync(fileURLToPath(new URL('../styles/', import.meta.url))).filter(
      (f) => f.endsWith('.css') && f !== 'markorer.css' && /\.(markor|hjornemarkorer|markorlinje|nyprikk)\b/.test(kilde(`../styles/${f}`)),
    )
    expect(andre).toEqual([])
  })

  it('tegner menyikonet som tre like streker uten prikk', async () => {
    const { IKONER } = await import('../components/ikon/register')
    const meny = IKONER.menu
    expect(meny.parts).toHaveLength(1)
    expect(meny.parts[0]).toMatchObject({ t: 'path', a: { d: 'M4 7h16M4 12h16M4 17h16' } })
  })
})
