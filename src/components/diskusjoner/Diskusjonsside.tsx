import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useBevart } from '../../oppdatering/Bevaring'
import { tomtDokument, type Riktekstdokument } from '../../faginnhold/riktekst'
import {
  arkiverDiskusjon,
  endreKommentar,
  hentDiskusjonstraad,
  merkDiskusjonSett,
  opprettKommentar,
  settHjerte,
  settTekst,
  settTittel,
  skjuling,
  slettDiskusjon,
  slettKommentar,
  type Kategorivalg,
} from '../../diskusjoner/api'
import {
  kanSletteDiskusjon,
  kanStyreDiskusjon,
  type Diskusjonskategori,
  type Diskusjonsside as Side,
  type Diskusjonssider,
  type Diskusjonstraad,
} from '../../diskusjoner/modell'
import { TITTEL_MEST, tekstTilLagring, type Kommentar } from '../../traad/modell'
import { UnderOverskrift } from '../Overskriftsniva'
import { Riktekst } from '../stoffside/Riktekst'
import { Rikteksteditorlast } from '../stoffside/Rikteksteditorlast'
import { Button } from '../Button'
import { Ikonknapp } from '../Ikonknapp'
import { Ikon } from '../ikon/Ikon'
import { Forfatterbilde, Forfatternavn, useForfatterkontekst } from '../traad/Forfatterkontekst'
import { Kommentartraad, type Fremheving, type Kommentarkanal } from '../traad/Kommentartraad'
import { Langtekst } from '../traad/Langtekst'
import { Kopilenkeknapp } from '../direktelenker/Kopilenkeknapp'
import { Bekreftknapp, Hjerteknapp, Idehandling, Skjulehandlinger, Slettknapp, Tidspunkt } from '../traad/Smadeler'
import { Flytteskjema } from './Skjemaer'

const DATO = new Intl.DateTimeFormat('nb-NO', { day: 'numeric', month: 'long', year: 'numeric' })

/**
 * Én tråd i diskusjonsmenyen: overskriften, hvem som startet den og når, det
 * første innlegget, hjertene og kommentartråden. Overskriften, med blyanten
 * som endrer den, står i `hode` når menyen har en plass til den over det som
 * rulles, så den alltid er synlig.
 *
 * Den som startet tråden, og en moderator for siden (`kan_moderere`), kan
 * endre overskriften, flytte tråden (også til en annen side med samme
 * rekkevidde) og legge den i arkivet; bare den som skrev innlegget, kan endre
 * det. Den som startet tråden, kan slette den til noen andre har skrevet i
 * den; en moderator kan slette alle. En moderator kan også skjule innholdet i et innlegg
 * eller en kommentar, for eksempel pasientopplysninger som havnet der ved en
 * feil: en merknad står i stedet. Det skjulte kan vises igjen, eller fjernes
 * for godt.
 *
 * En arkivert tråd kan leses, men ikke endres, før den er hentet tilbake.
 *
 * Å åpne tråden merker den som sett. Kommentarene som var nye da den ble
 * åpnet, står merket som nye til man går ut av den. Det andre skriver mens
 * den står åpen, kommer opp av seg selv (`endring`), og merkes som sett.
 */
export function Diskusjonsside({
  id,
  side,
  sider,
  kategorier,
  onEndret,
  onSett,
  onFlytt,
  onFlyttetTilSide,
  onSlettet,
  fremhev = null,
  hode = null,
  endring = 0,
}: {
  id: string
  /** Siden tråden står på. */
  side: Side
  /** Sidene tråden kan flyttes til. */
  sider: Diskusjonssider
  kategorier: readonly Diskusjonskategori[]
  /** Noe ved tråden som lista viser, er endret. */
  onEndret: () => Promise<unknown>
  /** Tråden er åpnet og merket som sett. */
  onSett: (id: string) => void
  /** Flytt tråden sist i en kategori på siden, eller i en ny kategori der. */
  onFlytt: (kategori: Kategorivalg) => Promise<void>
  /** Tråden er flyttet til en annen side. */
  onFlyttetTilSide: (til: Side) => void
  /** Tråden er slettet. */
  onSlettet: () => void
  /** Kommentaren en direktelenke førte til. */
  fremhev?: Fremheving | null
  /** Plassen over det som rulles, der overskriften står fast. Uten den står den øverst i tråden. */
  hode?: HTMLElement | null
  /** Øker når sanntiden sier at tråden er endret; da hentes den på nytt (docs/diskusjoner.md, «Sanntiden»). */
  endring?: number
}) {
  const { meg } = useForfatterkontekst()
  const [traad, setTraad] = useState<Diskusjonstraad | null>(null)
  const [feil, setFeil] = useState<string | null>(null)
  const [arbeider, setArbeider] = useState(false)
  const [sistSett, setSistSett] = useState<string | null | undefined>(undefined)
  const [endrerTittel, setEndrerTittel] = useBevart(`traad:${id}/endrer-tittel`, false)
  const [endrerTekst, setEndrerTekst] = useBevart(`traad:${id}/endrer-tekst`, false)
  const [flytter, setFlytter] = useBevart(`traad:${id}/flytter`, false)
  const overskrift = useRef<HTMLHeadingElement>(null)
  const artikkel = useRef<HTMLElement>(null)

  /** Øker ved hver henting; et svar som kommer etter et nyere, overses. */
  const sisteHenting = useRef(0)
  /** `stille`: en henting appen gjør selv (sanntiden), som ikke viser feil fra nettet. */
  const hent = useCallback(
    async (stille = false) => {
      const nr = ++sisteHenting.current
      try {
        const hentet = await hentDiskusjonstraad(id)
        if (nr !== sisteHenting.current) return null
        if (!hentet) setFeil('Tråden finnes ikke lenger.')
        setTraad(hentet)
        return hentet
      } catch {
        if (!stille && nr === sisteHenting.current) setFeil('Fikk ikke hentet tråden.')
        return null
      }
    },
    [id],
  )

  // `onSett` følger lista og skal ikke hente tråden på nytt.
  const varSett = useRef(onSett)
  varSett.current = onSett
  /** Henter tråden og merker den som sett slik den var. De nye fra første gang står merket til man går ut. */
  const hentOgMerk = useCallback(
    async (stille: boolean) => {
      const hentet = await hent(stille)
      if (!hentet) return
      setSistSett((forrige) => (forrige === undefined ? hentet.sist_sett : forrige))
      void merkDiskusjonSett(hentet).then(() => varSett.current(hentet.id), () => undefined)
    },
    [hent],
  )
  useEffect(() => {
    void hentOgMerk(false)
  }, [hentOgMerk])

  // Sanntiden: andre har endret noe i tråden mens den står åpen.
  const forsteEndring = useRef(endring)
  useEffect(() => {
    if (endring !== forsteEndring.current) void hentOgMerk(true)
  }, [endring, hentOgMerk])

  // Fokus på overskriften når tråden er hentet, så skjermlesere leser hvor man er.
  const lastet = traad !== null
  useEffect(() => {
    if (lastet) overskrift.current?.focus({ preventScroll: true })
  }, [lastet])

  const moderator = traad?.kan_moderere === true

  const kanal = useMemo<Kommentarkanal>(
    () => ({
      slag: 'diskusjon',
      traad: id,
      opprett: (forelder, tekst) => opprettKommentar(id, forelder, tekst),
      endre: (kommentar, tekst) => endreKommentar(kommentar, tekst),
      slett: (kommentar) => slettKommentar(kommentar),
      // Ingen kan slette andres kommentarer i diskusjonene, heller ikke en moderator.
      sletterAndres: false,
      // Bare en moderator for siden kan skjule (databasen avgjør det og kontrollerer på nytt).
      skjuling: moderator ? (handling, kommentar) => skjuling[handling](id, kommentar) : undefined,
    }),
    [id, moderator],
  )

  /** Hjertet vises med én gang; går lagringen galt, hentes tråden på nytt. */
  const veksleHjerte = (kommentar: Kommentar | null) => {
    if (!traad) return
    const gitt = !(kommentar ?? traad).mitt_hjerte
    const vend = <T extends { mitt_hjerte: boolean; hjerter: number }>(x: T): T => ({
      ...x,
      mitt_hjerte: gitt,
      hjerter: x.hjerter + (gitt ? 1 : -1),
    })
    setTraad(
      kommentar
        ? { ...traad, kommentarer: traad.kommentarer.map((k) => (k.id === kommentar.id ? vend(k) : k)) }
        : vend(traad),
    )
    settHjerte(traad.id, kommentar?.id ?? null, meg.id, gitt).catch(() => void hent())
  }

  /**
   * En endring av tråden. Feiler den, vises feilen og tråden hentes på nytt.
   * Med `ferdig` går man videre dit i stedet for å hente tråden igjen.
   */
  const utfor = async (handling: () => Promise<unknown>, ferdig?: () => void) => {
    if (arbeider) return false
    setArbeider(true)
    setFeil(null)
    try {
      await handling()
      if (ferdig) ferdig()
      else await Promise.all([hent(), onEndret()])
      return true
    } catch (e) {
      setFeil((e as Error).message)
      await hent()
      return false
    } finally {
      setArbeider(false)
    }
  }

  if (!traad) {
    return (
      <div className="diskusjonsside">
        {feil && (
          <p className="skjemafeil" role="alert">
            {feil}
          </p>
        )}
      </div>
    )
  }

  /**
   * Skjemaet for innlegget står øverst i det som rulles, mens knappen står
   * fast i hodet. Er tråden rullet ned, rulles den opp så skjemaet synes.
   */
  const redigerInnlegget = () => {
    setEndrerTekst(true)
    requestAnimationFrame(() => artikkel.current?.scrollIntoView({ block: 'start' }))
  }

  const arkivert = Boolean(traad.arkivert_kl)
  const eier = traad.forfatter_id === meg.id
  const styrer = kanStyreDiskusjon(traad, meg.id, moderator)

  const tittel =
    endrerTittel && !arkivert ? (
      <Tittelskjema
        tittel={traad.tittel}
        onAvbryt={() => setEndrerTittel(false)}
        onLagre={async (tittel) => {
          if (await utfor(() => settTittel(traad.id, tittel))) setEndrerTittel(false)
        }}
      />
    ) : (
      <div className="diskusjonsside__tittelrad">
        <h3 ref={overskrift} id={`diskusjon-${traad.id}`} className="diskusjonsside__tittel" tabIndex={-1}>
          {traad.tittel}
        </h3>
        {!arkivert && styrer && (
          <Ikonknapp ikon="edit" etikett="Endre overskriften" variant="stille" storrelse="liten" onClick={() => setEndrerTittel(true)} />
        )}
      </div>
    )

  // Hvem som skrev innlegget, og handlingene, står fast
  // under overskriften, så de nås uten å rulle forbi et langt innlegg.
  const hodeinnhold = (
    <>
      {tittel}
      <p className="forfatterlinje">
        <Forfatterbilde id={traad.forfatter_id} storrelse="liten" kort />
        <Forfatternavn id={traad.forfatter_id} className="forfatterlinje__navn" />
        <span aria-hidden="true">·</span>
        <Tidspunkt iso={traad.opprettet_kl} endret={traad.endret_kl} />
      </p>
      <div className="idehandlinger">
        <Hjerteknapp antall={traad.hjerter} gitt={traad.mitt_hjerte} onVeksle={() => veksleHjerte(null)} hva="tråden" laast={arkivert} />
        {eier && !arkivert && !traad.skjult && (
          <Idehandling ikon="edit" aria-label="Rediger innlegget" onClick={redigerInnlegget}>
            Rediger
          </Idehandling>
        )}
        <Kopilenkeknapp mal={{ slag: 'diskusjon', id: traad.id, kommentar: null }} hva="tråden" />
        {!arkivert && styrer && (
          <Bekreftknapp
            ikon="arkiv"
            tekst="Arkiver"
            bekreftTekst="Bekreft arkivering"
            etikett="Legg tråden i arkivet"
            bekreftEtikett="Bekreft at tråden legges i arkivet"
            onBekreft={() => void utfor(() => arkiverDiskusjon(traad.id, true))}
          />
        )}
        {!arkivert && styrer && (
          <Idehandling ikon="ext" aria-label="Flytt tråden" aria-haspopup="dialog" onClick={() => setFlytter(true)}>
            Flytt
          </Idehandling>
        )}
        {kanSletteDiskusjon(traad, meg.id, moderator) && (
          <Slettknapp hva="tråden" onSlett={() => void utfor(() => slettDiskusjon(traad.id), onSlettet)} />
        )}
        {moderator && !eier && !arkivert && (
          <Skjulehandlinger
            hva="innlegget"
            skjulTekst="Skjul innlegget"
            skjult={traad.skjult}
            kanVises={traad.kan_vises}
            onHandling={(handling) => void utfor(() => skjuling[handling](traad.id, null))}
          />
        )}
      </div>
    </>
  )

  return (
    <article ref={artikkel} className="diskusjonsside" aria-labelledby={`diskusjon-${traad.id}`}>
      {hode ? createPortal(hodeinnhold, hode) : <header className="diskusjonsside__hode">{hodeinnhold}</header>}

      {arkivert && traad.arkivert_kl && (
        <div className="idemerknad" role="note">
          <Ikon navn="arkiv" storrelse="ui" />
          <p>
            <strong>Arkivert {DATO.format(new Date(traad.arkivert_kl))}.</strong> Tråden kan leses, men ikke endres eller
            kommenteres.
          </p>
          {styrer && (
            <div className="idemerknad__handlinger">
              <Button
                variant="kant"
                icon={<Ikon navn="reset" storrelse="ui" />}
                disabled={arbeider}
                onClick={() => void utfor(() => arkiverDiskusjon(traad.id, false))}
              >
                Hent tilbake
              </Button>
            </div>
          )}
        </div>
      )}

      {flytter && !arkivert && styrer && (
        <Flytteskjema
          id={traad.id}
          side={side}
          sider={sider}
          kategorier={kategorier}
          kategori={traad.kategori_id}
          onAvbryt={() => setFlytter(false)}
          onFlyttHer={(kategori) => onFlytt(kategori).then(() => void hent())}
          onFlyttet={onFlyttetTilSide}
        />
      )}

      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}

      {endrerTekst && eier && !arkivert ? (
        <Tekstskjema
          id={traad.id}
          tekst={traad.tekst}
          onAvbryt={() => setEndrerTekst(false)}
          onLagre={async (tekst) => {
            if (await utfor(() => settTekst(traad.id, tekst))) setEndrerTekst(false)
          }}
        />
      ) : traad.skjult ? (
        <p className="kommentar__skjultmerknad">Innholdet er skjult av en moderator.</p>
      ) : (
        <Langtekst hva="innlegget">
          <UnderOverskrift niva={3}>
            <Riktekst dokument={traad.tekst} />
          </UnderOverskrift>
        </Langtekst>
      )}

      <Kommentartraad
        kanal={kanal}
        kommentarer={traad.kommentarer}
        sistSett={sistSett ?? null}
        onEndret={() => Promise.all([hent(), onEndret()])}
        onHjerte={veksleHjerte}
        laast={arkivert}
        fremhev={fremhev}
      />
    </article>
  )
}

/** Ny overskrift på tråden, rett der overskriften står. */
function Tittelskjema({
  tittel: start,
  onAvbryt,
  onLagre,
}: {
  tittel: string
  onAvbryt: () => void
  onLagre: (tittel: string) => Promise<void>
}) {
  const [tittel, setTittel] = useState(start)
  const id = useId()
  return (
    <form
      className="diskusjonsside__tittelskjema"
      onSubmit={(e) => {
        e.preventDefault()
        if (tittel.trim()) void onLagre(tittel)
      }}
    >
      <label className="kun-skjermleser" htmlFor={id}>
        Overskrift
      </label>
      <input
        id={id}
        className="felt__inndata"
        value={tittel}
        maxLength={TITTEL_MEST}
        autoFocus
        onChange={(e) => setTittel(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onAvbryt()
          }
        }}
      />
      <div className="skjema__knapper">
        <Button variant="subtle" onClick={onAvbryt}>
          Avbryt
        </Button>
        <Button type="submit" disabled={!tittel.trim()}>
          Lagre
        </Button>
      </div>
    </form>
  )
}

/** Nytt første innlegg. Bare for den som skrev det. */
function Tekstskjema({
  id,
  tekst: start,
  onAvbryt,
  onLagre,
}: {
  id: string
  tekst: Riktekstdokument
  onAvbryt: () => void
  onLagre: (tekst: Riktekstdokument | null) => Promise<void>
}) {
  const [tekst, setTekst] = useBevart<Riktekstdokument>(`traad:${id}/tekst`, () => start ?? tomtDokument())
  return (
    <div className="kommentarskriver">
      <Rikteksteditorlast dokument={tekst} onEndre={setTekst} etikett="Innlegget" referanser={false} direktelenker autofokus kompakt />
      <div className="skjema__knapper kommentarskriver__knapper">
        <Button variant="subtle" onClick={onAvbryt}>
          Avbryt
        </Button>
        <Button onClick={() => void onLagre(tekstTilLagring(tekst))}>
          Lagre
        </Button>
      </div>
    </div>
  )
}
