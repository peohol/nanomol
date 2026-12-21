/**
 * Redigeringen av en felles aktivitet (#701, B2, §3–4 og §10.3 i
 * docs/personal-aktiviteter.md): en ny aktivitet, eller en forekomst den
 * innloggede kan administrere. Fire bolker med luft og en tynn skillelinje
 * mellom: tittel, beskrivelse og kategori (`Kategorivalg`); tidspunktet med
 * kompakte dato- og klokkeslettfelt (`Datofelt`) og «Hele dagen», som er
 * valgt for en ny aktivitet; gjentakelsen (`Gjentavelger`); og hvem den
 * gjelder (`Malgruppevalg`). Sluttdatoen følger startdatoen (antallet dager
 * står), og en lagret aktivitet beholder heldag eller klokkeslett; tas
 * «Hele dagen» bort igjen, kommer klokkeslettet som sto, tilbake. En endring eller sletting i en serie spør
 * «Bare denne dagen / Denne og alle fremtidige / Hele gjentakelsen» (`Serievalg`), med
 * bare valgene som gjelder, også på en dato før i dag (§13).
 *
 * Utkastet tas vare på over en oppdatering av appen (`useBevart`), under et
 * navn med fagmiljøet. Hver kommando sender revisjonen som ble vist; har noen
 * andre endret serien imens, avviser serveren den med meldingen, og serien
 * hentes på nytt. En utført kommando meldes til `onUtfort`, som tilbyr Angre
 * (`angring.tsx`). Serievalget sier hvor langt valget faktisk gjelder når en
 * senere del har en annen eier, og en forekomst som er endret for seg, kan
 * følge serien igjen. Historikken for aktiviteten åpnes fra hodet (#957).
 */
import { useId, useMemo, useState, type ReactNode } from 'react'
import { aktivitetsfeil, AKTIVITET, kanGiStatusTil, medTillegg, STATUS_BARE_EGEN, type Aktivitetsinndata, type Aktivitetskategori, type Aktivitetsserie, type Endringsomfang } from '@delt/personal/aktiviteter'
import { calendarDayKind } from '@delt/personal/people'
import type { IsoDate, RuleSet } from '@delt/personal/types'
import { Button } from '../../components/Button'
import { Ikonknapp } from '../../components/Ikonknapp'
import { Modallag } from '../../components/Modallag'
import { utkastEndret, skjemastatus, useSkjemavakt } from '../../hooks/navigasjonsvakt'
import { useBevart } from '../../oppdatering/Bevaring'
import { Datofelt } from '../Datofelt'
import { Gjentavelger } from '../gjentakelse/Gjentavalg'
import { Serievalg } from '../gjentakelse/Serievalg'
import { endreAktivitet, gjenopprettAktivitet, opprettAktivitet, slettAktivitet, type Kommandosvar } from './api'
import { aktivitetslabel, type Utfort } from './angring'
import { Malgruppetillegg, statuserSomKanGis } from './Aktivitetsstatusvalg'
import './aktivitetsredigering.css'
import { Kategorivalg } from './Kategorivalg'
import { gjelderMeg, Malgruppevalg, UTENFOR_MALGRUPPEN, type Malgruppegrunnlag } from './Malgruppevalg'
import {
  dagerMellom,
  kanFolgeSerien,
  klokkeslett,
  minutter,
  nyttUtkast,
  omfangForEndring,
  omfangForSletting,
  omfangsgrense,
  sluttdato,
  STANDARDTID,
  tilLagring,
  utkastFraSerie,
} from './modell'

/** Hva som redigeres: en ny aktivitet fra en dato, eller forekomsten med den opprinnelige datoen i en serie. */
export type Redigeringsmaal = { slag: 'ny'; dato: IsoDate } | { slag: 'forekomst'; serie: Aktivitetsserie; opprinnelig: IsoDate }

export interface AktivitetsredigeringProps {
  fagmiljo: string
  maal: Redigeringsmaal
  iDag: IsoDate
  kategorier: readonly Aktivitetskategori[]
  /** Stillingene og personene målgruppen kan velges blant (`malgruppegrunnlag`). */
  malgrupper: Malgruppegrunnlag
  /** Oppsettet som gjelder fra i dag: statusene en aktivitet kan gi (#828). */
  regler?: RuleSet | null
  /** Under skjemaet: statusen forekomsten gir, og «Slå av for meg» (`Statusbortvalg`, #828). */
  tillegg?: ReactNode
  /** Etter en lagring, en sletting eller en avvisning: det som vises, hentes på nytt. */
  onEndret: () => void
  /** En utført kommando, så den kan angres. */
  onUtfort?: Utfort
  /** Åpner historikken for aktiviteten (#957): knappen står i hodet når aktiviteten finnes. */
  onHistorikk?: (() => void) | undefined
  onLukk: () => void
}

const navnFor = (fagmiljo: string, m: Redigeringsmaal) => `aktivitet/${fagmiljo}/${m.slag === 'ny' ? 'ny' : `${m.serie.rot}/${m.opprinnelig}`}`

export function Aktivitetsredigering({ fagmiljo, maal, iDag, kategorier, malgrupper, regler = null, tillegg, onEndret, onUtfort, onHistorikk, onLukk }: AktivitetsredigeringProps) {
  const id = useId()
  const navn = navnFor(fagmiljo, maal)
  // Fagmiljøets arbeidskalender: en gjentakelse hopper over fridagene til «Også på fridager» er valgt (#1159).
  const dagslag = useMemo(() => (regler ? (d: IsoDate) => calendarDayKind(d, regler) : undefined), [regler])
  const serie = maal.slag === 'forekomst' ? maal.serie : null
  const opprinnelig = maal.slag === 'forekomst' ? maal.opprinnelig : maal.dato
  const vist = useMemo(() => (serie ? utkastFraSerie(serie, opprinnelig) : nyttUtkast(opprinnelig, kategorier)), [serie, opprinnelig, kategorier])
  const [utkast, settUtkast] = useBevart<Aktivitetsinndata>(navn, vist)
  const endre = (del: Partial<Aktivitetsinndata>) => settUtkast((u) => ({ ...u, ...del }))
  const [feil, settFeil] = useState<string[]>([])
  const [arbeider, settArbeider] = useState(false)
  // Klokkeslettet som sist sto, så det kommer tilbake når «Hele dagen» tas bort igjen.
  const [sisteTid, settSisteTid] = useBevart<{ fra: number; til: number }>(`${navn}/tid`, () =>
    vist.fra !== null && vist.til !== null ? { fra: vist.fra, til: vist.til } : { ...STANDARDTID },
  )
  const [serievalg, settSerievalg] = useBevart<{ handling: 'endre' | 'slette'; tillatt: Endringsomfang[] } | null>(`${navn}/serievalg`, null)

  // Fanen spør før den lukkes mens aktiviteten er endret og ikke lagret, eller lagres (#941).
  useSkjemavakt(() => skjemastatus(utkastEndret(utkast, vist), arbeider))

  const endringsvalg = serie ? omfangForEndring(serie, opprinnelig, utkast, iDag) : []
  const slettevalg = serie ? omfangForSletting(serie, opprinnelig, iDag) : []
  const heldag = utkast.fra === null || utkast.til === null

  /** Kjører kommandoen og melder den (`label`, `ferdig`). Ved en feil vises meldingen, og serien hentes på nytt. */
  const utfor = async (kommando: () => Promise<Kommandosvar>, handling: string, ferdig: string) => {
    settArbeider(true)
    settFeil([])
    try {
      const svar = await kommando()
      settUtkast(vist)
      onEndret()
      onUtfort?.(svar, aktivitetslabel(handling, utkast.tittel || vist.tittel), ferdig)
      onLukk()
    } catch (e) {
      settFeil([e instanceof Error ? e.message : 'Noe gikk galt. Prøv igjen.'])
      onEndret()
    } finally {
      settArbeider(false)
    }
  }

  // Står den innloggede utenfor målgruppen, sier meldingen hvor aktiviteten er, ellers ser lagringen ut til å ikke skje (§3.2).
  // En aktivitet som er synlig for alle, står i kalenderen uansett (#828).
  const lagret = (tekst: string) => (gjelderMeg(utkast.malgruppe, malgrupper) || utkast.malgruppe.synlig ? tekst : `${tekst} ${UTENFOR_MALGRUPPEN}`)
  const kanGiStatus = kanGiStatusTil(utkast.malgruppe, malgrupper.redigererAlle === true, malgrupper.meg?.id ?? null)
  const lagre = (omfang: Endringsomfang | null) => {
    settSerievalg(null)
    if (!serie) return void utfor(() => opprettAktivitet(fagmiljo, utkast), 'Ny aktivitet', lagret('Aktiviteten er lagret.'))
    if (!omfang) return
    void utfor(
      () =>
        // Forekomsten som ble åpnet, også for «Hele gjentakelsen»: databasen sammenligner med den.
        endreAktivitet(fagmiljo, { serie: serie.id, revisjon: serie.revisjon }, omfang, opprinnelig, tilLagring(utkast, omfang)),
      'Endret',
      lagret('Endringen er lagret.'),
    )
  }
  const slett = (omfang: Endringsomfang) => {
    settSerievalg(null)
    if (serie)
      void utfor(
        () => slettAktivitet(fagmiljo, { serie: serie.id, revisjon: serie.revisjon }, omfang, omfang === 'hele' ? null : opprinnelig),
        'Slettet',
        'Aktiviteten er slettet.',
      )
  }
  const folgSerien = () => {
    if (serie) void utfor(() => gjenopprettAktivitet(fagmiljo, { serie: serie.id, revisjon: serie.revisjon }, opprinnelig), 'Følger serien igjen', 'Forekomsten følger serien igjen.')
  }
  const folger = serie !== null && kanFolgeSerien(serie, opprinnelig)

  const provLagre = () => {
    const kanGi = new Set(statuserSomKanGis(regler).map((s) => s.id))
    const brudd = aktivitetsfeil(utkast, kategorier, serie?.kategori.nokkel ?? null, regler ? (status) => kanGi.has(status) : undefined)
    if (utkast.malgruppe.status && !kanGiStatus) brudd.push(STATUS_BARE_EGEN)
    if (brudd.length) return settFeil(brudd)
    if (!serie) return lagre(null)
    if (endringsvalg.length === 1) return lagre(endringsvalg[0]!)
    settSerievalg({ handling: 'endre', tillatt: endringsvalg })
  }
  const provSlett = () => {
    if (slettevalg.length === 1) return slett(slettevalg[0]!)
    settSerievalg({ handling: 'slette', tillatt: slettevalg })
  }

  const valgbare = kategorier.filter((k) => k.aktiv || k.nokkel === utkast.kategori)
  return (
    <>
      {/* Står åpent under serievalget: å lukke det ville lukke hele redigeringen (`close` gir `onLukk`). */}
      <Modallag
        apen
        tittel={serie ? 'Endre aktivitet' : 'Ny aktivitet'}
        ikon="kalender"
        onLukk={onLukk}
        autofokus="input"
        {...(serie && onHistorikk ? { handling: <Ikonknapp ikon="history" etikett="Vis historikk" variant="stille" onClick={onHistorikk} /> } : {})}
        fot={
          <div className="aktred__knapper">
            {serie && (
              <Button variant="subtle" className="aktivitet__slett" disabled={arbeider} onClick={provSlett}>
                Slett
              </Button>
            )}
            {folger && (
              <Button variant="subtle" disabled={arbeider} onClick={folgSerien}>
                Følg serien igjen
              </Button>
            )}
            <Button variant="subtle" onClick={onLukk}>
              Avbryt
            </Button>
            <Button disabled={arbeider} onClick={provLagre}>
              Lagre
            </Button>
          </div>
        }
      >
        {feil.length > 0 && (
          <ul className="skjemafeil aktivitet__feil" role="alert">
            {feil.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        )}
        <form
          className="aktivitet__skjema"
          onSubmit={(e) => {
            e.preventDefault()
            provLagre()
          }}
        >
          <fieldset className="aktivitet__felt" disabled={arbeider}>
            <div className="aktred__bolk">
              <div className="felt">
                <label className="felt__merkelapp" htmlFor={`${id}-tittel`}>
                  Tittel
                </label>
                <input
                  id={`${id}-tittel`}
                  className="felt__inndata"
                  value={utkast.tittel}
                  maxLength={AKTIVITET.tittel}
                  autoComplete="off"
                  onChange={(e) => endre({ tittel: e.target.value })}
                />
              </div>
              <div className="felt">
                <label className="felt__merkelapp" htmlFor={`${id}-beskrivelse`}>
                  Beskrivelse <span className="felt__valgfritt">(valgfritt)</span>
                </label>
                <textarea
                  id={`${id}-beskrivelse`}
                  className="felt__inndata aktred__beskrivelse"
                  rows={2}
                  maxLength={AKTIVITET.beskrivelse}
                  aria-describedby={`${id}-beskrivelse-hjelp`}
                  value={utkast.beskrivelse ?? ''}
                  onChange={(e) => endre({ beskrivelse: e.target.value.trim() ? e.target.value : null })}
                />
                <p className="felt__hjelp" id={`${id}-beskrivelse-hjelp`}>
                  Skriv ikke personopplysninger, helseopplysninger eller fraværsgrunner.
                </p>
              </div>
              <div className="felt">
                {/* Gruppen har navnet selv (`aria-label`); etiketten er for øyet. */}
                <span className="felt__merkelapp" aria-hidden="true">
                  Kategori
                </span>
                <Kategorivalg kategorier={valgbare} verdi={utkast.kategori} onVelg={(kategori) => endre({ kategori })} disabled={arbeider} />
              </div>
            </div>

            <fieldset className="aktred__bolk aktred__tid">
              <legend className="felt__merkelapp">Tidspunkt</legend>
              <div className="aktred__datoer">
                <div className="aktred__intervall">
                  <label className="kun-skjermleser" htmlFor={`${id}-start`}>
                    Dato
                  </label>
                  <Datofelt id={`${id}-start`} value={utkast.start} onChange={(e) => e.target.value && endre({ start: e.target.value })} />
                  <span className="aktred__strek" aria-hidden="true">
                    –
                  </span>
                  <label className="kun-skjermleser" htmlFor={`${id}-slutt`}>
                    Til og med
                  </label>
                  <Datofelt
                    id={`${id}-slutt`}
                    min={utkast.start}
                    value={sluttdato(utkast)}
                    onChange={(e) => e.target.value && endre({ dager: Math.min(AKTIVITET.dager, dagerMellom(utkast.start, e.target.value)) })}
                  />
                </div>
                <label className="avkryssing aktred__heldag">
                  <input
                    type="checkbox"
                    checked={heldag}
                    onChange={(e) => {
                      if (!e.target.checked) return endre({ ...sisteTid })
                      if (utkast.fra !== null && utkast.til !== null) settSisteTid({ fra: utkast.fra, til: utkast.til })
                      endre({ fra: null, til: null })
                    }}
                  />
                  Hele dagen
                </label>
              </div>
              {!heldag && (
                <div className="aktred__intervall">
                  <label className="kun-skjermleser" htmlFor={`${id}-fra`}>
                    Fra
                  </label>
                  <Datofelt
                    art="klokke"
                    id={`${id}-fra`}
                    value={klokkeslett(utkast.fra ?? 0)}
                    onChange={(e) => {
                      const m = minutter(e.target.value)
                      if (m !== null) endre({ fra: m })
                    }}
                  />
                  <span className="aktred__strek" aria-hidden="true">
                    –
                  </span>
                  <label className="kun-skjermleser" htmlFor={`${id}-til`}>
                    Til
                  </label>
                  <Datofelt
                    art="klokke"
                    id={`${id}-til`}
                    value={klokkeslett(utkast.til ?? 0)}
                    onChange={(e) => {
                      const m = minutter(e.target.value)
                      if (m !== null) endre({ til: m })
                    }}
                  />
                </div>
              )}
            </fieldset>

            <div className="aktred__bolk">
              <Gjentavelger navn={`${navn}/gjenta`} start={utkast.start} regel={utkast.regel} onEndre={(regel) => endre({ regel })} disabled={arbeider} dagslag={dagslag} />
            </div>

            <div className="aktred__bolk">
              {/* Valget av hvem gir målgruppen uten tilleggene; de står over byttet (#828). */}
              <Malgruppevalg
                navn={navn}
                malgruppe={utkast.malgruppe}
                grunnlag={malgrupper}
                disabled={arbeider}
                onEndre={(malgruppe) => endre({ malgruppe: medTillegg(malgruppe, utkast.malgruppe) })}
              />
              <Malgruppetillegg
                malgruppe={utkast.malgruppe}
                statuser={statuserSomKanGis(regler)}
                alleStatuser={regler?.statuses ?? []}
                kanGi={kanGiStatus}
                disabled={arbeider}
                onEndre={(malgruppe) => endre({ malgruppe })}
              />
            </div>
          </fieldset>
        </form>
        {tillegg}
      </Modallag>
      <Serievalg
        apen={serievalg !== null}
        navn={navn}
        handling={serievalg?.handling ?? 'endre'}
        dato={vist.start}
        iDag={iDag}
        tillatt={serievalg?.tillatt ?? []}
        grense={serie ? omfangsgrense(serie) : null}
        onVelg={(omfang) => (serievalg?.handling === 'slette' ? slett(omfang) : lagre(omfang))}
        onLukk={() => settSerievalg(null)}
      />
    </>
  )
}
