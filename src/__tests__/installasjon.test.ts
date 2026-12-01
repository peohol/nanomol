/**
 * Installasjonen som app (docs/installasjon.md).
 *
 * Chrome på Android installerer OUSFAR som en egen app bare når manifestet og
 * ikonene holder; ellers lager den en snarvei som åpnes med nettleserlinjen
 * over appen. Det ser ikke feil ut noe sted før noen installerer på en
 * telefon, så reglene kontrolleres her.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { beskyttetSti } from '../auth/vegg'

const ROT = resolve(__dirname, '../..')
const PUBLIC = resolve(ROT, 'public')
const index = readFileSync(resolve(ROT, 'index.html'), 'utf8')
const manifestsrc = index.match(/<link rel="manifest" href="([^"]+)"/)?.[1]

/** Adressen appen publiseres på; bare opphavet og stiene betyr noe her. */
const SIDE = 'https://ousfar.example/'

interface Ikon {
  src: string
  sizes: string
  type: string
  purpose?: string
}

interface Manifest {
  id?: string
  name?: string
  short_name?: string
  start_url: string
  scope: string
  display: string
  icons: Ikon[]
}

const manifestUrl = new URL(manifestsrc ?? '', SIDE)
const manifest = JSON.parse(readFileSync(resolve(PUBLIC, `.${manifestUrl.pathname}`), 'utf8')) as Manifest
const startUrl = new URL(manifest.start_url, manifestUrl)
const ikonfil = (ikon: Ikon) => resolve(PUBLIC, `.${new URL(ikon.src, manifestUrl).pathname}`)
const formal = (ikon: Ikon) => (ikon.purpose ?? 'any').split(/\s+/)

/** Bredden, høyden og fargen øverst til venstre i en PNG (RGB eller RGBA, 8 bit). */
function lesPng(fil: string): { bredde: number; hoyde: number; hjorne: string } {
  const data = readFileSync(fil)
  expect(data.subarray(1, 4).toString('latin1')).toBe('PNG')
  const fargetype = data[25]
  expect(data[24]).toBe(8)
  expect([2, 6]).toContain(fargetype)
  const idat: Buffer[] = []
  for (let i = 8; i < data.length; ) {
    const lengde = data.readUInt32BE(i)
    if (data.toString('latin1', i + 4, i + 8) === 'IDAT') idat.push(data.subarray(i + 8, i + 8 + lengde))
    i += 12 + lengde
  }
  // Første punkt i første rad er det samme uansett radfilter: det finnes
  // ingen rad over og intet punkt til venstre å regne fra.
  const rader = inflateSync(Buffer.concat(idat))
  const hjorne = `#${rader.subarray(1, 4).toString('hex')}`
  if (fargetype === 6) expect(rader[4]).toBe(255)
  return { bredde: data.readUInt32BE(16), hoyde: data.readUInt32BE(20), hjorne }
}

describe('manifestet', () => {
  it('lenkes fra siden', () => {
    expect(manifestsrc).toBeDefined()
    expect(manifestUrl.origin).toBe(new URL(SIDE).origin)
  })

  it('har navn og åpnes som egen app', () => {
    expect(manifest.name || manifest.short_name).toBeTruthy()
    expect(manifest.display).toBe('standalone')
  })

  it('åpner forsiden, innenfor appens område', () => {
    const omrade = new URL(manifest.scope, manifestUrl)
    expect(startUrl.href).toBe(SIDE)
    expect(omrade.href).toBe(SIDE)
    expect(startUrl.href.startsWith(omrade.href)).toBe(true)
  })

  it('beholder identiteten installasjoner fra før har', () => {
    // Uten `id` er identiteten startadressen. Den samme, uttrykkelig, gjør at
    // en installert app oppdateres i stedet for å bli en ny.
    expect(new URL(manifest.id ?? manifest.start_url, startUrl).href).toBe(startUrl.href)
  })

  it('kan hentes uten innlogging, som ikonene', () => {
    // Chrome og Googles tjeneste som lager appen henter dem uten økten.
    expect(beskyttetSti(manifestUrl.pathname)).toBe(false)
    for (const ikon of manifest.icons) expect(beskyttetSti(new URL(ikon.src, manifestUrl).pathname)).toBe(false)
  })
})

describe('ikonene i manifestet', () => {
  it('er PNG-filer i den størrelsen manifestet oppgir', () => {
    for (const ikon of manifest.icons) {
      expect(ikon.type).toBe('image/png')
      expect(ikon.sizes).toMatch(/^\d+x\d+$/)
      expect(existsSync(ikonfil(ikon))).toBe(true)
      const { bredde, hoyde } = lesPng(ikonfil(ikon))
      expect(`${bredde}x${hoyde}`).toBe(ikon.sizes)
    }
  })

  it('har ingen ikoner i vilkårlig størrelse', () => {
    // Chrome på Android velger et ikon med «sizes: any» (som en SVG) foran et
    // PNG-ikon som ikke har nøyaktig den størrelsen telefonen vil ha. Det er
    // den sannsynlige grunnen til at installasjonen ble en snarvei med
    // nettleserlinje (docs/installasjon.md).
    for (const ikon of manifest.icons) expect(ikon.sizes).not.toBe('any')
  })

  it('dekker både vanlige og maskerbare ikoner i 192 og 512', () => {
    for (const f of ['any', 'maskable']) {
      const storrelser = manifest.icons.filter((i) => formal(i).includes(f)).map((i) => i.sizes)
      expect(storrelser, f).toEqual(expect.arrayContaining(['192x192', '512x512']))
    }
  })

  it('fyller hele flaten når ikonet er maskerbart', () => {
    // Android legger sin egen form over et maskerbart ikon. Bakgrunnen må gå
    // helt ut i hjørnene, i fargen fra favicon.svg.
    const bakgrunn = readFileSync(resolve(PUBLIC, 'favicon.svg'), 'utf8').match(/<rect[^>]*fill="(#[0-9a-fA-F]{6})"/)?.[1]
    expect(bakgrunn).toBeDefined()
    for (const ikon of manifest.icons.filter((i) => formal(i).includes('maskable'))) {
      expect(lesPng(ikonfil(ikon)).hjorne, ikon.src).toBe(bakgrunn!.toLowerCase())
    }
  })
})
