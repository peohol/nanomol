/**
 * Fanen «Aktiviteter» i kalenderen (`#/personal/aktiviteter`, #701, B3, §4.2
 * i docs/personal-aktiviteter.md). Vises bare med funksjonen
 * `personal-aktiviteter` (`faner.tsx`), og serveren kontrollerer hvert kall.
 *
 * - **Mine:** aktivitetene som angår den innloggede, en uke, fire uker eller
 *   resten av året om gangen, med Forrige, Neste og «I dag» som i kalenderen
 *   (#793). Aktivitetene står under dagen sin, med tiden til venstre, og ukene
 *   for seg når perioden er lengre enn én. En aktivitet hen kan endre, åpnes i
 *   redigeringen; ellers vises detaljene.
 * - **Administrer:** seriene hen kan administrere: egne, eller alle i
 *   fagmiljøet for den lokale administratoren, i et valgt tidsrom (fra i dag
 *   og et år fram først; også sjeldne serier og forekomster som er flyttet
 *   inn i det), med målgruppe, eier, historikk med gjenoppretting av
 *   tidligere versjoner (`Aktivitetshistorikk`, #957), overføring av
 *   eierskapet og de slettede forekomstene, som kan gjenopprettes. Nederst
 *   står de slettede aktivitetene (`SlettedeAktiviteter`).
 *
 * Begge har knappene «Gjentakende» og «Enkeltstående», som viser og skjuler
 * aktivitetene som gjentas og dem som står for seg selv, hver for seg (#750, #793).
 *
 * En utført kommando kan angres i meldingen nederst (`angring.tsx`). Det som
 * tas vare på over en oppdatering av appen, har fagmiljøet i navnet, og
 * vinduene holder bare identiteten og slår raden opp på nytt.
 *
 * Begge er ferske med dørklokken for aktivitetene. Svarer databasen at
 * aktivitetene ikke finnes, skjules fanen (rettighetene hentes på nytt).
 */
import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { STANDARDKATEGORIER, type Aktivitetsforekomst, type Aktivitetskategori } from '@delt/personal/aktiviteter'
import { addDays, formatDateNo, isoWeek } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { Button } from '../../components/Button'
import { Trinnbryter } from '../../components/Trinnbryter'
import { Fanevalg, faneId, fanepanelId } from '../../components/Fanevalg'
import { Panelstatus } from '../../components/oppsummering/Oppsummeringskort'
import { Ventedekke } from '../../components/venting/Ventedekke'
import { useProfil } from '../../auth/okt'
import { useHenting } from '../../hooks/useHenting'
import { useBevart, type Bevaringsform } from '../../oppdatering/Bevaring'
import { useHusket } from '../husk'
import type { Faneinnhold } from '../faner'
import { tidssoneFor } from '../kalender/data'
import { KIkon, Knapp, Periodenavigasjon, usePeriodetaster, useSmal, Visknapp } from '../kalender/deler'
import { useDagensDato } from '../kalender/klokke'
import { dato } from '../kalender/visning'
import { ALLE_KATEGORIER, Kategorivalg } from './Kategorivalg'
import { aktivitetslabel, useAktivitetsangring, type Utfort } from './angring'
import { erBortfalt, gjenopprettAktivitet, hentAdministrasjon } from './api'
import { Aktivitetsbeskrivelse } from './Aktivitetsbeskrivelse'
import { Aktivitetshistorikk, useAktivitetstekstgrunnlag } from './Aktivitetshistorikk'
import { Aktivitetsrad } from './Aktivitetsrad'
import { fridagsregelFor } from './Aktivitetsstatusvalg'
import { forekomstvalg, type Aktivitetsvalg } from './aktivitetsvalg'
import { Aktivitetsvindu, serietekst } from './Aktivitetsvindu'
import { MAKS_DAGER, useAktiviteter, useAktivitetsklokke, useBortfalt, useEtterEndring } from './hent'
import { forekomsterI, malgruppetekst, segmenttekst } from './modell'
import { Overforing } from './Seriehandlinger'
import { SlettedeAktiviteter } from './SlettedeAktiviteter'
import {
  ALLE_SLAG,
  ALT_SKJULT,
  AKTIVITETSSLAG,
  AKTIVITETSVISNINGER,
  aktivitetsperiode,
  blaAktiviteter,
  erAktivitetsvisning,
  iKategori,
  iSlag,
  kategoriikon,
  perUkeOgDag,
  slagtekst,
  type Aktivitetsslag,
  type Aktivitetsvisning,
} from './visning'
import '../kalender/kalender.css'
import './aktiviteter.css'

/** Så mange dager fram viser Administrer først (høyst 400 per kall). */
export const AKTIVITETSDAGER = 366

/**
 * Kategoriene i filteret i Mine: standardkategoriene i fast rekkefølge, så valgene ikke flytter seg når lista
 * endres, med navnet og ikonet slik de står i aktivitetene, og etter dem de andre kategoriene aktivitetene har
 * (i den rekkefølgen de kommer). En valgt kategori som ikke er blant dem (bevart over en oppdatering), står ikke.
 */
export function fanekategorier(forekomster: readonly Aktivitetsforekomst[]): Aktivitetskategori[] {
  const m = new Map<string, Aktivitetskategori>(STANDARDKATEGORIER.map((k) => [k.nokkel, k]))
  for (const f of forekomster) m.set(f.kategori.nokkel, f.kategori)
  return [...m.values()]
}

/** Slagene som vises; en bevart verdi fra en eldre versjon gir bare de slagene som fortsatt finnes. */
const SLAGFORM: Bevaringsform<Aktivitetsslag[]> = {
  lagre: (v) => v,
  les: (v) => (Array.isArray(v) ? ALLE_SLAG.filter((s) => v.includes(s)) : undefined),
}

/** Visningen som står; en ukjent bevart verdi gir uka. */
const VISNINGSFORM: Bevaringsform<Aktivitetsvisning> = {
  lagre: (v) => v,
  les: (v) => (erAktivitetsvisning(v) ? v : undefined),
}

/** Filteret som viser og skjuler gjentakende og enkeltstående aktiviteter: to knapper som slås av og på hver for seg (#793). */
function Slagvalg({ vis, onEndre }: { vis: readonly Aktivitetsslag[]; onEndre: (vis: Aktivitetsslag[]) => void }) {
  return (
    <div className="aktiviteter__slag" role="group" aria-label="Vis gjentakende og enkeltstående">
      {AKTIVITETSSLAG.map(({ verdi, navn }) => {
        const pa = vis.includes(verdi)
        return (
          <Visknapp key={verdi} vis={pa} onBytt={() => onEndre(ALLE_SLAG.filter((s) => (s === verdi ? !pa : vis.includes(s))))} hint={`${pa ? 'Skjul' : 'Vis'} ${navn.toLowerCase()} aktiviteter`}>
            {navn}
          </Visknapp>
        )
      })}
    </div>
  )
}

type Del = 'mine' | 'administrer'
const DELER = [
  { id: 'mine', navn: 'Mine' },
  { id: 'administrer', navn: 'Administrer' },
] as const

export function Aktiviteterside({ fagmiljo, grunnlag }: Faneinnhold) {
  const felles = useId()
  const [del, settDel] = useHusket<Del>('aktiviteter/del', 'mine')
  const [vindu, settVindu] = useBevart<Aktivitetsvalg | null>(`aktiviteter/${fagmiljo.id}/vindu`, null)
  const iDag = useDagensDato(useMemo(() => tidssoneFor(grunnlag, fagmiljo.id), [grunnlag, fagmiljo.id]))
  const [endringer, settEndringer] = useState(0)
  const endret = useCallback(() => settEndringer((n) => n + 1), [])
  const { utfort, melding } = useAktivitetsangring(fagmiljo.id, endret)
  const lukk = useCallback(() => settVindu(null), [settVindu])
  const [slag, settSlag] = useHusket<Aktivitetsslag[]>(`aktiviteter/${fagmiljo.id}/slag`, () => [...ALLE_SLAG], SLAGFORM)
  const slagvalg = <Slagvalg vis={slag} onEndre={settSlag} />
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
          <Mine fagmiljo={fagmiljo.id} iDag={iDag} endringer={endringer} slag={slag} slagvalg={slagvalg} onApne={(f) => settVindu(forekomstvalg(f))} />
        ) : (
          <Administrer fagmiljo={fagmiljo.id} iDag={iDag} grunnlag={grunnlag} endringer={endringer} slag={slag} slagvalg={slagvalg} onEndret={endret} onUtfort={utfort} onApne={settVindu} />
        )}
      </div>
      {vindu && <Aktivitetsvindu fagmiljo={fagmiljo.id} grunnlag={grunnlag} valg={vindu} onEndret={endret} onUtfort={utfort} onLukk={lukk} />}
      {melding}
    </div>
  )
}

/** Slagene som vises, og filteret for dem, delt av Mine og Administrer. */
interface Slagfilter {
  slag: readonly Aktivitetsslag[]
  slagvalg: ReactNode
}

function Mine({
  fagmiljo,
  iDag,
  endringer,
  slag,
  slagvalg,
  onApne,
}: { fagmiljo: string; iDag: IsoDate; endringer: number; onApne: (f: Aktivitetsforekomst) => void } & Slagfilter) {
  const id = useId()
  const smal = useSmal()
  const [visning, settVisning] = useHusket<Aktivitetsvisning>(`aktiviteter/${fagmiljo}/visning`, 'uke', VISNINGSFORM)
  // Uten et valgt anker følger perioden dagen, også når datoen skifter.
  const [lagretAnker, settAnker] = useHusket<IsoDate | null>(`aktiviteter/${fagmiljo}/anker`, null)
  const anker = lagretAnker ?? iDag
  const p = aktivitetsperiode(visning, anker, iDag)
  const [kategori, settKategori] = useHusket<string>(`aktiviteter/${fagmiljo}/kategori`, '')
  const tilstand = useAktiviteter(fagmiljo, p.fra, p.til)
  useEtterEndring(endringer, tilstand.hentPaNytt)
  const bla = (retning: 1 | -1) => settAnker(blaAktiviteter(visning, anker, retning))
  const tilIDag = () => settAnker(null)
  usePeriodetaster(bla, tilIDag, Object.fromEntries(AKTIVITETSVISNINGER.map((v) => [v.tast.toLowerCase(), () => settVisning(v.verdi)])))
  const klar = tilstand.status === 'klar' ? tilstand : null
  const alle = klar?.forekomster ?? []
  const kategorier = useMemo(() => fanekategorier(alle), [alle])
  // En bevart kategori som ikke lenger finnes, gir alle, ikke en tom liste uten noe valgt.
  const valgt = kategori ? kategorier.find((k) => k.nokkel === kategori) : undefined
  // Mens en ny periode hentes, står den forrige (dempet) til den nye er her, så lista ikke blinker.
  // Feiler hentingen, er tilstanden `feil` med «Prøv igjen» (`useAktiviteter`), og den forrige står ikke lenger.
  const vist = { fra: klar?.fra ?? p.fra, til: klar?.til ?? p.til }
  const henter = vist.fra !== p.fra || vist.til !== p.til
  const uker = useMemo(
    () => perUkeOgDag(iSlag(iKategori(alle, valgt?.nokkel), slag, (f) => f.gjentas), vist.fra, vist.til),
    [alle, valgt, slag, vist.fra, vist.til],
  )
  const hva = slagtekst(slag)
  if (tilstand.status === 'skjult') return null
  return (
    <div className="gruppeside__del aktiviteter__mine">
      <div className="kal__verktoy">
        <Periodenavigasjon vist={p} today={iDag} onBla={bla} onIDag={tilIDag} />
        <Trinnbryter<Aktivitetsvisning>
          etikett="Vis"
          valg={AKTIVITETSVISNINGER.map((v) => ({ verdi: v.verdi, merke: v.tekst, tast: smal ? undefined : v.tast }))}
          verdi={visning}
          onVelg={settVisning}
        />
      </div>
      <div className="aktiviteter__filtre">
        <Kategorivalg kategorier={kategorier} verdi={valgt?.nokkel ?? ALLE_KATEGORIER} onVelg={settKategori} medAlle etikett="Vis kategori" />
        {slagvalg}
      </div>
      {/* En tom forrige periode sier ingenting om den nye: da står lastingen, ikke «Ingen aktiviteter i …». */}
      {!klar || (henter && !uker.length) ? (
        <Panelstatus innhold={tilstand.status === 'feil' ? { status: 'feil', provIgjen: tilstand.provIgjen } : { status: 'laster' }} />
      ) : uker.length ? (
        <Ventedekke className="aktiviteter__perioden" henter={henter} tekst="Henter aktivitetene …">
          {uker.map(([uke, dager]) => (
            <section key={uke} className="aktiviteter__uke" aria-labelledby={visning === 'uke' ? undefined : `${id}-uke-${uke}`}>
              {/* I ukesvisningen er uka tittelen over; ellers står hver uke for seg. */}
              {visning === 'uke' ? null : (
                <h3 className="aktiviteter__ukenavn" id={`${id}-uke-${uke}`}>
                  Uke {isoWeek(uke)}
                  {uke.slice(0, 4) !== iDag.slice(0, 4) ? `, ${uke.slice(0, 4)}` : ''}
                </h3>
              )}
              {dager.map(({ dag, forekomster }) => (
                <section key={dag} className="aktiviteter__dag" aria-labelledby={`${id}-dag-${dag}`} data-idag={dag === iDag ? '' : undefined}>
                  <h4 className="aktiviteter__dagnavn" id={`${id}-dag-${dag}`}>
                    {dagstittel(dag, iDag)}
                  </h4>
                  <ul className="aktiviteter__liste">
                    {forekomster.map((f) => (
                      <Aktivitetsrad key={f.id} forekomst={f} dag={dag} tidForan onApne={onApne} />
                    ))}
                  </ul>
                </section>
              ))}
            </section>
          ))}
        </Ventedekke>
      ) : (
        <p className="oppsummering__tom">
          {hva === null ? ALT_SKJULT : `Ingen ${hva}${valgt ? ` i kategorien ${valgt.navn}` : ''} i ${p.tittel.toLowerCase()}.`}
        </p>
      )}
    </div>
  )
}

/** «I dag, mandag 7. desember», «I morgen, …», ellers «Onsdag 9. desember». */
function dagstittel(dag: IsoDate, iDag: IsoDate): string {
  const lang = dato.lang(dag)
  if (dag === iDag) return `I dag, ${lang.toLowerCase()}`
  if (dag === addDays(iDag, 1)) return `I morgen, ${lang.toLowerCase()}`
  return lang
}

function Administrer({
  fagmiljo,
  iDag,
  grunnlag,
  endringer,
  slag,
  slagvalg,
  onEndret,
  onUtfort,
  onApne,
}: Slagfilter & {
  fagmiljo: string
  iDag: IsoDate
  grunnlag: Faneinnhold['grunnlag']
  endringer: number
  onEndret: () => void
  onUtfort: Utfort
  onApne: (v: Aktivitetsvalg) => void
}) {
  const id = useId()
  const [periode, settPeriode] = useBevart<{ fra: IsoDate; til: IsoDate } | null>(`aktiviteter/${fagmiljo}/periode`, null)
  const fra = periode?.fra ?? iDag
  const til = periode?.til ?? addDays(iDag, AKTIVITETSDAGER - 1)
  const hent = useCallback(
    () => hentAdministrasjon(fagmiljo, fra, til).catch((feil: unknown) => (erBortfalt(feil) ? null : Promise.reject(feil))),
    [fagmiljo, fra, til],
  )
  // Et svar for en annen innlogging vises aldri, og uten tilgang står ingenting av det som ble vist før, igjen.
  const bruker = useProfil().id
  const { tilstand, hentPaNytt } = useHenting(hent, bruker ? `${fagmiljo}:${bruker}` : null)
  useBortfalt(tilstand.status === 'klar' && tilstand.data === null)
  useEtterEndring(endringer, hentPaNytt)
  const igjen = useCallback(() => void hentPaNytt(), [hentPaNytt])
  useAktivitetsklokke(fagmiljo, igjen)
  // Bare identiteten tas vare på; raden slås opp i det som er hentet, og handlingen lukkes når den er borte.
  const [handling, settHandling] = useBevart<{ slag: 'logg' | 'overfor'; serie: string } | null>(`aktiviteter/${fagmiljo}/handling`, null)
  const [feil, settFeil] = useState<string | null>(null)
  const tekstgrunnlag = useAktivitetstekstgrunnlag(grunnlag, fagmiljo, iDag)
  const stillinger = tekstgrunnlag.stillinger
  const adm = tilstand.status === 'klar' ? tilstand.data : null
  // Fridagene gjentakelsene hopper over, så listen viser de samme datoene som kalenderen (#1159).
  const hopper = useMemo(() => fridagsregelFor(grunnlag), [grunnlag])
  // Radene med forekomster i tidsrommet, og de med forekomster som er slettet der (de kan gjenopprettes, også når
  // ingen annen forekomst er igjen, og også på en tidligere dato, §13).
  const serier = useMemo(
    () =>
      iSlag(adm?.serier ?? [], slag, (s) => s.regel !== null)
        .map((s) => ({
          s,
          forekomster: forekomsterI(s, fra, til, hopper),
          slettede: s.unntak.filter((u) => u.art === 'slettet' && u.dato >= fra && u.dato <= til),
        }))
        .filter((x) => x.forekomster.length > 0 || x.slettede.length > 0)
        .map((x) => ({ ...x, forste: x.forekomster[0]?.dato ?? x.slettede[0]!.dato }))
        .sort((a, b) => (a.forste < b.forste ? -1 : a.forste > b.forste ? 1 : a.s.tittel.localeCompare(b.s.tittel, 'nb'))),
    [adm, fra, til, slag, hopper],
  )
  const hva = slagtekst(slag)
  const valgt = handling ? adm?.serier.find((s) => s.id === handling.serie) : undefined
  const borte = handling !== null && adm !== null && !valgt
  useEffect(() => {
    if (borte) settHandling(null)
  }, [borte, settHandling])
  const settFra = (d: IsoDate) => settPeriode({ fra: d, til: til < d ? d : til > addDays(d, MAKS_DAGER - 1) ? addDays(d, MAKS_DAGER - 1) : til })
  const settTil = (d: IsoDate) => settPeriode({ fra: fra > d ? d : fra < addDays(d, -(MAKS_DAGER - 1)) ? addDays(d, -(MAKS_DAGER - 1)) : fra, til: d })
  const gjenopprett = async (s: (typeof serier)[number]['s'], dato: IsoDate) => {
    settFeil(null)
    try {
      const svar = await gjenopprettAktivitet(fagmiljo, { serie: s.id, revisjon: s.revisjon }, dato)
      onEndret()
      onUtfort(svar, aktivitetslabel('Gjenopprettet', s.tittel), `${s.tittel} ${formatDateNo(dato)} er gjenopprettet.`)
    } catch (e) {
      settFeil(e instanceof Error ? e.message : 'Noe gikk galt. Prøv igjen.')
      onEndret()
    }
  }
  if (tilstand.status !== 'klar') return <Panelstatus innhold={tilstand.status === 'feil' ? { status: 'feil', provIgjen: igjen } : { status: 'laster' }} />
  if (!adm) return null
  return (
    <div className="aktiviteter__administrer">
      <div className="aktiviteter__filtre">
        <label className="felt__merkelapp" htmlFor={`${id}-fra`}>
          Fra
        </label>
        <input id={`${id}-fra`} type="date" className="felt__inndata" value={fra} onChange={(e) => e.target.value && settFra(e.target.value)} />
        <label className="felt__merkelapp" htmlFor={`${id}-til`}>
          Til og med
        </label>
        <input id={`${id}-til`} type="date" className="felt__inndata" value={til} min={fra} onChange={(e) => e.target.value && settTil(e.target.value)} />
        {periode ? (
          <Button variant="subtle" onClick={() => settPeriode(null)}>
            Fra i dag
          </Button>
        ) : null}
        {slagvalg}
      </div>
      <p className="aktiviteter__dempet">
        {adm.kan.administrere_alle ? 'Alle aktivitetene i fagmiljøet' : 'Aktivitetene du eier'} fra {dato.dagMnd(fra)} {fra.slice(0, 4)} til og med {dato.dagMnd(til)}{' '}
        {til.slice(0, 4)}.
      </p>
      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}
      {serier.length === 0 ? (
        <p className="oppsummering__tom">{hva === null ? ALT_SKJULT : `Ingen ${hva} å administrere i tidsrommet.`}</p>
      ) : (
        <ul className="aktiviteter__serier">
          {serier.map(({ s, forekomster, slettede }) => {
            const neste = forekomster.find((f) => f.dato >= iDag) ?? forekomster[0]
            return (
              <li key={s.id} className="aktivitetsserie">
                <div className="aktivitetsserie__hode">
                  <KIkon navn={kategoriikon(s.kategori)} storrelse="ui" />
                  <span className="aktivitetsserie__tittel">{s.tittel}</span>
                  <span className="aktivitetsserie__kategori">{s.kategori.navn}</span>
                </div>
                <Aktivitetsbeskrivelse tekst={s.beskrivelse} className="aktivitetsserie__beskrivelse" />
                <p className="aktivitetsserie__detaljer">
                  {[
                    s.regel
                      ? [serietekst(s.start, s.regel), neste ? `${neste.dato >= iDag ? 'neste' : 'første'} ${dato.relativ(neste.dato, iDag).toLowerCase()}` : null].filter(Boolean).join(', ')
                      : dato.langAar(s.start),
                    s.opprinnelig ? `Flyttet fra ${formatDateNo(s.opprinnelig)}, står for seg selv` : segmenttekst(s),
                    malgruppetekst(s.malgruppe, stillinger),
                    adm.kan.administrere_alle ? `Eier: ${s.eier?.navn ?? 'ingen (kontoen er slettet)'}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {slettede.length ? (
                  <div className="aktivitetsserie__slettede">
                    <span className="aktiviteter__dempet">Slettet:</span>
                    {slettede.map((u) => (
                      <Button key={u.dato} variant="subtle" onClick={() => void gjenopprett(s, u.dato)} aria-label={`Gjenopprett ${s.tittel} ${dato.langAar(u.dato)}`}>
                        {formatDateNo(u.dato)} · Gjenopprett
                      </Button>
                    ))}
                  </div>
                ) : null}
                <div className="aktivitetsserie__knapper">
                  {neste && (
                    <Button variant="kant" onClick={() => onApne({ slag: 'forekomst', id: `${s.rot}:${neste.opprinnelig}`, dato: neste.dato })}>
                      Endre
                    </Button>
                  )}
                  <Button variant="subtle" onClick={() => settHandling({ slag: 'logg', serie: s.id })}>
                    Historikk
                  </Button>
                  {adm.kan.overfore && (
                    <Button variant="subtle" onClick={() => settHandling({ slag: 'overfor', serie: s.id })}>
                      Overfør eierskap
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <SlettedeAktiviteter fagmiljo={fagmiljo} g={tekstgrunnlag} alle={adm.kan.administrere_alle} endringer={endringer} onEndret={onEndret} onUtfort={onUtfort} />
      {valgt && handling?.slag === 'logg' && (
        <Aktivitetshistorikk
          fagmiljo={fagmiljo}
          rot={valgt.rot}
          tittel={valgt.tittel}
          revisjon={valgt.revisjon}
          g={tekstgrunnlag}
          onEndret={onEndret}
          onUtfort={onUtfort}
          onLukk={() => settHandling(null)}
        />
      )}
      {valgt && handling?.slag === 'overfor' && (
        <Overforing fagmiljo={fagmiljo} serie={valgt} iDag={iDag} onEndret={onEndret} onUtfort={onUtfort} onLukk={() => settHandling(null)} />
      )}
    </div>
  )
}
