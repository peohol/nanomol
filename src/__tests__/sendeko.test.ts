/**
 * Sendekøen for egne meldinger (`src/meldinger/sendeko.ts`), alene: med
 * ventende meldinger i en vanlig tabell og sendinger som svarer når testen
 * sier det. Kontrollerne som bruker den, prøves i
 * `gruppechat.sanntid.test.ts` og `nanomeldinger.kontroller.test.ts`.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { lagLivssyklus, type Livssyklus } from '../meldinger/livssyklus'
import { GJENOPPTAS_INNEN_MS, IKKE_SENDT, lagSendeko, type Sending } from '../meldinger/sendeko'

interface Ventende extends Sending {
  tekst: string
}

/** Klokken like etter at meldingene i testene er skrevet. */
const LIKE_ETTER = Date.parse('2026-12-20T08:01:00Z')

/** Lar alt som er klart, gå ferdig. */
const ferdig = () => new Promise<void>((r) => setTimeout(r, 0))

let startet: Livssyklus[] = []
afterEach(() => {
  // Livstegnet tas ned.
  for (const liv of startet) liv.stopp()
  startet = []
})

function oppsett() {
  const liv = lagLivssyklus()
  startet.push(liv)
  const start = () =>
    liv.start({ abonner: () => () => undefined, vedRinging: () => undefined, vedStatus: () => undefined, livstegnMs: 60_000, vedSynlig: () => undefined, vedPaNett: () => undefined, vedAvNett: () => undefined })
  const ventende = new Map<string, Ventende[]>()
  const kall: { samtale: string; klientId: string; svar: (melding: string) => void; feil: (grunn: unknown) => void }[] = []
  const svar: [string, string][] = []
  const tilstand = { klar: true, stengt: false }
  const ko = lagSendeko<Ventende, string>({
    vakt: liv.vakt,
    klar: () => liv.aktiv() && tilstand.klar,
    ventende: (samtale) => ventende.get(samtale) ?? [],
    settVentende: (samtale, nye) => void ventende.set(samtale, nye),
    send: (samtale, v) =>
      new Promise<string>((ok, feil) => {
        kall.push({ samtale, klientId: v.klient_id, svar: ok, feil })
      }),
    vedSvar: (samtale, melding) => void svar.push([samtale, melding]),
    vedFeil: () => tilstand.stengt,
  })
  let nr = 0
  const ny = (tekst: string, sendt_kl = `2026-12-20T08:00:${String(++nr).padStart(2, '0')}Z`): Ventende => ({ klient_id: `k-${tekst}`, tekst, sendt_kl, status: 'sender', feil: null })
  const sendt = () => kall.map((k) => `${k.samtale}:${k.klientId}`)
  const status = (samtale: string) => (ventende.get(samtale) ?? []).map((v) => [v.tekst, v.status, v.feil])
  start()
  return { liv, start, ko, kall, svar, tilstand, ny, sendt, status, ventende }
}

describe('sendekøen', () => {
  it('sender én om gangen, i den rekkefølgen meldingene ble skrevet, og tar dem ut når svaret er tatt inn', async () => {
    const { ko, kall, svar, ny, sendt, status } = oppsett()
    ko.leggTil('a', ny('en'))
    ko.leggTil('b', ny('to'))
    ko.leggTil('a', ny('tre'))
    await ferdig()
    expect(sendt()).toEqual(['a:k-en'])
    expect(status('a')).toEqual([
      ['en', 'sender', null],
      ['tre', 'sender', null],
    ])
    kall[0]!.svar('melding en')
    await ferdig()
    expect(svar).toEqual([['a', 'melding en']])
    expect(status('a')).toEqual([['tre', 'sender', null]])
    expect(sendt()).toEqual(['a:k-en', 'b:k-to'])
    kall[1]!.svar('melding to')
    await ferdig()
    kall[2]!.svar('melding tre')
    await ferdig()
    expect(sendt()).toEqual(['a:k-en', 'b:k-to', 'a:k-tre'])
    expect(status('a')).toEqual([])
    expect(status('b')).toEqual([])
  })

  it('lar en sending som ikke går, stå med grunnen; den kan prøves igjen med samme klient-ID eller forkastes', async () => {
    const { ko, kall, ny, sendt, status } = oppsett()
    ko.leggTil('a', ny('en'))
    ko.leggTil('a', ny('to'))
    await ferdig()
    kall[0]!.feil(new Error('Du sender meldinger for fort. Vent litt og prøv igjen.'))
    await ferdig()
    // Den neste i køen sendes likevel.
    expect(sendt()).toEqual(['a:k-en', 'a:k-to'])
    kall[1]!.feil('ikke en feil med tekst')
    await ferdig()
    expect(status('a')).toEqual([
      ['en', 'feilet', 'Du sender meldinger for fort. Vent litt og prøv igjen.'],
      ['to', 'feilet', 'Noe gikk galt. Prøv igjen.'],
    ])

    ko.forkast('a', 'k-to')
    ko.provIgjen('a', 'k-en')
    expect(status('a')).toEqual([['en', 'sender', null]])
    await ferdig()
    expect(sendt()).toEqual(['a:k-en', 'a:k-to', 'a:k-en'])
  })

  it('prøver ikke igjen og forkaster ikke en melding som er på vei', async () => {
    const { ko, ny, sendt, status } = oppsett()
    ko.leggTil('a', ny('en'))
    await ferdig()
    ko.provIgjen('a', 'k-en')
    ko.forkast('a', 'k-en')
    await ferdig()
    expect(sendt()).toEqual(['a:k-en'])
    expect(status('a')).toEqual([['en', 'sender', null]])
  })

  it('rører ikke det ventende når kontrolleren selv har tatt seg av feilen', async () => {
    const { ko, kall, tilstand, ny, status } = oppsett()
    ko.leggTil('a', ny('en'))
    await ferdig()
    tilstand.stengt = true
    kall[0]!.feil(new Error('Du har ikke tilgang.'))
    await ferdig()
    expect(status('a')).toEqual([['en', 'sender', null]])
  })

  it('sender ikke en melding som er bekreftet en annen vei mens den sto i køen, og merker den ikke som feilet etterpå', async () => {
    const { ko, kall, ny, sendt, status, ventende } = oppsett()
    ko.leggTil('a', ny('en'))
    ko.leggTil('a', ny('to'))
    await ferdig()
    // Endringene fra dørklokken hadde begge meldingene: flettingen tok dem ut av de ventende.
    ventende.set('a', [])
    kall[0]!.feil(new Error('Svaret gikk tapt'))
    await ferdig()
    expect(sendt()).toEqual(['a:k-en'])
    expect(status('a')).toEqual([])
  })

  it('sender ikke når samtalen ikke er klar', async () => {
    const { ko, tilstand, ny, sendt, status } = oppsett()
    tilstand.klar = false
    ko.leggTil('a', ny('en'))
    await ferdig()
    expect(sendt()).toEqual([])
    expect(status('a')).toEqual([['en', 'sender', null]])
  })
})

describe('sendekøen når kontrolleren stoppes og startes igjen', () => {
  it('sender ikke videre fra køen etter stoppet, og leser ikke svaret på sendingen som var underveis', async () => {
    const { liv, ko, kall, svar, ny, sendt, status } = oppsett()
    ko.leggTil('a', ny('en'))
    ko.leggTil('a', ny('to'))
    await ferdig()
    liv.stopp()
    kall[0]!.svar('melding en')
    await ferdig()
    expect(svar).toEqual([])
    expect(sendt()).toEqual(['a:k-en'])
    expect(status('a')).toEqual([
      ['en', 'sender', null],
      ['to', 'sender', null],
    ])
  })

  it('gjenopptar det som ikke er bekreftet, i den rekkefølgen det ble skrevet på tvers av samtalene, uten å vente på den gamle køen', async () => {
    const { liv, start, ko, kall, ny, sendt, status } = oppsett()
    ko.leggTil('b', ny('en', '2026-12-20T08:00:01Z'))
    ko.leggTil('a', ny('to', '2026-12-20T08:00:02Z'))
    ko.leggTil('b', ny('tre', '2026-12-20T08:00:03Z'))
    await ferdig()
    liv.stopp()
    // Den første sendingen fra forrige runde får aldri svar; den nye runden venter ikke på den.
    start()
    ko.nullstill()
    ko.gjenoppta(['a', 'b'], LIKE_ETTER)
    await ferdig()
    expect(sendt()).toEqual(['b:k-en', 'b:k-en'])
    kall[1]!.svar('melding en')
    await ferdig()
    kall[2]!.feil(new Error('Samtalen er stengt.'))
    await ferdig()
    expect(sendt()).toEqual(['b:k-en', 'b:k-en', 'a:k-to', 'b:k-tre'])
    kall[3]!.svar('melding tre')
    await ferdig()
    expect(status('a')).toEqual([['to', 'feilet', 'Samtalen er stengt.']])
    expect(status('b')).toEqual([])
  })

  it('gjenopptar ikke det som feilet', async () => {
    const { liv, start, ko, kall, ny, sendt } = oppsett()
    ko.leggTil('a', ny('en'))
    await ferdig()
    kall[0]!.feil(new Error('Nei'))
    await ferdig()
    liv.stopp()
    start()
    ko.nullstill()
    ko.gjenoppta(['a'], LIKE_ETTER)
    await ferdig()
    expect(sendt()).toEqual(['a:k-en'])
  })

  it('stiller ikke det som alt står i køen, der en gang til', async () => {
    const { liv, start, ko, kall, ny, sendt, status } = oppsett()
    ko.leggTil('a', ny('en'))
    ko.leggTil('a', ny('to'))
    await ferdig()
    liv.stopp()
    start()
    ko.nullstill()
    // To utløsere like etter hverandre (første side hentet to ganger).
    ko.gjenoppta(['a'], LIKE_ETTER)
    ko.gjenoppta(['a'], LIKE_ETTER)
    await ferdig()
    kall[1]!.svar('melding en')
    await ferdig()
    kall[2]!.svar('melding to')
    await ferdig()
    expect(sendt()).toEqual(['a:k-en', 'a:k-en', 'a:k-to'])
    expect(status('a')).toEqual([])
    // Det som nettopp er stilt i køen av en ny sending, stilles heller ikke der en gang til.
    ko.leggTil('a', ny('tre'))
    await ferdig()
    ko.gjenoppta(['a'], LIKE_ETTER)
    await ferdig()
    expect(sendt()).toEqual(['a:k-en', 'a:k-en', 'a:k-to', 'a:k-tre'])
  })

  it('sender ikke av seg selv det som har ventet lenge: det står som ikke sendt og kan prøves igjen eller forkastes', async () => {
    const { liv, start, ko, kall, ny, sendt, status } = oppsett()
    ko.leggTil('a', ny('gammel', '2026-12-20T08:00:00Z'))
    ko.leggTil('a', ny('fersk', '2026-12-20T08:09:00Z'))
    await ferdig()
    liv.stopp()
    start()
    ko.nullstill()
    ko.gjenoppta(['a'], Date.parse('2026-12-20T08:00:00Z') + GJENOPPTAS_INNEN_MS + 1)
    await ferdig()
    expect(sendt()).toEqual(['a:k-gammel', 'a:k-fersk'])
    expect(status('a')).toEqual([
      ['gammel', 'feilet', IKKE_SENDT],
      ['fersk', 'sender', null],
    ])
    kall[1]!.svar('melding fersk')
    await ferdig()
    ko.provIgjen('a', 'k-gammel')
    await ferdig()
    expect(sendt()).toEqual(['a:k-gammel', 'a:k-fersk', 'a:k-gammel'])
    kall[2]!.svar('melding gammel')
    await ferdig()
    expect(status('a')).toEqual([])
  })
})

describe('runden', () => {
  it('en vakt gjelder til kontrolleren stoppes, og ikke igjen etter en ny start', () => {
    const { liv, start } = oppsett()
    const vakt = liv.vakt()
    const kalt: number[] = []
    const iRunden = liv.iRunden((n: number) => void kalt.push(n))
    expect(vakt()).toBe(true)
    iRunden(1)
    liv.stopp()
    expect(liv.aktiv()).toBe(false)
    expect(vakt()).toBe(false)
    iRunden(2)
    start()
    expect(vakt()).toBe(false)
    iRunden(3)
    expect(liv.vakt()()).toBe(true)
    expect(kalt).toEqual([1])
  })
})
