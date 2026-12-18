import { ruleImpact } from '@delt/personal/commands'
import type { RuleSet, StaffCategory } from '@delt/personal/types'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../../components/Button'
import { Modallag } from '../../components/Modallag'
import { FinnesIkke } from '../grunnlag'
import { Kalenderfeil } from '../kalender/api'
import { abonnerKalender, ringingen, useDagensDato } from '../kalender/klokke'
import { GRUNNLAG_ENDRET, hentVirkningsgrunnlag, lagreRegler, type Virkningsgrunnlag } from './api'
import { Konsekvenser } from './Konsekvenser'

/** Overskriften på gjennomgangen før lagring (P7c, #672). */
export const GJENNOMGANG = 'Hva vil de foreslåtte endringene medføre?'

/** Koden databasen gir når rollen ikke (lenger) gir tilgang. */
const TILGANG_MANGLER = '42501'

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
  endret: 'Kalenderen ble endret mens du så på gjennomgangen. Dette er konsekvensene slik de er nå.',
  tilbake: 'Forbindelsen til kalenderen var brutt. Dette er konsekvensene slik de er nå.',
}
const LASTER: Record<Exclude<Grunn, 'forste'>, string> = {
  endret: 'Kalenderen er endret. Konsekvensene regnes ut på nytt …',
  tilbake: 'Forbindelsen til kalenderen er tilbake. Konsekvensene regnes ut på nytt …',
}

/** Hva forbindelsen til dørklokken har vært: ikke meldt ennå, oppe eller nede. */
type Kobling = 'ukjent' | 'oppe' | 'nede'

/**
 * Gjennomgangen av utkastet før det lagres, «Hva vil de foreslåtte endringene
 * medføre?» (P7c, A-REG-04/07): hva som er endret og hva det betyr
 * (`Konsekvenser`), og bare her kan det lagres. Virkningen på kalenderen
 * regnes fra i dag og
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
  gjeldende,
  kategorier,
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
  /** Oppsettet som gjelder nå, som utkastet sammenlignes med. */
  gjeldende: RuleSet
  /** Stillingene i appen, for navnene. */
  kategorier: readonly StaffCategory[]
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
      vedRinging: (_n, rad) => {
        // Aktivitetene og ferievurderingene påvirker ikke vaktene, og heller ikke stempelet virkningen regnes ut fra (#701, #1041).
        if (foreldet.current || kobling.current === 'nede' || ['aktiviteter', 'ferie', 'feriekalender'].includes(ringingen(rad).slag)) return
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
  const konsekvensgrunnlag = useMemo(
    () => (virkning && grunnlag ? { tilstand: grunnlag.tilstand, iDag: grunnlag.iDag, virkning, forslag: grunnlag.forslag } : null),
    [virkning, grunnlag],
  )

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
      tittel={GJENNOMGANG}
      lukketekst="Lukk gjennomgangen"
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
        {tilstand.status === 'laster' &&
          (tilstand.grunn === 'forste' ? (
            <p className="personaltomt">Regner ut konsekvensene …</p>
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
            Forbindelsen til kalenderen er brutt. Konsekvensene vises igjen når den er tilbake.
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
        <Konsekvenser
          gjeldende={gjeldende}
          utkast={utkast}
          kategorier={kategorier}
          grunnlag={konsekvensgrunnlag}
        />
      </div>
    </Modallag>
  )
}

