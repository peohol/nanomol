/**
 * Simuleringsverktøyet for vakt- og referentfordelingen
 * (docs/personal-simulering.md, #1071): en rask prøve av at verktøyet selv
 * virker. Selve simuleringene (flere år, mange frø) kjøres ved behov med
 * `npm run personal:simulering` og er ikke en del av testene.
 *
 * Prøver at samme frø gir samme forløp, at den uavhengige evalueringen
 * regner forventet antall som fasiten regnet for hånd (§6.2), at den finner
 * skjevhet og brudd når de er der, at begge fordelerne gir gyldige planer, og
 * at sammenligningen før og etter ikke skjuler det den skal avsløre.
 * Bare oppdiktede medarbeidere.
 */
import { describe, expect, it } from 'vitest'
import './hjelp'
import { STATUS_IDS as S } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { eksakt } from '../../personal/simulering/eksperimenter'
import { evaluer, type Evaluering } from '../../personal/simulering/fasit'
import { enkel, motor } from '../../personal/simulering/fordelere'
import { simuler, type Forlop } from '../../personal/simulering/forlop'
import { kjorScenario, sammendrag, sammenlign, somTekst } from '../../personal/simulering/rapport'
import { lagVerden, scenario, SCENARIER, START } from '../../personal/simulering/scenarier'
import { tilfeldig } from '../../personal/simulering/tilfeldig'
import { regelsett, VANLIGE_VANER, type Medarbeider, type Verden } from '../../personal/simulering/verden'

/** Et kvartal av et scenario: nok til flere planperioder, kort nok for testene. */
const kvartal = (id: string) => ({ ...scenario(id), aar: 0.25 })
/** Evalueringen uten tidsbruken, som ikke er lik fra gang til gang. */
const utenTid = (e: ReturnType<typeof evaluer>) => ({ ...e, ms: [] })
/** Svaret når to kjøringer er sammenlignet og ingenting er endret. */
const UENDRET = 'Ingen merkbare forskjeller.'

describe('tilfeldige tall med fast frø', () => {
  it('samme frø gir samme tall, og en gren avhenger ikke av hvor mye som er trukket før', () => {
    const a = tilfeldig(7)
    const b = tilfeldig(7)
    expect(Array.from({ length: 5 }, () => a.tall())).toEqual(Array.from({ length: 5 }, () => b.tall()))
    const c = tilfeldig(7)
    c.tall()
    expect(c.gren('kalender').tall()).toBe(tilfeldig(7).gren('kalender').tall())
    expect(tilfeldig(8).tall()).not.toBe(tilfeldig(7).tall())
  })
})

describe('scenariene', () => {
  it('har ulike navn, og hvert lager en verden uten å feile', () => {
    expect(new Set(SCENARIER.map((s) => s.id)).size).toBe(SCENARIER.length)
    for (const s of SCENARIER) {
      const verden = lagVerden({ ...s, aar: 0.25 }, tilfeldig(1))
      expect(verden.medarbeidere.length, s.id).toBeGreaterThan(1)
      expect(new Set(verden.registreringer.map((r) => `${r.personId}|${r.dato}`)).size, s.id).toBe(verden.registreringer.length)
    }
  })
})

describe('forløpet', () => {
  it('samme frø gir samme forløp og samme evaluering, for begge fordelerne', () => {
    for (const [navn, fordeler] of [
      ['motor', motor],
      ['enkel', enkel],
    ] as const) {
      const [a, b] = [1, 2].map(() => kjorScenario(kvartal('pilot'), navn, fordeler, [3]).kjoringer[0]!.evaluering)
      expect(utenTid(a!), navn).toEqual(utenTid(b!))
      expect(a!.brudd, navn).toEqual([])
      for (const t of a!.typer) expect(t.dekket, `${navn} ${t.statusId}`).toBeGreaterThan(0.9 * t.plasser)
    }
  })

  it('et annet frø gir en annen kalender', () => {
    const [a, b] = [1, 2].map((fro) => lagVerden(kvartal('blandet'), tilfeldig(fro)).registreringer.length)
    expect(a).not.toBe(b)
  })
})

describe('den uavhengige evalueringen (fasit regnet for hånd)', () => {
  /** To LIS og én overlege uten noen statuser, fire uker uten helligdager (1.–26. februar 2027): 20 arbeidsdager. */
  const FRA = '2027-02-01'
  const TIL = '2027-02-26'
  const en = (id: string, kategori: string, vaktandel: Medarbeider['vaktandel'] = []): Medarbeider => ({
    id,
    navn: id,
    ansatt: [{ fra: '2020-01-01' }],
    stilling: [{ fra: '2020-01-01', kategori }],
    kvalifikasjoner: [S.duty1, S.duty2].map((statusId) => ({ statusId, fra: '2020-01-01' })),
    vaktandel,
    vaner: VANLIGE_VANER,
    lange: [],
  })
  const verden = (medarbeidere: Medarbeider[], registreringer: Verden['registreringer'] = []): Verden => ({ oppsett: 'standard', regler: regelsett('standard'), start: FRA, slutt: TIL, medarbeidere, registreringer })
  const kjor = (v: Verden): Forlop => simuler(v, motor, { periodeUker: 4, ledetidUker: 0, seneEndringer: true }, tilfeldig(1))
  const forventet = (f: Forlop, statusId: string) => evaluer(f).typer.find((t) => t.statusId === statusId)!.personer.map((p) => Math.round(p.forventet * 1000) / 1000)

  it('rollevektene: vakt 1 teller LIS 2 og overlege 1, vakt 2 omvendt (20 vakter: 8, 8, 4 og 5, 5, 10)', () => {
    const f = kjor(verden([en('l1', 'lis'), en('l2', 'lis'), en('o1', 'overlege')]))
    expect(forventet(f, S.duty1)).toEqual([8, 8, 4])
    expect(forventet(f, S.duty2)).toEqual([5, 5, 10])
    // Motoren treffer fasiten her: ingen statuser og ingen historikk.
    expect(evaluer(f).typer.map((t) => t.personer.map((p) => p.antall))).toEqual([
      [8, 8, 4],
      [5, 5, 10],
    ])
  })

  it('vaktandel 50 % halverer vekten, og ferie gir vaktfritak de dagene (§6.2)', () => {
    // L2 har 50 %: vakt 1 fordeles 2 : 1 : 1, altså 10, 5 og 5.
    expect(forventet(kjor(verden([en('l1', 'lis'), en('l2', 'lis', [{ fra: '2020-01-01', prosent: 50 }]), en('o1', 'overlege')])), S.duty1)).toEqual([10, 5, 5])
    // O1 har ferie de ti siste arbeidsdagene: første halvdel 4, 4, 2; andre halvdel 5, 5, 0.
    const ferie = Array.from({ length: 12 }, (_, i) => addDays('2027-02-15', i))
      .filter((d) => new Date(`${d}T12:00:00Z`).getUTCDay() % 6 !== 0)
      .map((dato) => ({ personId: 'o1', dato, statusId: S.vacation, kjent: '2027-01-01', hard: true }))
    expect(ferie).toHaveLength(10)
    expect(forventet(kjor(verden([en('l1', 'lis'), en('l2', 'lis'), en('o1', 'overlege')], ferie)), S.duty1)).toEqual([9, 9, 2])
  })

  it('finner skjevheten når en fordeler gir alt til én, og bruddet når en vakt står på en feriedag', () => {
    const v = verden([en('l1', 'lis'), en('l2', 'lis')], [{ personId: 'l2', dato: '2027-02-01', statusId: S.vacation, kjent: '2027-01-01', hard: true }])
    const skjev = simuler(
      v,
      (state, request) => {
        const entries = [...state.entries]
        for (let d = request.from; d <= request.to; d = addDays(d, 1)) {
          if (new Date(`${d}T12:00:00Z`).getUTCDay() % 6 === 0) continue
          entries.push({ id: `x-${d}`, personId: d === '2027-02-01' ? 'l2' : 'l1', date: d, statusId: S.duty1, ruleVersion: state.rules.version })
        }
        return { ...state, entries }
      },
      { periodeUker: 4, ledetidUker: 0, seneEndringer: true },
      tilfeldig(1),
    )
    const e = evaluer(skjev)
    const vakt1 = e.typer.find((t) => t.statusId === S.duty1)!
    // L2 har ferie den første dagen, så forventet er 1 + 19/2 og 19/2. L1 fikk 19 og L2 én (på feriedagen).
    expect(vakt1.personer.map((p) => [p.antall, Math.round(p.forventet * 10) / 10])).toEqual([
      [19, 10.5],
      [1, 9.5],
    ])
    expect(e.brudd.join(' ')).toContain('2027-02-01')
  })
})

describe('rapporten og eksperimentene', () => {
  it('sammendraget kan skrives ut og sammenlignes med seg selv uten forskjeller', () => {
    const s = sammendrag(kjorScenario(kvartal('liten'), 'motor', motor, [1, 2]))
    expect(somTekst([s])).toContain('| liten | motor |')
    expect(sammenlign([s], [s])).toBe(UENDRET)
  })

  it('før og etter kobles på scenario og fordeler: en fil med to fordelere er lik seg selv, og en endring står på riktig fordeler', () => {
    const fil = (['motor', 'enkel'] as const).map((navn) => sammendrag(kjorScenario(kvartal('liten'), navn, navn === 'motor' ? motor : enkel, [1, 2])))
    // De to fordelerne gir ulike tall, så en kobling bare på scenario ville vist «endringer» her.
    expect(Math.abs(fil[0]!.sammeKategori.snitt - fil[1]!.sammeKategori.snitt)).toBeGreaterThan(1)
    expect(sammenlign(fil, fil)).toBe(UENDRET)
    expect(sammenlign(fil, [...fil].reverse())).toBe(UENDRET)

    const etter = [fil[0]!, { ...fil[1]!, sammeKategori: { ...fil[1]!.sammeKategori, snitt: fil[1]!.sammeKategori.snitt + 5 } }]
    const rader = sammenlign(fil, etter).split('\n').slice(2)
    expect(rader).toHaveLength(1)
    expect(rader[0]).toMatch(/^\| liten \| enkel \| +\| Samme kategori % \|.*\| \+5,0 \|$/)
  })

  it('det som ikke har noe motstykke, meldes, og én kjøring mot én annen fordeler sammenlignes', () => {
    const [m, e] = (['motor', 'enkel'] as const).map((navn) => sammendrag(kjorScenario(kvartal('liten'), navn, navn === 'motor' ? motor : enkel, [1])))
    expect(sammenlign([m!], [e!])).toContain('| liten | motor → enkel |')
    const tekst = sammenlign([m!], [m!, e!])
    expect(tekst).toContain(UENDRET)
    expect(tekst).toContain('Ikke sammenlignet: liten (enkel) finnes bare etter.')
    expect(sammenlign([m!, e!], [m!])).toContain('Ikke sammenlignet: liten (enkel) finnes bare før.')
    expect(sammenlign([], [m!])).not.toContain(UENDRET)
  })

  it('ett nytt brudd, én unødig udekket vakt eller en liten ustabilitet i ett av mange frø vises alltid', () => {
    const r = kjorScenario(kvartal('liten'), 'motor', motor, [1])
    // 25 like frø, så gjennomsnittet av ett tilfelle er 0,04: under enhver avrunding til én desimal eller hele tall.
    const medFro = (endre?: (e: Evaluering) => Evaluering) => ({
      ...r,
      kjoringer: Array.from({ length: 25 }, (_, i) => ({ fro: i + 1, evaluering: i === 7 && endre ? endre(r.kjoringer[0]!.evaluering) : r.kjoringer[0]!.evaluering })),
    })
    const for_ = sammendrag(medFro())
    expect(for_.brudd).toEqual({ snitt: 0, verst: 0, sum: 0 })
    expect(for_.unodigVakter.sum).toBe(0)
    expect(sammenlign([for_], [for_])).toBe(UENDRET)

    const medBrudd = sammendrag(medFro((e) => ({ ...e, brudd: ['2027-08-04 vakt1 l5: plantet brudd'] })))
    expect(sammenlign([for_], [medBrudd])).toContain('| liten | motor |  | Brudd, i alt (verste frø) | 0 (0) | 1 (1) | +1 |')
    expect(sammenlign([medBrudd], [for_])).toContain('| Brudd, i alt (verste frø) | 1 (1) | 0 (0) | -1 |')
    // Utskriften av én kjøring viser bruddet som antall, ikke som et gjennomsnitt avrundet til 0.
    expect(somTekst([medBrudd]).split('\n').at(-1)).toContain('| 1 (1) |')
    expect(somTekst([for_]).split('\n').at(-1)).toContain('| 0 (0) |')

    const medUdekket = sammendrag(medFro((e) => ({ ...e, unodigUdekket: { ...e.unodigUdekket, vakter: e.unodigUdekket.vakter + 1 } })))
    expect(sammenlign([for_], [medUdekket])).toContain('| Unødig udekket vakt, i alt (verste frø) | 0 (0) | 1 (1) | +1 |')

    const medUstabilitet = sammendrag(medFro((e) => ({ ...e, ustabilitet: (e.ustabilitet ?? 0) + 0.004 })))
    expect(sammenlign([for_], [medUstabilitet])).toContain('| Ustabilitet, i alt (verste frø) | 0 (0) | 0,004 (0,004) | +0,004 |')
  })

  it('den eksakte fasiten: motoren dekker like mye som det uttømmende søket i små problemer', () => {
    const r = eksakt(15, 1, 4, true)
    expect(r.problemer).toBe(15)
    expect(r.likDekning).toBe(r.problemer)
    // Kostnaden er ikke alltid den laveste (motoren påstår ikke global optimalitet, A-FOR-13), men avstanden er endelig og målt.
    expect(r.optimale).toBeGreaterThan(0)
    expect(r.gapMaks).toBeLessThan(100)
  })
})

it('simuleringen begynner en mandag', () => {
  expect(new Date(`${START}T12:00:00Z`).getUTCDay()).toBe(1)
})
