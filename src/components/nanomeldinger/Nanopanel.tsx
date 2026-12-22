import { useCallback, useEffect, useId, useState } from 'react'
import { useProfil } from '../../auth/okt'
import { STANDARD_FAGMILJOIKON } from '../../auth/fagmiljoikon'
import { useRettigheter } from '../../auth/rettigheter'
import { FORSIDEMODULER } from '../../forside/moduler'
import type { Nanomeldinger } from '../../nanomeldinger/kontroller'
import { glemUtkast, huskFane, sistValgtFane } from '../../nanomeldinger/minne'
import { useNanomeldinger } from '../../nanomeldinger/useNanomeldinger'
import { useBevart } from '../../oppdatering/Bevaring'
import { Button } from '../Button'
import { Fanevalg, faneId, fanepanelId, type Fanedefinisjon } from '../Fanevalg'
import { Ikon } from '../ikon/Ikon'
import { Ikonknapp } from '../Ikonknapp'
import { Modallag } from '../Modallag'
import { Panelhode } from '../Panelhode'
import { Menyvalg, Nedtrekksmeny } from '../toppmeny/Nedtrekksmeny'
import { Ventefelt } from '../venting/Ventefelt'
import type { Rulleplass } from '../meldinger/useMeldingslogg'
import { Nanosamtalevisning } from './Nanosamtalevisning'
import { fanetall, HELE_NANOMOL, samtalenavn, ulestetekst, type Nanofane } from './nanovisning'
import '../../styles/nanomeldinger.css'

const { tittel: TITTEL, ikon: IKON } = FORSIDEMODULER.nanomeldinger

/** Tallet på uleste i en fane, med ordene for skjermlesere. Ingenting uten uleste. */
function Ulestemerke({ antall }: { antall: number }) {
  if (antall <= 0) return null
  return (
    <span className="nanofane__uleste">
      <span aria-hidden="true">{fanetall(antall)}</span>
      <span className="kun-skjermleser">, {ulestetekst(antall)}</span>
    </span>
  )
}

/**
 * Fanene og samtalen som er valgt: det samme i panelet på forsiden og i det
 * store vinduet. Fagmiljøets samtale står først og er valgt til brukeren
 * velger den andre; valget står mens appen er åpen, og går tilbake til
 * fagmiljøets når fagmiljøet det arbeides i, byttes. Hver fane har tallet på
 * uleste i sin samtale, som følger med i sanntid også når den andre vises.
 */
function Nanoinnhold({ nano, rulleminne, stor }: { nano: Nanomeldinger; rulleminne: Map<string, Rulleplass>; stor: boolean }) {
  const felles = useId()
  const meg = useProfil()
  const { arbeidsfagmiljo } = useRettigheter()
  const { fagmiljo, lokal, nasjonal } = nano
  const nokkel = `${meg.id}\u0000${fagmiljo?.id ?? ''}`
  const [valg, setValg] = useBevart<{ nokkel: string; fane: Nanofane } | null>('nanomeldinger/fane', null)
  // Uten medlemskap i fagmiljøet det arbeides i (en systemarkitekt som ser inn), er den nasjonale valgt.
  const standard: Nanofane = lokal ? 'lokal' : 'nasjonal'
  const onsket = (valg?.nokkel === nokkel ? valg.fane : sistValgtFane(nokkel)) ?? standard
  const fane: Nanofane = onsket === 'lokal' && !fagmiljo ? 'nasjonal' : onsket
  const velg = (ny: Nanofane) => {
    huskFane(nokkel, ny)
    setValg({ nokkel, fane: ny })
  }

  const lokaltIkon = fagmiljo && arbeidsfagmiljo?.id === fagmiljo.id ? arbeidsfagmiljo.ikon : STANDARD_FAGMILJOIKON
  const faner: Fanedefinisjon<Nanofane>[] = [
    ...(fagmiljo ? [{ id: 'lokal' as const, navn: fagmiljo.navn, ikon: lokaltIkon, merke: <Ulestemerke antall={lokal?.ulesteAntall ?? 0} /> }] : []),
    { id: 'nasjonal', navn: HELE_NANOMOL, ikon: 'klode', merke: <Ulestemerke antall={nasjonal?.ulesteAntall ?? 0} /> },
  ]
  const samtale = fane === 'lokal' ? lokal : nasjonal

  return (
    <div className="nano" data-fane={fane} data-stor={stor || undefined}>
      <div className="nano__topp">
        <Fanevalg faner={faner} fane={fane} felles={felles} etikett="Samtale" className="nanofaner" faneklasse="nanofane" onVelg={velg} />
        {/* I det store vinduet står menyen ved fanene; i panelet står den i panelhodet. */}
        {stor && <Panelmeny nano={nano} />}
      </div>
      {nano.tilkobling !== 'tilkoblet' && (
        <p className="nano__tilkobling" role="status">
          Kobler til igjen …
        </p>
      )}
      <div className="nano__panel" role="tabpanel" id={fanepanelId(felles, fane)} aria-labelledby={faneId(felles, fane)}>
        {samtale ? (
          <Nanosamtalevisning
            key={samtale.id}
            nano={nano}
            samtale={samtale}
            fane={fane}
            fagmiljo={fagmiljo?.navn ?? null}
            ikon={fane === 'lokal' ? lokaltIkon : 'klode'}
            rulleminne={rulleminne}
          />
        ) : (
          <p className="nano__laast">
            <Ikon navn="lock" storrelse="ui" />
            Samtalen er bare for medlemmene i {samtalenavn('lokal', fagmiljo?.navn ?? null)}.
          </p>
        )}
      </div>
    </div>
  )
}

/** Samtalen som er valgt nå, for menyen i panelet. */
function valgtSamtale(nano: Nanomeldinger, bruker: string) {
  const fane = sistValgtFane(`${bruker}\u0000${nano.fagmiljo?.id ?? ''}`) ?? (nano.lokal ? 'lokal' : 'nasjonal')
  return (fane === 'lokal' ? nano.lokal : null) ?? nano.nasjonal
}

/** Menyen i panelet: «Merk alle som lest» for samtalen som vises. */
function Panelmeny({ nano }: { nano: Nanomeldinger }) {
  const meg = useProfil()
  return (
    <Nedtrekksmeny knapp={{ ikon: 'more', etikett: 'Valg for nanomeldingene', variant: 'stille', storrelse: 'liten' }} etikett="Valg for nanomeldingene" lag="nanomeny" lat>
      {(lukk) => {
        const samtale = valgtSamtale(nano, meg.id)
        return (
          <Menyvalg
            ikon="done"
            tekst="Merk alle som lest"
            forklaring={samtale && samtale.ulesteAntall > 0 ? `${ulestetekst(samtale.ulesteAntall)} i samtalen som vises` : 'Ingen uleste i samtalen som vises'}
            onClick={() => {
              if (samtale && samtale.ulesteAntall > 0) void nano.merkAlleLest(samtale.id)
              lukk()
            }}
          />
        )
      }}
    </Nedtrekksmeny>
  )
}

/**
 * Holder det store vinduet i den delen av skjermen som synes mens det står
 * åpent: tastaturet på en mobil dekker nedre del av skjermen uten at vinduet
 * blir lavere, og skrivefeltet nederst ville ellers stått bak det. Målene
 * settes som `--nano-synlig-hoyde` og `--nano-synlig-topp` på rotelementet
 * (`nanomeldinger.css`).
 */
function useSynligHoyde(aktiv: boolean): void {
  useEffect(() => {
    const synlig = window.visualViewport
    if (!aktiv || !synlig) return
    const rot = document.documentElement
    const sett = () => {
      rot.style.setProperty('--nano-synlig-hoyde', `${synlig.height}px`)
      rot.style.setProperty('--nano-synlig-topp', `${synlig.offsetTop}px`)
    }
    sett()
    synlig.addEventListener('resize', sett)
    synlig.addEventListener('scroll', sett)
    return () => {
      synlig.removeEventListener('resize', sett)
      synlig.removeEventListener('scroll', sett)
      rot.style.removeProperty('--nano-synlig-hoyde')
      rot.style.removeProperty('--nano-synlig-topp')
    }
  }, [aktiv])
}

/**
 * Nanomeldingene på forsiden (docs/nanomeldinger.md): et panel med den
 * løpende samtalen i fagmiljøet og i hele Nanomol, med skrivefeltet nederst.
 * Lista har en avgrenset høyde og ruller for seg; panelet kan åpnes i et
 * stort vindu, som fyller skjermen på mobil. Samtalen vises ett sted om
 * gangen, så utkastet, rullingen og lesingen er de samme begge steder.
 *
 * Panelet henter sitt eget og laster, feiler og er tomt for seg selv, som de
 * andre panelene på forsiden; koden hentes først når panelet vises.
 */
export function Nanopanel() {
  const tittelId = useId()
  const nano = useNanomeldinger()
  const [stor, setStor] = useBevart('nanomeldinger/stor', false)
  // Fast identitet: `Modallag` kobler den til lukkehendelsen på dialogen.
  const lukk = useCallback(() => setStor(false), [setStor])
  /** Hvor hver samtale sto sist, mens panelet står på forsiden. */
  const [rulleminne] = useState(() => new Map<string, Rulleplass>())
  const klar = nano.status === 'klar' && nano.nasjonal !== null
  useSynligHoyde(stor && klar)

  // Uten tilgang glemmes utkastene, så de ikke står igjen i minnet.
  const { lokal, nasjonal, status } = nano
  useEffect(() => {
    if (status !== 'ingen_tilgang') return
    for (const samtale of [lokal, nasjonal]) if (samtale) glemUtkast(samtale.id)
  }, [status, lokal, nasjonal])

  return (
    <section className="oppsummering nanopanel" aria-labelledby={tittelId} aria-busy={nano.status === 'laster'}>
      <Panelhode
        ikon={IKON}
        id={tittelId}
        tillegg={
          klar && (
            <span className="nanopanel__valg">
              <Ikonknapp ikon="helside" etikett="Åpne i stort vindu" variant="stille" storrelse="liten" aria-haspopup="dialog" onClick={() => setStor(true)} />
              <Panelmeny nano={nano} />
            </span>
          )
        }
      >
        {TITTEL}
      </Panelhode>

      {nano.status === 'laster' && <Ventefelt tekst="Henter meldingene …" className="nanopanel__venter" />}
      {nano.status === 'feil' && (
        <div className="oppsummering__feil" role="status">
          <p className="oppsummering__tom">{nano.feil ?? 'Kunne ikke hente meldingene nå.'}</p>
          <Button variant="kant" onClick={nano.provPaNytt}>
            Prøv igjen
          </Button>
        </div>
      )}
      {nano.status === 'ingen_tilgang' && <p className="oppsummering__tom">Nanomeldingene er for dem som er aktivt medlem av et fagmiljø.</p>}
      {klar &&
        (stor ? (
          <p className="oppsummering__tom">Samtalen står åpen i det store vinduet.</p>
        ) : (
          <Nanoinnhold nano={nano} rulleminne={rulleminne} stor={false} />
        ))}

      <Modallag apen={stor && klar} tittel={TITTEL} ikon={IKON} onLukk={lukk} arbeidsflate>
        {stor && klar && <Nanoinnhold nano={nano} rulleminne={rulleminne} stor />}
      </Modallag>
    </section>
  )
}
