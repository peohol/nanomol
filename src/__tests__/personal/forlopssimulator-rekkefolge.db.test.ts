/**
 * Forløpssimulatoren: rekkefølgeuavhengighet. Hendelser som ikke berører hverandre
 * (hver medarbeiders egne statuser, perioder, gjentakelser og ferieønsker i
 * egen rad, uten vakter), skal gi den samme slutt-tilstanden uansett hvilken
 * rekkefølge medarbeiderne handler i. Hver medarbeiders egne hendelser
 * beholder sin innbyrdes rekkefølge; det er flettingen mellom medarbeiderne
 * som stokkes.
 *
 * Rask variant: 3 frø. Tung: `FORLOP_REKKEFOLGE=<antall frø>`.
 *   npx vitest run src/__tests__/personal/forlopssimulator-rekkefolge.db.test.ts
 */
import { appendFileSync } from 'node:fs'
import { afterAll, expect, it, vi } from 'vitest'
import { EGNE, tilfeldigDato, tilfeldigFeriestart, tilfeldigMerknad, tilfeldigTid } from './forlopssimulator/app'
import { innhold } from './forlopssimulator/bilde'
import { erArbeidsdag, ukedag } from './forlopssimulator/fasit'
import { prng, type Prng } from './forlopssimulator/prng'
import { spillAv } from './forlopssimulator/simulator'
import type { Hendelse } from './forlopssimulator/typer'
import { utfil } from './forlopssimulator/utdata'
import { KOLLEGER, START, osloDato, type Navn } from './forlopssimulator/verden'

afterAll(() => {
  vi.useRealTimers()
})

const IDAG = osloDato(new Date(START))
const UTEN_VAKT = EGNE.filter(([s]) => !s.includes('vakt'))

/** En hendelse i medarbeiderens egen rad, uten vakter og uten noe som avhenger av andre. */
function egen(r: Prng, hvem: Navn): Hendelse {
  const slag = r.vektet([['status', 45], ['periode', 25], ['onske', 15], ['serie', 15]] as const)
  const valg = { andre: r.sjanse(0.5) ? 'erstatt' : 'behold', overtakelse: 'behold', tid: r.sjanse(0.5) ? 'eksisterende' : 'ny', merknad: r.sjanse(0.5) ? 'eksisterende' : 'ny' }
  if (slag === 'status') return { t: 'status', hvem, m: hvem, dato: tilfeldigDato(r, IDAG, { langt: false }), form: r.vektet([['celle', 40], ['legg', 30], ['erstatt', 20], ['slett', 10]] as const), status: r.vektet(UTEN_VAKT), tid: tilfeldigTid(r), merknad: tilfeldigMerknad(r), nr: r.heltall(0, 3) }
  if (slag === 'periode') return { t: 'periode-sett', hvem, m: hvem, status: r.velg(['ferie', 'borte', 'avspasering', 'forskning', 'hjemmekontor', 'onske-fri']), fra: tilfeldigDato(r, IDAG, { langt: false }), dager: r.heltall(2, 12), merknad: tilfeldigMerknad(r, 0.2), valg }
  if (slag === 'onske') return { t: 'onske', hvem, fra: tilfeldigFeriestart(r, IDAG), dager: r.velg([3, 5, 10]), status: 'onske-fri', medHelg: false }
  let start = tilfeldigDato(r, IDAG, { langt: false })
  while (!erArbeidsdag(start)) start = tilfeldigDato(r, IDAG, { langt: false })
  return { t: 'serie-ny', hvem, m: hvem, status: r.velg(['hjemmekontor', 'forskning', 'undervisning']), start, regel: { frekvens: 'uke', intervall: r.velg([1, 2]), ukedager: [ukedag(start)], slutt: { type: 'antall', antall: r.heltall(3, 8) } }, tid: tilfeldigTid(r, 0.3), fraCelle: false, utelat: true }
}

/** Fletter listene tilfeldig, men beholder rekkefølgen innenfor hver liste. */
function flett(r: Prng, lister: Hendelse[][]): Hendelse[] {
  const igjen = lister.map((l) => [...l])
  const ut: Hendelse[] = []
  while (igjen.some((l) => l.length)) {
    const mulige = igjen.filter((l) => l.length)
    ut.push(r.velg(mulige).shift()!)
  }
  return ut
}

const antall = process.env.FORLOP_REKKEFOLGE ? Number(process.env.FORLOP_REKKEFOLGE) : 3

it(`uavhengige hendelser gir samme slutt-tilstand i to tilfeldige rekkefølger (${antall} frø)`, async () => {
  const avvik = utfil('rekkefolge-avvik.jsonl')
  for (let fro = 500; fro < 500 + antall; fro++) {
    const r = prng(fro)
    const lister = KOLLEGER.map((hvem) => Array.from({ length: r.heltall(2, 4) }, () => egen(r, hvem)))
    const [en, to] = [flett(r, lister), flett(r, lister)]
    // Idempotensprøven hører til de vanlige forløpene; her sendes hver kommando én gang.
    const [a, b] = [await spillAv(en, { lesHver: 0, gjenta: false }), await spillAv(to, { lesHver: 0, gjenta: false })]
    expect([fro, a.brudd, b.brudd]).toEqual([fro, null, null])
    const [ia, ib] = [innhold(a.sluttbilde, new Map(Object.entries(a.navn))), innhold(b.sluttbilde, new Map(Object.entries(b.navn)))]
    appendFileSync(utfil('rekkefolge.jsonl'), JSON.stringify({ fro, hendelser: en.length, likt: ia === ib, lagret: a.steg.filter((s) => s.utfall.type === 'ok').length }) + '\n')
    if (ia !== ib) appendFileSync(avvik, JSON.stringify({ fro, en, to, a: JSON.parse(ia), b: JSON.parse(ib) }) + '\n')
    expect(ia === ib, `frø ${fro}: slutt-tilstanden avhenger av rekkefølgen (se ${avvik})`).toBe(true)
  }
}, 3_600_000)
