import { Suspense, useEffect, useId, useState } from 'react'
import { fortolkningsadresseForAnalytt, type Analyttkatalog } from '../../domain/analyttkatalog'
import { useAnalyttkatalog } from '../../katalog/Analyttkatalogkilde'
import { useNavneoppslag } from '../../auth/profilkort'
import { useProfil } from '../../auth/okt'
import { useRettigheter } from '../../auth/rettigheter'
import { forslagsadresse, stoffadresse } from '../../domain/rute'
import type { Varselstart } from '../../varsler/bjella'
import { formaterDato } from '../../domain/versjon'
import { useBevart } from '../../oppdatering/Bevaring'
import {
  VARSELFRIST_DAGER,
  VARSELGRUPPER,
  VARSELKATEGORIER,
  aktorer,
  deletekst,
  diskusjonstekst,
  endredeDeler,
  erDiskusjonsvarsel,
  erForslagsvarsel,
  erGruppevarsel,
  erValgt,
  favorittside,
  favorittsted,
  forslagstekst,
  fortolkningsobjekter,
  gruppemaal,
  gruppetekst,
  idetekst,
  kategorierIGrupper,
  navneliste,
  objekttekst,
  ressurstekst,
  varselforslag,
  varselgruppe,
  varselgruppeoppgave,
  vaktforesporselvarsel,
  driftstekst,
  type Gruppemaal,
  type Databasevarsel,
  type Endringsvarsel,
  type Fortolkningsobjekt,
  type Varsel,
  type Varselgruppe,
} from '../../varsler/modell'
import { Bryter } from '../Bryter'
import { Button } from '../Button'
import { visEndringslogg } from '../endringsloggvisning'
import { visIde } from '../ideer/idevisning'
import { visGruppeide, visGruppen, visGruppeoppgave } from '../grupper/gruppevisning'
import { visDiskusjon } from '../diskusjoner/diskusjonsvisning'
import { adresseForSide } from '../../diskusjoner/modell'
import { Tidspunkt } from '../traad/Smadeler'
import { Ikon } from '../ikon/Ikon'
import type { Ikonnavn } from '../ikon/register'
import { Ikonknapp } from '../Ikonknapp'
import { Modallag } from '../Modallag'
import { Vaktforesporseltekst } from '../../sidekode'
import { Skuff } from '../Skuff'
import { Enhetsvarsler } from './Enhetsvarsler'
import type { Varselstatus } from './useVarsler'
import '../../styles/varsler.css'
import { Ventefelt } from '../venting/Ventefelt'

/** Flest publiserte objekter som står i et fortolkningsvarsel før resten telles opp. */
const FLEST_OBJEKTER = 5

type Varselside = Varselstart

/**
 * Varselvinduet, fra bjella i toppmenyen: varslene brukeren har valgt, de
 * uleste først, arkivet nederst, og innstillingene for hvilke kategorier som
 * varsles.
 *
 * Et varsel leder dit det gjelder — idéen, tråden i diskusjonene på siden
 * den står på, stoffsiden med reglene eller føringen i endringsloggen — og
 * er lest når man går dit, eller når det merkes lest her.
 */
export function Varsler({
  apen,
  onLukk,
  status,
  startside = 'liste',
}: {
  apen: boolean
  onLukk: () => void
  status: Varselstatus
  /** Siden vinduet åpnes på: lista, eller innstillingene (som fra chatinnstillingene). */
  startside?: Varselside
}) {
  const [side, setSide] = useState<Varselside>(startside)
  const { hent } = status

  useEffect(() => {
    if (!apen) return
    setSide(startside)
    hent()
  }, [apen, hent, startside])

  const uleste = status.varsler?.some((v) => !v.lest) ?? false

  return (
    <Modallag
      apen={apen}
      tittel={side === 'liste' ? 'Varsler' : 'Varselinnstillinger'}
      ikon="bell"
      tilbake={side === 'innstillinger' ? { etikett: 'Tilbake til varslene', onTilbake: () => setSide('liste') } : undefined}
      onLukk={onLukk}
      handling={
        side === 'liste' ? (
          <>
            <Button variant="subtle" icon={<Ikon navn="done" />} disabled={!uleste} onClick={status.merkAlleLest}>
              Merk alle som lest
            </Button>
            <Ikonknapp ikon="gears" etikett="Varselinnstillinger" variant="stille" utenTips onClick={() => setSide('innstillinger')} />
          </>
        ) : null
      }
    >
      {side === 'liste' ? (
        <Varselliste status={status} onLukk={onLukk} />
      ) : (
        <Innstillinger status={status} />
      )}
    </Modallag>
  )
}

function Varselliste({ status, onLukk }: { status: Varselstatus; onLukk: () => void }) {
  const meg = useProfil()
  const [arkivApent, setArkivApent] = useBevart('varsler/arkiv', false)
  const navn = useNavneoppslag('Ukjent bruker')

  if (status.feil && !status.varsler) {
    return (
      <p className="skjemafeil" role="alert">
        {status.feil}
      </p>
    )
  }
  if (!status.varsler) return <Ventefelt tekst="Henter varslene …" />
  if (status.varsler.length === 0) return <p className="varsler__tom">Ingen varsler ennå.</p>

  const nye = status.varsler.filter((v) => !v.lest && !v.arkivert)
  const tidligere = status.varsler.filter((v) => v.lest && !v.arkivert)
  const arkiverte = status.varsler.filter((v) => v.arkivert)

  /** Går dit varselet gjelder: merker det lest og lukker vinduet først. */
  const ga = (varsel: Varsel, videre?: () => void) => {
    status.merkLest(varsel)
    onLukk()
    videre?.()
  }

  /**
   * Som `ga`, for en vei som kan spørre før et skjema forlates (`Vaktetvei`):
   * vinduet lukkes, så spørsmålet synes, men varselet merkes lest først når
   * brukeren faktisk går dit. Blir brukeren i skjemaet, står det ulest.
   */
  const gaVaktet = (varsel: Varsel, videre: Vaktetvei) => {
    onLukk()
    videre(() => status.merkLest(varsel))
  }

  const rad = (varsel: Varsel) => (
    <Varselrad
      key={varsel.id}
      varsel={varsel}
      meg={meg.id}
      navn={navn}
      onGa={ga}
      onGaVaktet={gaVaktet}
      onLest={() => status.merkLest(varsel)}
      onArkiver={() => status.arkiver([varsel])}
      onGjenopprett={() => status.gjenopprett([varsel])}
    />
  )

  return (
    <div className="varsler">
      {nye.length === 0 && tidligere.length === 0 && <p className="varsler__tom">Ingen varsler utenom arkivet.</p>}
      {nye.length > 0 && <Varselgruppe tittel="Nye">{nye.map(rad)}</Varselgruppe>}
      {tidligere.length > 0 && (
        <Varselgruppe
          tittel="Tidligere"
          handling={
            <Button variant="subtle" icon={<Ikon navn="arkiv" />} onClick={() => status.arkiver(tidligere)}>
              Arkiver alle
            </Button>
          }
        >
          {tidligere.map(rad)}
        </Varselgruppe>
      )}
      {arkiverte.length > 0 && (
        <Skuff
          tittel="Arkivet"
          ikon="arkiv"
          antall={arkiverte.length}
          forklaring={`Varslene slettes automatisk ${VARSELFRIST_DAGER} dager etter at de ble lest.`}
          apen={arkivApent}
          onVeksle={() => setArkivApent((apen) => !apen)}
        >
          <ul className="varselliste">{arkiverte.map(rad)}</ul>
        </Skuff>
      )}
    </div>
  )
}

function Varselgruppe({ tittel, handling, children }: { tittel: string; handling?: React.ReactNode; children: React.ReactNode }) {
  const id = useId()
  return (
    <section className="varselgruppe" aria-labelledby={id}>
      <div className="varselgruppe__hode">
        <h3 id={id} className="varselgruppe__navn">
          {tittel}
        </h3>
        {handling}
      </div>
      <ul className="varselliste">{children}</ul>
    </section>
  )
}

const KATEGORIIKON: Record<Varsel['kategori'], Ikonnavn> = {
  fortolkning: 'interp',
  kritisk_faglig: 'shield',
  mine_ideer: 'comment',
  aktive_ideer: 'comment',
  nye_ideer: 'idea',
  funksjonalitet: 'history',
  favoritter: 'star',
  mine_diskusjoner: 'diskusjon',
  aktive_diskusjoner: 'diskusjon',
  favorittdiskusjoner: 'diskusjon',
  mine_forslag: 'foresla',
  forslag_til_behandling: 'foresla',
  gruppeideer: 'idea',
  gruppeoppgaver: 'oppgaver',
  gruppechat: 'diskusjon',
  vaktforesporsler: 'minevakter',
  drift: 'advarsel',
}

/** En vei som kan spørre først; `gjort` kalles når den faktisk er gått. */
type Vaktetvei = (gjort: () => void) => void

interface RadProps {
  varsel: Varsel
  meg: string
  navn: (id: string) => string
  onGa: (varsel: Varsel, videre?: () => void) => void
  onGaVaktet: (varsel: Varsel, videre: Vaktetvei) => void
  onLest: () => void
  onArkiver: () => void
  onGjenopprett: () => void
}

/**
 * Ett varsel: ikonet for kategorien, hva som har skjedd, når, «Merk som lest»
 * mens det er ulest, og «Arkiver», eller «Hent fram» når det er i arkivet.
 */
function Varselrad(props: RadProps) {
  const { varsel, onLest, onArkiver, onGjenopprett } = props
  return (
    <li className="varsel" data-ulest={!varsel.lest || undefined} data-kategori={varsel.kategori}>
      <span className="varsel__ikon" aria-hidden="true">
        <Ikon navn={KATEGORIIKON[varsel.kategori]} storrelse="ui" />
      </span>
      <div className="varsel__innhold">
        {varsel.kilde === 'endringslogg' ? <Endringsinnhold {...props} varsel={varsel} /> : <Databaseinnhold {...props} varsel={varsel} />}
      </div>
      <div className="varsel__handlinger">
        {!varsel.lest && (
          <Ikonknapp ikon="done" etikett="Merk som lest" variant="stille" storrelse="liten" utenTips onClick={onLest} />
        )}
        {varsel.arkivert ? (
          <Ikonknapp ikon="reset" etikett="Hent fram fra arkivet" variant="stille" storrelse="liten" utenTips onClick={onGjenopprett} />
        ) : (
          <Ikonknapp ikon="arkiv" etikett="Arkiver" variant="stille" storrelse="liten" utenTips onClick={onArkiver} />
        )}
      </div>
    </li>
  )
}

function Endringsinnhold({ varsel, onGa }: RadProps & { varsel: Endringsvarsel }) {
  const { endring } = varsel
  return (
    <>
      <button type="button" className="varsel__tittel" data-ih="" onClick={() => onGa(varsel, () => visEndringslogg(endring.versjon))}>
        {endring.sammendrag}
      </button>
      <p className="varsel__meta">
        {varsel.kategori === 'kritisk_faglig'
          ? 'Kritisk faglig melding'
          : varsel.kategori === 'fortolkning'
            ? 'Endrer fortolkningen'
            : 'Vesentlig funksjonsendring'} · versjon {endring.versjon} ·{' '}
        <time dateTime={endring.dato}>{formaterDato(endring.dato)}</time>
      </p>
    </>
  )
}

function Databaseinnhold({ varsel, meg, navn, onGa, onGaVaktet }: RadProps & { varsel: Databasevarsel }) {
  const hvem = navneliste(aktorer(varsel.hendelser).map(navn))
  const tid = <Tidspunkt iso={varsel.oppdatert_kl} />

  if (varsel.kategori === 'fortolkning') {
    const objekter = fortolkningsobjekter(varsel)
    const resten = objekter.length - FLEST_OBJEKTER
    return (
      <>
        <p className="varsel__tittel">Fortolkningen er endret</p>
        <ul className="varsel__objekter">
          {objekter.slice(0, FLEST_OBJEKTER).map((objekt) => (
            <li key={objekt.id}>
              <Objektlenke objekt={objekt} onGa={() => onGa(varsel)} />
            </li>
          ))}
          {resten > 0 && <li>og {resten} til</li>}
        </ul>
        <p className="varsel__meta">
          Publisert av {hvem} · {tid}
        </p>
      </>
    )
  }

  if (varsel.kategori === 'favoritter') {
    const side = favorittside(varsel)
    const deler = endredeDeler(varsel)
    const tittel = `${hvem} endret ${side?.navn ?? 'en favorittside'}`
    return (
      <>
        {side ? (
          <a className="varsel__tittel" data-ih="" href={stoffadresse(side.stoff, favorittsted(deler))} onClick={() => onGa(varsel)}>
            {tittel}
          </a>
        ) : (
          <p className="varsel__tittel">{tittel}</p>
        )}
        <p className="varsel__meta">
          {deler.length > 0 && <>{deletekst(deler)} · </>}
          {tid}
        </p>
      </>
    )
  }

  if (erForslagsvarsel(varsel)) {
    const forslag = varselforslag(varsel)
    const tekst = forslagstekst(varsel, navn)
    return (
      <>
        {forslag ? (
          <a className="varsel__tittel" data-ih="" href={forslagsadresse(forslag.id)} onClick={() => onGa(varsel)}>
            {tekst}
          </a>
        ) : (
          <p className="varsel__tittel">{tekst}</p>
        )}
        <p className="varsel__meta">
          {forslag && <span className="varsel__ide">{ressurstekst(forslag.ressurs)}</span>} · {tid}
        </p>
      </>
    )
  }

  if (erGruppevarsel(varsel)) {
    const gruppe = varselgruppe(varsel)
    const maal = gruppemaal(varsel)
    const tekst = gruppetekst(varsel, navn)
    const tittel = varselgruppeoppgave(varsel)?.tittel ?? varsel.ide?.tittel
    return (
      <>
        {maal ? (
          <button type="button" className="varsel__tittel" data-ih="" onClick={() => onGaVaktet(varsel, (gjort) => tilGruppen(maal, gjort))}>
            {tekst}
          </button>
        ) : (
          <p className="varsel__tittel">{tekst}</p>
        )}
        <p className="varsel__meta">
          {tittel && <span className="varsel__ide">«{tittel}»</span>}
          {gruppe && <> · {gruppe.navn}</>} · {tid}
        </p>
      </>
    )
  }

  if (varsel.kategori === 'drift') {
    return (
      <>
        <p className="varsel__tittel">{driftstekst(varsel)}</p>
        <p className="varsel__meta">Driften av appen · {tid}</p>
      </>
    )
  }

  if (varsel.kategori === 'vaktforesporsler') {
    const { tekst, deler, sti, til } = vaktforesporselvarsel(varsel)
    const innhold = deler ? (
      <Suspense fallback={tekst}>
        <Vaktforesporseltekst deler={deler} tekst={tekst} />
      </Suspense>
    ) : (
      tekst
    )
    return (
      <>
        {sti ? (
          <a className="varsel__tittel" data-ih="" href={sti} onClick={() => onGa(varsel)}>
            {innhold}
          </a>
        ) : (
          <p className="varsel__tittel">{innhold}</p>
        )}
        <p className="varsel__meta">
          Vaktforespørsel{til ? <> · til {til}</> : null} · {tid}
        </p>
      </>
    )
  }

  if (erDiskusjonsvarsel(varsel)) {
    const diskusjon = varsel.diskusjon
    const tekst = diskusjonstekst(varsel, meg, navn)
    const kommentarer = varsel.hendelser.filter((h) => h.kommentar).length
    return (
      <>
        {diskusjon ? (
          <a
            className="varsel__tittel"
            data-ih=""
            href={adresseForSide(diskusjon.side)}
            onClick={() => onGa(varsel, () => visDiskusjon(diskusjon.side, diskusjon.id))}
          >
            {tekst}
          </a>
        ) : (
          <p className="varsel__tittel">{tekst}</p>
        )}
        <p className="varsel__meta">
          {diskusjon && <span className="varsel__ide">«{diskusjon.tittel}»</span>}
          {kommentarer > 1 && <> · {kommentarer} kommentarer</>} · {tid}
        </p>
      </>
    )
  }

  const ide = varsel.ide
  const antall = varsel.hendelser.length
  // En idé i en gruppe står på gruppesiden, bak skjemavakten der; de felles i idévinduet.
  const tilIdeen = () => {
    if (!ide) return
    if (ide.gruppe) {
      const gruppe = ide.gruppe.id
      onGaVaktet(varsel, (gjort) => visGruppeide(gruppe, ide.id, null, { deretter: gjort }))
    } else onGa(varsel, () => visIde({ id: ide.id }))
  }
  return (
    <>
      <button type="button" className="varsel__tittel" data-ih="" onClick={tilIdeen}>
        {idetekst(varsel, meg, navn)}
      </button>
      <p className="varsel__meta">
        {ide && <span className="varsel__ide">«{ide.tittel}»</span>}
        {ide?.gruppe && <> · {ide.gruppe.navn}</>}
        {antall > 1 && <> · {antall} kommentarer</>} · {tid}
      </p>
    </>
  )
}

/** Går dit et varsel om en gruppe leder, og gjør så `gjort`. */
function tilGruppen(maal: Gruppemaal, gjort: () => void) {
  if (maal.slag === 'oppgave') visGruppeoppgave(maal.gruppe, maal.id, gjort)
  else if (maal.slag === 'ide') visGruppeide(maal.gruppe, maal.id, null, { deretter: gjort })
  else visGruppen(maal.gruppe, gjort)
}

/** Adressen til fortolkningssiden reglene for en analyttkode hører til, når appen kjenner koden. */
function regeladresse(kode: string | null, katalog: Analyttkatalog): string | undefined {
  return kode ? fortolkningsadresseForAnalytt(kode, katalog) : undefined
}

function Objektlenke({ objekt, onGa }: { objekt: Fortolkningsobjekt; onGa: () => void }) {
  const tekst = objekttekst(objekt)
  const adresse = regeladresse(objekt.analyttkode, useAnalyttkatalog())
  return adresse ? (
    <a className="varsel__lenke" href={adresse} onClick={onGa}>
      {tekst}
    </a>
  ) : (
    <span>{tekst}</span>
  )
}

const GRUPPEIKON: Record<Varselgruppe, Ikonnavn> = {
  fortolkning: 'interp',
  ideer: 'idea',
  diskusjoner: 'diskusjon',
  grupper: 'grupper',
  forslag: 'foresla',
  favoritter: 'star',
  vaktplan: 'minevakter',
  appen: 'history',
}

/**
 * Varslene på denne enheten øverst (`Enhetsvarsler`, docs/enhetsvarsler.md),
 * så hvilke kategorier brukeren får varsel om i bjella, gruppert etter hva de
 * gjelder, med ikon og overskrift. De obligatoriske står på og kan ikke slås
 * av.
 */
function Innstillinger({ status }: { status: Varselstatus }) {
  const behandler = useRettigheter().behandlerForslag
  return (
    <div className="varselinnstillinger">
      <Enhetsvarsler />
      {kategorierIGrupper(behandler).map(({ gruppe, kategorier }) => (
        <Innstillingsgruppe key={gruppe} gruppe={gruppe}>
          {kategorier.map((kategori) => {
            const { tittel, obligatorisk } = VARSELKATEGORIER[kategori]
            return (
              <li key={kategori} className="varselinnstilling">
                <Bryter pa={erValgt(kategori, status.valg)} laast={obligatorisk} onEndre={(pa) => status.endreValg(kategori, pa)}>
                  <span className="varselinnstilling__tittel">{tittel}</span>
                </Bryter>
              </li>
            )
          })}
        </Innstillingsgruppe>
      ))}
    </div>
  )
}

function Innstillingsgruppe({ gruppe, children }: { gruppe: Varselgruppe; children: React.ReactNode }) {
  const id = useId()
  return (
    <section className="varselinnstillinger__gruppe" aria-labelledby={id}>
      <h3 id={id} className="varselinnstillinger__overskrift">
        <span className="varselinnstillinger__ikon" aria-hidden="true">
          <Ikon navn={GRUPPEIKON[gruppe]} storrelse="ui" />
        </span>
        {VARSELGRUPPER[gruppe].tittel}
      </h3>
      <ul className="varselinnstillinger__liste">{children}</ul>
    </section>
  )
}
