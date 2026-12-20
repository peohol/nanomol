import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Dorklokkevalg } from '../gruppechat/dorklokke'
import type { Nanosending } from '../nanomeldinger/kall'
import { HVILELIVSTEGN_MS, lagNanokontroller, LIVSTEGN_MS, type Nanoavhengigheter, type Nanokontroller } from '../nanomeldinger/kontroller'
import { NANOGRENSER, type Nanoendringer, type Nanomelding, type Nanosamtaleendring, type Nanoside, type Nanotilstand } from '../nanomeldinger/modell'

/**
 * Kontrolleren for nanomeldingene med falske kall og en falsk dørklokke
 * (docs/nanomeldinger.md, «Sanntiden»): det som skjer når svar kommer i en
 * annen rekkefølge enn de ble bedt om, og når panelet lukkes og åpnes mens
 * noe er underveis. De rene flettereglene prøves i
 * `nanomeldinger.klient.test.ts`, og databasen i `nanomeldinger.test.ts`.
 */

const N = 'nasjonal'
const na = () => new Date().toISOString()

function melding(nr: number, felt: Partial<Nanomelding> = {}): Nanomelding {
  return {
    id: `m${nr}`,
    nr,
    endring: nr,
    forfatter: null,
    fagmiljo: null,
    tekst: `Syntetisk melding ${nr}`,
    format: [],
    skrevet_kl: na(),
    redigert_kl: null,
    egen: false,
    klient_id: null,
    kan_endre_til: null,
    kan_slette: false,
    svar_til: null,
    reaksjoner: [],
    ...felt,
  }
}

const side = (meldinger: Nanomelding[], felt: Partial<Nanoside> = {}): Nanoside => ({
  samtale: N,
  meldinger,
  flere_eldre: false,
  siste_endring: Math.max(0, ...meldinger.map((m) => m.endring)),
  kan_moderere: false,
  uleste: [],
  uleste_antall: 0,
  ...felt,
})

const endringer = (felt: Partial<Nanosamtaleendring> = {}): Nanoendringer => ({
  samtaler: [{ samtale: N, tilgang: true, forny: false, meldinger: [], levende: null, siste_endring: 0, kan_moderere: false, uleste: [], uleste_antall: 0, ...felt }],
  tid: na(),
})

/** Et kall som svarer når testen sier det. */
interface Kall<A, S> {
  argumenter: A
  svar: (verdi: S) => void
  feil: (grunn: Error) => void
}

function ko<A, S>() {
  const kall: Kall<A, S>[] = []
  const gjor = (argumenter: A) =>
    new Promise<S>((svar, feil) => {
      kall.push({ argumenter, svar, feil })
    })
  /** Kallet med nummeret, i den rekkefølgen de ble gjort. */
  const nr = (i: number): Kall<A, S> => {
    const k = kall[i]
    if (!k) throw new Error(`Kall ${i} er ikke gjort`)
    return k
  }
  return { kall, gjor, nr }
}

/** Lar alt som er klart, gå ferdig. */
const ferdig = () => new Promise<void>((r) => setTimeout(r, 0))

let kontroller: Nanokontroller | null = null
afterEach(() => {
  kontroller?.stopp()
  kontroller = null
  vi.useRealTimers()
})

/** En åpnet kontroller med bare den nasjonale samtalen, og køene med kallene den gjør. */
async function apnet(forste: Nanoside) {
  const sendinger = ko<{ samtale: string; sending: Nanosending }, Nanomelding>()
  const sider = ko<{ samtale: string; forNr: number | null }, Nanoside>()
  const hentinger = ko<readonly Nanotilstand[], Nanoendringer>()
  const klokke: { valg: Dorklokkevalg | null } = { valg: null }
  let klientnr = 0
  const avh: Nanoavhengigheter = {
    apne: async () => ({ fagmiljo: null, lokal: null, nasjonal: forste, grenser: NANOGRENSER, tid: na() }),
    les: (samtale, forNr) => sider.gjor({ samtale, forNr }),
    endringer: (tilstand) => hentinger.gjor(tilstand),
    send: (samtale, sending) => sendinger.gjor({ samtale, sending }),
    endre: async () => melding(0),
    slett: async () => undefined,
    reager: async () => melding(0),
    merkLest: async () => ({ uleste: [], uleste_antall: 0 }),
    abonner: (_gruppe, valg) => {
      klokke.valg = valg
      return () => {
        klokke.valg = null
      }
    },
    nyKlientId: () => `k${++klientnr}`,
  }
  const k = lagNanokontroller(avh)
  kontroller = k
  k.start()
  await ferdig()
  const samtalen = () => {
    const s = k.hent().nasjonal
    if (!s) throw new Error('Samtalen er ikke åpnet')
    return s
  }
  /** Dørklokken ringer med endringstelleren. */
  const ring = (sisteEndring: number) => klokke.valg?.vedRinging(sisteEndring, { id: N })
  /** Sanntidskanalen skifter status. */
  const kanal = (status: Parameters<Dorklokkevalg['vedStatus']>[0]) => klokke.valg?.vedStatus(status)
  return { k, sendinger, sider, hentinger, samtalen, ring, kanal }
}

const utkast = (tekst: string) => ({ tekst, format: [], svarTil: null })
const numre = (s: { meldinger: Nanomelding[] }) => s.meldinger.map((m) => m.nr)

describe('en sending som pågår når panelet lukkes', () => {
  it('sendes på nytt med samme klient-ID når panelet åpnes igjen', async () => {
    const { k, sendinger, hentinger, samtalen } = await apnet(side([melding(1)]))
    k.hent().send(N, utkast('Første'))
    k.hent().send(N, utkast('Andre'))
    await ferdig()
    // Én om gangen: den andre venter på den første.
    expect(sendinger.kall.map((s) => s.argumenter.sending.klientId)).toEqual(['k1'])

    k.stopp()
    // Den første sendingen nådde aldri databasen, og svaret kommer etter at panelet er lukket.
    sendinger.nr(0).feil(new Error('Nettet falt ut'))
    await ferdig()
    expect(samtalen().ventende.map((v) => v.status)).toEqual(['sender', 'sender'])
    // Køen fra forrige gang sender ikke videre på egen hånd.
    expect(sendinger.kall).toHaveLength(1)

    k.start()
    await ferdig()
    hentinger.nr(0).svar(endringer({ siste_endring: 1 }))
    await ferdig()
    expect(sendinger.kall.map((s) => s.argumenter.sending.klientId)).toEqual(['k1', 'k1'])
    expect(sendinger.nr(1).argumenter.sending.tekst).toBe('Første')

    sendinger.nr(1).svar(melding(2, { egen: true, klient_id: 'k1', tekst: 'Første' }))
    await ferdig()
    expect(sendinger.kall.map((s) => s.argumenter.sending.klientId)).toEqual(['k1', 'k1', 'k2'])
    sendinger.nr(2).svar(melding(3, { egen: true, klient_id: 'k2', tekst: 'Andre' }))
    await ferdig()
    expect(samtalen().ventende).toEqual([])
    expect(samtalen().meldinger.map((m) => m.tekst)).toEqual(['Syntetisk melding 1', 'Første', 'Andre'])
  })

  it('kan prøves igjen eller forkastes når den nye sendingen heller ikke går', async () => {
    const { k, sendinger, hentinger, samtalen } = await apnet(side([melding(1)]))
    k.hent().send(N, utkast('Første'))
    k.hent().send(N, utkast('Andre'))
    await ferdig()
    k.stopp()
    k.start()
    await ferdig()
    hentinger.nr(0).svar(endringer({ siste_endring: 1 }))
    sendinger.nr(1).feil(new Error('Fikk ikke sendt. Prøv igjen.'))
    await ferdig()
    sendinger.nr(2).feil(new Error('Fikk ikke sendt. Prøv igjen.'))
    await ferdig()
    expect(samtalen().ventende.map((v) => [v.tekst, v.status, v.feil])).toEqual([
      ['Første', 'feilet', 'Fikk ikke sendt. Prøv igjen.'],
      ['Andre', 'feilet', 'Fikk ikke sendt. Prøv igjen.'],
    ])

    k.hent().forkast(N, 'k2')
    k.hent().provIgjen(N, 'k1')
    await ferdig()
    expect(samtalen().ventende.map((v) => [v.tekst, v.status])).toEqual([['Første', 'sender']])
    expect(sendinger.nr(3).argumenter.sending.klientId).toBe('k1')
  })

  it('forsvinner fra de ventende når hentingen viser at den kom fram', async () => {
    const { k, sendinger, hentinger, samtalen } = await apnet(side([melding(1)]))
    k.hent().send(N, utkast('Første'))
    await ferdig()
    k.stopp()
    k.start()
    await ferdig()
    hentinger.nr(0).svar(endringer({ meldinger: [melding(2, { egen: true, klient_id: 'k1', tekst: 'Første' })], siste_endring: 2 }))
    await ferdig()
    expect(samtalen().ventende).toEqual([])
    // Den nye sendingen var alt på vei; databasen svarer med den samme meldingen.
    sendinger.nr(1).svar(melding(2, { egen: true, klient_id: 'k1', tekst: 'Første' }))
    await ferdig()
    expect(numre(samtalen())).toEqual([1, 2])
  })
})

describe('livstegnet', () => {
  /** Lar tiden gå ett livstegn om gangen og svarer på hentingene, og teller hvor mange som ble gjort. */
  async function hentingerI(ms: number, hentinger: ReturnType<typeof ko<readonly Nanotilstand[], Nanoendringer>>) {
    const for_ = hentinger.kall.length
    let svart = for_
    for (let gatt = 0; gatt < ms; gatt += LIVSTEGN_MS) {
      await vi.advanceTimersByTimeAsync(LIVSTEGN_MS)
      for (; svart < hentinger.kall.length; svart++) hentinger.nr(svart).svar(endringer())
      await vi.advanceTimersByTimeAsync(0)
    }
    return hentinger.kall.length - for_
  }

  it('hviler når ingen rører appen og sanntiden står: 14 hentinger i timen i stedet for 80', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    const { hentinger, kanal } = await apnet(side([melding(1)]))
    kanal('tilkoblet')
    await ferdig()
    hentinger.nr(0).svar(endringer())
    await ferdig()
    const iTimen = await hentingerI(60 * 60_000, hentinger)
    expect(iTimen).toBeGreaterThanOrEqual(12)
    expect(iTimen).toBeLessThanOrEqual(60 * 60_000 / (HVILELIVSTEGN_MS - LIVSTEGN_MS) + 2)
  })

  it('går hvert 45. sekund når sanntiden ikke står, så nye meldinger likevel kommer', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    const { hentinger } = await apnet(side([melding(1)]))
    expect(await hentingerI(60 * 60_000, hentinger)).toBe(80)
  })
})

describe('eldre meldinger som hentes mens samtalen endrer seg', () => {
  const start = () => side([melding(5), melding(6)], { flere_eldre: true })

  it('henter siden på nytt når en sletting er behandlet mens den var underveis', async () => {
    const { k, sider, hentinger, samtalen, ring } = await apnet(start())
    const henting = k.hent().hentEldre(N)
    await ferdig()
    expect(sider.nr(0).argumenter).toEqual({ samtale: N, forNr: 5 })
    expect(samtalen().henterEldre).toBe(true)

    // Melding 4 slettes (endring 7) og hentes før siden som ble lest ved endring 6, kommer.
    ring(7)
    await ferdig()
    expect(hentinger.nr(0).argumenter).toEqual([{ samtale: N, etter: 6, fra_nr: 5 }])
    hentinger.nr(0).svar(endringer({ levende: [5, 6], siste_endring: 7 }))
    await ferdig()
    expect(samtalen().sisteEndring).toBe(7)

    sider.nr(0).svar(side([melding(3), melding(4)], { siste_endring: 6 }))
    await ferdig()
    // Den slettede meldingen kom ikke inn, og siden leses en gang til.
    expect(numre(samtalen())).toEqual([5, 6])
    expect(sider.kall).toHaveLength(2)
    sider.nr(1).svar(side([melding(3)], { siste_endring: 7 }))
    await henting
    expect(numre(samtalen())).toEqual([3, 5, 6])
    expect(samtalen().henterEldre).toBe(false)
    expect(samtalen().flereEldre).toBe(false)
  })

  it('gir seg etter noen forsøk, og lar brukeren hente igjen', async () => {
    const { k, sider, hentinger, samtalen, ring } = await apnet(start())
    const henting = k.hent().hentEldre(N)
    await ferdig()
    ring(7)
    await ferdig()
    hentinger.nr(0).svar(endringer({ siste_endring: 7 }))
    await ferdig()
    for (let i = 0; i < 3; i++) {
      sider.nr(i).svar(side([melding(3), melding(4)], { siste_endring: 6 }))
      await ferdig()
    }
    await henting
    expect(sider.kall).toHaveLength(3)
    expect(numre(samtalen())).toEqual([5, 6])
    expect(samtalen().henterEldre).toBe(false)
    expect(samtalen().flereEldre).toBe(true)
  })

  it('henter endringene en gang til når de eldre kom mens svaret var underveis', async () => {
    const { k, sider, hentinger, samtalen, ring } = await apnet(start())
    ring(8)
    await ferdig()
    expect(hentinger.nr(0).argumenter).toEqual([{ samtale: N, etter: 6, fra_nr: 5 }])
    const henting = k.hent().hentEldre(N)
    await ferdig()
    sider.nr(0).svar(side([melding(3), melding(4)], { siste_endring: 6 }))
    await henting
    expect(numre(samtalen())).toEqual([3, 4, 5, 6])

    // Svaret gjelder fra og med 5: melding 6 er slettet (7), og melding 4 er endret (8) uten å være med.
    hentinger.nr(0).svar(endringer({ levende: [5], siste_endring: 8 }))
    await ferdig()
    expect(numre(samtalen())).toEqual([3, 4, 5])
    expect(hentinger.nr(1).argumenter).toEqual([{ samtale: N, etter: 6, fra_nr: null }])
    hentinger.nr(1).svar(endringer({ meldinger: [melding(4, { endring: 8, tekst: 'Endret' })], levende: [3, 4, 5], siste_endring: 8 }))
    await ferdig()
    expect(samtalen().meldinger.map((m) => m.tekst)).toEqual(['Syntetisk melding 3', 'Endret', 'Syntetisk melding 5'])
    expect(samtalen().sisteEndring).toBe(8)
  })
})
