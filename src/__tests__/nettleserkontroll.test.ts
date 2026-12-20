/**
 * Den nattlige nettleserkontrollen (`src/drift/nettleserkontroll.ts`,
 * `docs/testing.md`): utfallet av forløpene, sammendraget, og at kontrollen
 * ikke kan nå produksjonen, verken gjennom miljøet eller arbeidsflyten.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { barnemiljo, feilet, FORSOK, NATTLIGE_FORLOP, sammendrag, skalProvesIgjen, utfall, type Forlopsresultat, type Forsok } from '../drift/nettleserkontroll'
import { malFor } from './qa/trafikkvakt'

const ROT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const les = (sti: string) => readFileSync(join(ROT, sti), 'utf8')

const forlop = { fil: 'src/__tests__/qa/eksempel.ts', hva: 'Et eksempel' }
const gront: Forsok = { ok: true, sekunder: 61.4 }
const rodt: Forsok = { ok: false, sekunder: 30, slutt: '[eksempel] FEIL E2: fant ikke knappen' }
const med = (...forsok: Forsok[]): Forlopsresultat => ({ forlop, forsok })

describe('utfallet av et forløp', () => {
  it('er grønt på første forsøk, ustabilt når det feilet og så gikk grønt, og feilet når det siste forsøket feilet', () => {
    expect(utfall(med(gront))).toBe('ok')
    expect(utfall(med(rodt, gront))).toBe('ustabil')
    expect(utfall(med(rodt, rodt))).toBe('feilet')
    expect(utfall(med())).toBe('feilet')
  })

  it('prøves én gang til etter en feil, og ikke etter et grønt forsøk eller det siste forsøket', () => {
    expect(FORSOK).toBe(2)
    expect(skalProvesIgjen([rodt])).toBe(true)
    expect(skalProvesIgjen([gront])).toBe(false)
    expect(skalProvesIgjen([rodt, rodt])).toBe(false)
    expect(skalProvesIgjen([rodt, gront])).toBe(false)
  })

  it('gjør natten rød bare når et forløp feilet i begge forsøkene, eller ingenting ble kjørt', () => {
    expect(feilet([med(gront), med(rodt, gront)])).toBe(false)
    expect(feilet([med(gront), med(rodt, rodt)])).toBe(true)
    expect(feilet([])).toBe(true)
  })
})

describe('sammendraget', () => {
  it('sier hva som skjedde, og viser det et feilet forsøk skrev', () => {
    const alt = sammendrag([med(gront)])
    expect(alt).toContain('Alle forløpene gikk grønt på første forsøk.')
    expect(alt).toContain('| `eksempel.ts` | Et eksempel | grønt | 61 s |')
    expect(alt).not.toContain('<details>')

    const ustabilt = sammendrag([med(rodt, gront)])
    expect(ustabilt).toContain('ikke alle på første forsøk')
    expect(ustabilt).toContain('ustabilt (rødt, så grønt) | 30 s + 61 s |')
    expect(ustabilt).toContain('forsøk 1: det siste det skrev')
    expect(ustabilt).toContain('[eksempel] FEIL E2: fant ikke knappen')

    expect(sammendrag([med(rodt, rodt)])).toContain('Minst ett forløp feilet i begge forsøkene.')
    expect(sammendrag([])).toContain('Ingen forløp ble kjørt.')
  })
})

describe('kontrollen når ikke produksjonen', () => {
  it('gir ikke forløpene det som velger produksjonen eller gir tilgang til den', () => {
    const miljo = barnemiljo({
      PATH: '/usr/bin',
      QA_SKJERMBILDER: '/tmp/bilder',
      QA_PRODUKSJON: 'ja',
      APP_URL: 'https://nanomol.no',
      BOOTSTRAP_ADMIN_USERNAME: 'x',
      BOOTSTRAP_ADMIN_PASSWORD: 'x',
      BOOTSTRAP_ADMIN_EMAIL: 'x',
      SUPABASE_ACCESS_TOKEN: 'x',
      SUPABASE_DB_PASSWORD: 'x',
      VITE_SUPABASE_URL: 'https://x.supabase.co',
      UTEN_VERDI: undefined,
    })
    expect(miljo).toEqual({ PATH: '/usr/bin', QA_SKJERMBILDER: '/tmp/bilder' })
    // Det samme valget som nettleserkontrollene gjør (`testmiljo.ts`).
    expect(malFor(miljo)).toEqual({ modus: 'lokal' })
  })

  it('kjører bare forløp som finnes og starter det lokale testmiljøet', () => {
    expect(NATTLIGE_FORLOP.length).toBeGreaterThan(0)
    expect(new Set(NATTLIGE_FORLOP.map((f) => f.fil)).size).toBe(NATTLIGE_FORLOP.length)
    for (const { fil, hva } of NATTLIGE_FORLOP) {
      expect(fil).toMatch(/^src\/__tests__\/qa\/[a-z0-9]+\.ts$/)
      expect(existsSync(join(ROT, fil)), fil).toBe(true)
      expect(les(fil), fil).toMatch(/\b(apneTestmiljo|startLokalDatabase)\(/)
      expect(les(fil), fil).not.toMatch(/QA_PRODUKSJON|APP_URL/)
      expect(hva.length).toBeGreaterThan(10)
    }
  })

  it('kjøres i arbeidsflyten uten hemmeligheter, og en feil følges opp i det samme Issue-et som testkjøringen', () => {
    const flyt = les('.github/workflows/fullstendig-testkjoring.yml')
    const jobb = /\n  nettleser:\n([\s\S]*?)\n  [a-z]+:\n/.exec(flyt)?.[1] ?? ''
    expect(jobb).toContain('npm run -s nettleserkontroll')
    expect(jobb).not.toMatch(/secrets\.|github\.token|GH_TOKEN|QA_PRODUKSJON|APP_URL|SUPABASE/)
    expect(/permissions:\n((?: {6}.*\n)+)/.exec(jobb)?.[1]?.trim()).toBe('contents: read')
    // Playwright i fast versjon, ikke den nyeste.
    expect(jobb).toMatch(/PLAYWRIGHT: playwright@\d+\.\d+\.\d+\n/)
    const oppfolging = flyt.slice(flyt.indexOf('\n  oppfolging:'))
    expect(oppfolging).toMatch(/needs: \[.*\bnettleser\b.*\]/)
    expect(oppfolging).toContain("needs.nettleser.result != 'success'")
  })
})
