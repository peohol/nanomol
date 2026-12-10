/**
 * Periodemenyen (#860 del D, #864): Fra og Til, «Ubestemt tid», «Gjenta
 * perioden», klokkeslett og merknad for hele perioden, statusvalgene og en
 * fot med det som lagres og «Lagre periode». Den samme delen står i
 * statusboblen i «Periode» og alene ved en markering i årsvisningen
 * (`Periodemeny`, åpnet av `Periodeflyt` med datoene utfylt), så en ny periode
 * lages likt overalt. Alle aktive statuser kan være en periode; bare «på
 * ubestemt tid» og «gjentas» avhenger av statusen (`ubestemtTid`, `kanGjentas`).
 * Lagringen går gjennom `apnePeriodeendring` som en `sett`-operasjon.
 */
import { useId, type ReactNode } from 'react'
import { diffDays, isValidRange, parseTime } from '@delt/personal/dates'
import { datospenn, kortDato } from '@delt/personal/forlop'
import { PERIODEUKER, type Periodegjentakelse } from '@delt/personal/fravaersperioder'
import type { Periodeoperasjon } from '@delt/personal/periodeplan'
import { ubestemtTid } from '@delt/personal/perioder'
import { checkNote, NOTE_MAX_LENGTH } from '@delt/personal/privacy'
import { rulesForDate, statusIndex } from '@delt/personal/rules'
import { kanGjentas } from '@delt/personal/statusserier'
import type { IsoDate, TimeRange } from '@delt/personal/types'
import { Bryter } from '../../components/Bryter'
import { useBevart } from '../../oppdatering/Bevaring'
import { Datofelt } from '../Datofelt'
import { Statusvalgliste } from '../kalender/Statusboble'
import { Avatar, Boble, Knapp, StatusIkon } from '../kalender/deler'
import { useKalender } from '../kalender/Kalenderdata'
import { rollehindring, useStatusredigering, type Statusvalggruppe } from '../kalender/redigering'
import { useRett } from '../kalender/rett'
import { dato } from '../kalender/visning'
import type { Periodeanker } from './Periodeflyt'
import './perioder.css'

type Sett = Extract<Periodeoperasjon, { art: 'sett' }>

/** Det brukeren har fylt ut i menyen. */
export interface Periodeutkast {
  status?: string
  fra?: IsoDate
  til?: IsoDate | ''
  ubestemt?: boolean
  gjenta?: boolean
  uker?: number
  gjentasTil?: IsoDate | ''
  gjentasUbestemt?: boolean
  heleDagen?: boolean
  tidFra?: string
  tidTil?: string
  merknad?: string
  merknadApen?: boolean
}

const dager = (n: number) => (n === 1 ? '1 dag' : `${n} dager`)

/**
 * Utkastet som operasjon, eller hvorfor det ikke kan lagres ennå. Reglene
 * serveren håndhever (rettigheter, historikk, bemanning, kvalifikasjoner),
 * står i planen og i konsekvensdialogen; her bare det skjemaet selv kan si.
 */
export function periodeoperasjon(
  u: Periodeutkast,
  g: { medarbeider: string; fra: IsoDate; til?: IsoDate; iDag: IsoDate; ubestemtTillatt: (s: string) => boolean; gjentasTillatt: (s: string) => boolean },
): { op: Sett | null; feil: string | null } {
  const status = u.status
  const fra = u.fra ?? g.fra
  const ubestemt = !!status && g.ubestemtTillatt(status) && !u.gjenta && !!u.ubestemt
  const til = ubestemt ? undefined : (u.til ?? g.til ?? '') || undefined
  if (!status) return { op: null, feil: 'Velg en status.' }
  if (fra < g.iDag) return { op: null, feil: 'Perioden kan ikke begynne før i dag.' }
  if (!ubestemt && !til) return { op: null, feil: 'Velg til og med.' }
  if (til && til < fra) return { op: null, feil: 'Til og med kan ikke være før fra.' }
  let gjentas: Periodegjentakelse | undefined
  if (u.gjenta && g.gjentasTillatt(status)) {
    const gt = u.gjentasUbestemt && g.ubestemtTillatt(status) ? undefined : (u.gjentasTil || undefined)
    if (!gt && !(u.gjentasUbestemt && g.ubestemtTillatt(status))) return { op: null, feil: 'Velg når gjentakelsen slutter.' }
    if (gt && til && gt < til) return { op: null, feil: 'Gjentakelsen kan ikke slutte før den første perioden.' }
    gjentas = { uker: u.uker ?? 2, ...(gt ? { til: gt } : {}) }
  }
  let tid: TimeRange | null = null
  if (u.heleDagen === false) {
    const start = parseTime(u.tidFra ?? '')
    const end = parseTime(u.tidTil ?? '')
    if (start === null || end === null) return { op: null, feil: 'Fyll ut klokkeslettet, eller velg «Hele dagen».' }
    tid = { start, end }
    if (!isValidRange(tid)) return { op: null, feil: 'Til må være senere enn Fra.' }
  }
  const merknad = checkNote(u.merknad ?? '')
  if (!merknad.ok) return { op: null, feil: merknad.error ?? `Merknaden kan være høyst ${NOTE_MAX_LENGTH} tegn.` }
  return {
    op: {
      art: 'sett',
      medarbeider: g.medarbeider,
      status,
      fra,
      ...(til ? { til } : {}),
      ...(tid ? { tid } : {}),
      ...(merknad.value ? { merknad: merknad.value } : {}),
      ...(gjentas ? { gjentas } : {}),
    },
    feil: null,
  }
}

/** Skjemaet for en ny periode, med statusvalgene (`grupper`) fra boblen. */
export function Periodeskjema({
  medarbeider,
  fra: startFra,
  til: startTil,
  grupper,
  status: startStatus,
  nokkel,
  onLagre,
  opptatt,
  hode,
}: {
  medarbeider: string
  fra: IsoDate
  til?: IsoDate | undefined
  grupper: Statusvalggruppe[]
  /** Statusen som er valgt fra start (den dagen har i boblen). */
  status?: string | undefined
  /** Navnet utkastet tas vare på under over en oppdatering av appen. */
  nokkel: string
  onLagre: (op: Sett) => void
  opptatt?: boolean | undefined
  /** Noe over datoene (bryteren «Denne dagen | Periode» i boblen). */
  hode?: ReactNode
}) {
  const { state, today, fagmiljo } = useKalender()
  const rett = useRett()
  const [u, settU] = useBevart<Periodeutkast>(`periodeskjema/${fagmiljo}/${nokkel}`, () => (startStatus ? { status: startStatus } : {}))
  const endre = (x: Periodeutkast) => settU((v) => ({ ...v, ...x }))
  const rules = rulesForDate(state, u.fra ?? startFra, today)
  const g = {
    medarbeider,
    fra: startFra,
    ...(startTil ? { til: startTil } : {}),
    iDag: today,
    ubestemtTillatt: (s: string) => ubestemtTid(rules, s),
    gjentasTillatt: (s: string) => kanGjentas(rules, s),
  }
  const { op, feil } = periodeoperasjon(u, g)
  const fra = u.fra ?? startFra
  const status = u.status
  const def = status ? statusIndex(rules).get(status) : undefined
  const kanUbestemt = !!status && g.ubestemtTillatt(status)
  const kanGjenta = !!status && g.gjentasTillatt(status)
  const ubestemt = kanUbestemt && !u.gjenta && !!u.ubestemt
  const til = ubestemt ? '' : (u.til ?? startTil ?? '')
  const hindring = (s: Statusvalggruppe['items'][number]['status']) => rollehindring(s, rett)
  // En feil vises først når brukeren har valgt status, så skjemaet ikke begynner med en feil.
  const visFeil = status ? feil : null
  const antall = til && til >= fra ? diffDays(fra, til) + 1 : null
  return (
    <div className="periodemeny" role="group" aria-label="Periode">
      {hode}
      <Periodedatoer
        fra={fra}
        til={til}
        iDag={today}
        antall={antall}
        ubestemt={ubestemt}
        kanUbestemt={kanUbestemt && !u.gjenta}
        onEndre={(x) => endre(x)}
        disabled={opptatt}
      />
      {kanGjenta ? (
        <Periodegjentakelse
          g={{ kanVelges: true, gjenta: !!u.gjenta, uker: u.uker ?? 2, til: u.gjentasTil ?? '', ubestemt: !!u.gjentasUbestemt && kanUbestemt, kanUbestemt }}
          fra={fra}
          til={til}
          iDag={today}
          onEndre={endre}
          disabled={opptatt}
        />
      ) : null}
      <Periodedetaljer u={u} onEndre={endre} disabled={opptatt} />
      <Statusvalgliste
        // Bare det som gjelder statusen og rollen, ikke dagen: konfliktene i tidsrommet står i planen.
        grupper={grupper.map((x) => ({ ...x, items: x.items.map((v) => ({ ...v, valgt: v.status.id === status, hindring: hindring(v.status) })) }))}
        onVelg={(s) => endre({ status: s.id === status ? undefined : s.id })}
      />
      <div className="periodemeny__fot">
        <p className="periodemeny__sammendrag" aria-live="polite">
          {def ? <StatusIkon def={def} /> : null}
          <span>
            {def ? (
              <>
                <strong>{def.name}</strong> {ubestemt ? `fra ${kortDato(fra, today)}, inntil videre` : til ? `${datospenn(fra, til, today)}, ${dager(antall ?? 1)}` : ''}
              </>
            ) : (
              <span className="dempet">Velg status</span>
            )}
          </span>
        </p>
        {visFeil ? (
          <p className="statusboble__feil" role="alert">
            {visFeil}
          </p>
        ) : null}
        <Knapp
          variant="primary"
          disabled={!op || opptatt}
          onClick={() => {
            if (!op) return
            settU(startStatus ? { status: startStatus } : {})
            onLagre(op)
          }}
        >
          Lagre periode
        </Knapp>
      </div>
    </div>
  )
}

/** Fra, til og med, antall dager og «Ubestemt tid»: de samme feltene for en ny og en eksisterende periode. */
export function Periodedatoer({
  fra,
  til,
  iDag,
  antall,
  ubestemt,
  kanUbestemt,
  fraFast,
  feilId,
  onEndre,
  disabled,
}: {
  fra: IsoDate
  til: IsoDate | ''
  iDag: IsoDate
  antall: number | null
  ubestemt: boolean
  kanUbestemt: boolean
  fraFast?: boolean
  feilId?: string | undefined
  onEndre: (u: { fra?: IsoDate; til?: IsoDate | ''; ubestemt?: boolean }) => void
  disabled?: boolean | undefined
}) {
  return (
    <>
      <div className="periode__datoer">
        <label className="felt">
          <span className="felt__merkelapp">Fra</span>
          <Datofelt value={fra} min={fraFast ? undefined : iDag} disabled={disabled || fraFast} onChange={(e) => e.target.value && onEndre({ fra: e.target.value })} />
        </label>
        {ubestemt ? null : (
          <label className="felt">
            <span className="felt__merkelapp">Til og med</span>
            <Datofelt value={til} min={fra > iDag ? fra : iDag} disabled={disabled} required onChange={(e) => onEndre({ til: e.target.value })} aria-describedby={feilId} />
          </label>
        )}
        {antall ? (
          <span className="periode__antall" aria-live="polite">
            {dager(antall)}
          </span>
        ) : null}
      </div>
      {kanUbestemt ? (
        <label className="periode__ubestemt">
          <input type="checkbox" checked={ubestemt} disabled={disabled} onChange={(e) => onEndre({ ubestemt: e.target.checked })} />
          Ubestemt tid
        </label>
      ) : null}
    </>
  )
}

/** «Gjenta perioden»: hver N. uke, til og med en dato eller på ubestemt tid (#849). */
export function Periodegjentakelse({
  g,
  fra,
  til,
  iDag,
  onEndre,
  disabled,
}: {
  /** `kanVelges`: en ny periode (avkrysningen står); ellers bare valgene for en periode som alt gjentas. */
  g: { kanVelges: boolean; gjenta: boolean; uker: number; til: IsoDate | ''; ubestemt: boolean; kanUbestemt: boolean }
  fra: IsoDate
  til: IsoDate | ''
  iDag: IsoDate
  onEndre: (u: { gjenta?: boolean; uker?: number; gjentasTil?: IsoDate | ''; gjentasUbestemt?: boolean }) => void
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

/** Klokkeslett og merknad for hele perioden: «Hele dagen» er standard, merknaden åpnes med en knapp. */
function Periodedetaljer({ u, onEndre, disabled }: { u: Periodeutkast; onEndre: (u: Periodeutkast) => void; disabled?: boolean | undefined }) {
  const id = useId()
  const heleDagen = u.heleDagen !== false
  const merknad = u.merknad ?? ''
  const sjekk = checkNote(merknad)
  return (
    <div className="periodemeny__detaljer">
      <div className="periodemeny__linje">
        <Bryter pa={heleDagen} onEndre={(pa) => onEndre({ heleDagen: pa })}>
          Hele dagen
        </Bryter>
        {u.merknadApen ? null : (
          <Knapp variant="subtle" ikon="merknad" onClick={() => onEndre({ merknadApen: true })} disabled={disabled}>
            Merknad
          </Knapp>
        )}
      </div>
      {heleDagen ? null : (
        <div className="statusboble__tidsrom">
          <label className="felt">
            <span className="felt__merkelapp">Fra</span>
            <input className="felt__inndata" type="time" value={u.tidFra ?? ''} disabled={disabled} onChange={(e) => onEndre({ tidFra: e.target.value })} />
          </label>
          <label className="felt">
            <span className="felt__merkelapp">Til</span>
            <input className="felt__inndata" type="time" value={u.tidTil ?? ''} disabled={disabled} onChange={(e) => onEndre({ tidTil: e.target.value })} />
          </label>
        </div>
      )}
      {u.merknadApen ? (
        <div className="felt">
          <label className="felt__merkelapp" htmlFor={`${id}-merknad`}>
            Merknad for hele perioden
          </label>
          <textarea
            id={`${id}-merknad`}
            className="felt__inndata statusboble__merknad"
            rows={2}
            autoFocus
            value={merknad}
            maxLength={NOTE_MAX_LENGTH + 20}
            disabled={disabled}
            onChange={(e) => onEndre({ merknad: e.target.value })}
            aria-invalid={sjekk.ok ? undefined : true}
            aria-describedby={`${id}-hjelp`}
          />
          <span id={`${id}-hjelp`} className={sjekk.ok ? 'felt__hjelp' : 'statusboble__feil'}>
            {sjekk.ok ? `${merknad.length}/${NOTE_MAX_LENGTH}` : sjekk.error}
          </span>
        </div>
      ) : null}
    </div>
  )
}

/**
 * Menyen alene, ved en markering i årsvisningen (C3): hodet med medarbeideren
 * og datoene, og skjemaet med datoene utfylt. Lukkes den uten å lagre,
 * endres ingenting.
 */
export function Periodemeny({ op, anker, onAvbryt, onVelg }: { op: Sett; anker: Periodeanker | null; onAvbryt: () => void; onVelg: (op: Sett) => void }) {
  const { state, today } = useKalender()
  const r = useStatusredigering(op.medarbeider, op.fra)
  const person = state.people.find((p) => p.id === op.medarbeider)
  const til = op.til ?? op.fra
  const pos = anker && !(anker instanceof HTMLElement) ? anker : null
  return (
    <Boble
      anker={anker instanceof HTMLElement ? anker : null}
      {...(pos ? { x: pos.x, y: pos.y } : {})}
      etikett={`Ny periode for ${person?.name ?? 'medarbeideren'}, ${datospenn(op.fra, til, today)}`}
      onLukk={onAvbryt}
      klasse="statusboble periodemeny-boble"
    >
      <div className="statusboble__redigering">
        <div className="statusboble__hode">
          <Avatar navn={person?.name ?? ''} id={person?.id} />
          <div>
            <p className="statusboble__tittel">{person?.name}</p>
            <p className="statusboble__dato dempet">
              {op.fra === til ? dato.lang(op.fra) : `${dato.kort(op.fra)}–${dato.kort(til)}`}
            </p>
          </div>
        </div>
        <Periodeskjema medarbeider={op.medarbeider} fra={op.fra} til={til} grupper={r.grupper} nokkel={`markering/${op.medarbeider}/${op.fra}/${til}`} onLagre={onVelg} />
      </div>
    </Boble>
  )
}
