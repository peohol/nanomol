/**
 * Statusboblen (A-BOB-01–06, personal-design.md §2 og §4): ved cellen, med
 * fast hode (bilde, navn og dato), en midtstilt verktøylinje øverst (Flytt,
 * Merknad, Slett og administrativt vaktfritak der det er lov), merknaden når
 * den er åpnet og klokkeslettet, som alltid står når statusen finnes (#839),
 * rett under, og statusvalgene gruppert etter visningsgruppe.
 * Et valg lagres med en gang; et nytt klikk på valgt status fjerner den. Uten
 * medarbeider (plussknappen i måneden for vaktplanansvarlige) velges først
 * hvem, og så står statusvalgene. En kollega ser en annens registrering bare
 * til lesing, uten sperretekst (P7c). Med funksjonen `personal-gjentakelser`
 * kan en status uten bemanning gjentas med «Gjenta»-feltet, og en forekomst
 * endres og slettes her som andre statuser, med valget av omfang først
 * (`Statusgjentakelse` og `Serieredigering`, #701, #752). I «Periode» på en dag
 * i en periode gjelder verktøylinjen hele perioden (`usePeriodeboble`, #923); der spør boblen først «Hva vil du
 * redigere?» (hele perioden eller bare dagen, #945), og menyen etter svaret plasseres over eller under
 * dagen etter plassen den selv trenger (`useBobletrinn`). På smale flater er boblen et ark nedenfra
 * (`Boble`). Infoknappen øverst til høyre viser hvem som la inn statusen og
 * når (`Statusopphavsknapp`, #955), og ved siden av den åpner
 * vaktplanansvarlige og lokale administratorer historikken for registreringen,
 * også for en tom celle (`Historikkknapp`, #957). Oppførselen står i `redigering.ts`.
 */
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { DUTY_QUESTION, dutyChoices, type DutyChoice } from '@delt/personal/catalog'
import { vaktGaarIKladden, vakttyper } from '@delt/personal/kladd'
import { entriesAt, personAt, personById, rulesForDate, timeText } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, Person } from '@delt/personal/types'
import { Bryter } from '../../components/Bryter'
import { Trinnbryter } from '../../components/Trinnbryter'
import { useAktivitetsstatuser, type Aktivitetsstatuser } from '../aktiviteter/aktivitetsstatuskontekst'
import { usePeriodeboble } from '../gjentakelse/Fravaersperiode'
import { Statusgjentakelse } from '../gjentakelse/Statusgjentakelse'
import { useHarGjentakelser } from '../gjentakelse/serieredigeringskontekst'
import { Avatar, Boble, KIkon, KIkonknapp, Knapp, StatusIkon, useBobletrinn, type Kikonnavn } from './deler'
import type { Forlopsoppslag } from './forlop'
import { useFlytting } from './flytting/Flytting'
import { useKalenderbilde } from './Kalenderdata'
import { useKladd } from './Kladdlag'
import { liste, udekketListe } from './meldingstekst'
import { LEGG_TIL, useDetaljer, useStatusredigering, type Fortrengning, type Overtakelse, type Statusredigering, type Statusvalggruppe } from './redigering'
import { useRett } from './rett'
import { Statusopphavsknapp } from './Statusopphav'
import { Historikkknapp } from '../historikk/Historikkflyt'
import { Ferielinje } from '../ferie/Ferielinje'
import { Foresporselvalg } from '../foresporsler/Foresporselvalg'
import { useVaktbytte } from '../foresporsler/Vaktbytte'
import { OWN_BLOCK } from '@delt/personal/own'
import { dato, kortnavn, statusdef, toneKlasse } from './visning'
import './statusboble.css'

export interface StatusbobleProps {
  /** Medarbeideren; uten: en dag i måneden, der medarbeideren velges først. */
  personId?: string
  dato: IsoDate
  anker: HTMLElement | null
  /** Medarbeiderne som vises, til valget av medarbeider. */
  folk: Person[]
  onLukk: () => void
  /** Åpne dagen i dagsvisningen med pilknappen ved datoen; uten: ingen slik knapp (dagsvisningen selv, og måneden, der datotallet gjør det). */
  onAapneDag?: () => void
  /** Forløpene i visningen (`useForlop`): perioden dagen hører til, også for vakter (#864). */
  forlop?: Forlopsoppslag | undefined
  /** Dagene visningen viser (Helg-filteret), til «Flytt» av en hel periode (#923). */
  vises?: ((dag: IsoDate) => boolean) | undefined
  /** Registreringen som ble trykket, når dagen har flere (#1028); uten: hovedstatusen. */
  oppforing?: string | undefined
}

export function Statusboble({ personId, dato: dag, anker, folk, onLukk, onAapneDag, forlop, vises, oppforing }: StatusbobleProps) {
  const [valgtPerson, settValgtPerson] = useState(personId)
  const { state } = useKalenderbilde()
  const navn = valgtPerson ? state.people.find((p) => p.id === valgtPerson)?.name : undefined
  return (
    <Boble
      anker={anker}
      etikett={valgtPerson ? `${navn ?? 'Status'}, ${dato.lang(dag)}` : `Velg medarbeider, ${dato.lang(dag)}`}
      onLukk={onLukk}
      klasse="statusboble"
    >
      {valgtPerson ? (
        <Redigering personId={valgtPerson} dag={dag} onLukk={onLukk} onAapneDag={onAapneDag} forlop={forlop} vises={vises} oppforing={oppforing} />
      ) : (
        <Personvelger dag={dag} folk={folk} velg={settValgtPerson} />
      )}
    </Boble>
  )
}

/** Merknad og klokkeslett som én kort tekst. */
export function detaljtekst(entry: CalendarEntry | undefined): string | undefined {
  if (!entry) return undefined
  const tid = timeText(entry)
  const deler = [tid ? `Kl. ${tid}` : null, entry.note ?? null].filter(Boolean)
  return deler.length ? deler.join(' · ') : undefined
}

/** Pilknappen til høyre for datoen i hodet, som åpner dagen i dagsvisningen (#839). */
function AapneDag({ onAapneDag }: { onAapneDag?: () => void }) {
  if (!onAapneDag) return null
  return <KIkonknapp ikon="chev" className="statusboble__dag" storrelse="liten" etikett="Gå til dagsvisning på denne dagen" onClick={onAapneDag} />
}

// --- Valget av medarbeider -----------------------------------------------------------------------

function Personvelger({ dag, folk, velg }: { dag: IsoDate; folk: Person[]; velg: (id: string) => void }) {
  useBobletrinn('medarbeider')
  const { state, today, aktivPaa } = useKalenderbilde()
  const rett = useRett()
  // Statusene slik de het dagen, som i cellen (`statusdef`).
  const rules = rulesForDate(state, dag, today)
  // Kolleger kan bare velge seg selv (A-NY-17).
  const meg = rett.meg ? (folk.find((p) => p.id === rett.meg) ?? state.people.find((p) => p.id === rett.meg)) : undefined
  const valgbare = (rett.planlegger ? folk : meg ? [meg] : []).filter((p) => aktivPaa(p.id, dag))
  return (
    <div className="personvelger">
      <p className="statusboble__tittel">{dato.lang(dag)}</p>
      {valgbare.length ? (
        <ul>
          {valgbare.map((p, i) => {
            // Hovedstatusen, og hvor mange andre dagen har (#1028).
            const [e, ...andre] = entriesAt(state, p.id, dag)
            const def = e ? statusdef(state, rules, e.statusId) : undefined
            return (
              <li key={p.id}>
                <button type="button" className="personvelger__rad" onClick={() => velg(p.id)} data-autofocus={i === 0 ? '' : undefined}>
                  <Avatar navn={p.name} id={p.id} />
                  <span className="personvelger__navn">{p.name}</span>
                  {def ? (
                    <span className={`personvelger__status ${toneKlasse(def)}`}>
                      <StatusIkon def={def} />
                      {def.name}
                      {andre.length ? <span className="dempet"> +{andre.length}</span> : null}
                    </span>
                  ) : null}
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="dempet">Ingen medarbeidere å velge denne dagen.</p>
      )}
    </div>
  )
}

// --- Redigeringen -----------------------------------------------------------------------------------

function Redigering({
  personId,
  dag,
  onLukk,
  onAapneDag,
  forlop,
  vises,
  oppforing,
}: {
  personId: string
  dag: IsoDate
  onLukk: () => void
  onAapneDag?: (() => void) | undefined
  forlop?: Forlopsoppslag | undefined
  vises?: ((dag: IsoDate) => boolean) | undefined
  oppforing?: string | undefined
}) {
  const { state, today, fagmiljo } = useKalenderbilde()
  const r = useStatusredigering(personId, dag, oppforing)
  // Med vaktforespørslene kan den egne vakten gis bort eller byttes her: da gjelder ikke «Bytte av vakt går via vaktplanansvarlig».
  const vb = useVaktbytte()
  const forespores = !!vb?.tilgjengelig && r.alle.some((e) => vb.sendt(e.id) || !vb.sperre(e))
  const periode = usePeriodeboble(personId, dag, r, onLukk, { forlop, vises })
  // I «Periode» erstatter periodedelen dagens klokkeslett, merknad, «Gjenta» og statusvalg (#864), og verktøylinjen
  // gjelder hele perioden (#923): lås og vaktfritak gjelder én dag og står bare i «Denne dagen».
  const iPeriodemodus = !!periode.innhold
  const pv = periode.verktoy
  // Hele menyen plasseres etter plassen den selv trenger, ikke etter spørsmålet eller ventingen før den.
  useBobletrinn(periode.sporsmal || periode.henter ? 'for' : 'meny')
  const flytting = useFlytting()
  const gjentakelser = useHarGjentakelser()
  const kilde = useAktivitetsstatuser().kilde
  // Klokkeslettet står alltid; merknadsfeltet bare med en merknad eller når «Merknad» er trykket (#839).
  // Aktivitetens navn som merknad står over (`Fraaktivitet`, #891): feltet åpnes bare med «Merknad».
  const [merknadApen, settMerknadApen] = useState(!!r.entry?.note && !r.entry.activity)
  // Åpnet med knappen: merknadsfeltet får fokus.
  const [aapnetNaa, settAapnetNaa] = useState(false)
  const id = useId()

  const hode = (
    <div className="statusboble__hode">
      <Avatar navn={r.person?.name ?? ''} id={r.person?.id} />
      <div>
        <p className="statusboble__tittel">{r.person?.name}</p>
        <p className="statusboble__dato dempet">
          {dato.lang(dag)}
          <AapneDag onAapneDag={onAapneDag} />
        </p>
        <Lagmerke personId={personId} dag={dag} entry={r.entry} />
      </div>
      {/* Øverst til høyre, diskret: historikken for registreringen, også for en tom celle (#957), og hvem som la inn
          statusen (#955). */}
      <div className="statusboble__hodeknapper">
        <Historikkknapp personId={personId} dato={dag} entry={r.entry} onLukk={onLukk} />
        {r.entry ? <Statusopphavsknapp entry={r.entry} /> : null}
      </div>
    </div>
  )
  if (r.overtakelse) {
    return (
      <div className="statusboble__redigering">
        {hode}
        <Overta o={r.overtakelse} />
      </div>
    )
  }
  if (r.fortrengning) {
    return (
      <div className="statusboble__redigering">
        {hode}
        <Fortreng f={r.fortrengning} />
      </div>
    )
  }
  // En dag i en periode: «Hva vil du redigere?» først (#945), så boblen med svaret i bryteren «Varighet».
  if (periode.sporsmal) {
    return (
      <div className="statusboble__redigering">
        {hode}
        {periode.sporsmal}
      </div>
    )
  }
  return (
    <div className="statusboble__redigering">
      {hode}
      {/* Godkjent ferie, og den innloggedes eget avslag på dagen, uansett hva dagen ellers har (#1044). */}
      {iPeriodemodus ? null : <Ferielinje personId={personId} dag={dag} entry={r.entry} />}
      {/* Dagens statuser og «+ Legg til status» når dagen har flere, eller en kan legges til (#1028). */}
      {!iPeriodemodus && (r.alle.length > 1 || r.kanLeggeTil) ? <Registreringer r={r} /> : null}
      {r.entry?.activity ? <Fraaktivitet entry={r.entry} kilde={kilde} overstyres={r.kanRedigere} /> : null}
      {/* «Gi bort vakten» og «Bytt vakt» for en egen publisert vakt, eller forespørselen den har (#1242). */}
      {iPeriodemodus ? null : <Foresporselvalg alle={r.alle} fagmiljo={fagmiljo} onLukk={onLukk} />}
      {r.kanRedigere && r.entry ? (
        <div className="statusboble__verktoy" role="toolbar" aria-label="Verktøy">
          {pv ? (
            pv.flytt ? <Verktoy ikon="flytt" tekst="Flytt" onClick={pv.flytt} /> : null
          ) : r.entry.activity ? null : (
            <Verktoy
              ikon="flytt"
              tekst="Flytt"
              onClick={() => {
                flytting.start(r.entry!.id)
                onLukk()
              }}
            />
          )}
          <Verktoy
            ikon="merknad"
            tekst="Merknad"
            trykket={iPeriodemodus ? periode.merknadApen : merknadApen}
            onClick={() => {
              if (iPeriodemodus) return periode.veksleMerknad()
              settMerknadApen((m) => !m)
              settAapnetNaa(true)
            }}
          />
          {r.kanLase && !iPeriodemodus ? <Verktoy ikon="lock" tekst={r.laast ? 'Låst' : 'Lås'} trykket={r.laast} onClick={() => r.settLaas(!r.laast)} /> : null}
          {pv && !pv.slett ? null : (
            <Verktoy
              ikon="trash"
              tekst="Slett"
              fare
              onClick={() => {
                if (pv?.slett) return pv.slett()
                if (periode.fjern() || !r.fjern()) onLukk()
              }}
            />
          )}
        </div>
      ) : null}
      {r.kanGiFritak && !iPeriodemodus ? (
        <div className="statusboble__fritak">
          <Bryter pa={r.fritak} onEndre={r.settFritak}>
            Vaktfritak
          </Bryter>
        </div>
      ) : null}
      {/* Én bryter for varigheten, for alle statuser, over alt som gjelder dagen eller perioden (#864). */}
      {periode.bryter}
      {/* En dag i en periode, og en ny periode, har periodevalgene i stedet for «Gjenta» (#843). */}
      {gjentakelser && r.kanRedigere && r.entry && !periode.iPeriode && !iPeriodemodus ? <Statusgjentakelse entry={r.entry} /> : null}
      {/* Merknaden og klokkeslettet står øverst, rett under verktøylinjen, så merknaden er synlig når den åpnes. */}
      {r.kanRedigere && r.entry && !iPeriodemodus ? (
        // Et nytt valg av registrering gir nye felt; utkastet til den forrige lagres når feltene lukkes (#1028).
        <Detaljer key={r.valgtId ?? ''} personId={personId} dag={dag} oppforing={r.entry.id} hvor={r.hvor} merknad={merknadApen} fokus={aapnetNaa} />
      ) : null}
      {/* «Kan du ha vakt denne dagen?» ved en status med vaktvalg (Møte, #878). */}
      {r.kanRedigere && r.entry && r.vaktvalg && !iPeriodemodus ? (
        <Vaktvalg
          valg={r.vaktvalg}
          verdi={r.entry.statusId}
          onVelg={(id) => {
            const def = rulesForDate(state, dag, today).statuses.find((x) => x.id === id)
            if (def && !periode.velg(def)) r.velg(def, { svar: true })
          }}
        />
      ) : null}
      {r.melding ? (
        <p className="statusboble__melding" role="alert">
          {r.melding}
        </p>
      ) : null}
      {r.problemer.length && !r.bareLese ? <p className="statusboble__melding">{r.problemer.map((p) => p.message).join(' ')}</p> : null}
      {r.kanRedigere ? (
        <>
          {periode.panel}
          {periode.innhold ?? <Statusvalgliste grupper={periode.grupper(r.grupper)} onVelg={(s) => periode.velg(s) || r.velg(s)} beskrivelse={id} foran={periode.foran} />}
        </>
      ) : (
        <>
          <Lesevisning entry={r.entry} />
          {r.sperre && !r.bareLese && !(forespores && r.sperre === OWN_BLOCK.duty) ? <p className="statusboble__sperre">{r.sperre}</p> : null}
        </>
      )}
    </div>
  )
}

/**
 * «Kan du ha vakt denne dagen?» (#878, personal.md §6.3): svarene som en
 * trinnbryter, fra «Ja» til «Nei». Hvert svar er en egen status i katalogen,
 * så et nytt svar lagres som et statusbytte og kan angres.
 */
function Vaktvalg({ valg, verdi, onVelg }: { valg: DutyChoice[]; verdi: string; onVelg: (statusId: string) => void }) {
  const id = useId()
  return (
    <div className="statusboble__vaktvalg">
      <p id={id} className="statusboble__vaktsporsmal">
        {DUTY_QUESTION}
      </p>
      <Trinnbryter etikett={DUTY_QUESTION} beskrivelse={id} valg={valg.map((v) => ({ verdi: v.statusId, merke: v.label }))} verdi={verdi} onVelg={onVelg} />
    </div>
  )
}

/**
 * Hvor en status fra en aktivitet kommer fra (#828), og at et nytt valg overstyrer den. Navnet er aktiviteten den
 * innloggede ser, ellers merknaden: databasen gir statusen aktivitetens navn som merknad (#891).
 */
function Fraaktivitet({ entry, kilde, overstyres }: { entry: CalendarEntry; kilde: Aktivitetsstatuser['kilde']; overstyres: boolean }) {
  const navn = kilde(entry)?.tittel ?? entry.note
  return (
    <p className="statusboble__aktivitet">
      <KIkon navn="aktiviteter" />
      <span>
        Fra {navn ? `aktiviteten ${navn}` : 'en aktivitet'}.{overstyres ? ' En annen status overstyrer den.' : ''}
      </span>
    </p>
  )
}

function Verktoy({ ikon, tekst, onClick, trykket, fare }: { ikon: Kikonnavn; tekst: string; onClick: () => void; trykket?: boolean; fare?: boolean }) {
  return (
    <button type="button" className="statusboble__verktoyknapp" aria-pressed={trykket} data-fare={fare ? '' : undefined} onClick={onClick}>
      <KIkon navn={ikon} />
      <span>{tekst}</span>
    </button>
  )
}

/**
 * Statusvalgene gruppert etter visningsgruppe. Den valgte har bakgrunn og
 * hake, de andre er dempet, men klikkbare. Et valg som ikke går, står med
 * årsaken (forklaring og skjermlesertekst), og et trykk sier hvorfor.
 */
export function Statusvalgliste({
  grupper,
  onVelg,
  beskrivelse,
  foran,
}: {
  grupper: Statusvalggruppe[]
  onVelg: (s: Statusvalggruppe['items'][number]['status']) => void
  beskrivelse?: string
  /** Et valg først i gruppen («Til stede» i en fraværsperiode). */
  foran?: Partial<Record<string, ReactNode>>
}) {
  const harValgt = grupper.some((g) => g.items.some((x) => x.valgt))
  let forste = !harValgt
  return (
    <div className="statusvalg" data-valgt={harValgt ? '' : undefined}>
      {grupper.map((g) => (
        <div key={g.gruppe} role="group" aria-label={g.navn} className="statusvalg__gruppe">
          <p className="statusvalg__tittel" aria-hidden="true">
            {g.navn}
          </p>
          {foran?.[g.gruppe]}
          {g.items.map(({ status: s, valgt, hindring }) => {
            const autofokus = valgt || (forste && !hindring)
            if (autofokus) forste = false
            const hint = valgt ? 'Klikk igjen for å fjerne' : (hindring ?? undefined)
            // Årsaken står ved siden av knappen, så den ikke blir en del av navnet.
            return (
              <Fragment key={s.id}>
                <button
                  type="button"
                  className={`statusvalg__valg ${toneKlasse(s)}`}
                  aria-pressed={valgt}
                  aria-disabled={hindring ? true : undefined}
                  aria-describedby={hindring && beskrivelse ? `${beskrivelse}-${s.id}` : undefined}
                  data-autofocus={autofokus ? '' : undefined}
                  data-hint={hint}
                  onClick={() => onVelg(s)}
                >
                  <StatusIkon def={s} />
                  <span>{s.name}</span>
                  {valgt ? <KIkon navn="done" className="statusvalg__hake" /> : null}
                </button>
                {hindring && beskrivelse ? (
                  <span id={`${beskrivelse}-${s.id}`} className="kun-skjermleser">
                    {hindring}
                  </span>
                ) : null}
              </Fragment>
            )
          })}
        </div>
      ))}
    </div>
  )
}

function Lesevisning({ entry }: { entry?: CalendarEntry }) {
  const { state, today } = useKalenderbilde()
  const rules = entry ? rulesForDate(state, entry.date, today) : undefined
  const def = entry && rules ? statusdef(state, rules, entry.statusId) : undefined
  if (!entry || !def) return <p className="dempet">Ingen status.</p>
  // Svaret på vaktvalget står med merknaden og klokkeslettet (#878).
  // Kan medarbeideren ikke ha noen av vaktene, betyr svaret ingenting og står ikke.
  const person = personAt(state, entry.personId, entry.date, today) ?? personById(state, entry.personId)
  const svar = person && dutyChoices(rules!, entry.statusId, person)?.find((c) => c.statusId === entry.statusId)?.label
  // Merknaden til en status fra en aktivitet er aktivitetens navn, som står over (`Fraaktivitet`, #891).
  const detaljer = [svar ? `Kan ha vakt: ${svar}` : null, detaljtekst(entry.activity ? { ...entry, note: undefined } : entry)].filter(Boolean).join(' · ') || undefined
  return (
    <div className={`statusboble__lesing ${toneKlasse(def)}`}>
      <StatusIkon def={def} />
      <div>
        <strong>{def.name}</strong>
        {detaljer ? <p className="dempet">{detaljer}</p> : null}
      </div>
    </div>
  )
}

/**
 * Dagens statuser som valg (#1028): den valgte redigeres i boblen, og «+ Legg til status» gir en ny ved siden av de
 * andre, med bare statusene som kan stå sammen med dem. Står bare når dagen har flere statuser, eller en kan legges
 * til; uten kombinasjoner i oppsettet er boblen som før.
 */
function Registreringer({ r }: { r: Statusredigering }) {
  const { state, today } = useKalenderbilde()
  const rules = rulesForDate(state, r.alle[0]?.date ?? today, today)
  return (
    <div className="statusboble__registreringer" role="group" aria-label="Statusene denne dagen">
      {r.alle.map((e) => {
        const def = statusdef(state, rules, e.statusId)
        if (!def) return null
        const tid = timeText(e)
        return (
          <button
            key={e.id}
            type="button"
            className={`statusboble__registrering ${toneKlasse(def)}`}
            aria-pressed={r.entry?.id === e.id}
            onClick={() => r.velgRegistrering(e.id)}
          >
            <StatusIkon def={def} />
            <span>{def.name}</span>
            {tid ? <span className="statusboble__registreringstid">{tid}</span> : null}
          </button>
        )
      })}
      {r.kanLeggeTil ? (
        <button type="button" className="statusboble__registrering statusboble__leggtil" aria-pressed={r.leggTil} onClick={() => r.velgRegistrering(LEGG_TIL)}>
          <KIkon navn="plus" />
          <span>Legg til status</span>
        </button>
      ) : null}
    </div>
  )
}

/**
 * Hvilket lag vakten i boblen hører til, for den som redigerer kalenderen (#1111, A4-08): rutenettet viser en
 * kladdvakt stiplet, men med boblen åpen synes ikke cellen alltid. En vakt fra kladden er merket som kladd, og en
 * gjeldende vakt sier om en endring gjelder med en gang eller legges i kladden (samme regel som `fordelEndring`).
 * Kladden tar bare imot vakter: byttes vakten til en annen status, gjelder det alltid med en gang, og det sier
 * merket. Andre statuser er alltid operative og har ikke noe merke.
 */
export const LAGTEKST = {
  kladd: 'Kladd, ikke publisert',
  tilkladd: 'Gjeldende vakt: vaktendringer legges i kladden, bytte til en annen status gjelder med en gang',
  straks: 'Publisert vakt: endringer gjelder med en gang',
} as const

function Lagmerke({ personId, dag, entry }: { personId: string; dag: IsoDate; entry: CalendarEntry | undefined }) {
  const k = useKladd()
  const { today } = useKalenderbilde()
  if (!k.planlegger || !entry || dag < today || !vakttyper(k.operativ).has(entry.statusId)) return null
  const lag: keyof typeof LAGTEKST = k.erKladd(entry) ? 'kladd' : vaktGaarIKladden(k.operativ, k.kladd, dag, !!k.celle(personId, dag)) ? 'tilkladd' : 'straks'
  return (
    <p className="statusboble__lag" data-lag={lag}>
      {LAGTEKST[lag]}
    </p>
  )
}

/** Et bytte som tar bort andre statuser samme dag: hva som fjernes, og valget (#1028). Ingenting fjernes uten et ja. */
function Fortreng({ f }: { f: Fortrengning }) {
  const id = useId()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
  }, [])
  return (
    <div className="statusboble__overta" role="group" aria-labelledby={id} ref={ref}>
      <p id={id}>
        <strong>
          {f.status.name} kan ikke stå sammen med {f.fjernes.length === 1 ? 'en annen status' : 'andre statuser'} denne dagen.
        </strong>
      </p>
      <p>{f.erstatter ? `Byttes ${f.erstatter.name.toLowerCase()} til ${f.status.name.toLowerCase()}, fjernes også:` : 'Fjernes:'}</p>
      <ul className="statusboble__folger">
        {f.fjernes.map((x) => {
          const detalj = detaljtekst(x.entry)
          return (
            <li key={x.entry.id} className={toneKlasse(x.status)}>
              <StatusIkon def={x.status} />
              {x.status.name}
              {detalj ? <span className="dempet"> · {detalj}</span> : null}
            </li>
          )
        })}
      </ul>
      <div className="statusboble__knapper">
        <Knapp variant="subtle" onClick={f.avbryt}>
          Avbryt
        </Knapp>
        <Knapp variant="primary" onClick={f.bekreft} data-autofocus="">
          {f.erstatter ? 'Bytt' : 'Legg inn'} {f.status.name.toLowerCase()}
        </Knapp>
      </div>
    </div>
  )
}

/** Vakten er tildelt en annen: spørsmålet, det som skjer, og valget (A-OVT-01). */
function Overta({ o }: { o: Overtakelse }) {
  const id = useId()
  const ref = useRef<HTMLDivElement>(null)
  // Valget erstatter statusvalgene: fokus til «Overta vakten», så tastaturet ikke mister plassen.
  useEffect(() => {
    const boble = ref.current?.closest<HTMLElement>('.boble')
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
    // Når valget er gjort, kommer statusvalgene tilbake: fokus til det valgte, så det ikke faller ut av boblen.
    return () => {
      requestAnimationFrame(() => {
        if (!boble?.isConnected || boble.contains(document.activeElement)) return
        ;(boble.querySelector<HTMLElement>('[data-autofocus]') ?? boble).focus({
          preventScroll: true,
        })
      })
    }
  }, [])
  const kort = kortnavn([
    { id: 'til', name: o.til },
    { id: 'fra', name: o.fra },
  ])
  return (
    <div className="statusboble__overta" role="group" aria-labelledby={id} ref={ref}>
      <p id={id}>
        <strong>
          {o.status.name} er allerede tildelt {o.fra}. Vil du overta vakten?
        </strong>
      </p>
      {o.mister.length || o.udekket.length ? (
        <ul className="statusboble__folger">
          {o.mister.length ? (
            <li>
              {kort.get('til')} mister {liste(o.mister.map((m) => m.name))}.
            </li>
          ) : null}
          {o.udekket.length ? (
            <li data-udekket="">
              <KIkon navn="udekket" />
              {udekketListe(o.udekket)} blir udekket.
            </li>
          ) : null}
        </ul>
      ) : null}
      <div className="statusboble__knapper">
        <Knapp variant="subtle" onClick={o.avbryt}>
          Avbryt
        </Knapp>
        <Knapp variant="primary" onClick={o.bekreft} data-autofocus="">
          Overta vakten
        </Knapp>
      </div>
    </div>
  )
}

/**
 * Merknaden (når den er åpnet) og klokkeslettet, som alltid står (#839). Et
 * utkast til merknaden lagres også når feltet lukkes med «Merknad».
 */
function Detaljer({ personId, dag, oppforing, hvor, merknad, fokus }: { personId: string; dag: IsoDate; oppforing: string; hvor: string; merknad: boolean; fokus?: boolean }) {
  const d = useDetaljer(personId, dag, hvor, oppforing)
  const id = useId()
  const varApen = useRef(merknad)
  useEffect(() => {
    if (varApen.current && !merknad) d.lagre()
    varApen.current = merknad
  }, [merknad]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="statusboble__detaljer">
      {merknad ? (
        <div className="felt">
          <label className="felt__merkelapp" htmlFor={`${id}-felt`}>
            Merknad
          </label>
          <textarea
            id={`${id}-felt`}
            className="felt__inndata statusboble__merknad"
            rows={2}
            autoFocus={fokus}
            data-autofocus={fokus ? '' : undefined}
            value={d.merknad}
            maxLength={d.maksLengde + 20}
            onChange={(e) => d.settMerknad(e.target.value)}
            onBlur={d.lagre}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                d.lagre()
              }
            }}
            aria-invalid={d.merknadFeil ? true : undefined}
            aria-describedby={`${id}-merknad`}
          />
          <span id={`${id}-merknad`} className={d.merknadFeil ? 'statusboble__feil' : 'felt__hjelp'}>
            {d.merknadFeil ?? `${d.merknad.length}/${d.maksLengde}`}
          </span>
        </div>
      ) : null}
      <Bryter pa={d.heleDagen} onEndre={d.settHeleDagen}>
        Hele dagen
      </Bryter>
      {!d.heleDagen ? (
        <div className="statusboble__tidsrom">
          <label className="felt">
            <span className="felt__merkelapp">Fra</span>
            <input className="felt__inndata" type="time" value={d.tid.fra} onChange={(e) => d.settTid({ fra: e.target.value })} onBlur={d.lagre} />
          </label>
          <label className="felt">
            <span className="felt__merkelapp">Til</span>
            <input
              className="felt__inndata"
              type="time"
              value={d.tid.til}
              onChange={(e) => d.settTid({ til: e.target.value })}
              onBlur={d.lagre}
              aria-invalid={d.tidFeil ? true : undefined}
            />
          </label>
        </div>
      ) : null}
      {d.tidFeil || d.feil ? (
        <p className="statusboble__feil" role="alert">
          {d.tidFeil ?? d.feil}
        </p>
      ) : null}
    </div>
  )
}
