/**
 * Den samlede endringshistorikken for fagmiljøet (#957 §4,
 * docs/personal.md §8.7), under «Filtre og valg» for lokale administratorer
 * og vaktplanansvarlige: hva som er endret i kalenderen, hvem som gjorde det
 * og når. Vinduet åpnes med de siste sju dagene og henter lenger tilbake
 * innenfor loggenes oppbevaringstid.
 *
 * To tidsangivelser holdes fra hverandre overalt: når endringen ble gjort
 * («Utført»), og datoene i kalenderen den gjelder («Gjelder»). Tidsrommet,
 * medarbeideren og datoene er søket databasen gjør
 * (`personal_endringshistorikk`, høyst 92 døgn per kall, sidevis); hvem som
 * gjorde endringen, hva slags registrering og hva slags endring filtreres i
 * det som er hentet. Ingenting hentes før vinduet åpnes. «Vis historikk» på
 * en rad åpner historikken for registreringen, der tidligere tilstander
 * gjenopprettes.
 *
 * Endringene av de felles aktivitetene står i den samme lista
 * (`../aktiviteter/Aktivitetsendringer`), hentet for det samme tidsrommet når
 * fagmiljøet har aktivitetene: den lokale administratoren ser alle, andre
 * bare endringene av aktivitetene de eier. De samme filtrene gjelder dem:
 * medarbeideren er i målgruppen, og datoene er dem endringen gjelder. «Vis
 * historikk» åpner historikken for aktiviteten (`Aktivitetshistorikk`), og en
 * gjenoppretting derfra står i kalenderens angreliste.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { gjelderMedarbeider, iTidsrommet } from '@delt/personal/aktivitetshistorikk'
import { addDays, addMonths } from '@delt/personal/dates'
import {
  LENGSTE_SOK_DOGN,
  LOGGOPPBEVARING_MND,
  STANDARD_SOK_DAGER,
  oversikt,
  oversiktsstatuser,
  samletHistorikk,
  sammenlignKl,
  type Aktor,
  type Historikkdata,
  type Oversiktsart,
  type Oversiktshendelse,
} from '@delt/personal/historikk'
import type { IsoDate } from '@delt/personal/types'
import { Modallag } from '../../components/Modallag'
import { Ventefelt } from '../../components/venting/Ventefelt'
import { useBevart } from '../../oppdatering/Bevaring'
import {
  Aktivitetsendringsrad,
  INGEN_AKTIVITETSENDRINGER,
  hentOversiktsaktiviteter,
  oversiktsaktiviteter,
  type Oversiktsaktivitet,
} from '../aktiviteter/Aktivitetsendringer'
import { Aktivitetshistorikk, useAktivitetstekstgrunnlag } from '../aktiviteter/Aktivitetshistorikk'
import type { Aktivitetsendringer } from '../aktiviteter/api'
import { useAktivitetsklokke } from '../aktiviteter/hent'
import { useAktivitetsflate } from '../aktiviteter/kalender/flate'
import { malgruppegrunnlag } from '../aktiviteter/Malgruppevalg'
import { Datofelt } from '../Datofelt'
import type { Personalgrunnlag } from '../grunnlag'
import { Knapp } from '../kalender/deler'
import { useKalender } from '../kalender/Kalenderdata'
import { useRett } from '../kalender/rett'
import { opphavstid } from '../kalender/statusopphav'
import { sammenlign } from '../kalender/visning'
import { hentEndringshistorikk } from './api'
import { useHistorikkgrunnlag, useVedKalenderendring, type Historikkgrunnlag } from './historikkgrunnlag'
import { hendelsesmerke, kortDatoliste, MAKS_OVERSIKTSLINJER, OVERSIKTSART, oversiktshvem, oversiktslinjer, tidsrom } from './historikktekst'
import { dagstart } from './tid'
import './historikk.css'

/**
 * Hva en hendelse gjelder (filteret «statuser, vakter og aktiviteter»): en status, en vakt, en felles aktivitet,
 * eller en status medarbeideren fikk fra en aktivitet.
 */
type Slag = 'status' | 'vakt' | 'aktivitet' | 'aktivitetsstatus'
const SLAG: Record<Slag, string> = { status: 'Statuser', vakt: 'Vakter', aktivitet: 'Aktiviteter', aktivitetsstatus: 'Statuser fra aktiviteter' }

/** Den som gjorde endringen, i filteret: en person (nøkkelen), eller det automatiske. */
const AUTOMATISK = 'automatisk'

interface Filter {
  /** Når endringene ble gjort: datoer i fagmiljøets tidssone, begge med. Uten `endretFra`: de siste sju dagene. */
  endretFra: IsoDate | ''
  endretTil: IsoDate | ''
  medarbeider: string
  /** Datoene i kalenderen endringen gjelder. */
  gjelderFra: IsoDate | ''
  gjelderTil: IsoDate | ''
  aktor: string
  slag: Slag | ''
  hva: Oversiktsart | ''
}

const TOMT: Filter = { endretFra: '', endretTil: '', medarbeider: '', gjelderFra: '', gjelderTil: '', aktor: '', slag: '', hva: '' }

const DOGN_MS = 24 * 60 * 60 * 1000

/** Den samme personen i filteret, enten endringen gjaldt en status eller en aktivitet: medarbeideren, ellers navnet. */
const aktornokkel = (a: Pick<Aktor, 'medarbeider' | 'navn'> | null | undefined): string => (a ? (a.medarbeider ?? `navn:${a.navn ?? ''}`) : '')

/** Én side av søket: statusene i tidsrommet databasen ga, og aktivitetene i det samme. */
interface Side {
  statuser: Historikkdata
  aktiviteter: Aktivitetsendringer
}

/**
 * Hvor en henting går til (til, men ikke med). Grensen for en side står som databasen ga den (`kl`): tidspunktet har
 * mikrosekunder, og avrundet ville den neste siden mistet eller gjentatt endringer gjort i det samme millisekundet.
 */
interface Tidsgrense {
  ms: number
  kl?: string
}
const somKl = (g: Tidsgrense): string => g.kl ?? new Date(g.ms).toISOString()
/** Er grensen `a` senere enn `b`? Nøyaktig når begge står som databasen ga dem, ellers på millisekundet. */
const erSenere = (a: Tidsgrense, b: Tidsgrense): boolean => (a.kl && b.kl ? sammenlignKl(a.kl, b.kl) > 0 : a.ms > b.ms)

/** En rad i lista: en hendelse for en medarbeiders registreringer, eller for en felles aktivitet. */
type Rad = { slag: 'registrering'; kl: string; h: Oversiktshendelse } | { slag: 'aktivitet'; kl: string; a: Oversiktsaktivitet }

export interface EndringsoversiktProps {
  /** Grunnlaget for fagmiljøet, til tekstene om aktivitetene (stillingene i målgruppen og statusnavnene). */
  grunnlag: Personalgrunnlag
  onLukk: () => void
  /** Historikken for registreringen medarbeideren har på datoen. */
  /** Historikken for registreringen (`oppforing`) medarbeideren hadde på datoen (#1028). */
  onApne: (medarbeider: string, dato: IsoDate, oppforing?: string) => void
}

export function Endringsoversikt({ grunnlag, onLukk, onApne }: EndringsoversiktProps) {
  const k = useKalender()
  const { fagmiljo, today, state } = k
  const g = useHistorikkgrunnlag()
  const rett = useRett()
  // Aktivitetene i kalenderen, eller `null` når fagmiljøet ikke har dem: da er oversikten bare statusene.
  const flate = useAktivitetsflate()
  const medAktiviteter = flate !== null
  const ag = useAktivitetstekstgrunnlag(grunnlag, fagmiljo, today)
  const [filter, settFilter] = useBevart<Filter>(`endringshistorikk/${fagmiljo}`, TOMT)
  // Aktiviteten historikken står åpen for, over oversikten.
  const [aktivitet, settAktivitet] = useBevart<{ rot: string; tittel: string } | null>(`endringshistorikk/${fagmiljo}/aktivitet`, null)
  const endre = (f: Partial<Filter>) => settFilter((x) => ({ ...x, ...f }))

  // Tidsrommet endringene ble gjort i: fra starten av den første dagen til slutten av den siste.
  const eldste = addMonths(today, -LOGGOPPBEVARING_MND)
  const fra = filter.endretFra && filter.endretFra >= eldste ? filter.endretFra : filter.endretFra ? eldste : addDays(today, -(STANDARD_SOK_DAGER - 1))
  const til = filter.endretTil && filter.endretTil >= fra ? filter.endretTil : today
  const sok = useMemo(
    () => ({
      klFra: dagstart(fra, state.unit.timeZone).getTime(),
      klTil: dagstart(addDays(til, 1), state.unit.timeZone).getTime(),
      ...(filter.medarbeider ? { medarbeidere: [filter.medarbeider] } : {}),
      ...(filter.gjelderFra ? { dato_fra: filter.gjelderFra } : {}),
      ...(filter.gjelderTil ? { dato_til: filter.gjelderTil } : {}),
    }),
    [fra, til, state.unit.timeZone, filter.medarbeider, filter.gjelderFra, filter.gjelderTil],
  )

  /** Sidene som er hentet av søket, nyest først, og hvor neste henting går til (`null`: alt er hentet). */
  const [hentet, settHentet] = useState<{ sider: Side[]; neste: Tidsgrense | null } | null>(null)
  const sist = useRef(hentet)
  sist.current = hentet
  const [feil, settFeil] = useState<string | null>(null)
  const [henter, settHenter] = useState(false)
  // Bare svaret på det siste søket legges inn.
  const lopenr = useRef(0)
  /** Hentingen av eldre endringer som pågår, og om kalenderen er endret imens (#1110, A2H-05). */
  const eldre = useRef<{ nr: number; endret: boolean } | null>(null)

  /**
   * Henter fra `videre.til` (ellers fra slutten av tidsrommet) og bakover til noe er funnet. Med `ned` hentes i stedet
   * alt ned til den grensen (`null`: til starten av tidsrommet): det som alt var hentet, hentes på nytt like langt
   * tilbake, og «Vis eldre endringer» fortsetter derfra som før.
   */
  const hent = useCallback(
    async (videre?: { sider: Side[]; til: Tidsgrense }, ned?: Tidsgrense | null) => {
      const nr = ++lopenr.current
      eldre.current = videre ? { nr, endret: false } : null
      settHenter(true)
      settFeil(null)
      /** Hvor langt tilbake det er hentet etter dette kallet; står som før når det feiler. */
      let grense = sist.current ? sist.current.neste : undefined
      try {
        const sider = videre?.sider ?? []
        let til: Tidsgrense = videre?.til ?? { ms: sok.klTil }
        const nye: Side[] = []
        const { klFra: _a, klTil: _b, ...filtre } = sok
        const gulv: Tidsgrense = ned ?? { ms: sok.klFra }
        // Ett kall gjelder høyst 92 døgn: tomme tidsrom hoppes over, til noe er funnet eller alt er lest.
        while (erSenere(til, gulv)) {
          // Grensen fra databasen ligger inntil ett millisekund etter `ms`: da begynner tidsrommet tilsvarende senere.
          const start = Math.max(gulv.ms, til.ms + (til.kl ? 1 : 0) - LENGSTE_SOK_DOGN * DOGN_MS)
          const nederst = start === gulv.ms
          const tidsrom = { kl_fra: nederst ? somKl(gulv) : new Date(start).toISOString(), kl_til: somKl(til) }
          const [svar, alle] = await Promise.all([
            hentEndringshistorikk(fagmiljo, { ...filtre, ...tidsrom }),
            medAktiviteter ? hentOversiktsaktiviteter(fagmiljo, tidsrom.kl_fra, tidsrom.kl_til) : INGEN_AKTIVITETSENDRINGER,
          ])
          if (nr !== lopenr.current) return
          // Aktivitetene bare så langt tilbake som statusene er hentet: resten kommer med den neste siden.
          const aktiviteter = svar.neste ? { ...alle, rader: alle.rader.filter((r) => sammenlignKl(r.tid, svar.neste!) >= 0) } : alle
          nye.push({ statuser: svar, aktiviteter })
          const forrige = til
          til = svar.neste ? { ms: Date.parse(svar.neste), kl: svar.neste } : nederst ? gulv : { ms: start }
          // Noe er funnet, eller grensen går ikke bakover (da ville hentingen aldri blitt ferdig).
          if ((ned === undefined && (svar.rader.length || aktiviteter.rader.length)) || !erSenere(forrige, til)) break
        }
        grense = ned !== undefined ? ned : til.ms > sok.klFra ? til : null
        settHentet({ sider: [...sider, ...nye], neste: grense })
      } catch (e) {
        if (nr === lopenr.current) settFeil(e instanceof Error ? e.message : String(e))
      } finally {
        if (nr === lopenr.current) settHenter(false)
      }
      // Kalenderen ble endret mens de eldre endringene ble hentet: nå hentes alt på nytt, like langt tilbake.
      const ventet = eldre.current?.nr === nr && eldre.current.endret
      if (eldre.current?.nr === nr) eldre.current = null
      if (ventet && nr === lopenr.current) void hentRef.current(undefined, grense)
    },
    [fagmiljo, sok, medAktiviteter],
  )
  const hentRef = useRef(hent)
  hentRef.current = hent
  // Et nytt søk begynner forfra.
  useEffect(() => {
    settHentet(null)
    void hent()
  }, [hent])
  // Endringer i kalenderen og av aktivitetene (også fra andre) er nye rader: det som vises, står til det nye er hentet,
  // like langt tilbake som før. Ellers ville de eldre endringene brukeren har hentet fram, forsvunnet for hver endring.
  // Kommer endringen mens «Vis eldre endringer» hentes, venter den nye hentingen til de eldre er på plass: ellers
  // ville svaret på klikket blitt forkastet, og lista stått som før uten beskjed (#1110, A2H-05).
  const hentIgjen = useCallback(() => {
    if (eldre.current) return void (eldre.current.endret = true)
    void hent(undefined, sist.current ? sist.current.neste : undefined)
  }, [hent])
  useVedKalenderendring(hentIgjen)
  useAktivitetsklokke(medAktiviteter ? fagmiljo : null, hentIgjen)

  const data = useMemo(() => (hentet ? samletHistorikk(hentet.sider.map((s) => s.statuser)) : null), [hentet])
  const hendelser = useMemo(() => (data ? oversikt(data) : []), [data])
  const aktiviteter = useMemo(() => (hentet ? oversiktsaktiviteter(hentet.sider.map((s) => s.aktiviteter)) : null), [hentet])
  // Alt som er hentet, nyest først: registreringene og aktivitetene i den samme lista.
  const rader = useMemo(
    () =>
      [...hendelser.map((h): Rad => ({ slag: 'registrering', kl: h.kl, h })), ...(aktiviteter?.hendelser ?? []).map((a): Rad => ({ slag: 'aktivitet', kl: a.h.kl, a }))].sort((x, y) =>
        sammenlignKl(y.kl, x.kl),
      ),
    [hendelser, aktiviteter],
  )

  // Hvem som har gjort endringer i det som er hentet, til filteret.
  const aktorer = useMemo(() => {
    const ut = new Map<string, string>()
    for (const r of rader) {
      const a = r.slag === 'aktivitet' ? r.a.aktor : r.h.aktor === undefined ? undefined : data?.aktorer[r.h.aktor]
      const n = aktornokkel(a)
      if (a && n) ut.set(n, (a.medarbeider ? g.navnFor(a.medarbeider) : undefined) ?? a.navn ?? 'Ukjent')
    }
    return [...ut].sort((x, y) => sammenlign(x[1], y[1]))
  }, [rader, data, g])

  const slagAv = useCallback(
    (h: Oversiktshendelse): Slag => (h.opphav === 'aktivitet' ? 'aktivitetsstatus' : oversiktsstatuser(h).some((s) => rett.vakttyper.has(s)) ? 'vakt' : 'status'),
    [rett.vakttyper],
  )
  // Stillingen medarbeideren i filteret har nå: en aktivitet for utvalgte stillinger gjelder hen gjennom den.
  const stilling = useMemo(
    () => (filter.medarbeider && medAktiviteter ? (malgruppegrunnlag(grunnlag).personer.find((p) => p.id === filter.medarbeider)?.stilling ?? null) : null),
    [filter.medarbeider, medAktiviteter, grunnlag],
  )
  const viste = useMemo(
    () =>
      rader.filter((r) => {
        if (filter.hva && (r.slag === 'aktivitet' ? r.a.art : r.h.hva) !== filter.hva) return false
        if (filter.slag && (r.slag === 'aktivitet' ? 'aktivitet' : slagAv(r.h)) !== filter.slag) return false
        if (r.slag === 'aktivitet') {
          // Statusene er alt søkt på medarbeideren og datoene i databasen; aktivitetene filtreres her.
          const { omrade } = r.a.h
          if (filter.medarbeider && !gjelderMedarbeider(omrade, filter.medarbeider, stilling)) return false
          if ((filter.gjelderFra || filter.gjelderTil) && !iTidsrommet(omrade.spenn, filter.gjelderFra || null, filter.gjelderTil || null)) return false
          return !filter.aktor || aktornokkel(r.a.aktor) === filter.aktor
        }
        if (!filter.aktor) return true
        if (filter.aktor === AUTOMATISK) return r.h.art === 'automatisk'
        return r.h.art !== 'automatisk' && aktornokkel(r.h.aktor === undefined ? undefined : data?.aktorer[r.h.aktor]) === filter.aktor
      }),
    [rader, filter, slagAv, stilling, data],
  )

  // Historikken står åpen bare for en aktivitet som er med i det som er hentet. Er den ikke det (lesingen av den er
  // falt bort, eller vinduet er hentet fram igjen etter en oppdatering av appen), glemmes valget: ellers ville
  // historikken åpnet seg av seg selv når aktiviteten senere kom med.
  useEffect(() => {
    if (aktivitet && aktiviteter && !henter && !aktiviteter.revisjoner.has(aktivitet.rot)) settAktivitet(null)
  }, [aktivitet, aktiviteter, henter, settAktivitet])

  const folk = useMemo(() => [...state.people].sort((a, b) => sammenlign(a.name, b.name)), [state.people])
  const filtrert = filter !== TOMT && Object.values(filter).some(Boolean)
  // Aktiviteten historikken er åpen for, slik den står i det som er hentet (revisjonen følger med når det hentes på nytt).
  const apenRevisjon = aktivitet && flate ? aktiviteter?.revisjoner.get(aktivitet.rot) : undefined

  return (
    <>
      <Modallag apen bred tittel="Endringshistorikk" ikon="history" onLukk={onLukk}>
        <div className="kalenderhistorikk" data-historikk="oversikt">
          <form className="kalenderhistorikk__filtre" onSubmit={(e) => e.preventDefault()} aria-label="Filtre">
            <fieldset className="kalenderhistorikk__filtergruppe">
              <legend className="felt__merkelapp">Utført (når endringen ble gjort)</legend>
              <Datofelt aria-label="Utført fra og med" value={fra} min={eldste} max={today} onChange={(e) => endre({ endretFra: e.target.value })} />
              <span aria-hidden="true">–</span>
              <Datofelt aria-label="Utført til og med" value={til} min={fra} max={today} onChange={(e) => endre({ endretTil: e.target.value })} />
            </fieldset>
            <fieldset className="kalenderhistorikk__filtergruppe">
              <legend className="felt__merkelapp">Gjelder datoene (i kalenderen)</legend>
              <Datofelt aria-label="Gjelder fra og med" value={filter.gjelderFra} max={filter.gjelderTil || undefined} onChange={(e) => endre({ gjelderFra: e.target.value })} />
              <span aria-hidden="true">–</span>
              <Datofelt aria-label="Gjelder til og med" value={filter.gjelderTil} min={filter.gjelderFra || undefined} onChange={(e) => endre({ gjelderTil: e.target.value })} />
            </fieldset>
            <label className="felt">
              <span className="felt__merkelapp">Medarbeider</span>
              <select className="felt__inndata" value={filter.medarbeider} onChange={(e) => endre({ medarbeider: e.target.value })}>
                <option value="">Alle</option>
                {folk.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="felt">
              <span className="felt__merkelapp">Utført av</span>
              <select className="felt__inndata" value={filter.aktor} onChange={(e) => endre({ aktor: e.target.value })}>
                <option value="">Alle</option>
                {aktorer.map(([nokkel, navn]) => (
                  <option key={nokkel} value={nokkel}>
                    {navn}
                  </option>
                ))}
                {/* Et valg som ikke lenger finnes i det som er hentet, står til brukeren fjerner det. */}
                {filter.aktor && filter.aktor !== AUTOMATISK && !aktorer.some(([n]) => n === filter.aktor) ? <option value={filter.aktor}>Valgt person</option> : null}
                <option value={AUTOMATISK}>Automatisk</option>
              </select>
            </label>
            <label className="felt">
              <span className="felt__merkelapp">Hva</span>
              <select className="felt__inndata" value={filter.slag} onChange={(e) => endre({ slag: e.target.value as Filter['slag'] })}>
                <option value="">Statuser, vakter og aktiviteter</option>
                {(Object.keys(SLAG) as Slag[])
                  .filter((s) => medAktiviteter || s !== 'aktivitet' || filter.slag === s)
                  .map((s) => (
                    <option key={s} value={s}>
                      {SLAG[s]}
                    </option>
                  ))}
              </select>
            </label>
            <label className="felt">
              <span className="felt__merkelapp">Endring</span>
              <select className="felt__inndata" value={filter.hva} onChange={(e) => endre({ hva: e.target.value as Filter['hva'] })}>
                <option value="">Alle endringer</option>
                {(Object.keys(OVERSIKTSART) as Oversiktsart[]).map((a) => (
                  <option key={a} value={a}>
                    {OVERSIKTSART[a]}
                  </option>
                ))}
              </select>
            </label>
            {filtrert ? (
              <Knapp variant="subtle" onClick={() => settFilter(TOMT)}>
                Nullstill filtrene
              </Knapp>
            ) : null}
          </form>

          {feil ? (
            <div className="kalenderhistorikk__feil" role="alert">
              <p>Endringshistorikken kunne ikke hentes. {feil}</p>
              <Knapp variant="kant" onClick={hentIgjen}>
                Prøv igjen
              </Knapp>
            </div>
          ) : !hentet ? (
            <Ventefelt tekst="Henter endringene …" />
          ) : (
            <>
              <p className="kalenderhistorikk__antall" role="status">
                {viste.length === 1 ? '1 endring' : `${viste.length} endringer`}
                {hentet.neste ? `, hentet tilbake til ${opphavstid(somKl(hentet.neste), state.unit.timeZone)}` : ''}
                {viste.length !== rader.length ? ` (${rader.length} uten filtrene her)` : ''}
              </p>
              {viste.length ? (
                <ol className="kalenderhistorikk__liste">
                  {viste.map((r) =>
                    r.slag === 'aktivitet' ? (
                      <Aktivitetsendringsrad key={r.a.h.nokkel} rad={r.a} g={ag} onApne={(rot, tittel) => settAktivitet({ rot, tittel })} />
                    ) : (
                      <Hendelsesrad key={r.h.nokkel} h={r.h} aktorer={data?.aktorer ?? []} g={g} onApne={onApne} />
                    ),
                  )}
                </ol>
              ) : (
                <p className="kalenderhistorikk__tomt">{rader.length ? 'Ingen endringer passer filtrene.' : 'Ingen endringer i tidsrommet.'}</p>
              )}
              {hentet.neste ? (
                <div className="kalenderhistorikk__mer">
                  <Knapp variant="kant" disabled={henter} onClick={() => void hent({ sider: hentet.sider, til: hentet.neste! })}>
                    {henter ? 'Henter …' : 'Vis eldre endringer'}
                  </Knapp>
                </div>
              ) : null}
            </>
          )}
        </div>
      </Modallag>
      {aktivitet && flate && apenRevisjon !== undefined ? (
        <Aktivitetshistorikk
          fagmiljo={fagmiljo}
          rot={aktivitet.rot}
          tittel={aktivitet.tittel}
          revisjon={apenRevisjon}
          g={ag}
          onEndret={() => {
            flate.endret()
            hentIgjen()
          }}
          onUtfort={flate.utfort}
          // Kalenderen viser resultatet med meldingen og «Angre»: oversikten lukkes med historikken.
          onGjenopprettet={onLukk}
          onLukk={() => settAktivitet(null)}
        />
      ) : null}
    </>
  )
}

/** Én hendelse: hvem den gjelder, hva som ble endret på hvilke datoer, og hvem som gjorde det når. */
function Hendelsesrad({ h, aktorer, g, onApne }: { h: Oversiktshendelse; aktorer: readonly Aktor[]; g: Historikkgrunnlag; onApne: EndringsoversiktProps['onApne'] }) {
  const linjer = oversiktslinjer(h, g)
  const merke = hendelsesmerke(h)
  const navn = g.navn(h.medarbeider)
  const naar = tidsrom(h.forsteKl, h.kl, g.tidssone)
  return (
    <li className="kalenderhistorikk__rad" data-hva={h.hva}>
      <div className="kalenderhistorikk__tilstand">
        <div className="kalenderhistorikk__hva">
          <p className="kalenderhistorikk__tittel">
            <strong>{navn}</strong>
            <span className="merke">{OVERSIKTSART[h.hva]}</span>
            {merke && merke !== 'Gjenoppretting' ? <span className="merke">{merke}</span> : null}
          </p>
          <ul className="kalenderhistorikk__linjer">
            {linjer.slice(0, MAKS_OVERSIKTSLINJER).map((l) => (
              <li key={`${l.foer}|${l.etter}`}>
                <span className="kalenderhistorikk__fra">{l.foer}</span>
                <span aria-hidden="true"> → </span>
                <span className="kun-skjermleser"> ble </span>
                <strong>{l.etter}</strong>
                <span className="kalenderhistorikk__gjelder">Gjelder {kortDatoliste(l.datoer, g.iDag, undefined, 3)}</span>
              </li>
            ))}
            {linjer.length > MAKS_OVERSIKTSLINJER ? <li className="kalenderhistorikk__gjelder">og {linjer.length - MAKS_OVERSIKTSLINJER} til</li> : null}
          </ul>
        </div>
        <Knapp variant="subtle" onClick={() => onApne(h.medarbeider, h.dager[0]!.dato, h.dager[0]!.oppforing)} aria-label={`Vis historikk for ${navn}, ${kortDatoliste([h.dager[0]!.dato], g.iDag)}`}>
          Vis historikk
        </Knapp>
      </div>
      <p className="kalenderhistorikk__handling">
        Utført {naar}, {oversiktshvem(h, aktorer, g)}
        {h.handlinger > 1 ? ` (${h.handlinger} endringer slått sammen)` : ''}
      </p>
    </li>
  )
}
