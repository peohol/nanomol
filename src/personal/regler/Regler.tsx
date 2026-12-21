import { ALLOCATION_FIELD_LIMITS, allocationSettings, isAllocationLimitedField, isListedStatus, STATUS_IDS, staffingKind, workCalendarOf } from '@delt/personal/catalog'
import { staffingMax } from '@delt/personal/commands'
import { CHANGE_NOTICE_MAX, STAFFING_LEVEL_LIMITS } from '@delt/personal/ferie'
import { can } from '@delt/personal/permissions'
import { statusIndex } from '@delt/personal/rules'
import type { RuleSet, StaffCategory } from '@delt/personal/types'
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button } from '../../components/Button'
import { Details } from '../../components/Details'
import { lesTall } from '../../domain/thcTall'
import { renskTall } from '../../domain/tallfelt'
import { harFunksjon, useRettigheter } from '../../auth/rettigheter'
import { skjemastatus, useSkjemavakt } from '../../hooks/navigasjonsvakt'
import { useBevart } from '../../oppdatering/Bevaring'
import { FERIEFUNKSJON } from '../../personaltilgang'
import { hentFeriekalender } from '../ferie/api'
import { useFerieoppslag } from '../ferie/hent'
import type { Faneinnhold } from '../faner'
import { Infoikon } from '../Infoikon'
import { lesKalendergrunnlag, type Kalendergrunnlag } from '../kalender/data'
import { useDagensDato } from '../kalender/klokke'
import { BELASTNING_FORKLARING, FORDELINGSVALG, ROLLEVEKT_FORKLARING } from './konsekvens'
import {
  bareJaNei,
  behovIRekkefolge,
  bemanningKanEndres,
  endreStillingsgruppe,
  erEndret,
  feriestatuser,
  godkjenningsstatuser,
  fjernBehov,
  fjernStillingsgruppe,
  fritakstekst,
  gruppenavn,
  leggTilBehov,
  leggTilStillingsgruppe,
  nyeBehov,
  nyFerieplanlegging,
  relevanteStillinger,
  settAntall,
  settBelastning,
  settFerieplanlegging,
  settFerietekst,
  settGodkjenningsstatus,
  settFordeling,
  settGruppestilling,
  settHelligdager,
  settRollevekt,
  STANDARDVEKT,
  stillingsgrupper,
  UKEDAGER,
  utkastfeil,
  visTall,
} from './modell'
import { Statusnavn } from './navn'
import { Virkning } from './Virkning'
import '../kalender/kalender.css'
import './regler.css'

/**
 * Navnet tallfeltenes tekst bevares under ved en oppdatering av appen: per
 * fagmiljø, versjon og utkast. Når utkastet forkastes, lagres eller blir
 * foreldet, skifter navnet, og teksten i feltene forsvinner med utkastet.
 */
const Bevaringsnavn = createContext<string | null>(null)

/** Utkastet og versjonen av oppsettet det er laget fra. */
interface Regelutkast {
  versjon: number
  regler: RuleSet
}

/**
 * Fanen Regler (P4e, #643, forenklet i P7c, #672, docs/personal.md §8.6 og
 * §8.8, A-REG-01–07): statuskatalogen skrivebeskyttet med vaktfritaket,
 * bemanningsbehovene (bare når de ikke er et fast fagmiljøoppsett,
 * `fixedStaffing`), rollevekten for stillingene fagmiljøet har, og bak
 * «Avanserte valg» belastningen og vektene i fordelingen, hver med et
 * info-ikon (A-NY-15). Endringene samles i et utkast som overlever en
 * oppdatering av appen. En fast linje nederst forkaster dem eller åpner
 * gjennomgangen, og bare den lagrer (A-REG-04). Bare den som kan endre
 * reglene, ser fanen (`faner.tsx`); databasen kontrollerer det igjen ved
 * lagringen.
 *
 * Utkastet er bundet til versjonen det ble laget fra. Har noen andre lagret
 * en ny versjon imens, forkastes det for godt med en melding, så det aldri
 * lagres over den andres endring (A-REG-05).
 */
export function Regler({ fagmiljo, grunnlag, hentPaNytt }: Faneinnhold) {
  const lest = useMemo(() => {
    try {
      return lesKalendergrunnlag(grunnlag, fagmiljo.id)
    } catch (e) {
      return e as Error
    }
  }, [grunnlag, fagmiljo.id])
  if (lest instanceof Error) return <p className="gruppeside__ingress">{lest.message}</p>
  return <Regelside fagmiljo={fagmiljo.id} g={lest} hentPaNytt={hentPaNytt} />
}

function Regelside({ fagmiljo, g, hentPaNytt }: { fagmiljo: string; g: Kalendergrunnlag; hentPaNytt: Faneinnhold['hentPaNytt'] }) {
  const gjeldende = g.regelsett[g.regelsett.length - 1]!
  const kanEndre = can(g.rolle, 'editRules')
  // Ferieplanleggingen og stillingsgruppene vises bare med ferieplanleggingen som funksjon (#1041).
  const ferie = harFunksjon(useRettigheter(), FERIEFUNKSJON, fagmiljo)
  const feriestatusLast = useFeriestatusLast(fagmiljo, ferie, g.iDag, hentPaNytt)
  const relevante = useMemo(() => relevanteStillinger(g), [g])
  const [lagret, setLagret] = useBevart<Regelutkast | null>(`personal-regler-${fagmiljo}`, null)
  const [viser, setViser] = useBevart(`personal-regler-virkning-${fagmiljo}`, false)
  const [melding, setMelding] = useState<'endretImens' | 'lagret' | null>(null)
  /**
   * Reglene er lagret fra versjonen `fra`, og den nye versjonen er ikke hentet
   * ennå: skjemaet vises ikke, så den gamle versjonen ikke står som gjeldende
   * eller kan endres videre, før den nye er hentet (`feil`: hentingen gikk ikke).
   */
  const [etterLagring, setEtterLagring] = useState<{ fra: number; feil: boolean } | null>(null)

  // Står fanen åpen over midnatt, hentes oppsettet med den nye dagen, så
  // virkningen regnes fra den dagen en lagring gjelder fra (K-DAT-4).
  const iDagNaa = useDagensDato(g.enhet.timeZone)
  const hentetFor = useRef<string | null>(null)
  useEffect(() => {
    if (iDagNaa <= g.iDag || hentetFor.current === iDagNaa) return
    hentetFor.current = iDagNaa
    void hentPaNytt()
  }, [iDagNaa, g.iDag, hentPaNytt])

  const gjelder = lagret !== null && lagret.versjon === gjeldende.version
  const utkast = gjelder ? lagret.regler : gjeldende
  // Et utkast fra en eldre versjon forkastes med en gang, så det ikke kan bli gjeldende igjen.
  const foreldet = lagret !== null && !gjelder
  // Hvert utkast har sitt nummer; tallfeltenes tekst hører til det, og forsvinner med det.
  const [utkastnr, setUtkastnr] = useBevart(`personal-regler-utkastnr-${fagmiljo}`, 0)
  const avsluttUtkast = useCallback(() => {
    setLagret(null)
    setViser(false)
    setUtkastnr((n) => n + 1)
  }, [setLagret, setViser, setUtkastnr])
  useEffect(() => {
    if (!foreldet) return
    avsluttUtkast()
    setMelding('endretImens')
  }, [foreldet, avsluttUtkast])

  const nyeHentet = etterLagring !== null && gjeldende.version > etterLagring.fra
  useEffect(() => {
    if (!nyeHentet) return
    setEtterLagring(null)
    setMelding('lagret')
  }, [nyeHentet])
  const hentDeNye = useCallback(async () => {
    setEtterLagring((e) => e && { ...e, feil: false })
    if (!(await hentPaNytt())) setEtterLagring((e) => e && { ...e, feil: true })
  }, [hentPaNytt])
  // Svaret på en lagring gjelder bare utkastet den ble startet fra.
  const utkastetNaa = useRef(utkastnr)
  utkastetNaa.current = utkastnr
  const lagretFra = (nr: number, fra: number) => {
    if (utkastetNaa.current !== nr) return
    avsluttUtkast()
    setMelding(null)
    setEtterLagring({ fra, feil: false })
    void hentDeNye()
  }

  const endre = (fn: (r: RuleSet) => RuleSet) => {
    setMelding(null)
    setLagret({ versjon: gjeldende.version, regler: fn(utkast) })
  }
  const endret = erEndret(utkast, gjeldende)
  // Fanen spør før den lukkes mens reglene er endret og ikke lagret (#941).
  useSkjemavakt(skjemastatus(endret))
  const feil = useMemo(() => (endret ? utkastfeil(utkast) : []), [endret, utkast])
  const forkast = avsluttUtkast

  return (
    <Bevaringsnavn.Provider value={`personal-regler-${fagmiljo}-v${gjeldende.version}-${utkastnr}`}>
    <div className="gruppeside__del personalregler">
      {melding === 'endretImens' && (
        <p className="notis" role="status">
          Reglene er endret av noen andre siden du begynte. Her er de som gjelder nå.
        </p>
      )}
      {melding === 'lagret' && (
        <p className="notis" role="status">
          Reglene er lagret og gjelder fra i dag.
        </p>
      )}
      {etterLagring && (
        <div className="notis" role="status">
          {etterLagring.feil ? (
            <>
              <p>Reglene er lagret, men de nye reglene kunne ikke hentes.</p>
              <Button variant="kant" onClick={() => void hentDeNye()}>
                Prøv igjen
              </Button>
            </>
          ) : (
            <p>Reglene er lagret. De nye reglene hentes …</p>
          )}
        </div>
      )}
      <Statuskatalog regler={gjeldende} />
      {/* Bare den gjeldende versjonen kan vises og endres; rett etter en lagring er den ikke hentet ennå. */}
      {!etterLagring && (
        <>
          {bemanningKanEndres(gjeldende) && <Bemanningsbehov regler={utkast} kanEndre={kanEndre} onEndre={endre} />}
          <Rollevekter regler={utkast} stillinger={relevante.stillinger} utenStilling={relevante.utenStilling} kanEndre={kanEndre} onEndre={endre} />
          {ferie && <Ferieplanlegging regler={utkast} kanEndre={kanEndre} onEndre={endre} last={feriestatusLast} />}
          {ferie && <Stillingsgrupper regler={utkast} kategorier={g.kategorier} kanEndre={kanEndre} onEndre={endre} />}
          <Details summary="Avanserte valg">
            <div className="personalregler__avansert">
              <Belastning regler={utkast} kanEndre={kanEndre} onEndre={endre} />
              <Fordelingsvekter regler={utkast} kanEndre={kanEndre} onEndre={endre} />
            </div>
          </Details>
        </>
      )}
      {kanEndre && endret && !etterLagring && (
        <div className="personalregler__lagring" role="region" aria-label="Ulagrede endringer">
          <p>
            <strong>Ulagrede endringer</strong>
          </p>
          {feil.length > 0 && (
            <ul className="skjemafeil" role="alert">
              {feil.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          )}
          <div className="personalregler__knapper">
            <Button variant="kant" onClick={forkast}>
              Forkast endringer
            </Button>
            <Button onClick={() => setViser(true)} disabled={feil.length > 0}>
              Gjennomgå endringer
            </Button>
          </div>
        </div>
      )}
      {kanEndre && endret && viser && feil.length === 0 && (
        <Virkning
          fagmiljo={fagmiljo}
          versjon={gjeldende.version}
          kilde={g}
          tidssone={g.enhet.timeZone}
          gjeldende={gjeldende}
          kategorier={g.kategorier}
          utkast={utkast}
          onLukk={() => setViser(false)}
          onLagret={() => lagretFra(utkastnr, gjeldende.version)}
          onEndretImens={() => void hentPaNytt()}
        />
      )}
    </div>
    </Bevaringsnavn.Provider>
  )
}

function Seksjon({ tittel, hjelp, info, children }: { tittel: string; hjelp?: string; info?: string; children: ReactNode }) {
  const id = useId()
  return (
    <section className="personalregler__seksjon" aria-labelledby={id}>
      <div className="personalregler__tittel">
        <h2 id={id} className="gruppeside__deltittel">
          {tittel}
        </h2>
        {info && <Infoikon etikett={`Om ${tittel.toLowerCase()}`} forklaring={info} />}
      </div>
      {hjelp && <p className="felt__hjelp">{hjelp}</p>}
      {children}
    </section>
  )
}

/** Statuskatalogen, skrivebeskyttet (A-STA-06, A-REG-06). */
function Statuskatalog({ regler }: { regler: RuleSet }) {
  return (
    <Seksjon tittel="Statuser">
      <div className="personaltabell__ramme">
        <table className="personaltabell" aria-label="Statuser">
          <thead>
            <tr>
              <th scope="col">Status</th>
              <th scope="col">Gruppe</th>
              <th scope="col">Vaktfritak</th>
            </tr>
          </thead>
          <tbody>
            {/* Svarene på vaktvalget (Møte, #878) står ikke for seg. */}
            {regler.statuses.filter(isListedStatus).map((s) => (
              <tr key={s.id}>
                <th scope="row">
                  <Statusnavn def={s} />
                  {!s.active && <span className="personaltabell__dempet"> (utgått)</span>}
                </th>
                <td>{gruppenavn(regler, s.group)}</td>
                <td>{fritakstekst(s)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="felt__hjelp">Disse reglene kan ikke endres her. Kontakt systemarkitekten hvis du ønsker å endre dem.</p>
    </Seksjon>
  )
}

interface Endrer {
  regler: RuleSet
  kanEndre: boolean
  onEndre: (fn: (r: RuleSet) => RuleSet) => void
}

/** Antall per ukedag og helligdager per bemanningsoppgave (A-REG-01), og hvilke statuser som bemannes. */
function Bemanningsbehov({ regler, kanEndre, onEndre }: Endrer) {
  const id = useId()
  const [valgt, setNy] = useUtkastverdi('ny', '')
  const statuser = statusIndex(regler)
  const kalender = workCalendarOf(regler)
  const kandidater = nyeBehov(regler)
  // Et valg som ikke lenger kan få et nytt behov (en annen har lagt det til), står ikke igjen.
  const ny = kandidater.some((s) => s.id === valgt) ? valgt : ''
  const rader = behovIRekkefolge(regler)
  // Helligdager kan bare bemannes når de er arbeidsdager (validateRules).
  const helligdagerMulig = kalender.holidays || kalender.holidayCalendar === 'none'

  return (
    <Seksjon
      tittel="Bemanningsbehov"
      hjelp={
        bareJaNei(regler)
          ? 'Kryss av dagene statusen skal bemannes. Bare disse fordeles automatisk.'
          : 'Antall per dag, eller avkrysning for statuser som er én per dag. Bare disse fordeles automatisk.'
      }
    >
      {rader.length === 0 ? (
        <p className="personaltomt">Ingen statuser bemannes.</p>
      ) : (
        <div className="personaltabell__ramme">
          <table className="personaltabell" aria-label="Bemanningsbehov">
            <thead>
              <tr>
                <th scope="col">Status</th>
                {UKEDAGER.map((d) => (
                  <th key={d.kort} scope="col" className="personaltabell__midt">
                    <abbr title={d.lang}>{d.kort}</abbr>
                  </th>
                ))}
                <th scope="col" className="personaltabell__midt">
                  Helligdager
                </th>
                {kanEndre && (
                  <th scope="col">
                    <span className="kun-skjermleser">Fjern</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rader.map((r) => {
                const def = statuser.get(r.statusId)
                const navn = def?.name ?? r.statusId
                const maks = def ? staffingMax(def) : 1
                return (
                  <tr key={r.statusId}>
                    <th scope="row">
                      <Statusnavn def={def} />
                      {staffingKind(r) === 'task' && <span className="personaltabell__dempet"> · lettere oppgave</span>}
                    </th>
                    {r.perWeekday.map((n, i) => (
                      <td key={i} className="personaltabell__midt">
                        {kalender.weekdays[i] === false && n === 0 ? (
                          <span className="personaltabell__dempet" aria-label={`${navn}: ${UKEDAGER[i]!.lang} er ikke arbeidsdag`}>
                            –
                          </span>
                        ) : maks === 1 ? (
                          <input
                            type="checkbox"
                            checked={n > 0}
                            disabled={!kanEndre}
                            aria-label={`${navn} på ${UKEDAGER[i]!.lang}`}
                            onChange={(e) => onEndre((x) => settAntall(x, r.statusId, i, e.target.checked ? 1 : 0))}
                          />
                        ) : (
                          <Tall
                            verdi={n}
                            heltall
                            etikett={`${navn} på ${UKEDAGER[i]!.lang}, antall`}
                            disabled={!kanEndre}
                            onEndre={(v) => onEndre((x) => settAntall(x, r.statusId, i, v ?? 0))}
                          />
                        )}
                      </td>
                    ))}
                    <td className="personaltabell__midt">
                      <input
                        type="checkbox"
                        checked={r.onHolidays}
                        disabled={!kanEndre || (!helligdagerMulig && !r.onHolidays)}
                        aria-label={`${navn} også på helligdager`}
                        onChange={(e) => onEndre((x) => settHelligdager(x, r.statusId, e.target.checked))}
                      />
                    </td>
                    {kanEndre && (
                      <td className="personaltabell__hoyre">
                        <Button variant="subtle" onClick={() => onEndre((x) => fjernBehov(x, r.statusId))} aria-label={`Fjern bemanningsbehovet for ${navn}`}>
                          Fjern
                        </Button>
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {kanEndre && kandidater.length > 0 && (
        <div className="personalregler__rad">
          <label className="kun-skjermleser" htmlFor={`${id}-ny`}>
            Status som skal bemannes
          </label>
          <select id={`${id}-ny`} className="felt__inndata personalregler__valg" value={ny} onChange={(e) => setNy(e.target.value)}>
            <option value="">Velg status …</option>
            {kandidater.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <Button
            variant="kant"
            disabled={!ny}
            onClick={() => {
              onEndre((x) => leggTilBehov(x, ny, kalender.weekdays))
              setNy('')
            }}
          >
            Legg til
          </Button>
        </div>
      )}
    </Seksjon>
  )
}

/** Vaktene blant behovene: rollevekt og belastning gjelder ikke de lettere oppgavene (docs/personal.md §6.4). */
const vaktbehov = (regler: RuleSet) => behovIRekkefolge(regler).filter((r) => staffingKind(r) === 'duty')

/**
 * Rollevekten per stilling og bemanningsoppgave (A-REG-03, A-NY-19): bare
 * stillingene medarbeiderne i fagmiljøet har (`relevanteStillinger`).
 */
function Rollevekter({ regler, stillinger, utenStilling, kanEndre, onEndre }: Endrer & { stillinger: readonly StaffCategory[]; utenStilling: number }) {
  const statuser = statusIndex(regler)
  const rader = vaktbehov(regler)
  if (!rader.length) return null
  const uten = utenStilling > 0 && (
    <p className="felt__hjelp">
      {utenStilling === 1 ? '1 medarbeider mangler stilling' : `${utenStilling} medarbeidere mangler stilling`} og teller med vekt {visTall(STANDARDVEKT)}.
    </p>
  )
  if (!stillinger.length)
    return (
      <Seksjon tittel="Rollevekt">
        <p className="personaltomt">Ingen medarbeidere i kalenderen har en stilling ennå.</p>
        {uten}
      </Seksjon>
    )
  return (
    <Seksjon tittel="Rollevekt" hjelp="Relativ vekt per medarbeider, ikke et antall vakter. Tomt felt teller 1." info={ROLLEVEKT_FORKLARING}>
      <div className="personaltabell__ramme">
        <table className="personaltabell" aria-label="Rollevekt">
          <thead>
            <tr>
              <th scope="col">Stilling</th>
              {rader.map((r) => (
                <th key={r.statusId} scope="col" className="personaltabell__midt">
                  <Statusnavn def={statuser.get(r.statusId)} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {stillinger.map((s) => (
              <tr key={s.id}>
                <th scope="row">{s.name}</th>
                {rader.map((r) => (
                  <td key={r.statusId} className="personaltabell__midt">
                    <Tall
                      verdi={r.categoryWeights?.[s.id]}
                      plassholder={visTall(STANDARDVEKT)}
                      etikett={`Rollevekt for ${s.name} på ${statuser.get(r.statusId)?.name ?? r.statusId}`}
                      disabled={!kanEndre}
                      onEndre={(v) => onEndre((x) => settRollevekt(x, r.statusId, s.id, v))}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {uten}
    </Seksjon>
  )
}

/**
 * Er feriestatusen låst fordi det finnes godkjent ferie fra i dag? Databasen
 * avviser et bytte da (`personal.oppsett_feriestatus`); her vises det før noe
 * lagres. `null` mens det hentes, og uten ferieplanleggingen som funksjon.
 */
function useFeriestatusLast(fagmiljo: string, ferie: boolean, iDag: string, hentPaNytt: () => Promise<boolean>): boolean | null {
  const { tilstand } = useFerieoppslag(
    fagmiljo,
    `${fagmiljo}|${ferie}`,
    useCallback(() => (ferie ? hentFeriekalender(fagmiljo) : Promise.resolve(null)), [fagmiljo, ferie]),
    useCallback(() => void hentPaNytt(), [hentPaNytt]),
  )
  if (tilstand.status !== 'klar' || !tilstand.data) return null
  // `cellKey` er «dato|medarbeider».
  return [...tilstand.data.godkjente.keys()].some((k) => k.slice(0, 10) >= iDag)
}

/**
 * Ferieplanleggingen (#1041 §2): hvilken status som er ferieønsket, hvilken et
 * godkjent ønske blir, og teksten medarbeideren ser når godkjent ferie endres.
 * Statusen et godkjent ønske blir, kan ikke byttes mens det finnes godkjent
 * ferie fra i dag (`last`): godkjenningene gjelder datoene med den statusen.
 */
function Ferieplanlegging({ regler, kanEndre, onEndre, last }: Endrer & { last: boolean | null }) {
  const id = useId()
  const v = regler.vacation
  const { onsker, ferier } = feriestatuser(regler)
  const andre = godkjenningsstatuser(regler)
  const kan = v !== undefined || nyFerieplanlegging(regler, STATUS_IDS.vacation) !== null
  const velger = (felt: 'wishStatus' | 'vacationStatus', navn: string, valg: readonly { id: string; name: string }[], hjelp?: string) => (
    <div className="felt">
      <label className="felt__merkelapp" htmlFor={`${id}-${felt}`}>
        {navn}
      </label>
      <select
        id={`${id}-${felt}`}
        className="felt__inndata personalregler__valg"
        value={v![felt]}
        disabled={!kanEndre || (felt === 'vacationStatus' && last !== false)}
        aria-describedby={hjelp ? `${id}-${felt}-hjelp` : undefined}
        onChange={(e) => onEndre((x) => (x.vacation ? settFerieplanlegging(x, { ...x.vacation, [felt]: e.target.value }) : x))}
      >
        {valg.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      {hjelp && (
        <p id={`${id}-${felt}-hjelp`} className="felt__hjelp">
          {hjelp}
        </p>
      )}
    </div>
  )
  return (
    <Seksjon
      tittel="Ferieplanlegging"
      hjelp="Ønskene medarbeiderne registrerer, vurderes og bekreftes av de ferieansvarlige i fanen Ferie. Et godkjent ønske blir statusen du velger her."
    >
      <label className="avkryssing">
        <input
          type="checkbox"
          checked={v !== undefined}
          disabled={!kanEndre || !kan}
          onChange={(e) => onEndre((x) => settFerieplanlegging(x, e.target.checked ? (nyFerieplanlegging(x, STATUS_IDS.vacation) ?? undefined) : undefined))}
        />
        <span>Ferieønsker behandles i fanen Ferie</span>
      </label>
      {!kan && <p className="personaltomt">Statuskatalogen har ingen ønskestatus, eller ingen status et godkjent ønske kan bli.</p>}
      {v && (
        <div className="personalregler__felter">
          {velger('wishStatus', 'Ferieønsket', onsker)}
          {velger('vacationStatus', 'Et godkjent ønske blir', ferier, last ? 'Kan ikke byttes så lenge det finnes godkjent ferie fra i dag.' : undefined)}
          {andre.length > 0 && (
            <fieldset className="felt personalregler__bred personalregler__godkjenner">
              <legend className="felt__merkelapp">Leder godkjenner også (valgfri)</legend>
              <div className="personalregler__stillinger">
                {andre.map((s) => (
                  <label key={s.id} className="avkryssing">
                    <input
                      type="checkbox"
                      checked={v.approvalStatuses?.includes(s.id) ?? false}
                      disabled={!kanEndre}
                      aria-describedby={`${id}-andre-hjelp`}
                      onChange={(e) => onEndre((x) => settGodkjenningsstatus(x, s.id, e.target.checked))}
                    />
                    <span>{s.name}</span>
                  </label>
                ))}
              </div>
              <p id={`${id}-andre-hjelp`} className="felt__hjelp">
                Det medarbeiderne legger inn selv med disse statusene, står uten ledergodkjenning til de ferieansvarlige har godkjent eller avvist det i fanen
                Ferie, sammen med ferieønskene.
              </p>
            </fieldset>
          )}
          <div className="felt personalregler__bred">
            <label className="felt__merkelapp" htmlFor={`${id}-tekst`}>
              Tekst når godkjent ferie endres (valgfri)
            </label>
            <textarea
              id={`${id}-tekst`}
              className="felt__inndata"
              rows={2}
              maxLength={CHANGE_NOTICE_MAX}
              value={v.changeNotice ?? ''}
              disabled={!kanEndre}
              aria-describedby={`${id}-tekst-hjelp`}
              onChange={(e) => onEndre((x) => settFerietekst(x, e.target.value))}
            />
            <p id={`${id}-tekst-hjelp`} className="felt__hjelp">
              Står i dialogen når en medarbeider endrer ferie som er godkjent, for eksempel hvor endringen også må registreres.
            </p>
          </div>
        </div>
      )}
    </Seksjon>
  )
}

/**
 * Stillingsgruppene og tersklene for sårbar bemanning (#1041 §6, #1047): hvor
 * mange i hver gruppe som må være planlagt til stede på en arbeidsdag. Hver
 * stilling kan høre til én gruppe; en ny gruppe får tersklene i bestillingen.
 */
function Stillingsgrupper({ regler, kategorier, kanEndre, onEndre }: Endrer & { kategorier: readonly StaffCategory[] }) {
  const grupper = stillingsgrupper(regler)
  const gruppen = new Map(grupper.flatMap((g) => g.categories.map((c) => [c, g] as const)))
  const kjente = new Set(kategorier.map((k) => k.id))
  // En stilling som er fjernet fra stillingslisten, står med i gruppen til den tas ut.
  const stillingene = (g: { categories: string[] }) => [...kategorier, ...g.categories.filter((c) => !kjente.has(c)).map((id) => ({ id, name: 'Fjernet stilling' }))]
  return (
    <Seksjon
      tittel="Sårbar bemanning"
      hjelp="Hvor mange i hver stillingsgruppe som må være planlagt til stede på en arbeidsdag. Under grensene er dagen sårbar eller svært sårbar i fanen Ferie og i kalenderen. Markeringen hindrer aldri noe."
    >
      {grupper.length === 0 ? (
        <p className="personaltomt">Ingen stillingsgrupper. Uten dem markeres ikke bemanningen.</p>
      ) : (
        <div className="personaltabell__ramme">
          <table className="personaltabell" aria-label="Stillingsgrupper">
            <thead>
              <tr>
                <th scope="col">Gruppe</th>
                <th scope="col">Stillinger</th>
                <th scope="col" className="personaltabell__midt">
                  Sårbar under
                </th>
                <th scope="col" className="personaltabell__midt">
                  Svært sårbar under
                </th>
                {kanEndre && (
                  <th scope="col">
                    <span className="kun-skjermleser">Fjern</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {grupper.map((g, i) => (
                <tr key={g.id}>
                  <th scope="row">
                    <input
                      className="felt__inndata personalregler__navn"
                      type="text"
                      maxLength={60}
                      value={g.name}
                      disabled={!kanEndre}
                      aria-label={`Navnet på stillingsgruppe ${i + 1}`}
                      onChange={(e) => onEndre((x) => endreStillingsgruppe(x, g.id, (y) => ({ ...y, name: e.target.value })))}
                    />
                  </th>
                  <td>
                    <fieldset className="personalregler__stillinger">
                      <legend className="kun-skjermleser">Stillinger i stillingsgruppe {i + 1}</legend>
                      {stillingene(g).map((k) => {
                        const annen = gruppen.get(k.id)
                        const med = annen?.id === g.id
                        return (
                          <label key={k.id} className="avkryssing">
                            <input
                              type="checkbox"
                              checked={med}
                              disabled={!kanEndre || (annen !== undefined && !med)}
                              onChange={(e) => onEndre((x) => settGruppestilling(x, g.id, k.id, e.target.checked, kategorier))}
                            />
                            <span>
                              {k.name}
                              {annen && !med && <span className="personaltabell__dempet"> ({annen.name})</span>}
                            </span>
                          </label>
                        )
                      })}
                    </fieldset>
                  </td>
                  {(['vulnerableBelow', 'criticalBelow'] as const).map((felt) => (
                    <td key={felt} className="personaltabell__midt">
                      <Tall
                        verdi={g[felt]}
                        heltall
                        etikett={`${felt === 'vulnerableBelow' ? 'Sårbar under' : 'Svært sårbar under'}, stillingsgruppe ${i + 1}`}
                        disabled={!kanEndre}
                        onEndre={(n) => n !== undefined && onEndre((x) => endreStillingsgruppe(x, g.id, (y) => ({ ...y, [felt]: n })))}
                      />
                    </td>
                  ))}
                  {kanEndre && (
                    <td className="personaltabell__hoyre">
                      <Button variant="subtle" onClick={() => onEndre((x) => fjernStillingsgruppe(x, g.id))} aria-label={`Fjern stillingsgruppe ${i + 1}`}>
                        Fjern
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {kanEndre && grupper.length < STAFFING_LEVEL_LIMITS.groups && (
        <div className="personalregler__rad">
          <Button variant="kant" onClick={() => onEndre((x) => leggTilStillingsgruppe(x, 'Ny gruppe'))}>
            Legg til stillingsgruppe
          </Button>
        </div>
      )}
    </Seksjon>
  )
}

/** Et felt bak «Avanserte valg»: navnet med et info-ikon, og tallfeltet (som har sitt eget navn). */
function Valgfelt({ navn, info, infoetikett, children }: { navn: ReactNode; info: string; infoetikett: string; children: ReactNode }) {
  return (
    <div className="felt">
      <span className="felt__merkelapp personalregler__merkelapp">
        {navn}
        <Infoikon etikett={infoetikett} forklaring={info} />
      </span>
      {children}
    </div>
  )
}

/** Hvor tung hver vakttype er når vaktene spres (1 er vanlig). */
function Belastning({ regler, kanEndre, onEndre }: Endrer) {
  const statuser = statusIndex(regler)
  const rader = vaktbehov(regler)
  if (!rader.length) return null
  return (
    <Seksjon tittel="Belastning">
      <div className="personalregler__felter">
        {rader.map((r) => {
          const navn = statuser.get(r.statusId)?.name ?? r.statusId
          return (
            <Valgfelt key={r.statusId} navn={<Statusnavn def={statuser.get(r.statusId)} />} info={BELASTNING_FORKLARING} infoetikett={`Om belastning for ${navn}`}>
              <Tall verdi={r.load} plassholder="1" etikett={`Belastning for ${navn}`} disabled={!kanEndre} onEndre={(v) => onEndre((x) => settBelastning(x, r.statusId, v))} />
            </Valgfelt>
          )
        })}
      </div>
    </Seksjon>
  )
}

/** Vektene for de myke målene i fordelingen (§6.1); harde krav og dekning går alltid foran. */
function Fordelingsvekter({ regler, kanEndre, onEndre }: Endrer) {
  const verdier = allocationSettings(regler)
  return (
    <Seksjon tittel="Vekter i fordelingen" hjelp="Høyere tall veier tyngre. Harde krav og dekning går alltid foran.">
      <div className="personalregler__felter">
        {FORDELINGSVALG.map(({ felt, navn, forklaring }) => {
          const grense = isAllocationLimitedField(felt) ? ALLOCATION_FIELD_LIMITS[felt] : null
          const enhet = grense ? (grense.unit === 'prosent' ? ' (%)' : ' (dager)') : ''
          return (
            <Valgfelt key={felt} navn={`${navn}${enhet}`} info={forklaring} infoetikett={`Om ${navn.toLowerCase()}`}>
              <Tall verdi={verdier[felt]} heltall={grense !== null} etikett={`${navn}${enhet}`} disabled={!kanEndre} onEndre={(v) => v !== undefined && onEndre((x) => settFordeling(x, felt, v))} />
            </Valgfelt>
          )
        })}
      </div>
    </Seksjon>
  )
}

/**
 * En verdi i et felt som hører til utkastet, som teksten i et tallfelt: den
 * overlever en oppdatering av appen, men ikke et nytt utkast eller en ny
 * versjon (`Bevaringsnavn`). `useBevart` beholder verdien ved navnebytte, så
 * den settes tilbake her, og den gamle vises ikke i mellomtiden.
 */
function useUtkastverdi<T>(del: string, tom: T): [T, (verdi: T) => void] {
  const navn = useContext(Bevaringsnavn)
  const [verdi, setVerdi] = useBevart<T>(navn && `${navn}-${del}`, tom)
  const forrige = useRef(navn)
  useEffect(() => {
    if (forrige.current === navn) return
    forrige.current = navn
    setVerdi(tom)
  }, [navn, setVerdi, tom])
  return [forrige.current === navn ? verdi : tom, setVerdi]
}

/**
 * Et tallfelt med komma eller punktum. Mens det skrives, står teksten som
 * den er; et gyldig tall går til utkastet med en gang, og et tomt felt som
 * `undefined`. Når feltet forlates, står tallet fra utkastet igjen. Grensene
 * kontrolleres av domenet, så feilen vises under skjemaet.
 */
function Tall({
  verdi,
  onEndre,
  etikett,
  plassholder,
  heltall,
  disabled,
}: {
  verdi: number | undefined
  onEndre: (v: number | undefined) => void
  etikett: string
  plassholder?: string
  heltall?: boolean
  disabled?: boolean
}) {
  // Det som står i feltet mens det skrives, som «2,», overlever også en oppdatering av appen.
  const [tekst, setTekst] = useUtkastverdi<string | null>(`felt-${etikett}`, null)
  return (
    <input
      className="felt__inndata personalregler__tall"
      type="text"
      inputMode={heltall ? 'numeric' : 'decimal'}
      autoComplete="off"
      aria-label={etikett}
      placeholder={plassholder}
      disabled={disabled}
      value={tekst ?? (verdi === undefined ? '' : visTall(verdi))}
      onChange={(e) => {
        const ren = renskTall(e.target.value)
        if (ren === null || (heltall && /[.,]/.test(ren))) return
        setTekst(ren)
        if (ren === '') return onEndre(undefined)
        const n = lesTall(ren)
        if (n !== null) onEndre(n)
      }}
      onBlur={() => setTekst(null)}
    />
  )
}

