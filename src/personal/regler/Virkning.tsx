import { ruleImpact, type CoverageChange, type RuleImpact } from '@delt/personal/commands'
import { personById, statusIndex, type Presence } from '@delt/personal/rules'
import type { CalendarEntry, PlannerState, RuleSet } from '@delt/personal/types'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../../components/Button'
import { Modallag } from '../../components/Modallag'
import { FinnesIkke } from '../grunnlag'
import { Kalenderfeil } from '../kalender/api'
import { abonnerKalender, useDagensDato } from '../kalender/klokke'
import { dato, flertall } from '../kalender/visning'
import { GRUNNLAG_ENDRET, hentVirkningsgrunnlag, lagreRegler, type Virkningsgrunnlag } from './api'

/** Koden databasen gir når rollen ikke (lenger) gir tilgang. */
const TILGANG_MANGLER = '42501'

/** Så mange rader vises i hver liste; resten telles. */
export const MAKS_RADER = 50

const TILSTEDE: Record<Presence, string> = { present: 'til stede', away: 'fraværende', off: 'ikke arbeidsdag' }

/** Hvor lenge ringingene fra dørklokken samles før virkningen regnes ut på nytt. */
const RINGEPAUSE_MS = 300

/** Avvisningen databasen gir når kalenderen ikke finnes for den innloggede, eller rollen ikke gir tilgang. */
const erTilgangsfeil = (e: unknown) => e instanceof FinnesIkke || (e instanceof Kalenderfeil && e.kode === TILGANG_MANGLER)

/** Hvorfor virkningen regnes ut: første gang, etter en endring, eller etter et brudd i forbindelsen. */
type Grunn = 'forste' | 'endret' | 'tilbake'

/**
 * - `laster`: virkningen regnes ut; ingen virkning vises, og ingenting kan lagres.
 * - `nede`: forbindelsen til dørklokken er brutt, så en endring ville ikke bli varslet.
 * - `foreldet`: en annen har lagret en ny versjon; utkastet forkastes når siden har hentet den.
 * - `feil`: virkningen kunne ikke hentes, eller lagringen ble avvist.
 * - `klar`: virkningen som vises, er den som lagres.
 */
type Henting =
  | { status: 'laster'; grunn: Grunn }
  | { status: 'nede' }
  | { status: 'foreldet' }
  | { status: 'feil'; melding: string }
  | { status: 'klar'; data: Virkningsgrunnlag; merknad?: string }

const MERKNAD: Record<Grunn, string | undefined> = {
  forste: undefined,
  endret: 'Kalenderen ble endret mens du så på virkningen. Dette er virkningen slik den er nå.',
  tilbake: 'Forbindelsen til kalenderen var brutt. Dette er virkningen slik den er nå.',
}
const LASTER: Record<Exclude<Grunn, 'forste'>, string> = {
  endret: 'Kalenderen er endret. Virkningen regnes ut på nytt …',
  tilbake: 'Forbindelsen til kalenderen er tilbake. Virkningen regnes ut på nytt …',
}

/** Hva forbindelsen til dørklokken har vært: ikke meldt ennå, oppe eller nede. */
type Kobling = 'ukjent' | 'oppe' | 'nede'

/**
 * Virkningen av utkastet før det lagres (A-REG-04, K-KON-3): fra i dag og
 * minst 365 dager frem, eller til den siste registreringen, regnet med
 * domenets `ruleImpact` på et grunnlag hentet i én sammenheng (`api.ts`).
 * Ingenting av det som er lagret, endres: registreringer som blir ugyldige,
 * står og vises i kalenderen til en planlegger rydder.
 *
 * Virkningen som vises, er alltid den som lagres. Med en gang dørklokken
 * ringer for fagmiljøet, forbindelsen til den brytes, siden har hentet
 * grunnlaget på nytt eller dagen skifter, vises ingen virkning og ingenting
 * kan lagres før den er regnet ut på nytt; mens forbindelsen er nede, vises
 * ingen. Når forbindelsen kommer tilbake, regnes den ut på nytt, og databasen
 * kontrollerer da også tilgangen. Databasen avviser en lagring fra et
 * grunnlag som er endret (`PT412`). Avviser den tilgangen (`42501`, eller
 * funksjonen er borte), hentes også siden på nytt. «Lagre» sender versjonen
 * utkastet bygger på; har en annen lagret en ny versjon imens, står virkningen
 * sperret til siden har hentet den og forkastet utkastet (A-REG-05). Mens
 * lagringen pågår, kan dialogen ikke lukkes, så utkastet ikke kan endres før
 * svaret er kommet.
 */
export function Virkning({
  fagmiljo,
  versjon,
  kilde,
  tidssone,
  utkast,
  onLukk,
  onLagret,
  onEndretImens,
}: {
  fagmiljo: string
  /** Versjonen av oppsettet utkastet bygger på. */
  versjon: number
  /** Sidens grunnlag: hentes det på nytt, regnes virkningen ut på nytt. */
  kilde: unknown
  /** Fagmiljøets tidssone, for dagskiftet. */
  tidssone: string
  utkast: RuleSet
  onLukk: () => void
  onLagret: () => void
  /** Databasen har en nyere versjon enn utkastet bygger på, eller rollen er en annen: siden hentes på nytt. */
  onEndretImens: () => void
}) {
  const [tilstand, setTilstand] = useState<Henting>({ status: 'laster', grunn: 'forste' })
  const [arbeider, setArbeider] = useState(false)
  const vedEndretImens = useRef(onEndretImens)
  vedEndretImens.current = onEndretImens
  const versjonen = useRef(versjon)
  versjonen.current = versjon

  /** Nummeret på den siste hentingen; svar på en tidligere brukes ikke. */
  const siste = useRef(0)
  /** En annen har lagret en ny versjon: ingenting hentes mer, og ingenting kan lagres. */
  const foreldet = useRef(false)
  const kobling = useRef<Kobling>('ukjent')

  /** Viser `neste` og ser bort fra svaret på en henting som pågår. */
  const sett = useCallback((neste: Henting) => {
    siste.current += 1
    setTilstand(neste)
  }, [])

  const settForeldet = useCallback(() => {
    foreldet.current = true
    sett({ status: 'foreldet' })
    vedEndretImens.current()
  }, [sett])

  /** Regner virkningen ut på nytt, eller (`grunn` tom) kontrollerer den som vises uten å skjule den. */
  const hent = useCallback(
    async (grunn: Grunn | null) => {
      if (foreldet.current) return
      if (kobling.current === 'nede') return sett({ status: 'nede' })
      const denne = ++siste.current
      if (grunn) setTilstand({ status: 'laster', grunn })
      try {
        const data = await hentVirkningsgrunnlag(fagmiljo)
        if (denne !== siste.current || foreldet.current) return
        // Et grunnlag med en annen versjon enn utkastet bygger på: en annen har lagret imens.
        if (data.versjon !== versjonen.current) return settForeldet()
        setTilstand((forrige) => ({
          status: 'klar',
          data,
          merknad: grunn ? MERKNAD[grunn] : forrige.status !== 'klar' ? undefined : forrige.data.stempel !== data.stempel ? MERKNAD.endret : forrige.merknad,
        }))
      } catch (e) {
        if (denne !== siste.current || foreldet.current) return
        setTilstand({ status: 'feil', melding: e instanceof Error ? e.message : 'Virkningen kunne ikke regnes ut. Prøv igjen.' })
        if (erTilgangsfeil(e)) vedEndretImens.current()
      }
    },
    [fagmiljo, sett, settForeldet],
  )

  // Første gang, og når siden har hentet grunnlaget på nytt.
  const forsteKilde = useRef(kilde)
  useEffect(() => {
    void hent(forsteKilde.current === kilde ? 'forste' : 'endret')
  }, [kilde, hent])

  // Dørklokken: en endring i kalenderen, medarbeiderne, tilgangen eller kladden i fagmiljøet.
  useEffect(() => {
    let tidtaker: ReturnType<typeof setTimeout> | null = null
    const avbryt = () => {
      if (tidtaker) clearTimeout(tidtaker)
      tidtaker = null
    }
    const stopp = abonnerKalender(fagmiljo, {
      vedRinging: () => {
        if (foreldet.current || kobling.current === 'nede') return
        // Den gamle virkningen gjelder ikke lenger. Ringingene samles, men den nye hentingen
        // utsettes ikke av at det fortsetter å ringe.
        sett({ status: 'laster', grunn: 'endret' })
        tidtaker ??= setTimeout(() => {
          tidtaker = null
          void hent('endret')
        }, RINGEPAUSE_MS)
      },
      vedStatus: (status) => {
        if (foreldet.current) return
        const forrige = kobling.current
        if (status === 'frakoblet') {
          kobling.current = 'nede'
          avbryt()
          return sett({ status: 'nede' })
        }
        kobling.current = 'oppe'
        // Tilbake etter et brudd: det som er endret imens, har ikke ringt.
        if (forrige === 'nede') void hent('tilbake')
        // Første gang: en endring før kanalen sto, har ikke ringt; den som vises, kontrolleres.
        else if (forrige === 'ukjent') void hent(null)
      },
    })
    return () => {
      avbryt()
      stopp()
    }
  }, [fagmiljo, hent, sett])

  const grunnlag = tilstand.status === 'klar' ? tilstand.data : null

  // Ny dag i fagmiljøets tidssone: virkningen gjelder fra den.
  const iDagNaa = useDagensDato(tidssone)
  const fornyetFor = useRef<string | null>(null)
  useEffect(() => {
    if (!grunnlag || iDagNaa <= grunnlag.iDag || fornyetFor.current === iDagNaa) return
    fornyetFor.current = iDagNaa
    void hent('endret')
  }, [grunnlag, iDagNaa, hent])

  const virkning = useMemo(() => (grunnlag ? ruleImpact(grunnlag.tilstand, utkast, grunnlag.iDag) : null), [grunnlag, utkast])

  const lagre = async () => {
    if (!grunnlag) return
    setArbeider(true)
    try {
      await lagreRegler(fagmiljo, grunnlag, utkast, versjon)
      onLagret()
    } catch (e) {
      // En ny versjon: sperret til siden har hentet den og forkastet utkastet, også om det ikke går.
      if (e instanceof Kalenderfeil && e.konflikt) settForeldet()
      else if (e instanceof Kalenderfeil && e.kode === GRUNNLAG_ENDRET) void hent('endret')
      else {
        // Ingen virkning står igjen som om den kunne lagres.
        sett({ status: 'feil', melding: e instanceof Error ? e.message : 'Noe gikk galt. Prøv igjen.' })
        if (erTilgangsfeil(e)) onEndretImens()
      }
    } finally {
      setArbeider(false)
    }
  }

  return (
    <Modallag
      apen
      bred
      tittel="Virkningen fra i dag"
      ikon="kalender"
      onLukk={onLukk}
      // Mens lagringen pågår, står dialogen: svaret avgjør hva som skjer med utkastet.
      vedLukking={() => !arbeider}
      fot={
        <div className="personalregler__knapper">
          <Button variant="subtle" onClick={onLukk} disabled={arbeider}>
            Tilbake
          </Button>
          <Button onClick={() => void lagre()} disabled={arbeider || !virkning}>
            Lagre
          </Button>
        </div>
      }
    >
      <div className="personalregler__virkning">
        <p>Registreringene, historikken og den publiserte planen endres ikke.</p>
        {tilstand.status === 'laster' &&
          (tilstand.grunn === 'forste' ? (
            <p className="personaltomt">Regner ut virkningen …</p>
          ) : (
            <p className="notis" role="status">
              {LASTER[tilstand.grunn]}
            </p>
          ))}
        {tilstand.status === 'klar' && tilstand.merknad && (
          <p className="notis" role="status">
            {tilstand.merknad}
          </p>
        )}
        {tilstand.status === 'nede' && (
          <p className="notis" role="status">
            Forbindelsen til kalenderen er brutt. Virkningen vises igjen når den er tilbake.
          </p>
        )}
        {tilstand.status === 'foreldet' && (
          <p className="notis" role="status">
            En annen har lagret nye regler imens. Utkastet forkastes når de er hentet.
          </p>
        )}
        {tilstand.status === 'feil' && (
          <div>
            <p className="skjemafeil" role="alert">
              {tilstand.melding}
            </p>
            <Button variant="kant" onClick={() => void hent('forste')}>
              Prøv igjen
            </Button>
          </div>
        )}
        {grunnlag?.forslag && (
          <p className="notis" role="status">
            Forslaget i Vaktfordeling må oppdateres etter lagringen.
          </p>
        )}
        {virkning && grunnlag && <Virkningsliste virkning={virkning} tilstand={grunnlag.tilstand} utkast={utkast} />}
      </div>
    </Modallag>
  )
}

/**
 * Dekningen vises i én liste, med én rad per dag og status der behovet, de
 * udekkede plassene eller overskuddet (gyldige registreringer utover behovet,
 * som står og ikke blir ugyldige) endres. Bare flere udekkede plasser er merket.
 */
const DEKNING = [
  { kolonne: 'Behov', for_: 'requiredBefore', etter: 'required', merkFlere: false },
  { kolonne: 'Udekket', for_: 'missingBefore', etter: 'missingAfter', merkFlere: true },
  { kolonne: 'Overskudd', for_: 'surplusBefore', etter: 'surplusAfter', merkFlere: false },
] as const satisfies readonly { kolonne: string; for_: keyof CoverageChange; etter: keyof CoverageChange; merkFlere: boolean }[]

const fraTil = (for_: number, etter: number) => (for_ === etter ? `${etter}` : `${for_} → ${etter}`)

/**
 * Oppsummeringen over dekningen: hvor mange dager som får flere eller færre
 * udekkede plasser og mer eller mindre overskudd, og den første av dem, så en
 * konsekvens langt frem i tid ikke forsvinner bak de første radene.
 */
const OPPSUMMERING: readonly { tekst: string; gjelder: (c: CoverageChange) => boolean; merk?: true }[] = [
  { tekst: 'Flere udekkede plasser', gjelder: (c) => c.missingAfter > c.missingBefore, merk: true },
  { tekst: 'Færre udekkede plasser', gjelder: (c) => c.missingAfter < c.missingBefore },
  { tekst: 'Mer overskudd', gjelder: (c) => c.surplusAfter > c.surplusBefore },
  { tekst: 'Mindre overskudd', gjelder: (c) => c.surplusAfter < c.surplusBefore },
]

export function Virkningsliste({ virkning, tilstand, utkast }: { virkning: RuleImpact; tilstand: PlannerState; utkast: RuleSet }) {
  const statuser = useMemo(() => new Map([...statusIndex(tilstand.rules), ...statusIndex(utkast)]), [tilstand.rules, utkast])
  const navn = (id: string) => personById(tilstand, id)?.name ?? 'Ukjent medarbeider'
  const status = (id: string) => statuser.get(id)?.name ?? id
  const sortert = <T,>(liste: readonly T[], e: (x: T) => CalendarEntry) =>
    [...liste].sort((a, b) => e(a).date.localeCompare(e(b).date) || navn(e(a).personId).localeCompare(navn(e(b).personId), 'nb'))
  const ingen = !virkning.coverage.length && !virkning.newlyInvalid.length && !virkning.newlyValid.length && !virkning.presence.length
  const oppsummering = OPPSUMMERING.map((o) => ({ ...o, dager: [...new Set(virkning.coverage.filter(o.gjelder).map((c) => c.date))] })).filter((o) => o.dager.length)

  return (
    <>
      <p className="personaltabell__dempet">Vurdert til og med {dato.langAar(virkning.horizon)}.</p>
      {ingen && <p>Ingen dager får endret behov eller dekning, og ingen registreringer påvirkes. Endringen virker på fordelingen av nye vakter.</p>}
      {virkning.coverage.length > 0 && (
        <Liste
          tittel="Endret behov og dekning"
          kolonner={['Dato', 'Status', ...DEKNING.map((k) => k.kolonne)]}
          rader={virkning.coverage}
          nokkel={(c) => `${c.date}|${c.statusId}`}
          rad={(c) => (
            <>
              <td>{dato.kort(c.date)}</td>
              <td>{status(c.statusId)}</td>
              {DEKNING.map(({ kolonne, for_, etter, merkFlere }) => (
                <td key={kolonne} className={`personaltabell__tall${merkFlere && c[etter] > c[for_] ? ' personalregler__verre' : ''}`}>
                  {fraTil(c[for_], c[etter])}
                </td>
              ))}
            </>
          )}
        >
          {oppsummering.length > 0 && (
            <ul className="personalregler__oppsummering" aria-label="Oppsummering av dekningen">
              {oppsummering.map(({ tekst, dager, merk }) => (
                <li key={tekst} className={merk ? 'personalregler__verre' : undefined}>
                  {tekst}: {flertall(dager.length, 'dag', 'dager')}, første {dato.kort(dager[0]!)}
                  {dager.length > 1 && `, siste ${dato.kort(dager.at(-1)!)}`}
                </li>
              ))}
            </ul>
          )}
        </Liste>
      )}
      {virkning.newlyInvalid.length > 0 && (
        <Liste
          tittel="Blir ugyldige"
          kolonner={['Medarbeider', 'Dato', 'Status', 'Hvorfor']}
          rader={sortert(virkning.newlyInvalid, (x) => x.entry)}
          nokkel={({ entry }) => entry.id}
          rad={({ entry, reasons }) => (
            <>
              <td>{navn(entry.personId)}</td>
              <td>{dato.kort(entry.date)}</td>
              <td>{status(entry.statusId)}</td>
              <td className="personalregler__arsak">{reasons.join(' ')}</td>
            </>
          )}
        />
      )}
      {virkning.newlyValid.length > 0 && (
        <Liste
          tittel="Blir gyldige"
          kolonner={['Medarbeider', 'Dato', 'Status']}
          rader={sortert(virkning.newlyValid, (x) => x)}
          nokkel={(e) => e.id}
          rad={(e) => (
            <>
              <td>{navn(e.personId)}</td>
              <td>{dato.kort(e.date)}</td>
              <td>{status(e.statusId)}</td>
            </>
          )}
        />
      )}
      {virkning.presence.length > 0 && (
        <Liste
          tittel="Endret tilstedeværelse"
          kolonner={['Medarbeider', 'Dato', 'Før', 'Etter']}
          rader={virkning.presence}
          nokkel={(p) => `${p.date}|${p.personId}`}
          rad={(p) => (
            <>
              <td>{navn(p.personId)}</td>
              <td>{dato.kort(p.date)}</td>
              <td>{TILSTEDE[p.before]}</td>
              <td>{TILSTEDE[p.after]}</td>
            </>
          )}
        />
      )}
    </>
  )
}

/**
 * En liste i virkningen. De første {@link MAKS_RADER} radene vises først, og
 * «Vis alle» viser resten, så hver konsekvens kan ses før lagring.
 */
function Liste<T>({
  tittel,
  kolonner,
  rader,
  nokkel,
  rad,
  children,
}: {
  tittel: string
  kolonner: readonly string[]
  rader: readonly T[]
  nokkel: (rad: T) => string
  rad: (rad: T) => React.ReactNode
  children?: React.ReactNode
}) {
  const [alle, settAlle] = useState(false)
  const flere = rader.length > MAKS_RADER
  return (
    <section className="personalregler__liste">
      <h3>
        {tittel}: {rader.length}
      </h3>
      {children}
      <div className="personaltabell__ramme">
        <table className="personaltabell" aria-label={tittel}>
          <thead>
            <tr>
              {kolonner.map((k) => (
                <th key={k} scope="col">
                  {k}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(alle ? rader : rader.slice(0, MAKS_RADER)).map((x) => (
              <tr key={nokkel(x)}>{rad(x)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {flere && (
        <div className="personalregler__flere">
          <p className="personaltabell__dempet">{alle ? `Viser alle ${rader.length} radene.` : `Viser de første ${MAKS_RADER} av ${rader.length} radene.`}</p>
          <Button variant="kant" aria-expanded={alle} aria-label={`${alle ? 'Vis færre' : `Vis alle ${rader.length}`} i ${tittel}`} onClick={() => settAlle(!alle)}>
            {alle ? 'Vis færre' : `Vis alle ${rader.length}`}
          </Button>
        </div>
      )}
    </section>
  )
}
