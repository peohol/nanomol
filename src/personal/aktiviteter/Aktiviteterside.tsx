/**
 * Fanen «Aktiviteter» i kalenderen (`#/kalender/aktiviteter`, #701, B3, §4.2
 * i docs/personal-aktiviteter.md). Vises bare med funksjonen
 * `personal-aktiviteter` (`faner.tsx`), og serveren kontrollerer hvert kall.
 *
 * - **Mine:** de kommende aktivitetene som angår den innloggede, uke for uke,
 *   et år fram og et år til om gangen. En aktivitet hen kan endre, åpnes i
 *   redigeringen; ellers vises detaljene.
 * - **Administrer:** seriene hen kan administrere: egne, eller alle i
 *   fagmiljøet for den lokale administratoren, med målgruppe, eier,
 *   historikk og overføring av eierskapet.
 *
 * Begge er ferske med dørklokken for aktivitetene. Svarer databasen at
 * aktivitetene ikke finnes, skjules fanen (rettighetene hentes på nytt).
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import type { Aktivitetsforekomst, Aktivitetsserie } from '@delt/personal/aktiviteter'
import { addDays, isoWeek } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { Button } from '../../components/Button'
import { Fanevalg, faneId, fanepanelId } from '../../components/Fanevalg'
import { Panelstatus } from '../../components/oppsummering/Oppsummeringskort'
import { useHenting } from '../../hooks/useHenting'
import { useBevart } from '../../oppdatering/Bevaring'
import type { Faneinnhold } from '../faner'
import { tidssoneFor } from '../kalender/data'
import { KIkon, Knapp } from '../kalender/deler'
import { useDagensDato } from '../kalender/klokke'
import { dato } from '../kalender/visning'
import { AktivitetFinnesIkke, hentAdministrasjon } from './api'
import { Aktivitetsrad } from './Aktivitetsrad'
import { Aktivitetsvindu, malgruppegrunnlag, serietekst, type Aktivitetsvalg } from './Aktivitetsvindu'
import { useAktiviteter, useAktivitetsklokke } from './hent'
import { forsteFraIDag, malgruppetekst, segmenttekst } from './modell'
import { Aktivitetslogg, Overforing } from './Seriehandlinger'
import { iKategori, kategoriikon, perUke } from './visning'
import './aktiviteter.css'

/** Så mange dager fram vises først, og så mange til for hvert «Vis et år til» (høyst 400 per kall). */
export const AKTIVITETSDAGER = 366

type Del = 'mine' | 'administrer'
const DELER = [
  { id: 'mine', navn: 'Mine' },
  { id: 'administrer', navn: 'Administrer' },
] as const

export function Aktiviteterside({ fagmiljo, grunnlag }: Faneinnhold) {
  const felles = useId()
  const [del, settDel] = useBevart<Del>('aktiviteter/del', 'mine')
  const [vindu, settVindu] = useBevart<Aktivitetsvalg | null>('aktiviteter/vindu', null)
  const iDag = useDagensDato(useMemo(() => tidssoneFor(grunnlag, fagmiljo.id), [grunnlag, fagmiljo.id]))
  const [endringer, settEndringer] = useState(0)
  const endret = useCallback(() => settEndringer((n) => n + 1), [])
  return (
    <div className="gruppeside__del aktiviteter">
      <div className="aktiviteter__topp">
        <Fanevalg faner={DELER} fane={del} felles={felles} etikett="Aktiviteter" className="aktiviteter__deler" faneklasse="aktiviteter__delvalg" onVelg={settDel} />
        <Knapp ikon="aktiviteter" variant="primary" onClick={() => settVindu({ slag: 'ny', dato: iDag })}>
          Ny aktivitet
        </Knapp>
      </div>
      <div role="tabpanel" id={fanepanelId(felles, del)} aria-labelledby={faneId(felles, del)}>
        {del === 'mine' ? (
          <Mine fagmiljo={fagmiljo.id} iDag={iDag} endringer={endringer} onApne={(f) => settVindu({ slag: 'forekomst', forekomst: f })} />
        ) : (
          <Administrer fagmiljo={fagmiljo.id} iDag={iDag} grunnlag={grunnlag} endringer={endringer} onEndret={endret} onApne={settVindu} />
        )}
      </div>
      {vindu && <Aktivitetsvindu fagmiljo={fagmiljo.id} grunnlag={grunnlag} valg={vindu} onEndret={endret} onLukk={() => settVindu(null)} />}
    </div>
  )
}

/** Henter på nytt når `endringer` øker (etter en lagring her), i tillegg til dørklokken. */
function useEtterEndring(endringer: number, hentPaNytt: () => Promise<boolean>) {
  useEffect(() => {
    if (endringer) void hentPaNytt()
  }, [endringer, hentPaNytt])
}

function Mine({ fagmiljo, iDag, endringer, onApne }: { fagmiljo: string; iDag: IsoDate; endringer: number; onApne: (f: Aktivitetsforekomst) => void }) {
  const id = useId()
  const [steg, settSteg] = useState(1)
  const [tilbake, settTilbake] = useState(0)
  const [kategori, settKategori] = useBevart<string>('aktiviteter/kategori', '')
  const fra = addDays(iDag, -AKTIVITETSDAGER * tilbake)
  const til = addDays(iDag, AKTIVITETSDAGER * steg - 1)
  const tilstand = useAktiviteter(fagmiljo, fra, til)
  useEtterEndring(endringer, tilstand.hentPaNytt)
  const alle = tilstand.status === 'klar' ? tilstand.forekomster : []
  const kategorier = useMemo(() => [...new Map(alle.map((f) => [f.kategori.nokkel, f.kategori])).values()], [alle])
  const uker = useMemo(() => perUke(iKategori(alle, kategori || undefined)), [alle, kategori])
  if (tilstand.status === 'skjult') return null
  if (tilstand.status !== 'klar') return <Panelstatus innhold={tilstand.status === 'feil' ? { status: 'feil', provIgjen: tilstand.provIgjen } : { status: 'laster' }} />
  return (
    <div className="aktiviteter__mine">
      <div className="aktiviteter__filtre">
        <label className="felt__merkelapp" htmlFor={`${id}-kategori`}>
          Kategori
        </label>
        <select id={`${id}-kategori`} className="felt__inndata" value={kategori} onChange={(e) => settKategori(e.target.value)}>
          <option value="">Alle kategorier</option>
          {kategorier.map((k) => (
            <option key={k.nokkel} value={k.nokkel}>
              {k.navn}
            </option>
          ))}
        </select>
        <Button variant="subtle" onClick={() => settTilbake((n) => n + 1)}>
          Vis tidligere
        </Button>
      </div>
      {uker.length ? (
        uker.map(([uke, liste]) => (
          <section key={uke} className="minevakter__uke" aria-labelledby={`${id}-uke-${uke}`}>
            <h2 className="minevakter__ukenavn" id={`${id}-uke-${uke}`}>
              Uke {isoWeek(uke)}
              {uke.slice(0, 4) !== iDag.slice(0, 4) ? `, ${uke.slice(0, 4)}` : ''}
            </h2>
            <ul className="aktiviteter__liste">
              {liste.map((f) => (
                <Aktivitetsrad key={f.id} forekomst={f} visDato={iDag} onApne={onApne} />
              ))}
            </ul>
          </section>
        ))
      ) : (
        <p className="oppsummering__tom">Ingen aktiviteter til og med {dato.dagMnd(til)} {til.slice(0, 4)}.</p>
      )}
      <div className="minevakter__videre">
        <p className="minevakter__dempet">
          Fra {dato.dagMnd(fra)} {fra.slice(0, 4)} til og med {dato.dagMnd(til)} {til.slice(0, 4)}.
        </p>
        <Button variant="kant" onClick={() => settSteg((n) => n + 1)}>
          Vis et år til
        </Button>
      </div>
    </div>
  )
}

function Administrer({
  fagmiljo,
  iDag,
  grunnlag,
  endringer,
  onEndret,
  onApne,
}: {
  fagmiljo: string
  iDag: IsoDate
  grunnlag: Faneinnhold['grunnlag']
  endringer: number
  onEndret: () => void
  onApne: (v: Aktivitetsvalg) => void
}) {
  const til = addDays(iDag, AKTIVITETSDAGER - 1)
  const hent = useCallback(
    () => hentAdministrasjon(fagmiljo, iDag, til).catch((feil: unknown) => (feil instanceof AktivitetFinnesIkke ? null : Promise.reject(feil))),
    [fagmiljo, iDag, til],
  )
  const { tilstand, hentPaNytt } = useHenting(hent, fagmiljo)
  useEtterEndring(endringer, hentPaNytt)
  const igjen = useCallback(() => void hentPaNytt(), [hentPaNytt])
  useAktivitetsklokke(fagmiljo, igjen)
  const [handling, settHandling] = useBevart<{ slag: 'logg' | 'overfor'; serie: Aktivitetsserie } | null>('aktiviteter/handling', null)
  const stillinger = useMemo(() => malgruppegrunnlag(grunnlag).stillinger, [grunnlag])
  if (tilstand.status !== 'klar') return <Panelstatus innhold={tilstand.status === 'feil' ? { status: 'feil', provIgjen: igjen } : { status: 'laster' }} />
  const adm = tilstand.data
  if (!adm) return null
  const serier = adm.serier
    .map((s) => ({ s, neste: forsteFraIDag(s, iDag) }))
    .filter((x) => x.neste !== null)
    .sort((a, b) => (a.neste! < b.neste! ? -1 : a.neste! > b.neste! ? 1 : a.s.tittel.localeCompare(b.s.tittel, 'nb')))
  return (
    <div className="aktiviteter__administrer">
      <p className="minevakter__dempet">
        {adm.kan.administrere_alle ? 'Alle aktivitetene i fagmiljøet fra i dag.' : 'Aktivitetene du eier, fra i dag.'}
      </p>
      {serier.length === 0 ? (
        <p className="oppsummering__tom">Ingen kommende aktiviteter å administrere.</p>
      ) : (
        <ul className="aktiviteter__serier">
          {serier.map(({ s, neste }) => (
            <li key={s.id} className="aktivitetsserie">
              <div className="aktivitetsserie__hode">
                <KIkon navn={kategoriikon(s.kategori)} storrelse="ui" />
                <span className="aktivitetsserie__tittel">{s.tittel}</span>
                <span className="aktivitetsserie__kategori">{s.kategori.navn}</span>
              </div>
              <p className="aktivitetsserie__detaljer">
                {[
                  s.regel ? `${serietekst(s.start, s.regel)}, neste ${dato.relativ(neste!, iDag).toLowerCase()}` : dato.langAar(s.start),
                  segmenttekst(s),
                  malgruppetekst(s.malgruppe, stillinger),
                  adm.kan.administrere_alle ? `Eier: ${s.eier?.navn ?? 'ingen (kontoen er slettet)'}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <div className="aktivitetsserie__knapper">
                <Button variant="kant" onClick={() => onApne({ slag: 'forekomst', forekomst: tilForekomst(s, neste!) })}>
                  Endre
                </Button>
                <Button variant="subtle" onClick={() => settHandling({ slag: 'logg', serie: s })}>
                  Historikk
                </Button>
                {adm.kan.overfore && (
                  <Button variant="subtle" onClick={() => settHandling({ slag: 'overfor', serie: s })}>
                    Overfør eierskap
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {handling?.slag === 'logg' && <Aktivitetslogg fagmiljo={fagmiljo} serie={handling.serie} onLukk={() => settHandling(null)} />}
      {handling?.slag === 'overfor' && <Overforing fagmiljo={fagmiljo} serie={handling.serie} iDag={iDag} onEndret={onEndret} onLukk={() => settHandling(null)} />}
    </div>
  )
}

/** Forekomsten med den opprinnelige datoen i segmentet, slik redigeringen åpner den. */
function tilForekomst(s: Aktivitetsserie, opprinnelig: IsoDate): Aktivitetsforekomst {
  return {
    id: `${s.rot}:${opprinnelig}`,
    dato: opprinnelig,
    sluttdato: addDays(opprinnelig, s.dager - 1),
    fra: s.fra,
    til: s.til,
    tittel: s.tittel,
    beskrivelse: s.beskrivelse,
    kategori: s.kategori,
    gjentas: s.regel !== null,
    endret: false,
    omfang: s.omfang,
    kan_endre: true,
    serie: s.id,
    opprinnelig,
    revisjon: s.revisjon,
  }
}
