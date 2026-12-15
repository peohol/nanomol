/**
 * Den samlede endringshistorikken for fagmiljøet (#957 §4,
 * docs/personal.md §8.7), under «Filtre og valg» for lokale administratorer
 * og vaktplanansvarlige: hva som er endret i kalenderen, hvem som gjorde det
 * og når. Vinduet åpnes med de siste sju dagene og henter lenger tilbake
 * innenfor loggenes oppbevaringstid.
 *
 * To tidsangivelser holdes fra hverandre overalt: når endringen ble gjort
 * («Utført»), og datoene i kalenderen den gjelder («Gjelder»). Tidsrommet,
 * medarbeideren og datoene er søket databasen gjør
 * (`personal_endringshistorikk`, høyst 92 døgn per kall, sidevis); hvem som
 * gjorde endringen, hva slags registrering og hva slags endring filtreres i
 * det som er hentet. Ingenting hentes før vinduet åpnes. «Vis historikk» på
 * en rad åpner historikken for registreringen, der tidligere tilstander
 * gjenopprettes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { addDays, addMonths } from '@delt/personal/dates'
import {
  LENGSTE_SOK_DOGN,
  LOGGOPPBEVARING_MND,
  STANDARD_SOK_DAGER,
  oversikt,
  oversiktsstatuser,
  samletHistorikk,
  type Aktor,
  type Historikkdata,
  type Oversiktsart,
  type Oversiktshendelse,
} from '@delt/personal/historikk'
import type { IsoDate } from '@delt/personal/types'
import { Modallag } from '../../components/Modallag'
import { Ventefelt } from '../../components/venting/Ventefelt'
import { useBevart } from '../../oppdatering/Bevaring'
import { Datofelt } from '../Datofelt'
import { Knapp } from '../kalender/deler'
import { useKalender } from '../kalender/Kalenderdata'
import { useRett } from '../kalender/rett'
import { opphavstid } from '../kalender/statusopphav'
import { sammenlign } from '../kalender/visning'
import { hentEndringshistorikk } from './api'
import { useHistorikkgrunnlag, useVedKalenderendring, type Historikkgrunnlag } from './historikkgrunnlag'
import { hendelsesmerke, kortDatoliste, OVERSIKTSART, oversiktshvem, oversiktslinjer, tidsrom } from './historikktekst'
import { dagstart } from './tid'
import './historikk.css'

/** Hva slags registrering en hendelse gjelder (filteret «statuser, vakter og aktiviteter»). */
type Slag = 'status' | 'vakt' | 'aktivitet'
const SLAG: Record<Slag, string> = { status: 'Statuser', vakt: 'Vakter', aktivitet: 'Fra aktiviteter' }

/** Den som gjorde endringen, i filteret: en person (nøkkelen), eller det automatiske. */
const AUTOMATISK = 'automatisk'

interface Filter {
  /** Når endringene ble gjort: datoer i fagmiljøets tidssone, begge med. Uten `endretFra`: de siste sju dagene. */
  endretFra: IsoDate | ''
  endretTil: IsoDate | ''
  medarbeider: string
  /** Datoene i kalenderen endringen gjelder. */
  gjelderFra: IsoDate | ''
  gjelderTil: IsoDate | ''
  aktor: string
  slag: Slag | ''
  hva: Oversiktsart | ''
}

const TOMT: Filter = { endretFra: '', endretTil: '', medarbeider: '', gjelderFra: '', gjelderTil: '', aktor: '', slag: '', hva: '' }

/** Så mange linjer av en hendelse vises før resten samles i «og N til». */
const MAKS_LINJER = 4
const DOGN_MS = 24 * 60 * 60 * 1000

const aktornokkel = (a: Aktor | undefined): string => (a ? (a.medarbeider ?? `navn:${a.navn ?? ''}`) : '')

export interface EndringsoversiktProps {
  onLukk: () => void
  /** Historikken for registreringen medarbeideren har på datoen. */
  onApne: (medarbeider: string, dato: IsoDate) => void
}

export function Endringsoversikt({ onLukk, onApne }: EndringsoversiktProps) {
  const k = useKalender()
  const { fagmiljo, today, state } = k
  const g = useHistorikkgrunnlag()
  const rett = useRett()
  const [filter, settFilter] = useBevart<Filter>(`endringshistorikk/${fagmiljo}`, TOMT)
  const endre = (f: Partial<Filter>) => settFilter((x) => ({ ...x, ...f }))

  // Tidsrommet endringene ble gjort i: fra starten av den første dagen til slutten av den siste.
  const eldste = addMonths(today, -LOGGOPPBEVARING_MND)
  const fra = filter.endretFra && filter.endretFra >= eldste ? filter.endretFra : filter.endretFra ? eldste : addDays(today, -(STANDARD_SOK_DAGER - 1))
  const til = filter.endretTil && filter.endretTil >= fra ? filter.endretTil : today
  const sok = useMemo(
    () => ({
      klFra: dagstart(fra, state.unit.timeZone).getTime(),
      klTil: dagstart(addDays(til, 1), state.unit.timeZone).getTime(),
      ...(filter.medarbeider ? { medarbeidere: [filter.medarbeider] } : {}),
      ...(filter.gjelderFra ? { dato_fra: filter.gjelderFra } : {}),
      ...(filter.gjelderTil ? { dato_til: filter.gjelderTil } : {}),
    }),
    [fra, til, state.unit.timeZone, filter.medarbeider, filter.gjelderFra, filter.gjelderTil],
  )

  /** Sidene som er hentet av søket, nyest først, og hvor neste henting går til (`null`: alt er hentet). */
  const [hentet, settHentet] = useState<{ sider: Historikkdata[]; neste: number | null } | null>(null)
  const [feil, settFeil] = useState<string | null>(null)
  const [henter, settHenter] = useState(false)
  // Bare svaret på det siste søket legges inn.
  const lopenr = useRef(0)

  const hent = useCallback(
    async (videre?: { sider: Historikkdata[]; til: number }) => {
      const nr = ++lopenr.current
      settHenter(true)
      settFeil(null)
      try {
        const sider = videre?.sider ?? []
        let grense = videre?.til ?? sok.klTil
        const nye: Historikkdata[] = []
        // Ett kall gjelder høyst 92 døgn: tomme tidsrom hoppes over, til noe er funnet eller alt er lest.
        while (grense > sok.klFra) {
          const start = Math.max(sok.klFra, grense - LENGSTE_SOK_DOGN * DOGN_MS)
          const { klFra: _a, klTil: _b, ...filtre } = sok
          const svar = await hentEndringshistorikk(fagmiljo, { ...filtre, kl_fra: new Date(start).toISOString(), kl_til: new Date(grense).toISOString() })
          if (nr !== lopenr.current) return
          nye.push(svar)
          grense = svar.neste ? Date.parse(svar.neste) : start
          if (svar.rader.length) break
        }
        settHentet({ sider: [...sider, ...nye], neste: grense > sok.klFra ? grense : null })
      } catch (e) {
        if (nr === lopenr.current) settFeil(e instanceof Error ? e.message : String(e))
      } finally {
        if (nr === lopenr.current) settHenter(false)
      }
    },
    [fagmiljo, sok],
  )
  // Et nytt søk begynner forfra.
  useEffect(() => {
    settHentet(null)
    void hent()
  }, [hent])
  // Endringer i kalenderen (også fra andre) er nye rader: det som vises, står til det nye er hentet.
  useVedKalenderendring(() => void hent())

  const data = useMemo(() => (hentet ? samletHistorikk(hentet.sider) : null), [hentet])
  const hendelser = useMemo(() => (data ? oversikt(data) : []), [data])

  // Hvem som har gjort endringer i det som er hentet, til filteret.
  const aktorer = useMemo(() => {
    const ut = new Map<string, string>()
    for (const h of hendelser) {
      const a = h.aktor === undefined ? undefined : data?.aktorer[h.aktor]
      const n = aktornokkel(a)
      if (a && n) ut.set(n, (a.medarbeider ? g.navnFor(a.medarbeider) : undefined) ?? a.navn ?? 'Ukjent')
    }
    return [...ut].sort((x, y) => sammenlign(x[1], y[1]))
  }, [hendelser, data, g])

  const slagAv = useCallback(
    (h: Oversiktshendelse): Slag => (h.opphav === 'aktivitet' ? 'aktivitet' : oversiktsstatuser(h).some((s) => rett.vakttyper.has(s)) ? 'vakt' : 'status'),
    [rett.vakttyper],
  )
  const viste = useMemo(
    () =>
      hendelser.filter((h) => {
        if (filter.hva && h.hva !== filter.hva) return false
        if (filter.slag && slagAv(h) !== filter.slag) return false
        if (!filter.aktor) return true
        if (filter.aktor === AUTOMATISK) return h.art === 'automatisk'
        return h.art !== 'automatisk' && aktornokkel(h.aktor === undefined ? undefined : data?.aktorer[h.aktor]) === filter.aktor
      }),
    [hendelser, filter.hva, filter.slag, filter.aktor, slagAv, data],
  )

  const folk = useMemo(() => [...state.people].sort((a, b) => sammenlign(a.name, b.name)), [state.people])
  const filtrert = filter !== TOMT && Object.values(filter).some(Boolean)

  return (
    <Modallag apen bred tittel="Endringshistorikk" ikon="history" onLukk={onLukk}>
      <div className="kalenderhistorikk" data-historikk="oversikt">
        <form className="kalenderhistorikk__filtre" onSubmit={(e) => e.preventDefault()} aria-label="Filtre">
          <fieldset className="kalenderhistorikk__filtergruppe">
            <legend className="felt__merkelapp">Utført (når endringen ble gjort)</legend>
            <Datofelt aria-label="Utført fra og med" value={fra} min={eldste} max={today} onChange={(e) => endre({ endretFra: e.target.value })} />
            <span aria-hidden="true">–</span>
            <Datofelt aria-label="Utført til og med" value={til} min={fra} max={today} onChange={(e) => endre({ endretTil: e.target.value })} />
          </fieldset>
          <fieldset className="kalenderhistorikk__filtergruppe">
            <legend className="felt__merkelapp">Gjelder datoene (i kalenderen)</legend>
            <Datofelt aria-label="Gjelder fra og med" value={filter.gjelderFra} max={filter.gjelderTil || undefined} onChange={(e) => endre({ gjelderFra: e.target.value })} />
            <span aria-hidden="true">–</span>
            <Datofelt aria-label="Gjelder til og med" value={filter.gjelderTil} min={filter.gjelderFra || undefined} onChange={(e) => endre({ gjelderTil: e.target.value })} />
          </fieldset>
          <label className="felt">
            <span className="felt__merkelapp">Medarbeider</span>
            <select className="felt__inndata" value={filter.medarbeider} onChange={(e) => endre({ medarbeider: e.target.value })}>
              <option value="">Alle</option>
              {folk.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="felt">
            <span className="felt__merkelapp">Utført av</span>
            <select className="felt__inndata" value={filter.aktor} onChange={(e) => endre({ aktor: e.target.value })}>
              <option value="">Alle</option>
              {aktorer.map(([nokkel, navn]) => (
                <option key={nokkel} value={nokkel}>
                  {navn}
                </option>
              ))}
              {/* Et valg som ikke lenger finnes i det som er hentet, står til brukeren fjerner det. */}
              {filter.aktor && filter.aktor !== AUTOMATISK && !aktorer.some(([n]) => n === filter.aktor) ? <option value={filter.aktor}>Valgt person</option> : null}
              <option value={AUTOMATISK}>Automatisk</option>
            </select>
          </label>
          <label className="felt">
            <span className="felt__merkelapp">Hva</span>
            <select className="felt__inndata" value={filter.slag} onChange={(e) => endre({ slag: e.target.value as Filter['slag'] })}>
              <option value="">Statuser, vakter og aktiviteter</option>
              {(Object.keys(SLAG) as Slag[]).map((s) => (
                <option key={s} value={s}>
                  {SLAG[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="felt">
            <span className="felt__merkelapp">Endring</span>
            <select className="felt__inndata" value={filter.hva} onChange={(e) => endre({ hva: e.target.value as Filter['hva'] })}>
              <option value="">Alle endringer</option>
              {(Object.keys(OVERSIKTSART) as Oversiktsart[]).map((a) => (
                <option key={a} value={a}>
                  {OVERSIKTSART[a]}
                </option>
              ))}
            </select>
          </label>
          {filtrert ? (
            <Knapp variant="subtle" onClick={() => settFilter(TOMT)}>
              Nullstill filtrene
            </Knapp>
          ) : null}
        </form>

        {feil ? (
          <div className="kalenderhistorikk__feil" role="alert">
            <p>Endringshistorikken kunne ikke hentes. {feil}</p>
            <Knapp variant="kant" onClick={() => void hent()}>
              Prøv igjen
            </Knapp>
          </div>
        ) : !hentet ? (
          <Ventefelt tekst="Henter endringene …" />
        ) : (
          <>
            <p className="kalenderhistorikk__antall" role="status">
              {viste.length === 1 ? '1 endring' : `${viste.length} endringer`}
              {hentet.neste ? `, hentet tilbake til ${opphavstid(new Date(hentet.neste).toISOString(), state.unit.timeZone)}` : ''}
              {viste.length !== hendelser.length ? ` (${hendelser.length} uten filtrene her)` : ''}
            </p>
            {viste.length ? (
              <ol className="kalenderhistorikk__liste">
                {viste.map((h) => (
                  <Hendelsesrad key={h.nokkel} h={h} aktorer={data?.aktorer ?? []} g={g} onApne={onApne} />
                ))}
              </ol>
            ) : (
              <p className="kalenderhistorikk__tomt">{hendelser.length ? 'Ingen endringer passer filtrene.' : 'Ingen endringer i tidsrommet.'}</p>
            )}
            {hentet.neste ? (
              <div className="kalenderhistorikk__mer">
                <Knapp variant="kant" disabled={henter} onClick={() => void hent({ sider: hentet.sider, til: hentet.neste! })}>
                  {henter ? 'Henter …' : 'Vis eldre endringer'}
                </Knapp>
              </div>
            ) : null}
          </>
        )}
      </div>
    </Modallag>
  )
}

/** Én hendelse: hvem den gjelder, hva som ble endret på hvilke datoer, og hvem som gjorde det når. */
function Hendelsesrad({ h, aktorer, g, onApne }: { h: Oversiktshendelse; aktorer: readonly Aktor[]; g: Historikkgrunnlag; onApne: (medarbeider: string, dato: IsoDate) => void }) {
  const linjer = oversiktslinjer(h, g)
  const merke = hendelsesmerke(h)
  const navn = g.navn(h.medarbeider)
  const naar = tidsrom(h.forsteKl, h.kl, g.tidssone)
  return (
    <li className="kalenderhistorikk__rad" data-hva={h.hva}>
      <div className="kalenderhistorikk__tilstand">
        <div className="kalenderhistorikk__hva">
          <p className="kalenderhistorikk__tittel">
            <strong>{navn}</strong>
            <span className="merke">{OVERSIKTSART[h.hva]}</span>
            {merke && merke !== 'Gjenoppretting' ? <span className="merke">{merke}</span> : null}
          </p>
          <ul className="kalenderhistorikk__linjer">
            {linjer.slice(0, MAKS_LINJER).map((l) => (
              <li key={`${l.foer}|${l.etter}`}>
                <span className="kalenderhistorikk__fra">{l.foer}</span>
                <span aria-hidden="true"> → </span>
                <span className="kun-skjermleser"> ble </span>
                <strong>{l.etter}</strong>
                <span className="kalenderhistorikk__gjelder">Gjelder {kortDatoliste(l.datoer, g.iDag, undefined, 3)}</span>
              </li>
            ))}
            {linjer.length > MAKS_LINJER ? <li className="kalenderhistorikk__gjelder">og {linjer.length - MAKS_LINJER} til</li> : null}
          </ul>
        </div>
        <Knapp variant="subtle" onClick={() => onApne(h.medarbeider, h.dager[0]!.dato)} aria-label={`Vis historikk for ${navn}, ${kortDatoliste([h.dager[0]!.dato], g.iDag)}`}>
          Vis historikk
        </Knapp>
      </div>
      <p className="kalenderhistorikk__handling">
        Utført {naar}, {oversiktshvem(h, aktorer, g)}
        {h.handlinger > 1 ? ` (${h.handlinger} endringer slått sammen)` : ''}
      </p>
    </li>
  )
}
