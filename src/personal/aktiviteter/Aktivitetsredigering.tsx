/**
 * Redigeringen av en felles aktivitet (#701, B2, §3–4 i
 * docs/personal-aktiviteter.md): en ny aktivitet, eller en forekomst den
 * innloggede kan administrere. Tittel, kategori, beskrivelse, dato og
 * eventuelt sluttdato, hele dagen eller klokkeslett, gjentakelse
 * (`Gjentavelger`) og målgruppe. En endring eller sletting i en serie spør
 * «Bare denne / Denne og alle fremtidige / Hele serien» (`Serievalg`), med
 * bare valgene som gjelder; ingen dato før i dag endres.
 *
 * Utkastet tas vare på over en oppdatering av appen (`useBevart`), under et
 * navn med fagmiljøet. Hver kommando sender revisjonen som ble vist; har noen
 * andre endret serien imens, avviser serveren den med meldingen, og serien
 * hentes på nytt. En utført kommando meldes til `onUtfort`, som tilbyr Angre
 * (`angring.tsx`). Serievalget sier hvor langt valget faktisk gjelder når en
 * senere del har en annen eier, og en forekomst som er endret for seg, kan
 * følge serien igjen.
 */
import { useId, useMemo, useState } from 'react'
import { aktivitetsfeil, AKTIVITET, type Aktivitetsinndata, type Aktivitetskategori, type Aktivitetsserie, type Endringsomfang } from '@delt/personal/aktiviteter'
import type { IsoDate, StaffCategory } from '@delt/personal/types'
import { Button } from '../../components/Button'
import { Modallag } from '../../components/Modallag'
import { useBevart } from '../../oppdatering/Bevaring'
import { Gjentavelger } from '../gjentakelse/Gjentavalg'
import { Serievalg } from '../gjentakelse/Serievalg'
import { endreAktivitet, gjenopprettAktivitet, opprettAktivitet, slettAktivitet, type Kommandosvar } from './api'
import { aktivitetslabel, type Utfort } from './angring'
import { Malgruppevalg, type Malgruppeperson } from './Malgruppevalg'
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
  stillinger: readonly StaffCategory[]
  personer: readonly Malgruppeperson[]
  /** Etter en lagring, en sletting eller en avvisning: det som vises, hentes på nytt. */
  onEndret: () => void
  /** En utført kommando, så den kan angres. */
  onUtfort?: Utfort
  onLukk: () => void
}

const navnFor = (fagmiljo: string, m: Redigeringsmaal) => `aktivitet/${fagmiljo}/${m.slag === 'ny' ? 'ny' : `${m.serie.rot}/${m.opprinnelig}`}`

export function Aktivitetsredigering({ fagmiljo, maal, iDag, kategorier, stillinger, personer, onEndret, onUtfort, onLukk }: AktivitetsredigeringProps) {
  const id = useId()
  const navn = navnFor(fagmiljo, maal)
  const serie = maal.slag === 'forekomst' ? maal.serie : null
  const opprinnelig = maal.slag === 'forekomst' ? maal.opprinnelig : maal.dato
  const vist = useMemo(() => (serie ? utkastFraSerie(serie, opprinnelig) : nyttUtkast(opprinnelig, kategorier)), [serie, opprinnelig, kategorier])
  const [utkast, settUtkast] = useBevart<Aktivitetsinndata>(navn, vist)
  const endre = (del: Partial<Aktivitetsinndata>) => settUtkast((u) => ({ ...u, ...del }))
  const [feil, settFeil] = useState<string[]>([])
  const [arbeider, settArbeider] = useState(false)
  const [serievalg, settSerievalg] = useBevart<{ handling: 'endre' | 'slette'; tillatt: Endringsomfang[] } | null>(`${navn}/serievalg`, null)

  const endringsvalg = serie ? omfangForEndring(serie, opprinnelig, utkast, iDag) : []
  const slettevalg = serie ? omfangForSletting(serie, opprinnelig, iDag) : []
  const lesbar = serie !== null && slettevalg.length === 0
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

  const lagre = (omfang: Endringsomfang | null) => {
    settSerievalg(null)
    if (!serie) return void utfor(() => opprettAktivitet(fagmiljo, utkast), 'Ny aktivitet', 'Aktiviteten er lagret.')
    if (!omfang) return
    void utfor(
      () =>
        endreAktivitet(
          fagmiljo,
          { serie: serie.id, revisjon: serie.revisjon },
          omfang,
          omfang === 'hele' ? null : opprinnelig,
          tilLagring(serie, vist, utkast, omfang, iDag, opprinnelig),
        ),
      'Endret',
      'Endringen er lagret.',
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
  const folger = serie !== null && kanFolgeSerien(serie, opprinnelig, iDag)

  const provLagre = () => {
    const brudd = aktivitetsfeil(utkast, kategorier, serie?.kategori.nokkel ?? null)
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
        tittel={serie ? (lesbar ? utkast.tittel : 'Endre aktivitet') : 'Ny aktivitet'}
        ikon="kalender"
        onLukk={onLukk}
        autofokus={lesbar ? undefined : 'input'}
        fot={
          <>
            {serie && !lesbar && (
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
              {lesbar ? 'Lukk' : 'Avbryt'}
            </Button>
            {!lesbar && (
              <Button disabled={arbeider} onClick={provLagre}>
                Lagre
              </Button>
            )}
          </>
        }
      >
        {feil.length > 0 && (
          <ul className="skjemafeil aktivitet__feil" role="alert">
            {feil.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        )}
        {lesbar && <p className="notis">Aktiviteten er passert og står som historikk. Den kan ikke endres.</p>}
        <form
          className="aktivitet__skjema"
          onSubmit={(e) => {
            e.preventDefault()
            if (!lesbar) provLagre()
          }}
        >
          <fieldset className="aktivitet__felt" disabled={lesbar || arbeider}>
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
              <label className="felt__merkelapp" htmlFor={`${id}-kategori`}>
                Kategori
              </label>
              <select id={`${id}-kategori`} className="felt__inndata" value={utkast.kategori} onChange={(e) => endre({ kategori: e.target.value })}>
                {valgbare.map((k) => (
                  <option key={k.nokkel} value={k.nokkel}>
                    {k.navn}
                  </option>
                ))}
              </select>
            </div>
            <div className="aktivitet__datoer">
              <div className="felt">
                <label className="felt__merkelapp" htmlFor={`${id}-start`}>
                  Dato
                </label>
                <input
                  id={`${id}-start`}
                  type="date"
                  className="felt__inndata"
                  min={iDag}
                  value={utkast.start}
                  onChange={(e) => e.target.value && endre({ start: e.target.value })}
                />
              </div>
              <div className="felt">
                <label className="felt__merkelapp" htmlFor={`${id}-slutt`}>
                  Til og med
                </label>
                <input
                  id={`${id}-slutt`}
                  type="date"
                  className="felt__inndata"
                  min={utkast.start}
                  value={sluttdato(utkast)}
                  onChange={(e) => e.target.value && endre({ dager: Math.min(AKTIVITET.dager, dagerMellom(utkast.start, e.target.value)) })}
                />
              </div>
            </div>
            <label className="avkryssing">
              <input
                type="checkbox"
                checked={heldag}
                onChange={(e) => endre(e.target.checked ? { fra: null, til: null } : { fra: STANDARDTID.fra, til: STANDARDTID.til })}
              />
              Hele dagen
            </label>
            {!heldag && (
              <div className="aktivitet__datoer">
                {(['fra', 'til'] as const).map((felt) => (
                  <div className="felt" key={felt}>
                    <label className="felt__merkelapp" htmlFor={`${id}-${felt}`}>
                      {felt === 'fra' ? 'Fra' : 'Til'}
                    </label>
                    <input
                      id={`${id}-${felt}`}
                      type="time"
                      className="felt__inndata"
                      value={klokkeslett(utkast[felt] ?? 0)}
                      onChange={(e) => {
                        const m = minutter(e.target.value)
                        if (m !== null) endre({ [felt]: m })
                      }}
                    />
                  </div>
                ))}
              </div>
            )}
            <Gjentavelger navn={`${navn}/gjenta`} start={utkast.start} regel={utkast.regel} onEndre={(regel) => endre({ regel })} disabled={lesbar || arbeider} />
            <Malgruppevalg malgruppe={utkast.malgruppe} stillinger={stillinger} personer={personer} disabled={lesbar || arbeider} onEndre={(malgruppe) => endre({ malgruppe })} />
            <div className="felt">
              <label className="felt__merkelapp" htmlFor={`${id}-beskrivelse`}>
                Beskrivelse <span className="felt__valgfritt">(valgfritt)</span>
              </label>
              <textarea
                id={`${id}-beskrivelse`}
                className="felt__inndata"
                rows={3}
                maxLength={AKTIVITET.beskrivelse}
                value={utkast.beskrivelse ?? ''}
                onChange={(e) => endre({ beskrivelse: e.target.value.trim() ? e.target.value : null })}
              />
              <p className="felt__hjelp">Skriv ikke personopplysninger, helseopplysninger eller fraværsgrunner.</p>
            </div>
          </fieldset>
        </form>
      </Modallag>
      <Serievalg
        apen={serievalg !== null}
        navn={navn}
        handling={serievalg?.handling ?? 'endre'}
        dato={opprinnelig}
        iDag={iDag}
        tillatt={serievalg?.tillatt ?? []}
        grense={serie ? omfangsgrense(serie) : null}
        onVelg={(omfang) => (serievalg?.handling === 'slette' ? slett(omfang) : lagre(omfang))}
        onLukk={() => settSerievalg(null)}
      />
    </>
  )
}
