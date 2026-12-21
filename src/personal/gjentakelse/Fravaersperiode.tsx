/**
 * Perioden i statusboblen (#843, #849, #860 del D/#864,
 * docs/personal-aktiviteter.md §14, personal-design.md §2): bryteren
 * «Denne dagen | Periode» står én gang over statusvalgene for alle statuser.
 *
 * - **Denne dagen** er som før: et statusvalg lagrer dagen med en gang.
 * - **Periode** på en dag uten periode viser periodemenyen
 *   (`Periodeskjema`): Fra, Til og med, «Ubestemt tid» og «Gjenta perioden»
 *   der statusen tillater det, klokkeslett og merknad for hele perioden,
 *   statusvalgene (som nå velger) og «Lagre periode».
 * - **Periode** på en dag i en periode viser perioden: statusen, datoene og det
 *   daterte sammendraget av merknadene og klokkeslettene (A sin
 *   `opplysningstekst`), Fra og Til som kan endres, «Fjern bare denne
 *   perioden» (en blokk i en periode som gjentas) og «Avslutt … f.o.m. denne
 *   dagen». En annen status på dagen spør først (bare denne dagen, eller
 *   statusen og slutt på perioden), og «Fjern unntak» står på en dag som er
 *   unntak, som i #843.
 *
 * I «Periode» på en dag i en periode gjelder verktøylinjen hele perioden
 * (#923): «Flytt» flytter perioden (målet velges i kalenderen, og dagen som
 * er åpnet, havner der), «Slett» fjerner den som «Fjern perioden», og
 * «Merknad» er merknaden for hele perioden. Lås og vaktfritak gjelder én dag
 * og står bare i «Denne dagen».
 *
 * Alt som lager, flytter, endrer eller fjerner en periode går gjennom
 * `apnePeriodeendring` (én plan, én konsekvensdialog, én lagring); bare
 * spørsmålet ved en annen status på én dag og «Fjern unntak» bruker
 * `periodehandlinger.tsx`. Perioden dagen hører til, er en serieperiode
 * (`somPeriode`, med unntakene) eller forløpet av vanlige registreringer
 * (vakter og andre bemannede statuser, `useForlop`). Bare med funksjonen
 * `personal-gjentakelser`, for den som kan endre cellen, og fra i dag; for
 * vaktplanansvarlige og lokale administratorer også før i dag (#945).
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { addDays, diffDays } from '@delt/personal/dates'
import { datospenn, flereDager, kortDato, setning, type Forlop } from '@delt/personal/forlop'
import { blokkenPaa, fraIDag, gjentakelsesfeilForPeriode, iPerioden, kanIkkeStaa, periodefeil, periodeord, periodetekst, somPeriode } from '@delt/personal/fravaersperioder'
import { GROUP_IDS, isAbsence } from '@delt/personal/catalog'
import type { Periodeoperasjon, Periodereferanse } from '@delt/personal/periodeplan'
import { PERIODESPERRE } from '@delt/personal/periodeplan'
import { opplysningstekst, ubestemtTid } from '@delt/personal/perioder'
import { checkNote } from '@delt/personal/privacy'
import { periodeRegler, rulesForDate, statusIndex } from '@delt/personal/rules'
import { kanGjentas } from '@delt/personal/statusserier'
import type { IsoDate, StatusDefinition } from '@delt/personal/types'
import { Trinnbryter } from '../../components/Trinnbryter'
import { skjemastatus, useSkjemavakt } from '../../hooks/navigasjonsvakt'
import { useBevart } from '../../oppdatering/Bevaring'
import { KIkon, Knapp, StatusIkon } from '../kalender/deler'
import type { Forlopsoppslag } from '../kalender/forlop'
import { useFlytting } from '../kalender/flytting/Flytting'
import { useKalender, useKalenderbilde } from '../kalender/Kalenderdata'
import { forskyv, flytting as periodeflytting } from '../kalender/periodegester/gest'
import { flertall, periodelengde, toneKlasse } from '../kalender/visning'
import { rollehindring, type Statusredigering, type Statusvalggruppe } from '../kalender/redigering'
import { useRett } from '../kalender/rett'
import { Statusvalgliste } from '../kalender/Statusboble'
import { usePeriodeflyt, type Periodeutfall } from '../perioder/Periodeflyt'
import { Periodedatoer, Periodegjentakelse, Periodemerknad, Periodeskjema } from '../perioder/Periodemeny'
import type { Periodegrunnlag } from './periodehandlinger'
import { useSerieredigering } from './serieredigeringskontekst'
import { hentStatusserier } from './statusserieapi'
import './gjentakelse.css'

type Modus = 'dag' | 'periode'

/** Det brukeren har endret i en periode som står; resten følger perioden. */
interface Utkast {
  modus?: Modus
  /** En annen status for hele perioden (#900). */
  status?: string
  fra?: IsoDate
  til?: IsoDate | ''
  ubestemt?: boolean
  uker?: number
  gjentasTil?: IsoDate | ''
  gjentasUbestemt?: boolean
  /** Merknaden for hele perioden (#923); uten: dagene beholder sine. */
  merknad?: string
}

/** En serieperiode dagen hører til: `unntak` når dagen har en annen status eller er valgt bort. */
interface Serieinfo extends Periodegrunnlag {
  unntak: boolean
}

/** Perioden slik boblen viser den: statusen, datoene (blokken i en periode som gjentas), serien når den er en serieperiode. */
interface Visperiode {
  ref: Periodereferanse
  def: StatusDefinition | undefined
  fra: IsoDate
  til?: IsoDate
  /** Serieperioden, med det handlingene i `periodehandlinger` trenger. */
  serie?: Serieinfo
  forlop?: Omit<Forlop, 'medarbeider'>
}

const MODUSER = [
  { verdi: 'dag' as const, merke: 'Denne dagen' },
  { verdi: 'periode' as const, merke: 'Periode' },
]

/**
 * Serieperioden dagen hører til (også som unntak), hentet på nytt når
 * kalenderen er endret; `undefined` mens seriene hentes første gang.
 */
function useSerieperiode(aktiv: boolean, personId: string, dag: IsoDate, r: Statusredigering): Serieinfo | null | undefined {
  const k = useKalender()
  const { fagmiljo, today, state } = k
  const [info, settInfo] = useState<Serieinfo | null | undefined>(aktiv ? undefined : null)
  useEffect(() => {
    if (!aktiv) return settInfo(null)
    let gjelder = true
    const rules = rulesForDate(state, dag, today)
    hentStatusserier(fagmiljo)
      .then((alle) => {
        if (!gjelder) return
        const statuser = statusIndex(rules)
        const person = state.people.find((x) => x.id === personId)
        for (const serie of alle) {
          if (serie.medarbeider !== personId || !iPerioden(serie, dag)) continue
          const periode = somPeriode(serie, periodeRegler(state), dag)
          // En fridag statusen ikke kan stå på (Opplæring i helgen, #849), er ingen dag i perioden å endre; en fridag tatt ut av en Ferie er et unntak.
          if (!periode || kanIkkeStaa(rules, person, periode.status, dag)) continue
          const def = statuser.get(periode.status)
          return settInfo({ serie, periode, navn: def?.name ?? 'Perioden', fravaer: isAbsence(def), unntak: r.entry?.series !== serie.id })
        }
        settInfo(null)
      })
      .catch(() => gjelder && settInfo(null))
    return () => {
      gjelder = false
    }
  }, [aktiv, fagmiljo, personId, dag, k.endringsklokke, r.entry?.series]) // eslint-disable-line react-hooks/exhaustive-deps
  return info
}

/** Det boblen gir periodedelen i tillegg til dagen. */
export interface Periodebobleval {
  /** Forløpene i visningen (`useForlop`). */
  forlop?: Forlopsoppslag | undefined
  /** Dagene visningen viser (Helg-filteret): en flytting beholder antallet viste dager, som et drag (#923). */
  vises?: ((dag: IsoDate) => boolean) | undefined
}

/**
 * Periodedelen av boblen: bryteren, innholdet i «Periode», og hvordan et
 * statusvalg, verktøylinjen og Slett endres av en periode. Uten funksjonen er alt som før.
 */
export function usePeriodeboble(personId: string, dag: IsoDate, r: Statusredigering, onLukk: () => void, { forlop, vises }: Periodebobleval = {}) {
  const k = useKalender()
  const { fagmiljo, today, state } = k
  const sr = useSerieredigering()
  const flyt = usePeriodeflyt()
  const flyttingen = useFlytting()
  // «Merknad» i verktøylinjen i «Periode»: merknaden for hele perioden (#923).
  const [merknadApen, settMerknadApen] = useState(false)
  const handlinger = sr.periode
  const rett = useRett()
  // Periodereglene etter oppsettet som gjelder nå (#989); navnene og fargene etter oppsettet som gjaldt dagen.
  const rules = periodeRegler(state)
  const statuser = statusIndex(rulesForDate(state, dag, today))
  // Vaktplanansvarlige og lokale administratorer endrer perioder også bakover i tid (#945).
  const aktiv = !!handlinger && r.kanRedigere && (dag >= today || rett.planlegger)
  const serie = useSerieperiode(aktiv, personId, dag, r)
  const [utkast, settUtkast] = useBevart<Utkast | null>(`periode/${fagmiljo}/${personId}/${dag}`, null)
  const [melding, settMelding] = useState<string | null>(null)
  const opptatt = sr.opptatt || flyt.opptatt

  // Perioden dagen er en del av: serieperioden, ellers forløpet av like registreringer (vakter o.l.) over flere dager.
  const f = r.entry ? forlop?.(personId, dag, r.entry.statusId, r.entry.series ?? null) : undefined
  // En dag i en serie venter på serien, så handlingene aldri gjelder forløpet i stedet for serien.
  const henter = serie === undefined && !!r.entry?.series
  let periode: Visperiode | null = null
  if (serie && !serie.unntak) {
    const p = serie.periode
    const blokk = blokkenPaa(p, dag)
    const fra = blokk?.fra ?? p.fra
    const til = blokk?.til ?? p.til
    periode = {
      ref: { medarbeider: personId, status: p.status, fra, ...(til ? { til } : {}), serie: serie.serie.id, ...(p.gjentas && blokk ? { blokk: blokk.fra } : {}) },
      def: statuser.get(p.status),
      fra,
      ...(til ? { til } : {}),
      serie,
      ...(f ? { forlop: f } : {}),
    }
  } else if (!serie && !henter && f && flereDager(f)) {
    periode = { ref: { medarbeider: personId, status: f.status, fra: f.fra, ...(f.apen ? {} : { til: f.til }) }, def: statuser.get(f.status), fra: f.fra, ...(f.apen ? {} : { til: f.til }), forlop: f }
  }
  const iPeriode = (!!periode || henter) && !!r.entry
  // En dag i en serieperiode åpner i «Periode»; vakter o.l. dag for dag i «Denne dagen», der enkeltdager oftest endres.
  const modus: Modus = utkast?.modus ?? (iPeriode && (henter || !!periode?.serie) ? 'periode' : 'dag')

  const endre = (u: Utkast) => {
    settMelding(null)
    settUtkast((x) => ({ ...x, ...u }))
  }
  const ferdig = (u: Periodeutfall) => {
    if (u !== 'lagret') return
    // Valget i «Hva vil du redigere?» står til boblen er lukket.
    settUtkast({ modus })
    onLukk()
  }

  /**
   * Kan perioden endres også før i dag (#945)? Vaktplanansvarlige og lokale administratorer, for en periode med
   * slutt som ikke gjentas (planen gjør den dag for dag, `fortiden` i periodeplan.ts).
   */
  const bakover = (p: Visperiode) => rett.planlegger && !!p.til && !p.ref.blokk && !p.serie?.periode.gjentas

  /** Fjerner perioden fra i dag (hele, bakover i tid), eller bare blokken i en periode som gjentas («Fjern perioden», Slett). */
  const fjernPerioden = (p: Visperiode) => {
    const op: Periodeoperasjon = { art: 'fjern', periode: p.ref, fra: bakover(p) ? p.fra : fraIDag(p.fra, today), ...(p.ref.blokk && p.til ? { til: p.til } : {}) }
    void flyt.apnePeriodeendring(op, { kilde: 'boble' }).then(ferdig)
  }

  /**
   * «Flytt» i «Periode» (#923): målet velges i kalenderen som når en dag flyttes, og periodens første dag havner
   * der (#926), uansett hvilken dag boblen ble åpnet på; resten av perioden følger, med antallet viste dager når helgen er skjult (som et drag i tidslinjen).
   * Den lagres gjennom periodeflyten, med planen og valgene der. En periode på ubestemt tid eller som har
   * begynt, flyttes ikke (planens sperrer): da sier meldingen hva som går i stedet.
   */
  const flyttPerioden = (p: Visperiode) => {
    const fortid = bakover(p)
    const sperre = !p.til ? { grunn: 'Perioden varer inntil videre og kan ikke flyttes.', hva: 'Endre Fra i stedet.' } : p.fra < today && !fortid ? PERIODESPERRE.begynt : null
    if (sperre || !p.til) return k.notify(`${sperre?.grunn ?? ''} ${sperre?.hva ?? ''}`.trim(), 'error')
    const vis = vises ?? (() => true)
    const gest = { medarbeider: p.ref.medarbeider, status: p.ref.status, fra: p.fra, til: p.til, ...(p.ref.serie ? { serie: p.ref.serie } : {}), ...(p.ref.blokk ? { blokk: p.ref.blokk } : {}) }
    // Periodens første dag havner på målet, uansett hvilken dag boblen ble åpnet på (#926).
    const op = (mal: IsoDate) => periodeflytting(gest, p.fra, mal, vis)
    const lengde = diffDays(p.fra, p.til)
    flyttingen.start({
      kind: 'periode',
      personId,
      grep: p.fra,
      apnet: dag,
      navn: `${p.def?.name ?? 'Perioden'} ${datospenn(p.fra, p.til, today)}`,
      vurder: (mal) => {
        const o = op(mal)
        if (o.nyFra === p.fra) return null
        if (o.nyFra < today && !fortid) return { grunn: 'Perioden kan ikke begynne før i dag.' }
        // Den nye slutten: like mange viste dager når helgen er skjult, ellers like mange dager.
        const til = o.dagspenn ? forskyv(o.nyFra, o.dagspenn - 1, vis) : addDays(o.nyFra, lengde)
        return { fra: o.nyFra, til }
      },
      flytt: (mal) => void flyt.apnePeriodeendring(op(mal), { kilde: 'boble' }),
    })
    settUtkast({ modus })
    onLukk()
  }

  /** «Til stede» eller en annen status på en dag i en serieperiode: spørsmålet først. */
  const spor = (s: StatusDefinition | null) => {
    if (!periode?.serie || !r.entry || !handlinger) return
    handlinger.velg({ ...periode.serie, entry: r.entry, status: s && { id: s.id, navn: s.name } })
  }

  // «Hva vil du redigere?» (#945): en dag i en periode spør først om hele perioden eller bare dagen; svaret står så i
  // bryteren, der det kan endres. Spørsmålet kommer hver gang boblen åpnes (utkastet lever bare så lenge boblen er åpen).
  // Mens serien hentes, vet boblen ikke om dagen er i en periode: spørsmålet venter på svaret.
  const sporsmal =
    aktiv && !!periode && !!r.entry && !utkast?.modus ? (
      <Hvasporsmal
        hva={periodetekst(periode, periode.def?.name ?? 'Perioden', today)}
        valgt={modus}
        onVelg={(m) => endre({ modus: m })}
      />
    ) : null

  const bryter = aktiv ? (
    <div className="statusboble__varighet">
      <Trinnbryter etikett="Varighet" valg={MODUSER} verdi={modus} onVelg={(m) => endre({ modus: m })} disabled={opptatt} />
    </div>
  ) : null

  let innhold: ReactNode = null
  if (aktiv && modus === 'periode') {
    innhold = henter ? (
      <p className="periode__henter" role="status">
        Henter perioden …
      </p>
    ) : periode ? (
      <Periodevisning
        p={periode}
        utkast={utkast}
        iDag={today}
        dag={dag}
        bakover={bakover(periode)}
        grupper={r.grupper}
        // Ubestemt tid er en serie: registreringer dag for dag får en til-dato (kontrakten §2.1). Med en annen
        // status (#900) følger det den nye statusen.
        ubestemtTillatt={(s) => (s === periode.ref.status ? !!periode.serie : kanGjentas(rules, s)) && ubestemtTid(rules, s)}
        opptatt={opptatt}
        merknadApen={merknadApen}
        onEndre={endre}
        onLagre={(op) => void flyt.apnePeriodeendring(op, { kilde: 'boble' }).then(ferdig)}
        onAvslutt={() => {
          // En periode som gjentas, avsluttes fra blokken som er åpnet (eller i dag); ellers fra dagen.
          const fra = periode.ref.blokk ? fraIDag(periode.fra, today) : dag
          void flyt.apnePeriodeendring({ art: 'fjern', periode: periode.ref, fra }, { kilde: 'boble' }).then(ferdig)
        }}
        // Hele perioden (#900), eller det som er igjen av den når den har begynt; en blokk i en periode som gjentas
        // fjernes med «Fjern bare denne perioden».
        onFjern={periode.ref.blokk ? undefined : () => fjernPerioden(periode)}
        onFjernBlokk={periode.ref.blokk && periode.til ? () => fjernPerioden(periode) : undefined}
      />
    ) : (
      <Periodeskjema
        medarbeider={personId}
        fra={dag}
        // Statusen dagen har, er valgt fra start: en enkelt dag blir lett til en periode.
        grupper={r.grupper}
        status={r.entry?.statusId}
        nokkel={`boble/${personId}/${dag}`}
        opptatt={opptatt}
        merknadApen={merknadApen}
        onLagre={(op) =>
          flyt.apnePeriodeendring(op, { kilde: 'boble' }).then((u) => {
            ferdig(u)
            return u
          })
        }
      />
    )
  }

  return {
    aktiv,
    modus,
    /** Bryteren «Denne dagen | Periode», over statusvalgene. */
    bryter,
    /** «Hva vil du redigere?» før resten av boblen, på en dag i en periode (#945); `null` når valget er gjort. */
    sporsmal,
    /** Hentes serien dagen hører til? Boblen vet da ennå ikke om spørsmålet kommer. */
    henter,
    /** Innholdet i «Periode», som erstatter statusvalgene og dagens klokkeslett og merknad; `null` i «Denne dagen». */
    innhold,
    /** Er dagen en del av en periode (ikke et unntak)? «Gjenta» står da ikke. */
    iPeriode,
    /** Fanger et statusvalg som gjelder en serieperiode; `false`: et vanlig valg for dagen. */
    velg(s: StatusDefinition): boolean {
      if (!aktiv || !iPeriode || !periode?.serie) return false
      spor(s.id === periode.ref.status ? null : s)
      return true
    },
    /** Slett på en dag i en serieperiode er «Til stede». */
    fjern(): boolean {
      if (!aktiv || !iPeriode || !periode?.serie) return false
      spor(null)
      return true
    },
    /**
     * Verktøylinjen i «Periode» på en dag i en periode (#923): «Flytt» og «Slett» gjelder hele perioden
     * (uten mens den hentes), og «Merknad» merknaden for hele perioden. `null` i «Denne dagen», og der «Periode»
     * lager en ny periode av dagen: da gjelder verktøylinjen dagen som før (dagen er hele perioden).
     */
    verktoy:
      aktiv && modus === 'periode' && iPeriode
        ? {
            flytt: periode ? () => flyttPerioden(periode!) : null,
            slett: periode ? () => fjernPerioden(periode!) : null,
          }
        : null,
    /** «Merknad» i «Periode»: merknaden for hele perioden er åpen. */
    merknadApen,
    veksleMerknad: () => settMerknadApen((m) => !m),
    /** «Til stede» først blant de tilstedeværende på en dag i en serieperiode. */
    foran: aktiv && iPeriode && periode?.serie ? { [GROUP_IDS.present]: <TilStede onClick={() => spor(null)} /> } : {},
    /** Linjen om unntaket og meldingen. */
    panel: aktiv ? (
      <>
        {serie?.unntak ? (
          <Unntak
            tekst={periodetekst(serie.periode, serie.navn, today)}
            // En vakt, en fremhevet oppgave eller en låst registrering erstattes ikke av perioden her (#843).
            hindring={r.entry && (r.entry.locked || !kanGjentas(rules, r.entry.statusId)) ? `Dagen har ${statuser.get(r.entry.statusId)?.name ?? 'en annen status'}${r.entry.locked ? ' (låst)' : ''}.` : null}
            onFjern={() => settMelding(handlinger!.fjernUnntak(serie, personId, dag))}
            disabled={opptatt}
          />
        ) : null}
        {melding ? (
          <p className="statusboble__melding" role="alert">
            {melding}
          </p>
        ) : null}
      </>
    ) : null,
    /** Statusvalgene i «Denne dagen» er uendret. */
    grupper: (g: Statusvalggruppe[]) => g,
  }
}

/**
 * «Hva vil du redigere?» (#945): «Hele perioden» eller «Bare denne dagen», før statusboblen. Valget boblen ellers ville
 * åpnet i, har fokus; når valget er gjort, får bryteren «Varighet» fokus, så tastaturet ikke faller ut av boblen.
 */
function Hvasporsmal({ hva, valgt, onVelg }: { hva: string; valgt: Modus; onVelg: (m: Modus) => void }) {
  const id = useId()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const boble = ref.current?.closest<HTMLElement>('.boble')
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
    return () => {
      requestAnimationFrame(() => {
        if (!boble?.isConnected || boble.contains(document.activeElement)) return
        ;(boble.querySelector<HTMLElement>('.statusboble__varighet input') ?? boble).focus({ preventScroll: true })
      })
    }
  }, [])
  return (
    <div ref={ref} className="statusboble__hva" role="group" aria-labelledby={id}>
      <p id={id} className="statusboble__vaktsporsmal">
        Hva vil du redigere?
      </p>
      <p className="statusboble__hvaperiode dempet">{hva}</p>
      {HVA.map((v) => (
        <Knapp
          key={v.verdi}
          variant={v.verdi === valgt ? 'primary' : 'sekundar'}
          onClick={() => onVelg(v.verdi)}
          data-autofocus={v.verdi === valgt ? '' : undefined}
        >
          {v.merke}
        </Knapp>
      ))}
    </div>
  )
}

const HVA = [
  { verdi: 'periode' as const, merke: 'Hele perioden' },
  { verdi: 'dag' as const, merke: 'Bare denne dagen' },
]

/** «Til stede» på en dag i perioden: ingen status, bare spørsmålet om dagen eller resten av perioden. */
function TilStede({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="statusvalg__valg" onClick={onClick}>
      <KIkon navn="done" />
      <span>Til stede</span>
    </button>
  )
}

/** Linjen om unntaket: «Fjern unntak», eller hvorfor dagen ikke kan få perioden igjen her. */
function Unntak({ tekst, hindring, onFjern, disabled }: { tekst: string; hindring: string | null; onFjern: () => void; disabled?: boolean }) {
  return (
    <p className="periode__unntak">
      <KIkon navn="kalender" />
      <span>
        Unntak fra perioden {setning(tekst)}
        {hindring ? ` ${hindring}` : null}
      </span>
      {hindring ? null : (
        <Knapp variant="subtle" onClick={onFjern} disabled={disabled}>
          Fjern unntak
        </Knapp>
      )}
    </p>
  )
}

/**
 * En periode som står: hva den er (statusen, datoene, det daterte
 * sammendraget), handlingene for hele perioden («Fjern perioden», «Avslutt …»),
 * Fra og Til som kan endres, gjentakelsen, og en annen status for hele
 * perioden (#900). Foten viser det som lagres, og lagrer datoene og statusen
 * i én operasjon; merknadene, klokkeslettene og unntakene følger dagene.
 */
function Periodevisning({
  p,
  utkast,
  iDag,
  dag,
  bakover,
  grupper,
  ubestemtTillatt,
  opptatt,
  merknadApen,
  onEndre,
  onLagre,
  onAvslutt,
  onFjern,
  onFjernBlokk,
}: {
  p: Visperiode
  utkast: Utkast | null
  iDag: IsoDate
  /** Dagen boblen er åpnet på. */
  dag: IsoDate
  /** Hele perioden kan endres, også før i dag (vaktplanansvarlige, #945). */
  bakover: boolean
  /** Statusvalgene (som i «Denne dagen»), til en annen status for hele perioden. */
  grupper: Statusvalggruppe[]
  /** Kan perioden med statusen vare inntil videre? */
  ubestemtTillatt: (status: string) => boolean
  opptatt: boolean
  /** «Merknad» i verktøylinjen er trykket: merknaden for hele perioden (#923). */
  merknadApen: boolean
  onEndre: (u: Utkast) => void
  onLagre: (op: Parameters<ReturnType<typeof usePeriodeflyt>['apnePeriodeendring']>[0]) => void
  onAvslutt: () => void
  onFjern?: (() => void) | undefined
  onFjernBlokk?: (() => void) | undefined
}) {
  const { state } = useKalenderbilde()
  const rett = useRett()
  const rules = periodeRegler(state)
  const gjentas = p.serie?.periode.gjentas
  const fraFast = p.fra < iDag && !bakover
  const status = utkast?.status ?? p.ref.status
  const nyStatus = status !== p.ref.status
  const nyDef = statusIndex(rules).get(status)
  const kanUbestemt = ubestemtTillatt(status)
  const fra = utkast?.fra ?? p.fra
  const ubestemt = kanUbestemt && !gjentas && (utkast?.ubestemt ?? !p.til)
  const til = ubestemt ? '' : (utkast?.til ?? p.til ?? '')
  const uker = utkast?.uker ?? gjentas?.uker ?? 2
  const gjentasUbestemt = !!gjentas && kanUbestemt && (utkast?.gjentasUbestemt ?? !gjentas.til)
  const gjentasTil = gjentasUbestemt ? '' : (utkast?.gjentasTil ?? gjentas?.til ?? '')
  // Merknaden for hele perioden (#923): den som gjelder hver dag står i feltet; ulike merknader erstattes av den nye.
  const merknader = p.forlop?.opplysninger?.merknader ?? []
  const [enMerknad] = merknader
  const [helt] = merknader.length === 1 ? (enMerknad?.spenn ?? []) : []
  const fellesMerknad = enMerknad && helt && enMerknad.spenn.length === 1 && helt.fra <= p.fra && (!p.til || helt.til >= p.til) ? enMerknad.verdi : ''
  const merknadssjekk = checkNote(utkast?.merknad ?? fellesMerknad)
  // Ulike merknader har ingen felles verdi å sammenligne med: et redigert felt erstatter dem, også tomt (= fjern dem).
  const nyMerknad = utkast?.merknad !== undefined && ((merknadssjekk.value ?? '') !== fellesMerknad || (merknader.length > 0 && !fellesMerknad))
  const endret = nyStatus || nyMerknad || fra !== p.fra || til !== (p.til ?? '') || (!!gjentas && (uker !== gjentas.uker || gjentasTil !== (gjentas.til ?? '')))
  // Fanen spør før den lukkes mens perioden er endret og ikke lagret (#941).
  useSkjemavakt(skjemastatus(endret))
  const feil =
    (nyMerknad && !merknadssjekk.ok ? (merknadssjekk.error ?? 'Rett merknaden.') : null) ??
    (nyStatus && gjentas && !kanGjentas(rules, status) ? `${nyDef?.name ?? 'Statusen'} kan ikke gjentas. Velg en annen status.` : null) ??
    periodefeil(ubestemt, { fra, ...(til ? { til } : {}) }, iDag, fraFast, bakover) ??
    (gjentas ? gjentakelsesfeilForPeriode(gjentasUbestemt, { fra, ...(til ? { til } : {}) }, { uker, ...(gjentasTil ? { til: gjentasTil } : {}) }) : null)
  const navn = p.def?.name ?? 'Perioden'
  const o = p.forlop?.opplysninger ? opplysningstekst(p.forlop.opplysninger, { fra: p.forlop.fra, ...(p.forlop.apen ? {} : { til: p.forlop.til }) }, iDag) : null
  const ord = periodeord(p.serie ? p.serie.fravaer : isAbsence(p.def))
  // «Avslutt … f.o.m. denne dagen» bare når det er noe annet enn å fjerne perioden.
  const start = bakover ? p.fra : fraIDag(p.fra, iDag)
  const visAvslutt = !!gjentas || !onFjern || dag > start
  // Det som lagres, når noe er endret: den nye statusen og datoene.
  const lagresFra = fra > iDag || !fraFast ? fra : iDag
  const lengdeNy = til && til >= lagresFra ? periodelengde(state, lagresFra, til, iDag) : flertall(1, 'dag', 'dager')
  // En annen status i en periode som har begynt, gjelder fra i dag; dagene som har vært, står.
  const nyFra = nyStatus && fraFast && fra < iDag ? iDag : fra
  return (
    <div className="periode periodemeny" role="group" aria-label="Periode">
      {/* Sammendraget har pillens farge, så det leses som pillen i kalenderen. */}
      <div className={`periode__sammendrag ${p.def ? toneKlasse(p.def) : ''}`} data-periodesammendrag="">
        <p className="periode__oppsummering">
          {p.def ? <StatusIkon def={p.def} /> : null}
          <span>
            {navn} {p.til ? datospenn(p.fra, p.til, iDag) : `fra ${kortDato(p.fra, iDag)}, inntil videre`}
            {p.til ? <span className="periode__antall"> {periodelengde(state, p.fra, p.til, iDag)}</span> : null}
          </span>
        </p>
        {gjentas ? <p className="periode__meta">{gjentas.uker === 1 ? 'Gjentas hver uke' : `Gjentas hver ${gjentas.uker}. uke`}{gjentas.til ? ` t.o.m. ${kortDato(gjentas.til, iDag)}` : ''}</p> : null}
        {o && (o.tid || o.merknad) ? (
          <ul className="periode__opplysninger">
            {o.tid ? (
              <li>
                <KIkon navn="klokke" />
                <span>{o.tid}</span>
              </li>
            ) : null}
            {o.merknad ? (
              <li>
                <KIkon navn="merknad" />
                <span>{o.merknad}</span>
              </li>
            ) : null}
          </ul>
        ) : null}
        {/* Det som gjelder hele perioden, står i den; foten lagrer det som er endret. */}
        <div className="periode__knapper">
          {onFjern ? (
            <Knapp variant="subtle" ikon="trash" onClick={onFjern} disabled={opptatt} data-fjern-periode="">
              {fraFast ? 'Fjern resten av perioden' : 'Fjern perioden'}
            </Knapp>
          ) : null}
          {onFjernBlokk ? (
            <Knapp variant="subtle" onClick={onFjernBlokk} disabled={opptatt}>
              Fjern bare denne perioden
            </Knapp>
          ) : null}
          {visAvslutt ? (
            <Knapp variant="subtle" onClick={onAvslutt} disabled={opptatt}>
              {gjentas ? 'Avslutt gjentakelsen f.o.m. denne perioden' : `Avslutt ${ord.avslutt} f.o.m. denne dagen`}
            </Knapp>
          ) : null}
        </div>
      </div>
      <Periodedatoer fra={fra} til={til} iDag={iDag} ubestemt={ubestemt} kanUbestemt={kanUbestemt && !gjentas} fraFast={fraFast} bakover={bakover && !ubestemt} onEndre={onEndre} disabled={opptatt} />
      {merknadApen ? (
        <Periodemerknad
          verdi={utkast?.merknad ?? fellesMerknad}
          onEndre={(merknad) => onEndre({ merknad })}
          disabled={opptatt}
          merknad={merknader.length && !fellesMerknad ? 'Erstatter merknadene i perioden.' : fraFast ? 'Gjelder fra i dag.' : undefined}
        />
      ) : null}
      {gjentas ? (
        <Periodegjentakelse
          g={{ kanVelges: false, gjenta: true, uker, til: gjentasTil, ubestemt: gjentasUbestemt, kanUbestemt }}
          fra={fra}
          til={til}
          iDag={iDag}
          onEndre={onEndre}
          disabled={opptatt}
        />
      ) : null}
      <div className="periode__status" role="group" aria-label="Status for hele perioden">
        <p className="felt__merkelapp" aria-hidden="true">
          Status for hele perioden
        </p>
        <Statusvalgliste
          grupper={grupper.map((g) => ({ ...g, items: g.items.map((v) => ({ ...v, valgt: v.status.id === status, hindring: rollehindring(v.status, rett) })) }))}
          // Et nytt klikk på den valgte går tilbake til periodens status; statusen lagres med «Lagre periode».
          onVelg={(s) => onEndre({ status: s.id === status || s.id === p.ref.status ? undefined : s.id })}
        />
      </div>
      <div className="periodemeny__fot">
        {endret ? (
          <p className="periodemeny__sammendrag" aria-live="polite" data-periodeendring="">
            {nyDef ? <StatusIkon def={nyDef} /> : null}
            <span>
              <strong>{nyDef?.name ?? navn}</strong> {ubestemt ? `fra ${kortDato(nyFra, iDag)}, inntil videre` : til ? `${datospenn(nyFra, til, iDag)}, ${lengdeNy}` : ''}
              {/* En annen status i en periode som gjentas, gjelder blokken og gjentakelsen videre (#900). */}
              {nyStatus ? <span className="dempet"> i stedet for {navn}{gjentas ? ', også i gjentakelsen videre' : ''}</span> : null}
              {nyMerknad ? <span className="dempet">, {merknadssjekk.value ? `merknad «${merknadssjekk.value}»` : 'uten merknad'}</span> : null}
            </span>
          </p>
        ) : null}
        {endret && feil ? (
          <p className="statusboble__feil" role="alert">
            {feil}
          </p>
        ) : null}
        <Knapp
          variant="primary"
          disabled={!endret || !!feil || opptatt}
          onClick={() =>
            onLagre({
              art: 'kanter',
              periode: p.ref,
              fra,
              // Uten til: perioden varer inntil videre (bare der Ubestemt tid kan velges).
              ...(til ? { til } : {}),
              ...(gjentas ? { gjentas: { uker, ...(gjentasTil ? { til: gjentasTil } : {}) } } : {}),
              ...(nyStatus ? { status } : {}),
              ...(nyMerknad ? { merknad: merknadssjekk.value || null } : {}),
            } as Parameters<typeof onLagre>[0])
          }
        >
          Lagre periode
        </Knapp>
      </div>
    </div>
  )
}
