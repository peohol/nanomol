/**
 * Forhåndsvisningen av en gjenoppretting (#957 §5–7 og §10,
 * docs/personal.md §8.7): hvem og hvilke datoer det gjelder, hva som står nå
 * og hva som kommer tilbake, omfanget når flere gir mening, og konsekvensene
 * før noe lagres.
 *
 * Vinduet regner ingenting selv. `gjenoppretting` (`@delt/personal/historikk`)
 * gjør versjonen om til en vanlig periodeendring, og planen kommer fra den
 * samme `usePeriodeendring` som alle andre periodeendringer (`Periodeflyt`):
 * de samme rettighetene, reglene, konfliktene og bekreftelsene, og lagringen
 * er ett steg i Angre. Dager med nyere registreringer vises samlet, med
 * «Behold nyere registreringer» valgt, også andre registreringer samme dag
 * som måtte gå ut når én dag gjenopprettes (`sporOmNyere`, #1107); en
 * vaktovertakelse bekreftes i det
 * særskilte trinnet (`Periodekonsekvens`). En dag som nå har en status fra en
 * felles aktivitet, utelates alltid (også med «Erstatt»), og
 * forhåndsvisningen navngir den (#1154, A-REV-14). Er kalenderen endret når
 * det lagres, lagres ingenting, og forhåndsvisningen regnes på nytt.
 */
import { useId, useMemo, useState } from 'react'
import { setning } from '@delt/personal/forlop'
import { aktuelleOmfang, flereDager, gjenoppretting, sporOmNyere, type Gjenopprettingsforslag, type Gjenopprettingsomfang, type Registrering, type Registreringshistorikk, type Versjon } from '@delt/personal/historikk'
import { planenErUendret, type Periodeplan, type Periodevalg } from '@delt/personal/periodeplan'
import { entryAt, hasStatusAt } from '@delt/personal/rules'
import type { IsoDate, StatusDefinition } from '@delt/personal/types'
import { MODALLAGTITTEL, Modallag } from '../../components/Modallag'
import { Ventefelt } from '../../components/venting/Ventefelt'
import { KIkon, Knapp, StatusIkon } from '../kalender/deler'
import { useKalenderbilde } from '../kalender/Kalenderdata'
import { udekketListe } from '../kalender/meldingstekst'
import { dato as datotekst, flertall } from '../kalender/visning'
import { nesteSteg, usePeriodeflyt } from '../perioder/Periodeflyt'
import { Periodekonsekvens, Sperret } from '../perioder/Periodekonsekvens'
import { useHistorikkgrunnlag, type Historikkgrunnlag } from './historikkgrunnlag'
import { gjenopprettingsmelding, gjenopprettingstittel, INGEN_REGISTRERING, kortDatoliste, omfangstekst, registreringsdatoer, registreringstekst } from './historikktekst'

export interface GjenopprettingProps {
  h: Registreringshistorikk
  versjoner: readonly Versjon[]
  /** Versjonen som gjenopprettes: plassen i `versjoner`, der 0 er slik det står nå. */
  k: number
  /** Datoen historikken ble åpnet for. */
  dato: IsoDate
  /** Kalenderen ble endret mens vinduet sto åpent: forhåndsvisningen er regnet på nytt. */
  foreldet?: boolean
  onAvbryt: () => void
  onLagret: () => void
  /** Ingenting ble lagret fordi kalenderen var endret: historikken må hentes på nytt. */
  onForeldet: () => void
}

const STAAR_SLIK = 'Kalenderen står allerede slik.'
const UTEN_OPPLYSNINGER = 'uten klokkeslett og merknad'
const UTEN_PERIODEENDRINGER = 'Gjenoppretting er ikke slått på i dette fagmiljøet ennå.'
const INGENTING_IGJEN = 'Når de nyere registreringene beholdes, er det ingenting å gjenopprette. Velg «Erstatt nyere registreringer» for å gjenopprette også disse dagene.'
const INGENTING_IGJEN_DAGEN = 'Når de nyere registreringene beholdes, er det ingenting å gjenopprette. Velg «Erstatt nyere registreringer» for å gjenopprette likevel.'

/** En dag med noe nyere enn det som gjenopprettes: en annen status, eller dagen er fjernet eller endret for seg. */
interface Konfliktlinje {
  nokkel: string
  def?: StatusDefinition | undefined
  tekst: string
  datoer: IsoDate[]
}

/** Planen for forslaget med valgene, og planen før valget om de nyere registreringene (det som vises som konflikt). */
interface Planer {
  basis: Periodeplan
  plan: Periodeplan
  valg: Periodevalg
  /** Planen trenger valget om de nyere registreringene. */
  spor: boolean
}

export function Gjenoppretting({ h, versjoner, k, dato, foreldet, onAvbryt, onLagret, onForeldet }: GjenopprettingProps) {
  const { state, today } = useKalenderbilde()
  const g = useHistorikkgrunnlag()
  const { forhandsvis, lagre, serier } = usePeriodeflyt()
  const id = useId()
  const M = h.data.medarbeider
  const omfangene = useMemo(() => aktuelleOmfang(h, versjoner, k, dato, today), [h, versjoner, k, dato, today])
  const [valgtOmfang, settOmfang] = useState<Gjenopprettingsomfang | null>(null)
  const omfang = valgtOmfang && omfangene.includes(valgtOmfang) ? valgtOmfang : omfangene[0]
  // «Behold» er forhåndsvalgt: ingenting nyere erstattes uten at brukeren velger det (#957 §6).
  const [andre, settAndre] = useState<'behold' | 'erstatt'>('behold')
  const [overtakelse, settOvertakelse] = useState(false)
  const [lagrer, settLagrer] = useState(false)
  const [melding, settMelding] = useState<string | null>(null)

  const forslag = useMemo(() => (omfang ? gjenoppretting(h, versjoner, k, omfang, dato, today) : null), [h, versjoner, k, omfang, dato, today])
  const planer = useMemo((): Planer | null => {
    const op = forslag?.operasjon
    if (!op || !forhandsvis) return null
    const basis = forhandsvis(op, forslag.valg)
    const spor = sporOmNyere(forslag, basis)
    let valg: Periodevalg = { ...forslag.valg, ...(spor ? { andre } : {}) }
    let plan = spor ? forhandsvis(op, valg) : basis
    // Innholdet fra versjonen gjelder der to er ulike: valgene om klokkeslett og merknad tas ikke her.
    const fraVersjonen: Periodevalg = { ...(plan.trengerValg.includes('tid') ? { tid: 'ny' as const } : {}), ...(plan.trengerValg.includes('merknad') ? { merknad: 'ny' as const } : {}) }
    if (fraVersjonen.tid || fraVersjonen.merknad) {
      valg = { ...valg, ...fraVersjonen }
      plan = forhandsvis(op, valg)
    }
    return { basis, plan, valg, spor }
    // Planen regnes på nytt når kalenderen eller seriene endres mens vinduet står (forhåndsvisningen leser det siste).
  }, [forslag, andre, forhandsvis, serier, state]) // eslint-disable-line react-hooks/exhaustive-deps

  const steg = planer ? nesteSteg(planer.plan) : null
  const gjenopprettet = forslag?.maal?.status
  const konflikter = useMemo((): Konfliktlinje[] => {
    if (!planer?.spor) return []
    const per = new Map<string, IsoDate[]>()
    for (const a of planer.basis.andre) per.set(a.status, [...(per.get(a.status) ?? []), a.dato])
    const linjer: Konfliktlinje[] = [...per].map(([status, datoer]) => ({ nokkel: status, def: g.def(status, datoer[0]!), tekst: g.statusnavn(status, datoer[0]!), datoer }))
    // En tom celle er ikke nødvendigvis en urørt celle: dagen kan være fjernet med vilje etterpå.
    const nyere = planer.basis.gjenoppretting?.nyere ?? []
    // Dagen kan ha andre statuser (#1028): det som teller, er om registreringen som gjenopprettes, står der.
    const staar = (d: IsoDate) => (gjenopprettet ? hasStatusAt(state, M, d, gjenopprettet) : !!entryAt(state, M, d))
    const fjernet = nyere.filter((d) => !staar(d))
    const endret = nyere.filter(staar)
    if (fjernet.length) linjer.push({ nokkel: 'fjernet', tekst: 'Fjernet senere', datoer: fjernet })
    if (endret.length) linjer.push({ nokkel: 'endret', tekst: 'Klokkeslett eller merknad endret senere', datoer: endret })
    return linjer
  }, [planer, g, state, M, gjenopprettet])

  if (!forslag || !omfang) return null
  const { maal, naa } = forslag
  const smaa = omfang === 'dag' || omfang === 'forekomst'
  const kan = !!forhandsvis && !!lagre
  const plan = planer?.plan ?? null
  const maaltekst = registreringstekst(maal, g)
  const naatekst = registreringstekst(naa, g)
  const statusnavn = maal ? g.statusnavn(maal.status, maal.fra).toLowerCase() : null
  // Den samme statusen før og etter: det er klokkeslettet, merknaden eller låsen som skiller, og begge sider vises.
  const naaDag = smaa && naa && maal && naa.status === maal.status ? naa.dager.find((d) => d.dato === dato) : undefined
  const naadetaljer = naaDag && naa ? registreringstekst({ status: naa.status, fra: dato, til: dato, dager: [naaDag], unntak: [] }, g).detaljer : null
  const kladdUt = plan?.endringer.flatMap((e) => e.kladdUt) ?? []
  const antallKonflikter = konflikter.reduce((n, l) => n + l.datoer.length, 0)
  // Med alt det nyere beholdt kan det hende ingenting står igjen å gjenopprette: da sier forhåndsvisningen det.
  const ingentingIgjen = !!planer?.spor && andre === 'behold' && !!plan && steg === null && planenErUendret(plan)
  // Dagene som står utenfor fordi de har en status fra en felles aktivitet; er de det eneste som skiller, er det
  // ingenting å gjenopprette.
  const fraAktivitet = plan?.gjenoppretting?.aktivitet ?? []
  const bareFraAktivitet = fraAktivitet.length > 0 && !!plan && steg === null && planenErUendret(plan)
  const klar = kan && !!plan && (steg === null || steg === 'overtakelse') && !lagrer && !ingentingIgjen && !bareFraAktivitet

  const utfor = async (ekstra: Periodevalg = {}) => {
    const op = forslag.operasjon
    if (!op || !forhandsvis || !lagre || !planer) return
    const endelig = Object.keys(ekstra).length ? forhandsvis(op, { ...planer.valg, ...ekstra }) : planer.plan
    const neste = nesteSteg(endelig)
    // En kollega mister en vakt: det bekreftes særskilt, aldri stille (#957 §10).
    if (neste === 'overtakelse') return settOvertakelse(true)
    if (neste) return
    settLagrer(true)
    settMelding(null)
    try {
      const r = await lagre(endelig, { merke: forslag.merke, tekst: gjenopprettingsmelding(omfang, maal, dato, g) })
      if (r.utfall === 'lagret') return onLagret()
      settOvertakelse(false)
      if (r.utfall === 'foreldet') return onForeldet()
      settMelding(r.utfall === 'uendret' ? STAAR_SLIK : r.melding)
    } catch (e) {
      settOvertakelse(false)
      settMelding(e instanceof Error ? e.message : String(e))
    } finally {
      settLagrer(false)
    }
  }

  return (
    <>
      <Modallag
        apen
        ark
        tittel={gjenopprettingstittel(omfang, maal, g)}
        ikon="history"
        onLukk={onAvbryt}
        vedLukking={() => !lagrer}
        autofokus={MODALLAGTITTEL}
        fot={
          <div className="gjenoppretting__fot">
            <Knapp variant="subtle" disabled={lagrer} onClick={onAvbryt}>
              Avbryt
            </Knapp>
            <Knapp variant="primary" disabled={!klar} onClick={() => void utfor()} data-gjenopprett="">
              Gjenopprett
            </Knapp>
          </div>
        }
      >
        <div className="gjenoppretting" aria-busy={lagrer || undefined} data-gjenoppretting={omfang}>
          {foreldet ? (
            <p className="gjenoppretting__foreldet" role="status">
              <KIkon navn="info2" />
              Kalenderen er endret mens du så på dette. Se over forhåndsvisningen på nytt.
            </p>
          ) : null}
          <p className="gjenoppretting__hvem">
            {g.navn(M)} · {smaa ? datotekst.langAar(dato) : registreringsdatoer(maal ?? naa ?? { fra: dato, til: dato }, today)}
          </p>
          <p className="gjenoppretting__endring">
            <Tilstand def={naa ? g.def(naa.status, naa.fra) : undefined} tekst={smaa ? (naa ? g.statusnavn(naa.status, dato) : INGEN_REGISTRERING) : naatekst.tittel} />
            <span className="gjenoppretting__pil" aria-hidden="true">
              →
            </span>
            <span className="kun-skjermleser">blir</span>
            <Tilstand def={maal ? g.def(maal.status, maal.fra) : undefined} tekst={smaa ? (maal ? g.statusnavn(maal.status, dato) : INGEN_REGISTRERING) : maaltekst.tittel} />
          </p>
          {naadetaljer ? (
            <>
              <p className="gjenoppretting__detalj">Nå: {naadetaljer.join(' · ') || UTEN_OPPLYSNINGER}</p>
              <p className="gjenoppretting__detalj">Blir: {maaltekst.detaljer.join(' · ') || UTEN_OPPLYSNINGER}</p>
            </>
          ) : (
            maaltekst.detaljer.map((d) => (
              <p key={d} className="gjenoppretting__detalj">
                {d}
              </p>
            ))
          )}

          {omfangene.length > 1 ? (
            <fieldset className="gjenta__serie gjenoppretting__valg">
              <legend className="gjenta__merke">Hva vil du gjenopprette?</legend>
              {omfangene.map((o) => (
                <label key={o} className="gjenta__valg">
                  <input type="radio" name={`${id}-omfang`} checked={omfang === o} disabled={lagrer} onChange={() => (settOmfang(o), settMelding(null))} />
                  {omfangstekst(o, versjoner[k]?.registrering ?? null, versjoner[0]?.registrering ?? null, dato, today)}
                </label>
              ))}
            </fieldset>
          ) : null}

          {!kan ? <p className="gjenoppretting__merknad">{UTEN_PERIODEENDRINGER}</p> : null}
          {kan && !forslag.operasjon ? <p className="gjenoppretting__merknad">{forslag.fraAktivitet ? FRA_AKTIVITET : STAAR_SLIK}</p> : null}
          {steg === 'venter' ? <Ventefelt tekst="Henter kalenderen for datoene …" /> : null}
          {plan && steg === 'sperret' ? <Sperret plan={plan} iDag={today} /> : null}

          {plan && steg !== 'venter' && steg !== 'sperret' ? (
            <>
              {konflikter.length ? (
                <div className="gjenoppretting__konflikt">
                  <p id={`${id}-konflikt`}>
                    {flertall(antallKonflikter, 'dag har', 'dager har')} nyere registreringer eller endringer som ikke er en del av det du gjenoppretter:
                  </p>
                  <ul className="periodekonsekvens__liste" aria-labelledby={`${id}-konflikt`}>
                    {konflikter.map((l) => (
                      <li key={l.nokkel} className="periodekonsekvens__rad" data-konflikt="">
                        <span className="periodekonsekvens__tegn" aria-hidden="true">
                          {l.def ? <StatusIkon def={l.def} /> : <KIkon navn="info2" />}
                        </span>
                        <span>
                          <strong>{kortDatoliste(l.datoer, today)}</strong>
                          <span className="periodekonsekvens__meta">{l.tekst}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  <fieldset className="gjenta__serie gjenoppretting__valg">
                    <legend className="kun-skjermleser">Nyere registreringer</legend>
                    <label className="gjenta__valg">
                      <input type="radio" name={`${id}-andre`} checked={andre === 'behold'} disabled={lagrer} onChange={() => settAndre('behold')} />
                      Behold nyere registreringer{smaa ? '' : ' som unntak i perioden'}
                    </label>
                    <label className="gjenta__valg">
                      <input type="radio" name={`${id}-andre`} checked={andre === 'erstatt'} disabled={lagrer} onChange={() => settAndre('erstatt')} />
                      Erstatt nyere registreringer
                    </label>
                  </fieldset>
                  {ingentingIgjen ? (
                    <p className="gjenoppretting__merknad" role="status">
                      {smaa ? INGENTING_IGJEN_DAGEN : INGENTING_IGJEN}
                    </p>
                  ) : null}
                </div>
              ) : null}
              <Konsekvenser forslag={forslag} opprinnelig={versjoner[k]?.registrering ?? null} plan={plan} dato={dato} statusnavn={statusnavn} g={g} />
              {plan.udekket.length ? (
                <p className="periodekonsekvens__udekket">
                  <KIkon navn="udekket" />
                  <span>Blir udekket: {udekketListe(plan.udekket)}.</span>
                </p>
              ) : null}
              {kladdUt.length ? (
                <p className="gjenoppretting__merknad">
                  {kladdUt.length === 1 ? 'Én registrering' : `${kladdUt.length} registreringer`} i vaktplankladden på {kortDatoliste(kladdUt.map((c) => c.date), today)} tas ut av kladden.
                </p>
              ) : null}
            </>
          ) : null}
          {fraAktivitet.length && steg !== 'venter' && steg !== 'sperret' ? (
            <p className="gjenoppretting__merknad" role={bareFraAktivitet ? 'status' : undefined} data-fra-aktivitet="">
              {smaa ? FRA_AKTIVITET : fraAktivitetTekst(fraAktivitet, today, g.fridag, bareFraAktivitet)}
            </p>
          ) : null}
          {forslag.utenAktivitet ? <p className="gjenoppretting__merknad">Statusen kom fra en felles aktivitet. Den gjenopprettes som en vanlig status.</p> : null}
          {forslag.utenFritak ? <p className="gjenoppretting__merknad">Administrativt vaktfritak gjenopprettes ikke her. Det gis og fjernes i statusboblen.</p> : null}
          {melding ? (
            <p className="gjenoppretting__feil" role="alert">
              {melding}
            </p>
          ) : null}
        </div>
      </Modallag>
      {overtakelse && planer && forhandsvis && forslag.operasjon ? (
        <Periodekonsekvens
          plan={planer.plan}
          steg="overtakelse"
          beholdOvertakelse={forhandsvis(forslag.operasjon, { ...planer.valg, overtakelse: 'behold' })}
          opptatt={lagrer}
          onVelg={(v) => void utfor(v)}
          onAvbryt={() => settOvertakelse(false)}
        />
      ) : null}
    </>
  )
}

const FRA_AKTIVITET = 'Dagen har nå en status fra en felles aktivitet. Den fjernes eller erstattes ikke her; medarbeideren kan slå den av for seg i statusboblen.'

/** Dagene i en periode som står utenfor gjenopprettingen fordi de har en status fra en felles aktivitet (§8.7). */
function fraAktivitetTekst(datoer: readonly IsoDate[], iDag: IsoDate, fridag: Historikkgrunnlag['fridag'], bare: boolean): string {
  const forst = `${kortDatoliste(datoer, iDag, fridag)} har en status fra en felles aktivitet og er ikke med i gjenopprettingen.`
  return `${forst} Statusen fjernes eller erstattes ikke her; medarbeideren kan slå den av for seg i statusboblen.${bare ? ' Det er ingenting annet å gjenopprette.' : ''}`
}

function Tilstand({ def, tekst }: { def: StatusDefinition | undefined; tekst: string }) {
  return (
    <span className="gjenoppretting__tilstand">
      {def ? <StatusIkon def={def} /> : null}
      <strong>{tekst}</strong>
    </span>
  )
}

/**
 * Det gjenopprettingen gjør med dagene, slik planen har regnet det: hvilke
 * som får statusen (også der registreringen sto før den ble flyttet), hvilke
 * som blir uten registrering (det som er lagt til eller flyttet hit senere),
 * og hva som skjer med tilknytningen til perioden eller gjentakelsen.
 */
function Konsekvenser({
  forslag,
  opprinnelig,
  plan,
  dato,
  statusnavn,
  g,
}: {
  forslag: Gjenopprettingsforslag
  /** Registreringen slik den sto i versjonen (for en enkeltdag: perioden dagen hørte til). */
  opprinnelig: Registrering | null
  plan: Periodeplan
  dato: IsoDate
  statusnavn: string | null
  g: Historikkgrunnlag
}) {
  const v = plan.gjenoppretting
  const smaa = forslag.omfang === 'dag' || forslag.omfang === 'forekomst'
  const op = forslag.operasjon
  const en = op && op.art === 'gjenopprett' ? op : null
  const linjer: string[] = []
  const berorte = new Set([...(v?.faar ?? []), ...(v?.mister ?? []), ...(v?.endres ?? [])])
  // Bare dager med en status fra en felles aktivitet skiller: ingenting endres (merknaden under sier hvorfor).
  if (v?.aktivitet.length && !berorte.size && planenErUendret(plan)) return null
  if (smaa && berorte.size <= 1) {
    linjer.push(forslag.omfang === 'forekomst' ? 'Endringen gjelder bare denne forekomsten.' : 'Endringen gjelder bare denne dagen.')
  } else if (v) {
    if (v.faar.length) linjer.push(setning(`Får ${statusnavn ?? 'statusen'}: ${kortDatoliste(v.faar, g.iDag, g.fridag)}${forslag.maal?.apen ? ', og videre inntil videre' : ''}`))
    if (v.endres.length) linjer.push(setning(`Får klokkeslettet og merknaden fra da: ${kortDatoliste(v.endres, g.iDag, g.fridag)}`))
    // Det som er kommet til etter versjonen, står for seg (under): dagene nevnes én gang.
    const senere = new Set(forslag.fjernes)
    const mister = v.mister.filter((d) => !senere.has(d))
    if (mister.length) linjer.push(setning(`Blir uten registrering: ${kortDatoliste(mister, g.iDag, g.fridag)}`))
  }
  // Det som er kommet til etter versjonen, forsvinner aldri uten at det står her.
  if (forslag.fjernes.length) linjer.push(setning(`Dagene som er lagt til eller flyttet hit senere, blir uten registrering: ${kortDatoliste(forslag.fjernes, g.iDag, g.fridag)}`))
  // Tilknytningen: dagen eller forekomsten hører til perioden eller gjentakelsen igjen når det fortsatt er mulig;
  // ellers står konsekvensen her før bekreftelsen (#957 §5). Før i dag er hver dag en registrering for seg.
  if (smaa && en && forslag.maal && dato >= g.iDag) {
    if (en.gjentakelse) linjer.push('Forekomsten knyttes til gjentakelsen igjen.')
    else if (en.naa?.serie && (en.fra !== dato || en.til !== dato)) linjer.push(`Dagen blir igjen en del av perioden ${registreringsdatoer({ fra: en.fra, til: en.til ?? en.fra, apen: !en.til }, g.iDag)}.`)
    else if (forslag.omfang === 'forekomst') linjer.push('Gjentakelsen er endret siden. Dagen gjenopprettes som en egen status, utenfor gjentakelsen.')
    else if (flereDager(opprinnelig)) linjer.push('Perioden dagen hørte til, er endret siden og gjenopprettes ikke.')
  }
  if (forslag.omfang === 'fremtidige' || forslag.omfang === 'gjentakelse') {
    linjer.push(`Regelen og unntakene gjelder fra ${datotekst.dagMnd(forslag.merke.fra)}. Tidligere datoer står som de er.`)
  }
  if (!linjer.length) return null
  return (
    <ul className="gjenoppretting__konsekvenser">
      {linjer.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  )
}
