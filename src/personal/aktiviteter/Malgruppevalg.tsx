/**
 * Hvem en aktivitet gjelder (§3.2 og §10.3 i docs/personal-aktiviteter.md,
 * A-AKT-02 og A-AKT-UX-04): alle i fagmiljøet, utvalgte stillinger eller
 * utvalgte personer.
 *
 * - **Stillingene** er dem fagmiljøet bruker: stillingene medarbeiderne som er
 *   med fremover har, og stillingene oppsettet har en rollevekt for, også når
 *   ingen har dem akkurat nå. Stillingen vurderes per dato på serveren, med
 *   stillingshistorikken.
 * - **Personene** er medarbeiderne som er med fremover, gruppert etter
 *   stillingen (i stillingslistens rekkefølge, alfabetisk i gruppen, og til
 *   slutt dem uten stilling), med profilbildet eller initialene. Er en person
 *   valgt, står et avmerkingsikon i stedet for bildet.
 * - En valgt stilling eller person som ikke lenger kan velges (sluttet, eller
 *   stillingen er tatt ut), står med til den velges bort: ingenting fjernes
 *   lydløst. Et bytte mellom «Alle», stillinger og personer husker det som
 *   var valgt i hver (`useBevart`).
 *
 * Bare grunnlaget kalenderen alt har (`personal_grunnlag`): ingen nye oppslag
 * og ingen personer eller stillinger utenfor fagmiljøet. Serveren avviser en
 * tom målgruppe og personer utenfor fagmiljøet.
 */
import { useId, useMemo, type ReactNode } from 'react'
import type { Malgruppe } from '@delt/personal/aktiviteter'
import { can } from '@delt/personal/permissions'
import type { IsoDate, RuleSet, StaffCategory } from '@delt/personal/types'
import { useBevart } from '../../oppdatering/Bevaring'
import type { Personalgrunnlag } from '../grunnlag'
import { Avatar, KIkon, ktrinn } from '../kalender/deler'
import { erMedFremover, lesMedarbeidergrunnlag, type Medarbeider } from '../medarbeidere/modell'
import { Profilbilder } from '../profilbilder'
import { Trinnbryter } from '../../components/Trinnbryter'

export interface Malgruppeperson {
  id: string
  navn: string
  /** Stillingens ID, eller `null` uten stilling. */
  stilling: string | null
  bilde?: Medarbeider['bilde']
  /** Med i planleggingen etter i dag, og kan derfor velges. */
  fremover: boolean
}

/** Det målgruppen kan velges blant, fra fagmiljøets grunnlag. */
export interface Malgruppegrunnlag {
  iDag: IsoDate
  /** Alle stillingene appen kjenner, til navnene (`malgruppetekst`). */
  stillinger: readonly StaffCategory[]
  /** Stillingene fagmiljøet bruker, i stillingslistens rekkefølge: de som kan velges. */
  lokaleStillinger: readonly StaffCategory[]
  /** Medarbeiderne i fagmiljøet, også dem som har sluttet (de kan ikke velges, men står om de er valgt). */
  personer: readonly Malgruppeperson[]
  /** Den innloggede som medarbeider her («Vis som» virker, `personal.meg`), med stillingen nå; `null` uten. */
  meg: { id: string; stilling: string | null } | null
  /** Kan redigere alles statuser (`editCalendar`), og dermed la en aktivitet gi andre en status (#828); ellers bare en selv. */
  redigererAlle?: boolean
}

/** Stillingene oppsettet har en rollevekt for (det gjeldende regelsettet). */
const vektedeStillinger = (regelsett: RuleSet | undefined): string[] =>
  (regelsett?.staffing ?? []).flatMap((b) => Object.keys(b.categoryWeights ?? {}))

/** Stillingene og personene målgruppen kan velges blant, fra grunnlaget fagmiljøet alt har. */
export function malgruppegrunnlag(grunnlag: Personalgrunnlag): Malgruppegrunnlag {
  const g = lesMedarbeidergrunnlag(grunnlag)
  const regelsett = Array.isArray(grunnlag.svar.regelsett) ? (grunnlag.svar.regelsett as RuleSet[]) : []
  const personer = g.medarbeidere.map((m) => ({ id: m.id, navn: m.navn, stilling: m.stilling, bilde: m.bilde, fremover: erMedFremover(m, g.iDag) }))
  const brukt = new Set([...personer.filter((p) => p.fremover && p.stilling).map((p) => p.stilling!), ...vektedeStillinger(regelsett[regelsett.length - 1])])
  const megId = typeof grunnlag.svar.meg === 'string' ? grunnlag.svar.meg : null
  const meg = megId ? { id: megId, stilling: personer.find((p) => p.id === megId)?.stilling ?? null } : null
  return {
    iDag: g.iDag,
    stillinger: g.stillinger,
    lokaleStillinger: g.stillinger.filter((s) => brukt.has(s.id)),
    personer,
    meg,
    redigererAlle: can(grunnlag.rolle, 'editCalendar'),
  }
}

/**
 * Om målgruppen tar med den innloggede, som `personal.angaar`: kalenderen og
 * forsiden viser bare aktivitetene som gjør det, også for eieren (§3.2).
 * Stillingen er den hen har nå; serveren vurderer den per dato.
 */
export function gjelderMeg(m: Malgruppe, g: Malgruppegrunnlag): boolean {
  if (!g.meg) return false
  if (m.type === 'alle') return true
  if (m.type === 'personer') return m.personer.includes(g.meg.id)
  return g.meg.stilling !== null && m.stillinger.includes(g.meg.stilling)
}

/** Hvorfor en aktivitet utenfor egen målgruppe ikke står i kalenderen, og hvor den er. */
export const UTENFOR_MALGRUPPEN = 'Du er ikke med i målgruppen, så aktiviteten vises ikke i kalenderen din. Du finner den under Aktiviteter → Administrer.'

/** Korte merker under «Hvem gjelder den?», så de står på én linje også på telefonen; skjermleseren får hele navnet. */
const TYPER = [
  ktrinn<Malgruppe['type']>('alle', 'Alle', 'grupper'),
  { ...ktrinn<Malgruppe['type']>('stillinger', 'Stillinger', 'stilling'), navn: 'Utvalgte stillinger' },
  { ...ktrinn<Malgruppe['type']>('personer', 'Personer', 'user'), navn: 'Utvalgte personer' },
]

const UTEN_STILLING = 'Uten stilling'
const sammenlign = new Intl.Collator('nb').compare

/** Det som var valgt i hver av listene, så et bytte frem og tilbake ikke mister noe. */
interface Husket {
  stillinger: string[]
  personer: string[]
}

const husk = (h: Husket, m: Malgruppe): Husket =>
  m.type === 'stillinger' ? { ...h, stillinger: m.stillinger } : m.type === 'personer' ? { ...h, personer: m.personer } : h

const veksle = (liste: readonly string[], id: string, valgt: boolean) => (valgt ? [...liste.filter((x) => x !== id), id] : liste.filter((x) => x !== id))

export interface MalgruppevalgProps {
  /** Navnet valgene tas vare på under ved en oppdatering av appen. */
  navn: string
  malgruppe: Malgruppe
  grunnlag: Malgruppegrunnlag
  disabled?: boolean
  onEndre: (m: Malgruppe) => void
}

export function Malgruppevalg({ navn, malgruppe, grunnlag, disabled, onEndre }: MalgruppevalgProps) {
  const [husket, settHusket] = useBevart<Husket>(`${navn}/malgruppe`, () => husk({ stillinger: [], personer: [] }, malgruppe))
  const velgType = (type: Malgruppe['type']) => {
    if (type === malgruppe.type) return
    const h = husk(husket, malgruppe)
    settHusket(h)
    onEndre(type === 'alle' ? { type } : type === 'stillinger' ? { type, stillinger: h.stillinger } : { type, personer: h.personer })
  }
  return (
    <div className="malgruppe">
      <div className="felt">
        {/* Gruppen har navnet selv (`aria-label`); etiketten er for øyet. */}
        <span className="felt__merkelapp" aria-hidden="true">
          Hvem gjelder den?
        </span>
        <Trinnbryter etikett="Hvem gjelder den?" valg={TYPER} verdi={malgruppe.type} onVelg={velgType} disabled={disabled} />
      </div>
      {malgruppe.type === 'stillinger' && (
        <Stillingsvalg valgte={malgruppe.stillinger} grunnlag={grunnlag} disabled={disabled} onEndre={(stillinger) => onEndre({ type: 'stillinger', stillinger })} />
      )}
      {malgruppe.type === 'personer' && (
        <Personvalg valgte={malgruppe.personer} grunnlag={grunnlag} disabled={disabled} onEndre={(personer) => onEndre({ type: 'personer', personer })} />
      )}
      {/* En aktivitet som er synlig for alle, står også i kalenderen til den som ikke er med (#828). */}
      {malgruppe.type !== 'alle' && (malgruppe.type === 'personer' ? malgruppe.personer : malgruppe.stillinger).length > 0 && !malgruppe.synlig && !gjelderMeg(malgruppe, grunnlag) && (
        <p className="felt__hjelp malgruppe__utenfor">{UTENFOR_MALGRUPPEN}</p>
      )}
    </div>
  )
}

/** Antallet valgte, nøkternt, og lest opp når det endres. */
function Teller({ antall, enhet }: { antall: number; enhet: [string, string] }) {
  return (
    <span className="malgruppe__teller" aria-live="polite">
      {antall === 0 ? `Ingen ${enhet[1]} valgt` : `${antall} ${antall === 1 ? enhet[0] : enhet[1]} valgt`}
    </span>
  )
}

/**
 * Én valgbar pille: en vanlig avkryssing (tastatur og skjermleser), med
 * bildet eller ikonet foran navnet og avmerkingsikonet når den er valgt.
 */
function Valgpille({ navn, valgt, merknad, disabled, forran, onEndre }: { navn: string; valgt: boolean; merknad?: string; disabled?: boolean; forran: ReactNode; onEndre: (valgt: boolean) => void }) {
  return (
    <label className="malgruppe__pille" data-valgt={valgt ? '' : undefined}>
      <input type="checkbox" className="malgruppe__avkryssing" checked={valgt} disabled={disabled} onChange={(e) => onEndre(e.target.checked)} />
      <span className="malgruppe__merke" aria-hidden="true">
        {valgt ? <KIkon navn="sjekk" className="malgruppe__hake" /> : forran}
      </span>
      <span className="malgruppe__navn">{navn}</span>
      {merknad && <span className="malgruppe__merknad">{merknad}</span>}
    </label>
  )
}

function Stillingsvalg({ valgte, grunnlag, disabled, onEndre }: { valgte: readonly string[]; grunnlag: Malgruppegrunnlag; disabled?: boolean; onEndre: (liste: string[]) => void }) {
  const id = useId()
  // De lokale stillingene, og en valgt som ikke lenger er lokal, til den velges bort.
  const liste = useMemo(() => {
    const lokale = new Set(grunnlag.lokaleStillinger.map((s) => s.id))
    const ekstra = valgte.filter((v) => !lokale.has(v)).map((v) => ({ id: v, navn: grunnlag.stillinger.find((s) => s.id === v)?.name ?? 'Ukjent stilling', lokal: false }))
    return [...grunnlag.lokaleStillinger.map((s) => ({ id: s.id, navn: s.name, lokal: true })), ...ekstra]
  }, [grunnlag, valgte])
  return (
    <fieldset className="malgruppe__liste" aria-describedby={`${id}-teller`}>
      <legend className="kun-skjermleser">Stillinger</legend>
      <div className="malgruppe__hode" id={`${id}-teller`}>
        <Teller antall={valgte.length} enhet={['stilling', 'stillinger']} />
      </div>
      {liste.length === 0 ? (
        <p className="malgruppe__tom">Fagmiljøet har ingen stillinger ennå.</p>
      ) : (
        <div className="malgruppe__piller">
          {liste.map((s) => (
            <Valgpille
              key={s.id}
              navn={s.navn}
              valgt={valgte.includes(s.id)}
              merknad={s.lokal ? undefined : 'ikke i bruk'}
              disabled={disabled}
              forran={<KIkon navn="stilling" />}
              onEndre={(v) => onEndre(veksle(valgte, s.id, v))}
            />
          ))}
        </div>
      )}
    </fieldset>
  )
}

/** Personene gruppert etter stillingen: i stillingslistens rekkefølge, alfabetisk i gruppen, og «Uten stilling» sist. */
export function personergrupper(personer: readonly Malgruppeperson[], stillinger: readonly StaffCategory[]): { navn: string; personer: Malgruppeperson[] }[] {
  const rekkefolge = new Map(stillinger.map((s, i) => [s.id, i]))
  const grupper = new Map<string, Malgruppeperson[]>()
  for (const p of personer) {
    const nokkel = p.stilling && rekkefolge.has(p.stilling) ? p.stilling : ''
    grupper.set(nokkel, [...(grupper.get(nokkel) ?? []), p])
  }
  return [...grupper.entries()]
    .sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : rekkefolge.get(a)! - rekkefolge.get(b)!))
    .map(([nokkel, liste]) => ({
      navn: nokkel ? stillinger[rekkefolge.get(nokkel)!]!.name : UTEN_STILLING,
      personer: [...liste].sort((a, b) => sammenlign(a.navn, b.navn)),
    }))
}

function Personvalg({ valgte, grunnlag, disabled, onEndre }: { valgte: readonly string[]; grunnlag: Malgruppegrunnlag; disabled?: boolean; onEndre: (liste: string[]) => void }) {
  const id = useId()
  // Medarbeiderne som er med fremover, og en valgt som har sluttet, til den velges bort.
  const synlige = useMemo(() => {
    const kjente = new Set(grunnlag.personer.map((p) => p.id))
    const ukjente: Malgruppeperson[] = valgte.filter((v) => !kjente.has(v)).map((v) => ({ id: v, navn: 'Ukjent medarbeider', stilling: null, fremover: false }))
    return [...grunnlag.personer.filter((p) => p.fremover || valgte.includes(p.id)), ...ukjente]
  }, [grunnlag, valgte])
  const grupper = useMemo(() => personergrupper(synlige, grunnlag.stillinger), [synlige, grunnlag.stillinger])
  return (
    <Profilbilder medarbeidere={synlige}>
      <fieldset className="malgruppe__liste" aria-describedby={`${id}-teller`}>
        <legend className="kun-skjermleser">Personer</legend>
        <div className="malgruppe__hode" id={`${id}-teller`}>
          <Teller antall={valgte.length} enhet={['person', 'personer']} />
        </div>
        {synlige.length === 0 ? (
          <p className="malgruppe__tom">Ingen medarbeidere er med i planleggingen fremover.</p>
        ) : (
          <div className="malgruppe__grupper">
            {grupper.map((g, i) => (
              <div key={g.navn} className="malgruppe__gruppe" role="group" aria-labelledby={`${id}-g${i}`}>
                <p className="malgruppe__gruppenavn" id={`${id}-g${i}`}>
                  {g.navn}
                </p>
                <div className="malgruppe__piller">
                  {g.personer.map((p) => (
                    <Valgpille
                      key={p.id}
                      navn={p.navn}
                      valgt={valgte.includes(p.id)}
                      merknad={p.fremover ? undefined : 'sluttet'}
                      disabled={disabled}
                      forran={<Avatar navn={p.navn} id={p.id} />}
                      onEndre={(v) => onEndre(veksle(valgte, p.id, v))}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </fieldset>
    </Profilbilder>
  )
}
