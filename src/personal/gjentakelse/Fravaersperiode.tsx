/**
 * Perioden i statusboblen (#843, #849, docs/personal-aktiviteter.md §14):
 * bryteren «Denne dagen | Periode» ved den første gruppen med en status som
 * kan være en periode (fravær, Opplæring, Forskning), periodevalgene (fra,
 * til, «Ubestemt tid», «Lagre periode», «Avslutt det planlagte fraværet
 * f.o.m. denne dagen»), «Til stede» på en dag i perioden, og en diskret linje
 * med perioden og «Fjern unntak» på en dag som er unntak fra den.
 *
 * En periode kan gjentas (#849, §14.5): «Gjenta perioden» hver N. uke, til
 * og med en dato (eller på ubestemt tid der statusen tillater det). På en
 * dag i en periode som gjentas, gjelder Fra og Til blokken dagen er i, og en
 * endring gjelder den og de som kommer etter; «Fjern bare denne perioden»
 * tar bort blokken alene.
 *
 * Perioden leses av seriene (`somPeriode`), så en daglig gjentakelse laget med
 * «Gjenta» er også en periode her. Alt lagres med handlingene i
 * `periodehandlinger.tsx`. Bare med funksjonen `personal-gjentakelser`, for
 * den som kan endre cellen, og fra i dag.
 */
import { useEffect, useId, useState, type ReactNode } from 'react'
import { setning } from '@delt/personal/forlop'
import {
  blokkenPaa,
  fraIDag,
  gjentakelsesfeilForPeriode,
  kanIkkeStaa,
  PERIODEUKER,
  periodedeler,
  periodefeil,
  periodeFraRegel,
  kanVaerePeriode,
  periodeord,
  periodetekst,
  iPerioden,
  somPeriode,
  type Fravaersperiode,
} from '@delt/personal/fravaersperioder'
import { ubestemtTid } from '@delt/personal/perioder'
import { GROUP_IDS, isAbsence } from '@delt/personal/catalog'
import { rulesForDate, statusIndex } from '@delt/personal/rules'
import { kanGjentas } from '@delt/personal/statusserier'
import type { IsoDate, StatusDefinition } from '@delt/personal/types'
import { Trinnbryter } from '../../components/Trinnbryter'
import { useBevart } from '../../oppdatering/Bevaring'
import { Datofelt } from '../Datofelt'
import { KIkon, Knapp } from '../kalender/deler'
import { useKalender } from '../kalender/Kalenderdata'
import type { Statusredigering, Statusvalggruppe } from '../kalender/redigering'
import type { Periodegrunnlag } from './periodehandlinger'
import { useSerieredigering } from './serieredigeringskontekst'
import { hentStatusserier } from './statusserieapi'
import './gjentakelse.css'

type Modus = 'dag' | 'periode'

/** Det brukeren har endret i periodevalgene; resten følger perioden som står. */
interface Utkast {
  modus?: Modus
  status?: string
  fra?: IsoDate
  til?: IsoDate | ''
  ubestemt?: boolean
  /** Gjenta perioden (bare en ny), hver `uker`. uke, til og med `gjentasTil` eller på ubestemt tid. */
  gjenta?: boolean
  uker?: number
  gjentasTil?: IsoDate | ''
  gjentasUbestemt?: boolean
}

/** Perioden dagen hører til: `unntak` når dagen har en annen status eller er valgt bort. */
interface Periodeinfo extends Periodegrunnlag {
  unntak: boolean
}

const MODUSER = [
  { verdi: 'dag' as const, merke: 'Denne dagen' },
  { verdi: 'periode' as const, merke: 'Periode' },
]

export const IKKE_PERIODE = 'Kan ikke registreres som periode.'

/** Om statusen kan lagres som periode her, og om perioden kan gjelde på ubestemt tid (`open`). */
type Periodeart = 'fixed' | 'open' | undefined
const periodeart = (rules: Parameters<typeof ubestemtTid>[0], status: string | undefined): Periodeart =>
  !status || !kanVaerePeriode(rules, status) ? undefined : ubestemtTid(rules, status) ? 'open' : 'fixed'

/**
 * Periodedelen av boblen: hva den viser, og hvordan et statusvalg, Slett og
 * listen over statuser endres av den. Uten periode å vise er alt som før.
 */
export function usePeriodeboble(personId: string, dag: IsoDate, r: Statusredigering, onLukk: () => void) {
  const k = useKalender()
  const { fagmiljo, today, state } = k
  const sr = useSerieredigering()
  const handlinger = sr.periode
  const rules = rulesForDate(state, dag, today)
  const mulige = rules.statuses.filter((s) => s.active && kanVaerePeriode(rules, s.id))
  const aktiv = !!handlinger && r.kanRedigere && dag >= today && mulige.length > 0
  // Bryteren står ved den første gruppen med en status som kan være en periode (Fraværende, eller Til stede med Opplæring).
  const bryterens = rules.groups.find((g) => mulige.some((s) => s.group === g.id))?.id ?? GROUP_IDS.absent
  const [info, settInfo] = useState<Periodeinfo | null>(null)
  const [utkast, settUtkast] = useBevart<Utkast | null>(`periode/${fagmiljo}/${personId}/${dag}`, null)
  const [melding, settMelding] = useState<string | null>(null)

  // Perioden dagen hører til, hentet på nytt når kalenderen er endret.
  useEffect(() => {
    if (!aktiv) return settInfo(null)
    let gjelder = true
    hentStatusserier(fagmiljo)
      .then((alle) => {
        if (!gjelder) return
        const statuser = statusIndex(rules)
        const person = state.people.find((x) => x.id === personId)
        for (const serie of alle) {
          if (serie.medarbeider !== personId || !iPerioden(serie, dag)) continue
          const periode = somPeriode(serie, rules, dag)
          // En fridag statusen ikke kan stå på (Opplæring i helgen, #849), er ingen dag i perioden å endre; en fridag tatt ut av en Ferie er et unntak.
          if (!periode || kanIkkeStaa(rules, person, periode.status, dag)) continue
          const def = statuser.get(periode.status)
          return settInfo({ serie, periode, navn: def?.name ?? 'Fravær', fravaer: isAbsence(def), unntak: r.entry?.series !== serie.id })
        }
        settInfo(null)
      })
      .catch(() => gjelder && settInfo(null))
    return () => {
      gjelder = false
    }
  }, [aktiv, fagmiljo, personId, dag, k.endringsklokke, r.entry?.series]) // eslint-disable-line react-hooks/exhaustive-deps

  const p = info?.periode
  // For en periode som gjentas: blokken dagen er i (ellers hele perioden).
  const blokk = p ? blokkenPaa(p, dag) : undefined
  const iPeriode = !!info && !info.unntak && !!r.entry
  const modus: Modus = utkast?.modus ?? (iPeriode ? 'periode' : 'dag')
  const ny = !info
  const egen = r.entry && kanVaerePeriode(rules, r.entry.statusId) ? r.entry.statusId : undefined
  const status = (ny ? utkast?.status : undefined) ?? p?.status ?? egen
  const art = periodeart(rules, status)
  const gjenta = ny ? !!utkast?.gjenta : !!p?.gjentas
  const fra = utkast?.fra ?? blokk?.fra ?? dag
  const ubestemt = !gjenta && art === 'open' && (utkast?.ubestemt ?? (p ? !p.til : false))
  const til = ubestemt ? '' : (utkast?.til ?? blokk?.til ?? '')
  const uker = utkast?.uker ?? p?.gjentas?.uker ?? 2
  const gjentasUbestemt = gjenta && art === 'open' && (utkast?.gjentasUbestemt ?? (p?.gjentas ? !p.gjentas.til : false))
  const gjentasTil = gjentasUbestemt ? '' : (utkast?.gjentasTil ?? p?.gjentas?.til ?? '')
  const gjentakelse = gjenta ? { uker, ...(gjentasTil ? { til: gjentasTil } : {}) } : undefined
  const fraFast = !!blokk && blokk.fra < today
  const feil =
    !status || !art
      ? 'Velg en status som kan være en periode.'
      : (periodefeil(art === 'open', { fra, ...(til ? { til } : {}) }, today, fraFast) ?? (gjentakelse ? gjentakelsesfeilForPeriode(art === 'open', { fra, ...(til ? { til } : {}) }, gjentakelse) : null))
  const endret =
    ny || blokk?.fra !== fra || (blokk?.til ?? '') !== til || (!!p?.gjentas && (p.gjentas.uker !== uker || (p.gjentas.til ?? '') !== gjentasTil))
  const statusnavn = (id?: string) => (id ? statusIndex(rules).get(id)?.name : undefined) ?? 'Fravær'

  const endre = (u: Utkast) => {
    settMelding(null)
    settUtkast((x) => ({ ...x, ...u }))
  }

  /** «Til stede» eller en annen status på en dag i perioden: spørsmålet først. */
  const spor = (s: StatusDefinition | null) => {
    if (!info || !r.entry || !handlinger) return
    handlinger.velg({ ...info, entry: r.entry, status: s && { id: s.id, navn: s.name } })
  }

  const lagre = () => {
    if (!handlinger || feil || !status) return
    const { til: _til, gjentas: _gjentas, ...grunn } = p ?? ({} as Partial<Fravaersperiode>)
    let periode: Fravaersperiode = { ...grunn, status, fra, ...(til ? { til } : {}), ...(gjentakelse ? { gjentas: gjentakelse } : {}) }
    // Hver uke alle arbeidsdagene, der periodene går over fridagene, er én sammenhengende periode (som omgjøringen).
    const [d] = periodedeler(periode)
    const sammenhengende = ny && gjentakelse && d ? periodeFraRegel(rules, fra, periode, { ...d.regel, slutt: d.til ? { type: 'dato', dato: d.til } : { type: 'aldri' } }) : null
    if (sammenhengende) periode = sammenhengende
    // En endring av en periode som gjentas, gjelder fra blokken som er åpnet (eller i dag) og fremover.
    const start = blokk && fra < blokk.fra ? fra : blokk?.fra
    const endresFra = p?.gjentas && start ? fraIDag(start, today) : undefined
    // En registrering med den samme statusen på dagen blir en del av perioden i stedet for en konflikt.
    const e = r.entry
    const kilde =
      ny && e && e.statusId === status && !e.time && !e.note && fra <= dag && (!til || dag <= til) ? { dato: dag, ...(k.revisjon(e) !== undefined ? { revisjon: k.revisjon(e)! } : {}) } : undefined
    void handlinger.lagre({ medarbeider: personId, serie: info?.serie ?? null, periode, navn: statusnavn(status), ...(kilde ? { kilde } : {}), ...(endresFra ? { fra: endresFra } : {}) }).then((u) => {
      if (u !== 'lagret') return
      settUtkast(null)
      onLukk()
    })
  }

  return {
    aktiv,
    info,
    modus,
    melding,
    /** Fanger et statusvalg som gjelder perioden; `false`: et vanlig valg for dagen. */
    velg(s: StatusDefinition): boolean {
      if (!aktiv) return false
      if (iPeriode) {
        spor(s.id === p?.status ? null : s)
        return true
      }
      if (modus === 'periode' && ny) {
        if (!kanVaerePeriode(rules, s.id)) settMelding(`${s.name}: ${IKKE_PERIODE.toLowerCase()}`)
        else endre({ status: s.id })
        return true
      }
      return false
    },
    /** Slett på en dag i perioden er «Til stede». */
    fjern(): boolean {
      if (!aktiv || !iPeriode) return false
      spor(null)
      return true
    },
    /** Statusvalgene i periodemodus for en ny periode: den valgte statusen, og bare fravær som kan være en periode. */
    grupper(grupper: Statusvalggruppe[]): Statusvalggruppe[] {
      if (!aktiv || modus !== 'periode' || !ny) return grupper
      return grupper.map((g) => ({
        ...g,
        items: g.items.map((x) => ({ ...x, valgt: x.status.id === status, hindring: kanVaerePeriode(rules, x.status.id) ? null : IKKE_PERIODE })),
      }))
    },
    /** Bryteren ved «Fraværende», og «Til stede» først blant de tilstedeværende på en dag i perioden. */
    tillegg: aktiv
      ? {
          tittel: { [bryterens]: <Trinnbryter etikett="Varighet" valg={MODUSER} verdi={modus} onVelg={(m) => endre({ modus: m })} disabled={sr.opptatt} /> },
          foran: iPeriode ? { [GROUP_IDS.present]: <TilStede onClick={() => spor(null)} /> } : {},
        }
      : { tittel: {}, foran: {} },
    /** Periodevalgene (i periodemodus) og linjen om unntaket. */
    panel: aktiv ? (
      <>
        {info?.unntak ? (
          <Unntak
            tekst={periodetekst(info.periode, info.navn, today)}
            // En vakt, en fremhevet oppgave eller en låst registrering erstattes ikke av perioden her (#843).
            hindring={r.entry && (r.entry.locked || !kanGjentas(rules, r.entry.statusId)) ? `Dagen har ${statusnavn(r.entry.statusId)}${r.entry.locked ? ' (låst)' : ''}.` : null}
            onFjern={() => settMelding(handlinger!.fjernUnntak(info, personId, dag))}
            disabled={sr.opptatt}
          />
        ) : null}
        {modus === 'periode' ? (
          <Periodevalg
            art={art}
            fra={fra}
            til={til}
            ubestemt={ubestemt}
            fraFast={fraFast}
            iDag={today}
            feil={feil}
            kanLagre={!feil && endret && !sr.opptatt}
            ny={ny}
            oppsummering={p ? periodetekst(p, info!.navn, today) : null}
            gjentakelse={
              ny || p?.gjentas ? { kanVelges: ny, gjenta, uker, til: gjentasTil, ubestemt: gjentasUbestemt, kanUbestemt: art === 'open' } : null
            }
            onEndre={endre}
            onLagre={lagre}
            avslutt={p?.gjentas ? 'Avslutt gjentakelsen f.o.m. denne perioden' : `Avslutt ${periodeord(info?.fravaer ?? true).avslutt} f.o.m. denne dagen`}
            onAvslutt={
              info && !info.unntak
                ? () => void handlinger!.avslutt(info, p?.gjentas && blokk ? fraIDag(blokk.fra, today) : dag).then((u) => u === 'lagret' && onLukk())
                : undefined
            }
            onFjernBlokk={
              info && !info.unntak && p?.gjentas && blokk?.til ? () => void handlinger!.fjernBlokk(info, { fra: blokk.fra, til: blokk.til! }).then((u) => u === 'lagret' && onLukk()) : undefined
            }
            disabled={sr.opptatt}
          />
        ) : null}
        {melding ? (
          <p className="statusboble__melding" role="alert">
            {melding}
          </p>
        ) : null}
      </>
    ) : null,
  }
}

/** «Til stede» på en dag i perioden: ingen status, bare spørsmålet om dagen eller resten av perioden. */
function TilStede({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="statusvalg__valg" onClick={onClick}>
      <KIkon navn="done" />
      <span>Til stede</span>
    </button>
  )
}

/** Linjen om unntaket: «Fjern unntak», eller hvorfor dagen ikke kan få perioden igjen her. */
function Unntak({ tekst, hindring, onFjern, disabled }: { tekst: string; hindring: string | null; onFjern: () => void; disabled?: boolean }) {
  return (
    <p className="periode__unntak">
      <KIkon navn="kalender" />
      <span>
        Unntak fra perioden {setning(tekst)}
        {hindring ? ` ${hindring}` : null}
      </span>
      {hindring ? null : (
        <Knapp variant="subtle" onClick={onFjern} disabled={disabled}>
          Fjern unntak
        </Knapp>
      )}
    </p>
  )
}

function Periodevalg(props: {
  art: Periodeart
  fra: IsoDate
  til: IsoDate | ''
  ubestemt: boolean
  fraFast: boolean
  iDag: IsoDate
  feil: string | null
  kanLagre: boolean
  ny: boolean
  oppsummering: string | null
  /** «Gjenta perioden» (`kanVelges`: en ny periode) og valgene for den; `null`: perioden gjentas ikke og kan ikke gjentas her. */
  gjentakelse: { kanVelges: boolean; gjenta: boolean; uker: number; til: IsoDate | ''; ubestemt: boolean; kanUbestemt: boolean } | null
  /** Knappen som avslutter: «Avslutt det planlagte fraværet f.o.m. denne dagen», «Avslutt gjentakelsen f.o.m. denne perioden». */
  avslutt: string
  onEndre: (u: Utkast) => void
  onLagre: () => void
  onAvslutt?: (() => void) | undefined
  onFjernBlokk?: (() => void) | undefined
  disabled?: boolean
}): ReactNode {
  const { art, fra, til, ubestemt, fraFast, iDag, feil, kanLagre, ny, oppsummering, gjentakelse: g, avslutt, onEndre, onLagre, onAvslutt, onFjernBlokk, disabled } = props
  const id = useId()
  // En feil vises først når brukeren har fylt ut noe, eller for en periode som står.
  const visFeil = feil && (!ny || !!til || ubestemt || fra !== iDag) && art
  return (
    <div className="periode" role="group" aria-label="Periode">
      {oppsummering ? <p className="periode__oppsummering">{oppsummering}</p> : null}
      <div className="periode__datoer">
        <label className="felt">
          <span className="felt__merkelapp">Fra</span>
          <Datofelt value={fra} min={fraFast ? undefined : iDag} disabled={disabled || fraFast} onChange={(e) => e.target.value && onEndre({ fra: e.target.value })} />
        </label>
        {ubestemt ? null : (
          <label className="felt">
            <span className="felt__merkelapp">Til og med</span>
            <Datofelt value={til} min={fra > iDag ? fra : iDag} disabled={disabled} required={art === 'fixed'} onChange={(e) => onEndre({ til: e.target.value })} aria-describedby={visFeil ? `${id}-feil` : undefined} />
          </label>
        )}
      </div>
      {art === 'open' && !g?.gjenta ? (
        <label className="periode__ubestemt">
          <input type="checkbox" checked={ubestemt} disabled={disabled} onChange={(e) => onEndre({ ubestemt: e.target.checked })} />
          Ubestemt tid
        </label>
      ) : null}
      {g ? <Periodegjentakelse g={g} fra={fra} til={til} iDag={iDag} onEndre={onEndre} disabled={disabled} /> : null}
      {visFeil ? (
        <p id={`${id}-feil`} className="statusboble__feil" role="alert">
          {feil}
        </p>
      ) : null}
      <div className="periode__knapper">
        <Knapp variant="primary" disabled={!kanLagre} onClick={onLagre}>
          Lagre periode
        </Knapp>
        {onFjernBlokk ? (
          <Knapp variant="subtle" onClick={onFjernBlokk} disabled={disabled}>
            Fjern bare denne perioden
          </Knapp>
        ) : null}
        {onAvslutt ? (
          <Knapp variant="subtle" onClick={onAvslutt} disabled={disabled}>
            {avslutt}
          </Knapp>
        ) : null}
      </div>
    </div>
  )
}

/** «Gjenta perioden»: hver N. uke, til og med en dato eller på ubestemt tid (#849). */
function Periodegjentakelse({
  g,
  fra,
  til,
  iDag,
  onEndre,
  disabled,
}: {
  g: NonNullable<Parameters<typeof Periodevalg>[0]['gjentakelse']>
  fra: IsoDate
  til: IsoDate | ''
  iDag: IsoDate
  onEndre: (u: Utkast) => void
  disabled?: boolean | undefined
}) {
  const forste = til || fra
  const id = useId()
  return (
    <div className="periode__gjenta" role="group" aria-label="Gjentakelse">
      {g.kanVelges ? (
        <label className="periode__ubestemt">
          <input type="checkbox" checked={g.gjenta} disabled={disabled} onChange={(e) => onEndre({ gjenta: e.target.checked })} />
          Gjenta perioden
        </label>
      ) : null}
      {g.gjenta ? (
        <>
          <div className="periode__datoer">
            <div className="felt">
              <label className="felt__merkelapp" htmlFor={`${id}-uker`}>
                Gjentas
              </label>
              <select id={`${id}-uker`} className="felt__inndata" value={g.uker} disabled={disabled} onChange={(e) => onEndre({ uker: Number(e.target.value) })}>
                {Array.from({ length: PERIODEUKER }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? 'Hver uke' : `Hver ${n}. uke`}
                  </option>
                ))}
              </select>
            </div>
            {g.ubestemt ? null : (
              <label className="felt">
                <span className="felt__merkelapp">Gjentas til og med</span>
                <Datofelt value={g.til} min={forste > iDag ? forste : iDag} disabled={disabled} onChange={(e) => onEndre({ gjentasTil: e.target.value })} />
              </label>
            )}
          </div>
          {g.kanUbestemt ? (
            <label className="periode__ubestemt">
              <input type="checkbox" checked={g.ubestemt} disabled={disabled} onChange={(e) => onEndre({ gjentasUbestemt: e.target.checked })} />
              Gjentas på ubestemt tid
            </label>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
