/**
 * Fanen «Ferie» (`#/personal/ferie`, #1041, docs/personal.md §6.6), bare for
 * de ferieansvarlige med funksjonen `personal-ferie` (`faner.tsx`); serveren
 * kontrollerer ferieansvaret på hvert kall.
 *
 * Ferieønskene som ikke er behandlet: hvert forløp av Ønske om fri (eller av
 * ferie medarbeideren har lagt inn selv uten godkjenning) er ett ønske, med
 * navnet, datoene, arbeidsdagene, merknaden og en lenke til dagen i
 * kalenderen. Den foreløpige vurderingen (Ikke vurdert, Godkjenn, Avvis)
 * lagres med en gang, er felles for de ferieansvarlige og har ingen virkning
 * før den samlede bekreftelsen i linjen nederst.
 */
import { useCallback, useId, useMemo, useState, type ReactNode } from 'react'
import { statusIArt, type Feriescenario, type Onskeart, type Onskedel, type Vurdering } from '@delt/personal/ferie'
import { datospenn } from '@delt/personal/forlop'
import type { IsoDate, StatusDefinition } from '@delt/personal/types'
import { Button } from '../../components/Button'
import { Fanevalg, faneId, fanepanelId } from '../../components/Fanevalg'
import { Trinnbryter } from '../../components/Trinnbryter'
import { Ventefelt } from '../../components/venting/Ventefelt'
import { personaladresse } from '../../domain/rute'
import { useBevart, type Bevaringsform } from '../../oppdatering/Bevaring'
import { Datofelt } from '../Datofelt'
import type { Faneinnhold } from '../faner'
import { useHusket } from '../husk'
import { liste, objekt, tekst, tidssoneFor } from '../kalender/data'
import { Avatar, KIkon, Knapp, StatusIkon } from '../kalender/deler'
import { useDagensDato } from '../kalender/klokke'
import { opphavstid } from '../kalender/statusopphav'
import { lesMedarbeidergrunnlag, TIDLIGERE_MEDARBEIDER } from '../medarbeidere/modell'
import { Profilbilder } from '../profilbilder'
import { hentFeriesaker, type Ferieonske } from './api'
import { Feriearkiv } from './Feriearkiv'
import { Ferieendringer, type Ferievisning } from './Ferieendringer'
import { hentetidsrom, horisont, kritiskeGodkjenninger, regnesTil, simuler, tilSimulering, useBemanningsgrunnlag } from './bemanning'
import { Feriebekreftelse } from './Feriebekreftelse'
import { Ferietidslinje } from './Ferietidslinje'
import { Onskemeny } from './Oppdeling'
import { tidslinjedager } from './tidslinje'
import { SCENARIOER, Sarbareperioder } from './Sarbareperioder'
import { useFerie, useFerieoppslag, type Ferietilstand, type Lokalvurdering } from './hent'
import {
  antall,
  brodagerI,
  delene,
  delerFor,
  delspenn,
  erFiltrert,
  GRUPPERINGER,
  ONSKEVISNINGER,
  type Onskevisning,
  grupper,
  onskenokkel,
  passer,
  tilBekreftelse,
  UTEN_FILTER,
  ALLE_UTVALG,
  artnavn,
  stor,
  utvalgene,
  valgFor,
  type Feriefilter,
  type Gruppering,
  type Utvalg,
  type Vurderingsfilter,
} from './modell'
import { Vurderingsvalg } from './Vurderingsvalg'
import './ferie.css'

const VURDERINGSFILTER: readonly { verdi: Vurderingsfilter; merke: string }[] = [
  { verdi: 'alle', merke: 'Alle vurderinger' },
  { verdi: 'ingen', merke: 'Ikke vurdert' },
  { verdi: 'godkjenn', merke: 'Godkjenn' },
  { verdi: 'avvis', merke: 'Avvis' },
]

const erDato = (v: unknown): v is IsoDate | '' => v === '' || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))
const FILTERFORM: Bevaringsform<Feriefilter> = {
  lagre: (v) => v,
  les: (v) => {
    const o = objekt(v)
    return erDato(o.fra) && erDato(o.til) && VURDERINGSFILTER.some((f) => f.verdi === o.vurdering) && typeof o.medarbeider === 'string'
      ? { fra: o.fra, til: o.til, vurdering: o.vurdering as Vurderingsfilter, medarbeider: o.medarbeider }
      : undefined
  },
}
const enAv =
  <T extends string>(lov: readonly { verdi: T }[]): Bevaringsform<T> => ({
    lagre: (v) => v,
    les: (v) => lov.find((x) => x.verdi === v)?.verdi,
  })

/** Statusene i oppsettet som gjelder nå, etter ID-en. */
function statuserI(svar: Readonly<Record<string, unknown>>): Map<string, StatusDefinition> {
  const regelsett = liste(svar.regelsett)
  return new Map((liste(objekt(regelsett[regelsett.length - 1]).statuses) as StatusDefinition[]).map((s) => [s.id, s]))
}

type Del = 'onsker' | 'endringer' | 'arkiv'
const DELER: readonly { verdi: Del; navn: string }[] = [
  { verdi: 'onsker', navn: 'Ferieønsker' },
  { verdi: 'endringer', navn: 'Endringer' },
  { verdi: 'arkiv', navn: 'Arkiv' },
]

/** Et diskret tall etter navnet på underfanen, med det skjermleseren skal si. */
function Antallmerke({ n, hva }: { n: number; hva: string }) {
  if (!n) return null
  return (
    <span className="ferie__antallmerke">
      <span aria-hidden="true">{n}</span>
      <span className="kun-skjermleser">, {n} {hva}</span>
    </span>
  )
}

export function Ferieside({ fagmiljo, grunnlag, hentPaNytt: hentGrunnlag }: Faneinnhold) {
  const felles = useId()
  const meg = tekst(grunnlag.svar.meg)
  const tidssone = useMemo(() => tidssoneFor(grunnlag, fagmiljo.id), [grunnlag, fagmiljo.id])
  const iDag = useDagensDato(tidssone)
  const medarbeidere = useMemo(() => lesMedarbeidergrunnlag(grunnlag).medarbeidere, [grunnlag])
  const navn = useCallback((m: string | null) => medarbeidere.find((x) => x.id === m)?.navn ?? TIDLIGERE_MEDARBEIDER, [medarbeidere])
  const bortfalt = useCallback(() => void hentGrunnlag(), [hentGrunnlag])
  const ferie = useFerie(fagmiljo.id, meg, bortfalt)
  const saker = useFerieoppslag(
    fagmiljo.id,
    fagmiljo.id,
    useCallback(() => hentFeriesaker(fagmiljo.id), [fagmiljo.id]),
    bortfalt,
  )
  const [del, settDel] = useHusket<Del>(`ferie/${fagmiljo.id}/del`, 'onsker', enAv(DELER))
  const ubehandlede = ferie.onsker.filter((o) => o.art === 'onske').length
  const endringer = saker.tilstand.status === 'klar' ? saker.tilstand.data.length : 0
  const faner = [
    { id: 'onsker' as const, navn: 'Ferieønsker', merke: <Antallmerke n={ubehandlede} hva="ubehandlede" /> },
    { id: 'endringer' as const, navn: 'Endringer', merke: <Antallmerke n={endringer} hva="til oppfølging" /> },
    { id: 'arkiv' as const, navn: 'Arkiv' },
  ]
  const bro = useMemo(() => brodagerI(grunnlag, fagmiljo.id, iDag), [grunnlag, fagmiljo.id, iDag])
  const statuser = useMemo(() => statuserI(grunnlag.svar), [grunnlag.svar])
  const navnPaArt = useCallback((art: Onskeart) => artnavn(art, (s) => statuser.get(s)?.name), [statuser])
  const visning = { fagmiljo: fagmiljo.id, navn, iDag, bro, tidssone, artnavn: navnPaArt, onBortfalt: bortfalt }
  return (
    <Profilbilder medarbeidere={medarbeidere}>
      <div className="gruppeside__del ferie">
        <Fanevalg faner={faner} fane={del} felles={felles} etikett="Ferie" className="ferie__deler" faneklasse="ferie__delvalg" onVelg={settDel} />
        <div role="tabpanel" id={fanepanelId(felles, del)} aria-labelledby={faneId(felles, del)} className="ferie__del-innhold">
          {del === 'onsker' ? (
            <Ferieonsker grunnlag={grunnlag} ferie={ferie} statuser={statuser} {...visning} />
          ) : del === 'endringer' ? (
            <Ferieendringer saker={saker.tilstand} hentPaNytt={saker.hentPaNytt} {...visning} />
          ) : (
            <Feriearkiv {...visning} />
          )}
        </div>
      </div>
    </Profilbilder>
  )
}

/** «Ferieønsker»: lista med vurderingene og den samlede bekreftelsen. */
function Ferieonsker({
  fagmiljo: fagmiljoId,
  grunnlag,
  ferie,
  navn,
  iDag,
  bro,
  tidssone,
  artnavn: navnPaArt,
  statuser,
  onBortfalt: hentGrunnlag,
}: Ferievisning & { grunnlag: Faneinnhold['grunnlag']; ferie: Ferietilstand; statuser: ReadonlyMap<string, StatusDefinition> }) {
  const id = useId()
  const fagmiljo = { id: fagmiljoId }

  const [utvalg, settUtvalg] = useHusket<Utvalg>(`ferie/${fagmiljo.id}/utvalg`, ALLE_UTVALG, enAv(utvalgene(false)))
  const [gruppering, settGruppering] = useHusket<Gruppering>(`ferie/${fagmiljo.id}/gruppering`, 'medarbeider', enAv(GRUPPERINGER))
  const [filter, settFilter] = useBevart<Feriefilter>(`ferie/${fagmiljo.id}/filter`, UTEN_FILTER, FILTERFORM)
  const [bekrefter, settBekrefter] = useState(false)
  const [kvittering, settKvittering] = useState<string | null>(null)

  const synlig = useCallback((o: Ferieonske) => passer(o, utvalg, filter), [utvalg, filter])
  const viste = useMemo(() => ferie.onsker.filter(synlig), [ferie.onsker, synlig])
  const gruppene = useMemo(() => grupper(viste, gruppering, navn), [viste, gruppering, navn])
  const grunnlaget = useMemo(() => tilBekreftelse(ferie.onsker, synlig, iDag), [ferie.onsker, synlig, iDag])
  const medOnsker = useMemo(() => [...new Set(ferie.onsker.map((o) => o.medarbeider))].sort((a, b) => navn(a).localeCompare(navn(b), 'nb')), [ferie.onsker, navn])
  const oppsett = ferie.tilstand.status === 'klar' ? ferie.tilstand.data.oppsett : null
  const utvalgsvalg = utvalgene(!!oppsett?.approvalStatuses?.length)

  // Bemanningen: simulert i nettleseren fra kalenderen, med valgene som vises (#1047).
  const [scenario, settScenario] = useHusket<Feriescenario>(`ferie/${fagmiljo.id}/scenario`, 'forelopige', enAv(SCENARIOER))
  const [sarbareApen, settSarbareApen] = useHusket<boolean>(`ferie/${fagmiljo.id}/sarbare`, true)
  const [visning, settVisning] = useHusket<Onskevisning>(`ferie/${fagmiljo.id}/visning`, 'liste', enAv(ONSKEVISNINGER))
  const [apnet, settApnet] = useState<string | null>(null)
  const tidsrom = horisont(iDag, ferie.onsker)
  // Kalenderen hentes også for dagene tidslinjen viser, med alle ønskene, så et filter ikke gir en ny henting.
  const hentes = hentetidsrom(tidsrom, tidslinjedager(ferie.onsker))
  const kalenderen = useBemanningsgrunnlag(fagmiljo.id, grunnlag, hentes.fra, hentes.til, iDag, hentGrunnlag)
  const simulerte = useMemo(() => tilSimulering(ferie.onsker), [ferie.onsker])
  const bemanning = useMemo(() => {
    if (kalenderen.status !== 'klar' || !kalenderen.data) return null
    const s = kalenderen.data.state
    const { til, avkortet } = regnesTil(tidsrom.til, kalenderen.data)
    return { alle: simuler(s, simulerte, 'alle', iDag, til), forelopige: simuler(s, simulerte, 'forelopige', iDag, til), avkortet }
  }, [kalenderen, simulerte, iDag, tidsrom.til])
  const kritiske = bemanning ? kritiskeGodkjenninger(bemanning.forelopige, simulerte) : 0
  const harGrupper = !!bemanning?.alle.grupper.length
  const dagene = useMemo(() => tidslinjedager(viste), [viste])

  if (ferie.tilstand.status === 'laster') return <Ventefelt tekst="Henter ferieønskene …" />
  if (ferie.tilstand.status === 'feil')
    return (
      <div className="gruppeside__del">
        <p className="skjemafeil" role="alert">
          {ferie.tilstand.melding}
        </p>
        <div>
          <Button variant="kant" onClick={() => void ferie.hentPaNytt()}>
            Prøv igjen
          </Button>
        </div>
      </div>
    )

  const ikkeVurdert = viste.filter((o) => valgFor(o) === 'ingen').length
  const onskerad = (o: Ferieonske, visNavn: boolean) => {
    const k = onskenokkel(o)
    return (
      <Onskerad
        key={k}
        o={o}
        lokal={ferie.lokale.get(k)}
        visNavn={visNavn}
        navn={navn}
        status={oppsett ? statuser.get(statusIArt(oppsett, o.art)) : undefined}
        artnavn={navnPaArt}
        iDag={iDag}
        tidssone={tidssone}
        onVurder={ferie.vurder}
      />
    )
  }
  return (
    <>
        {!oppsett && <p className="felt__hjelp">Oppsettet har ikke ferieplanlegging. En lokal administrator kan slå den på under Regler.</p>}
        {/* Hver bryter med navnet sitt synlig (#1111): «Sårbare perioder» viser til «Bemanning». */}
        <div className="ferie__verktoy">
          <Navngitt navn="Visning">
            <Trinnbryter etikett="Visning" valg={ONSKEVISNINGER} verdi={visning} onVelg={settVisning} />
          </Navngitt>
          <Navngitt navn="Vis">
            <Trinnbryter etikett="Vis" valg={utvalgsvalg} verdi={utvalg} onVelg={settUtvalg} />
          </Navngitt>
          {visning === 'liste' && (
            <Navngitt navn="Grupper etter">
              <Trinnbryter etikett="Grupper etter" valg={GRUPPERINGER} verdi={gruppering} onVelg={settGruppering} />
            </Navngitt>
          )}
          {harGrupper && (
            <Navngitt navn="Bemanning">
              <Trinnbryter etikett="Bemanning" valg={SCENARIOER} verdi={scenario} onVelg={settScenario} />
            </Navngitt>
          )}
        </div>
        <details className="ferie__filtre" open={erFiltrert(filter) || undefined}>
          <summary>
            <KIkon navn="search" storrelse="ui" /> Filtre{erFiltrert(filter) ? ' (på)' : ''}
          </summary>
          <div className="ferie__filterfelt">
            <label className="felt">
              <span className="felt__etikett">Fra</span>
              <Datofelt value={filter.fra} onChange={(e) => settFilter((f) => ({ ...f, fra: e.target.value }))} />
            </label>
            <label className="felt">
              <span className="felt__etikett">Til</span>
              <Datofelt value={filter.til} min={filter.fra || undefined} onChange={(e) => settFilter((f) => ({ ...f, til: e.target.value }))} />
            </label>
            <label className="felt">
              <span className="felt__etikett">Vurdering</span>
              <select className="felt__inndata" value={filter.vurdering} onChange={(e) => settFilter((f) => ({ ...f, vurdering: e.target.value as Vurderingsfilter }))}>
                {VURDERINGSFILTER.map((v) => (
                  <option key={v.verdi} value={v.verdi}>
                    {v.merke}
                  </option>
                ))}
              </select>
            </label>
            <label className="felt">
              <span className="felt__etikett">Medarbeider</span>
              <select className="felt__inndata" value={filter.medarbeider} onChange={(e) => settFilter((f) => ({ ...f, medarbeider: e.target.value }))}>
                <option value="">Alle</option>
                {medOnsker.map((m) => (
                  <option key={m} value={m}>
                    {navn(m)}
                  </option>
                ))}
              </select>
            </label>
            {erFiltrert(filter) && (
              <Button variant="subtle" onClick={() => settFilter(UTEN_FILTER)}>
                Nullstill filtrene
              </Button>
            )}
          </div>
        </details>

        {bemanning && (
          <Sarbareperioder
            bemanning={bemanning}
            scenario={scenario}
            apen={sarbareApen}
            onApen={settSarbareApen}
            iDag={iDag}
            avkortet={bemanning.avkortet}
            onVelg={(p) => settFilter((f) => ({ ...f, fra: p.fra, til: p.til }))}
          />
        )}
        {kalenderen.status === 'feil' && <p className="felt__hjelp">Bemanningen kunne ikke regnes: {kalenderen.melding}</p>}

        {ferie.melding && (
          <p className="ferie__melding" role="status">
            {ferie.melding}{' '}
            <Button variant="subtle" onClick={ferie.lukkMelding}>
              OK
            </Button>
          </p>
        )}
        {kvittering && (
          <p className="ferie__melding ferie__melding--ok" role="status">
            <KIkon navn="yes" storrelse="ui" /> {kvittering}{' '}
            <Button variant="subtle" onClick={() => settKvittering(null)}>
              OK
            </Button>
          </p>
        )}

        <p className="ferie__antall" aria-live="polite">
          {viste.length === 0
            ? ferie.onsker.length === 0
              ? 'Ingen ferieønsker venter på behandling.'
              : 'Ingen ønsker passer utvalget og filtrene.'
            : `${antall(viste.length, 'ønske', 'ønsker')}, ${ikkeVurdert} ikke vurdert${viste.length < ferie.onsker.length ? ` · ${ferie.onsker.length - viste.length} skjult av utvalget eller filtrene` : ''}`}
          {/* Veien til de skjulte (#1111): begge slagene, uten filtre. */}
          {viste.length < ferie.onsker.length && (
            <>
              {' '}
              <Button variant="subtle" onClick={() => (settUtvalg(ALLE_UTVALG), settFilter(UTEN_FILTER))}>
                Vis alle
              </Button>
            </>
          )}
        </p>

        {visning === 'tidslinje' && dagene ? (
          kalenderen.status === 'klar' && kalenderen.data ? (
            <Ferietidslinje
              state={kalenderen.data.state}
              onsker={viste}
              godkjente={kalenderen.data.godkjente}
              dager={dagene}
              komplett={kalenderen.data.komplett}
              bemanning={bemanning?.[scenario] ?? null}
              statusFor={(art: Onskeart) => (oppsett ? statuser.get(statusIArt(oppsett, art)) : undefined)}
              artnavn={navnPaArt}
              iDag={iDag}
              bro={bro}
              navn={navn}
              valgt={apnet}
              onVelg={settApnet}
              onVisFra={(fra) => settFilter((f) => ({ ...f, fra, til: '' }))}
              detalj={(() => {
                const o = viste.find((x) => onskenokkel(x) === apnet)
                return o && <ul className="ferie__liste ferie__tl-detalj">{onskerad(o, true)}</ul>
              })()}
            />
          ) : kalenderen.status === 'laster' ? (
            <Ventefelt tekst="Henter kalenderen …" />
          ) : null
        ) : (
          gruppene.map((g) => (
            <section key={g.nokkel} className="ferie__gruppe" aria-labelledby={`${id}-${g.nokkel}`}>
              <h2 id={`${id}-${g.nokkel}`} className="ferie__gruppetittel">
                {gruppering === 'medarbeider' && <Avatar navn={g.tittel} id={g.nokkel} />}
                {g.tittel}
              </h2>
              <ul className="ferie__liste">{g.onsker.map((o) => onskerad(o, gruppering !== 'medarbeider'))}</ul>
            </section>
          ))
        )}

        {grunnlaget.vurderinger.length > 0 && (
          <div className="ferie__bunn" role="region" aria-label="Bekreftelse">
            <span className="ferie__teller">
              <span>
                <KIkon navn="yes" storrelse="ui" /> {antall(grunnlaget.godkjent, 'godkjenning', 'godkjenninger')}
              </span>
              <span>
                <KIkon navn="no" storrelse="ui" /> {antall(grunnlaget.avvist, 'avvisning', 'avvisninger')}
              </span>
            </span>
            <Knapp variant="primary" ikon="send" disabled={ferie.ulagret} data-hint={ferie.ulagret ? 'Venter til vurderingene er lagret' : undefined} onClick={() => settBekrefter(true)}>
              Bekreft
            </Knapp>
          </div>
        )}
        <Feriebekreftelse
          apen={bekrefter}
          fagmiljo={fagmiljo.id}
          grunnlag={grunnlaget}
          onsker={ferie.onsker}
          navn={navn}
          artnavn={navnPaArt}
          iDag={iDag}
          venter={ferie.ulagret}
          kritiskeDager={kritiske}
          onLukk={() => settBekrefter(false)}
          onBekreftet={(tekst) => {
            settBekrefter(false)
            settKvittering(tekst)
            void ferie.hentPaNytt()
          }}
          onEndret={() => void ferie.hentPaNytt()}
          onBortfalt={hentGrunnlag}
        />
    </>
  )
}

/** Hva som står ved vurderingen: hvem som vurderte sist og når, eller at den lagres eller ikke ble lagret. */
function Vurderingsstatus({ o, lokal, navn, tidssone, onProvIgjen }: { o: Ferieonske; lokal?: Lokalvurdering; navn: (m: string | null) => string; tidssone: string; onProvIgjen: () => void }) {
  if (lokal?.tilstand === 'lagrer') return <span className="ferie__vurdert">Lagrer …</span>
  if (lokal?.tilstand === 'feil')
    return (
      <span className="ferie__vurdert ferie__vurdert--feil" role="alert">
        Ikke lagret.{' '}
        <Button variant="subtle" onClick={onProvIgjen}>
          Prøv igjen
        </Button>
      </span>
    )
  const v = o.vurdering
  if (!v || !v.vurdertKl || valgFor(o) === 'ingen') return null
  return (
    <span className="ferie__vurdert">
      {/* Vurderingen gjelder ikke, og medarbeideren får ikke beskjed, før den er bekreftet (#1111). */}
      Foreløpig, ikke bekreftet. Vurdert av {v.vurdertSom === null ? 'en tidligere medarbeider' : navn(v.vurdertSom)}, {opphavstid(v.vurdertKl, tidssone)}
    </span>
  )
}

/** En bryter med navnet synlig over (skjermleserne har det alt fra bryteren selv). */
function Navngitt({ navn, children }: { navn: string; children: ReactNode }) {
  return (
    <div className="ferie__valg">
      <span className="ferie__valgnavn" aria-hidden="true">
        {navn}
      </span>
      {children}
    </div>
  )
}

function Onskerad({
  o,
  lokal,
  visNavn,
  navn,
  status,
  artnavn: navnPaArt,
  iDag,
  tidssone,
  onVurder,
}: {
  o: Ferieonske
  lokal?: Lokalvurdering
  visNavn: boolean
  navn: (m: string | null) => string
  status?: StatusDefinition
  artnavn: (art: Onskeart) => string
  iDag: IsoDate
  tidssone: string
  onVurder: (o: Ferieonske, deler: Onskedel[]) => void
}) {
  const deler = delene(o)
  const datoer = datospenn(o.fra, o.til, iDag)
  const hvem = navn(o.medarbeider)
  const settDel = (i: number, v: Vurdering | 'ingen') =>
    onVurder(
      o,
      deler.length === 1 ? delerFor(o, v) : deler.map((d, j) => (j === i ? (v === 'ingen' ? { fra: d.fra, til: d.til } : { fra: d.fra, til: d.til, vurdering: v }) : d)),
    )
  return (
    <li className="ferie__onske" data-art={o.art} data-vurdering={valgFor(o)}>
      <div className="ferie__hode">
        {visNavn && <Avatar navn={hvem} id={o.medarbeider} liten />}
        {status && <StatusIkon def={status} />}
        <span className="ferie__tekst">
          {visNavn && <span className="ferie__navn">{hvem}</span>}
          <span className="ferie__datoer">{datoer}</span>
          <span className="ferie__meta">
            {antall(o.arbeidsdager, 'arbeidsdag', 'arbeidsdager')}
            {o.art !== 'onske' && ` · ${stor(navnPaArt(o.art))} uten ledergodkjenning`}
          </span>
          {o.merknader.length > 0 && <span className="ferie__merknad">{o.merknader.join(' · ')}</span>}
        </span>
        <a className="ferie__lenke" href={personaladresse('kalender', o.fra)} data-hint="Åpne dagen i kalenderen">
          <KIkon navn="kalender" storrelse="ui" />
          <span className="kun-skjermleser">Åpne {datoer} for {hvem} i kalenderen</span>
        </a>
        <Onskemeny o={o} hvem={hvem} iDag={iDag} onVurder={onVurder} />
      </div>
      <div className="ferie__vurdering">
        {deler.map((d, i) => {
          const s = delspenn(o, d)
          const tekst = datospenn(s.fra, s.til, iDag)
          return (
            <div key={`${d.fra}|${d.til}`} className="ferie__del">
              {deler.length > 1 && <span className="ferie__delnavn">{tekst}</span>}
              <Vurderingsvalg etikett={`Vurdering av ${hvem}, ${tekst}`} verdi={d.vurdering ?? 'ingen'} onVelg={(v) => settDel(i, v)} />
            </div>
          )
        })}
        <Vurderingsstatus o={o} lokal={lokal} navn={navn} tidssone={tidssone} onProvIgjen={() => onVurder(o, lokal?.deler ?? deler)} />
      </div>
    </li>
  )
}
