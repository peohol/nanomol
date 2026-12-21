/**
 * «Gi bort vakten» og «Bytt vakt» i kalenderen (#1242, docs/personal.md §6.7,
 * docs/personal-design.md «Vaktforespørsler»): det statusboblen, draget og
 * cellene trenger, samlet ett sted.
 *
 * - **Gi bort:** en bekreftelse uten begrunnelse; serveren finner hvem som
 *   spørres. Kan ingen ta vakten, eller er det for sent, står beskjeden i
 *   bekreftelsen med en gang.
 * - **Bytt:** «Bytt vakt» i boblen, eller å dra en egen vakt (`Flytting`),
 *   setter kalenderen i byttemodus: vaktene den kan byttes mot, står i full
 *   farge med en diskret ramme, de av samme type som ikke går etter reglene,
 *   er dempet, og alt annet er sterkt dempet, uten at noe flytter seg.
 *   Kollegaer som er utilgjengelige for forespørsler nå, er merket for seg.
 *   Lista under viser de samme vaktene i datoorden, også utenfor det som
 *   vises, og virker med tastatur og berøring. Escape avbryter. Et valg åpner
 *   alltid bekreftelsen med tabellen over hva hver av dem har nå og etter.
 * - **Merket:** en egen vakt med en aktiv forespørsel har et diskret merke i
 *   hjørnet, bare for den som sendte den.
 *
 * Merkingen i kalenderen er attributter på elementene visningene alt har
 * (`data-oppforing`), satt her og fornyet når kalenderen tegnes på nytt:
 * `data-byttemal` (`gyldig`, `utilgjengelig`, `ugyldig`), `data-byttekilde`,
 * `data-foresporsel`, `data-bytt` (en egen vakt som kan dras til et bytte) og
 * `data-byttemodus` på dokumentet. Visningene kjenner
 * ikke vaktforespørslene.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { formatDateLong } from '@delt/personal/dates'
import { personById, rulesForDate, statusIndex } from '@delt/personal/rules'
import type { CalendarEntry } from '@delt/personal/types'
import { kanForesporres } from '@delt/personal/vaktforesporsler'
import { harFunksjon, useRettigheter } from '../../auth/rettigheter'
import { Modallag } from '../../components/Modallag'
import { FORESPORSELFUNKSJON } from '../../personaltilgang'
import { FinnesIkke } from '../grunnlag'
import { Kalenderfeil } from '../kalender/api'
import { KIkon, Knapp } from '../kalender/deler'
import { drar } from '../kalender/drag'
import { meldPaaEscape } from '../kalender/escape'
import { useKalender } from '../kalender/Kalenderdata'
import { kortnavn } from '../kalender/visning'
import { foreslaBytte, giBort, hentByttemal, type Byttemal } from './api'
import { hentPaNytt, useForesporsler } from './lager'
import { ANSVAR, vakttekst, type Vaktforesporsel } from './modell'
import './foresporsler.css'

export type Byttetype = 'gyldig' | 'utilgjengelig' | 'ugyldig'

export interface Vaktbytte {
  /** Funksjonen er på i fagmiljøet, og den innloggede er medarbeider der. */
  tilgjengelig: boolean
  /** Hvorfor den egne vakten ikke kan gis bort eller byttes nå (`null`: den kan). Ikke en egen vakt: alltid en grunn. */
  sperre: (entry: CalendarEntry) => string | null
  /** Den aktive forespørselen den innloggede har sendt for vakten. */
  sendt: (entryId: string) => Vaktforesporsel | null
  /** Den innkommende forespørselen om å bytte bort denne egne vakten (den innloggede er kollegaen). */
  mottatt: (entryId: string) => Vaktforesporsel | null
  /** Vakten byttemodusen gjelder, eller `null`. */
  aktiv: string | null
  /** Byttemodus for den egne vakten; med `mal` velges den vakten med en gang den er hentet (planleggernes valgboble). */
  start: (entryId: string, mal?: string) => void
  avbryt: () => void
  /** Målet i byttemodus for vakten (draget og et klikk), eller `null` (ikke av samme type, ikke hentet ennå). */
  mal: (entryId: string) => { type: Byttetype; mal: Byttemal } | null
  /** Et mål er valgt: bekreftelsen, eller hvorfor det ikke går. */
  velg: (entryId: string) => void
  /** «Gi bort vakten»: bekreftelsen. */
  giBort: (entry: CalendarEntry) => void
}

const Kontekst = createContext<Vaktbytte | null>(null)

/** Vaktbyttet i kalenderen, eller `null` utenfor den (Min plan, forsiden). */
export const useVaktbytte = () => useContext(Kontekst)

const typeFor = (m: Byttemal): Byttetype => (m.gyldig ? 'gyldig' : m.utilgjengelig ? 'utilgjengelig' : 'ugyldig')

/** Setter attributtene på elementene som finnes nå, og fjerner dem fra dem som ikke lenger skal ha dem. */
function merk(attr: string, verdier: ReadonlyMap<string, string>): void {
  for (const el of document.querySelectorAll<HTMLElement>(`[${attr}]`)) {
    const id = el.dataset.oppforing
    if (!id || verdier.get(id) !== el.getAttribute(attr)) el.removeAttribute(attr)
  }
  for (const [id, verdi] of verdier) {
    for (const el of document.querySelectorAll<HTMLElement>(`[data-oppforing="${CSS.escape(id)}"]`)) {
      if (el.getAttribute(attr) !== verdi) el.setAttribute(attr, verdi)
    }
  }
}

/**
 * Holder merkingen på elementene mens kalenderen tegnes på nytt: et nytt
 * element (en annen visning, en ny måned) får den med en gang.
 */
function useMerking(merkinger: ReadonlyMap<string, ReadonlyMap<string, string>>): void {
  useEffect(() => {
    let ramme = 0
    const merkAlle = () => {
      ramme = 0
      for (const [attr, verdier] of merkinger) merk(attr, verdier)
    }
    merkAlle()
    const obs = new MutationObserver(() => {
      if (!ramme) ramme = requestAnimationFrame(merkAlle)
    })
    obs.observe(document.body, { childList: true, subtree: true })
    return () => {
      obs.disconnect()
      cancelAnimationFrame(ramme)
      for (const attr of merkinger.keys()) merk(attr, new Map())
    }
  }, [merkinger])
}

interface Bytteokt {
  kilde: CalendarEntry
  mal: Byttemal[] | null
  feil: string | null
  /** Det som står i linja etter et valg som ikke går (utilgjengelig, ikke etter reglene). */
  beskjed: string | null
}

export function VaktbytteProvider({ children }: { children: ReactNode }) {
  const { state, today, meg, fagmiljo, notify } = useKalender()
  const rettigheter = useRettigheter()
  const tilgjengelig = !!meg && harFunksjon(rettigheter, FORESPORSELFUNKSJON, fagmiljo)
  const t = useForesporsler(tilgjengelig ? fagmiljo : null)
  const data = t.status === 'klar' ? t.data : null
  const [okt, settOkt] = useState<Bytteokt | null>(null)
  const [bekreft, settBekreft] = useState<{
    kilde: CalendarEntry
    mal: Byttemal
  } | null>(null)
  const [giBortVakt, settGiBortVakt] = useState<CalendarEntry | null>(null)
  const nr = useRef(0)

  const sendtFor = useMemo(() => {
    const m = new Map<string, Vaktforesporsel>()
    for (const f of data?.utgaende ?? []) m.set(f.oppforing, f)
    return m
  }, [data])
  const mottattFor = useMemo(() => {
    const m = new Map<string, Vaktforesporsel>()
    for (const f of data?.innkommende ?? []) if (f.motpart) m.set(f.motpart.oppforing, f)
    return m
  }, [data])

  const sperre = useCallback(
    (entry: CalendarEntry): string | null => {
      if (!tilgjengelig || entry.personId !== meg) return 'Bare dine egne vakter kan gis bort eller byttes.'
      const grunn = kanForesporres(state, entry, today)
      if (grunn) return grunn
      if (!data) return 'Vaktforespørslene hentes.'
      if (data.bundne.has(entry.id)) return 'Vakten har alt en aktiv forespørsel.'
      return null
    },
    [tilgjengelig, meg, state, today, data],
  )

  const avbryt = useCallback(() => {
    nr.current += 1
    settOkt(null)
  }, [])

  const navn = useCallback((id: string) => personById(state, id)?.name ?? 'Kollegaen', [state])

  /** Hvorfor et valgt mål ikke går (`null`: det går); det samme for et klikk, et slipp og valgboblen. */
  const valgbeskjed = useCallback(
    (m: Byttemal | undefined): string | null => {
      if (!m) return 'Vakten kan ikke byttes med denne. Velg en av de markerte vaktene, eller Avbryt.'
      const type = typeFor(m)
      if (type === 'gyldig') return null
      return type === 'utilgjengelig'
        ? m.utilgjengelig!
        : `Bytte med ${navn(m.medarbeider)} ${formatDateLong(m.dato, false)} går ikke etter vaktplanens regler.`
    },
    [navn],
  )

  const start = useCallback(
    (entryId: string, onsket?: string) => {
      const kilde = state.entries.find((e) => e.id === entryId)
      const grunn = kilde ? sperre(kilde) : 'Fant ikke vakten.'
      if (!kilde || grunn) return notify(grunn ?? 'Fant ikke vakten.', 'error')
      const n = (nr.current += 1)
      settOkt({ kilde, mal: null, feil: null, beskjed: null })
      hentByttemal(fagmiljo, kilde.id, kilde.date).then(
        (mal) => {
          if (n !== nr.current) return
          const m = onsket ? mal.find((x) => x.oppforing === onsket) : undefined
          const beskjed = onsket ? valgbeskjed(m) : null
          settOkt((o) => (o && o.kilde.id === kilde.id ? { ...o, mal, beskjed } : o))
          if (m && !beskjed) settBekreft({ kilde, mal: m })
        },
        (e: unknown) => n === nr.current && settOkt((o) => (o ? { ...o, feil: e instanceof Error ? e.message : String(e) } : o)),
      )
    },
    [state.entries, sperre, notify, fagmiljo, valgbeskjed],
  )

  const malFor = useMemo(() => new Map((okt?.mal ?? []).map((m) => [m.oppforing, m])), [okt])
  const velg = useCallback(
    (entryId: string) => {
      const m = malFor.get(entryId)
      if (!okt || !m) return
      const beskjed = valgbeskjed(m)
      if (!beskjed) return settBekreft({ kilde: okt.kilde, mal: m })
      settOkt((o) => (o ? { ...o, beskjed } : o))
    },
    [malFor, okt, valgbeskjed],
  )

  // Escape avbryter byttemodusen før alt annet, som et drag.
  useEffect(() => {
    if (!okt || bekreft) return
    return meldPaaEscape('drag', () => {
      avbryt()
    })
  }, [okt, bekreft, avbryt])

  // Et klikk i kalenderen i byttemodus velger et mål, og åpner aldri boblen.
  useEffect(() => {
    if (!okt || bekreft) return
    const klikk = (e: MouseEvent) => {
      const el = e.target instanceof Element ? e.target : null
      if (!el || el.closest('.byttelinje, .modallag, dialog')) return
      const merket = el.closest<HTMLElement>('[data-byttemal]')
      const celle = el.closest('[data-mal-person], [data-mal-dato], [data-oppforing]')
      if (!merket && !celle) return
      e.preventDefault()
      e.stopPropagation()
      if (merket?.dataset.oppforing) velg(merket.dataset.oppforing)
      else if (el.closest('[data-byttekilde]')) return
      else settOkt((o) => (o ? { ...o, beskjed: 'Velg en av de markerte vaktene, eller Avbryt.' } : o))
    }
    window.addEventListener('click', klikk, true)
    return () => window.removeEventListener('click', klikk, true)
  }, [okt, bekreft, velg])

  // Byttemodusen avsluttes når vakten ikke lenger kan byttes (endret i kalenderen, en annen forespørsel).
  useEffect(() => {
    if (!okt) return
    const kilde = state.entries.find((e) => e.id === okt.kilde.id)
    if (!kilde || kilde.personId !== okt.kilde.personId || kilde.date !== okt.kilde.date) {
      avbryt()
      notify('Vakten er endret. Byttet er avbrutt.', 'info')
    }
  }, [state, okt, avbryt, notify])

  const merkinger = useMemo(() => {
    const m = new Map<string, Map<string, string>>()
    m.set('data-foresporsel', new Map([...sendtFor.keys()].map((id) => [id, ''])))
    // Egne vakter som kan byttes, dras til et bytte (`Flytting`). Ikke i byttemodus: da er målene det som gjelder.
    m.set('data-bytt', new Map(okt || !tilgjengelig ? [] : state.entries.filter((e) => e.personId === meg && !sperre(e)).map((e) => [e.id, ''])))
    m.set('data-byttemal', new Map((okt?.mal ?? []).map((x) => [x.oppforing, typeFor(x)])))
    m.set('data-byttekilde', new Map(okt ? [[okt.kilde.id, '']] : []))
    return m
  }, [sendtFor, okt, tilgjengelig, state.entries, meg, sperre])
  useMerking(merkinger)
  useEffect(() => {
    if (!okt) return
    const rot = document.documentElement
    rot.setAttribute('data-byttemodus', okt.mal ? 'klar' : 'henter')
    return () => rot.removeAttribute('data-byttemodus')
  }, [okt])

  const verdi = useMemo<Vaktbytte>(
    () => ({
      tilgjengelig,
      sperre,
      sendt: (id) => sendtFor.get(id) ?? null,
      mottatt: (id) => mottattFor.get(id) ?? null,
      aktiv: okt?.kilde.id ?? null,
      start,
      avbryt,
      mal: (id) => {
        const m = malFor.get(id)
        return m ? { type: typeFor(m), mal: m } : null
      },
      velg,
      giBort: (entry) => {
        const grunn = sperre(entry)
        if (grunn) notify(grunn, 'error')
        else settGiBortVakt(entry)
      },
    }),
    [tilgjengelig, sperre, sendtFor, mottattFor, okt, start, avbryt, malFor, velg, notify],
  )

  const vaktnavn = (e: CalendarEntry) => statusIndex(rulesForDate(state, e.date, today)).get(e.statusId)?.name ?? 'Vakten'

  return (
    <Kontekst.Provider value={verdi}>
      {children}
      {okt && !bekreft
        ? createPortal(<Byttelinje okt={okt} vaktnavn={vaktnavn(okt.kilde)} navn={navn} onVelg={velg} onAvbryt={avbryt} />, document.body)
        : null}
      {bekreft ? (
        <Byttebekreftelse
          fagmiljo={fagmiljo}
          kilde={bekreft.kilde}
          mal={bekreft.mal}
          vaktnavn={vaktnavn(bekreft.kilde)}
          kollega={navn(bekreft.mal.medarbeider)}
          kort={kortnavn(state.people).get(bekreft.mal.medarbeider) ?? navn(bekreft.mal.medarbeider)}
          onLukk={() => settBekreft(null)}
          onSendt={(tekst) => {
            settBekreft(null)
            avbryt()
            notify(tekst, 'success')
          }}
        />
      ) : null}
      {giBortVakt ? (
        <GiBortBekreftelse
          fagmiljo={fagmiljo}
          vakt={giBortVakt}
          vaktnavn={vaktnavn(giBortVakt)}
          onLukk={() => settGiBortVakt(null)}
          onSendt={(tekst) => {
            settGiBortVakt(null)
            notify(tekst, 'success')
          }}
        />
      ) : null}
    </Kontekst.Provider>
  )
}

/** Linja i byttemodus: hva som byttes, vaktene i datoorden (også utenfor det som vises), og Avbryt. */
function Byttelinje({
  okt,
  vaktnavn,
  navn,
  onVelg,
  onAvbryt,
}: {
  okt: Bytteokt
  vaktnavn: string
  navn: (id: string) => string
  onVelg: (entryId: string) => void
  onAvbryt: () => void
}) {
  const liste = (okt.mal ?? []).filter((m) => m.gyldig || m.utilgjengelig)
  const rot = useRef<HTMLDivElement>(null)
  // Fokus til linja når målene er hentet, så tastaturet kan velge med en gang; et drag med pekeren lar fokuset stå.
  const hentet = okt.mal !== null
  useEffect(() => {
    if (hentet && !drar()) rot.current?.querySelector<HTMLElement>('.byttelinje__valg, button')?.focus({ preventScroll: true })
  }, [hentet])
  return (
    <div className="byttelinje" role="region" aria-label="Bytt vakt" ref={rot}>
      <div className="byttelinje__hode">
        <KIkon navn="bytt" />
        <p className="byttelinje__tittel">Bytt {vakttekst(vaktnavn, okt.kilde.date)}</p>
        <Knapp onClick={onAvbryt} aria-keyshortcuts="Escape">
          Avbryt
        </Knapp>
      </div>
      {okt.feil ? (
        <p className="byttelinje__beskjed" role="alert">
          {okt.feil}
        </p>
      ) : okt.mal === null ? null : liste.length ? (
        <>
          <p className="byttelinje__hjelp">Velg en markert vakt i kalenderen, eller her:</p>
          <ul className="byttelinje__liste">
            {liste.map((m) => (
              <li key={m.oppforing}>
                <button type="button" className="byttelinje__valg" data-type={typeFor(m)} onClick={() => onVelg(m.oppforing)}>
                  <span className="byttelinje__dato">{formatDateLong(m.dato, false)}</span>
                  <span className="byttelinje__navn">{navn(m.medarbeider)}</span>
                  {m.utilgjengelig ? <span className="byttelinje__merke">Utilgjengelig nå</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="byttelinje__beskjed">Ingen {vaktnavn.toLowerCase()} kan byttes med denne nå.</p>
      )}
      {okt.beskjed ? (
        <p className="byttelinje__beskjed" role="status">
          {okt.beskjed}
        </p>
      ) : null}
    </div>
  )
}

/** Meldingen fra serveren, eller at noe er endret (forespørselen eller vakten), uten at noe er sendt. */
function feiltekst(e: unknown): string {
  if (e instanceof FinnesIkke) return 'Vaktforespørslene er ikke tilgjengelige her nå.'
  if (e instanceof Kalenderfeil && e.konflikt) return 'Vakten er endret, eller har alt en forespørsel. Ingenting er sendt.'
  return e instanceof Error ? e.message : String(e)
}

/** «Gi bort Vakt 1 torsdag 14. januar?» uten begrunnelse; beskjeden står her når ingen kan ta den eller det er for sent. */
function GiBortBekreftelse({
  fagmiljo,
  vakt,
  vaktnavn,
  onLukk,
  onSendt,
}: {
  fagmiljo: string
  vakt: CalendarEntry
  vaktnavn: string
  onLukk: () => void
  onSendt: (tekst: string) => void
}) {
  const [arbeider, settArbeider] = useState(false)
  const [feil, settFeil] = useState<string | null>(null)
  const send = async () => {
    if (arbeider) return
    settArbeider(true)
    settFeil(null)
    try {
      await giBort(fagmiljo, vakt.id, vakt.date)
      onSendt('Forespørselen er sendt. Du får beskjed når noen har overtatt vakten.')
    } catch (e) {
      settFeil(feiltekst(e))
    } finally {
      settArbeider(false)
      void hentPaNytt(fagmiljo)
    }
  }
  return (
    <Modallag
      apen
      tittel={`Gi bort ${vakttekst(vaktnavn, vakt.date)}?`}
      ikon="minevakter"
      ark
      onLukk={() => !arbeider && onLukk()}
      autofokus=".vfdialog__fot .knapp--primary"
      fot={
        <div className="vfdialog__fot">
          <Knapp variant="subtle" onClick={onLukk} disabled={arbeider}>
            {feil ? 'Lukk' : 'Avbryt'}
          </Knapp>
          {feil ? null : (
            <Knapp variant="primary" onClick={() => void send()} disabled={arbeider}>
              Send forespørsel
            </Knapp>
          )}
        </div>
      }
    >
      <div className="vfdialog">
        <p>Nanomol spør aktuelle medarbeidere etter tur, én om gangen. Vaktplanen endres først når noen har sagt ja til å overta vakten.</p>
        <p className="vfdialog__ansvar">{ANSVAR} Du får beskjed når den er overtatt, eller hvis ingen kan ta den.</p>
        {feil ? (
          <p className="vfdialog__feil" role="alert">
            {feil}
          </p>
        ) : null}
      </div>
    </Modallag>
  )
}

/** «Foreslå vaktbytte med Ingrid?» med tabellen over hva hver av dem har nå og etter byttet. */
function Byttebekreftelse({
  fagmiljo,
  kilde,
  mal,
  vaktnavn,
  kollega,
  kort: fornavn,
  onLukk,
  onSendt,
}: {
  fagmiljo: string
  kilde: CalendarEntry
  mal: Byttemal
  vaktnavn: string
  kollega: string
  /** Fornavnet, med etternavnsinitial når to har samme (`kortnavn`). */
  kort: string
  onLukk: () => void
  onSendt: (tekst: string) => void
}) {
  const [arbeider, settArbeider] = useState(false)
  const [feil, settFeil] = useState<string | null>(null)
  const send = async () => {
    if (arbeider) return
    settArbeider(true)
    settFeil(null)
    try {
      await foreslaBytte(fagmiljo, kilde.id, kilde.date, mal.oppforing, mal.dato)
      onSendt(`Forslaget er sendt til ${kollega}. Vaktplanen endres først når ${fornavn} har godtatt byttet.`)
    } catch (e) {
      settFeil(feiltekst(e))
    } finally {
      settArbeider(false)
      void hentPaNytt(fagmiljo)
    }
  }
  return (
    <Modallag
      apen
      tittel={`Foreslå vaktbytte med ${fornavn}?`}
      ikon="minevakter"
      ark
      onLukk={() => !arbeider && onLukk()}
      autofokus=".vfdialog__fot .knapp--primary"
      fot={
        <div className="vfdialog__fot">
          <Knapp variant="subtle" onClick={onLukk} disabled={arbeider}>
            {feil ? 'Lukk' : 'Avbryt'}
          </Knapp>
          {feil ? null : (
            <Knapp variant="primary" onClick={() => void send()} disabled={arbeider}>
              Send forslaget
            </Knapp>
          )}
        </div>
      }
    >
      <div className="vfdialog">
        <table className="vfkort__bytte">
          <caption className="kun-skjermleser">Vaktene før og etter byttet</caption>
          <thead>
            <tr>
              <td />
              <th scope="col">Du</th>
              <th scope="col">{kollega}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Nå</th>
              <td>{vakttekst(vaktnavn, kilde.date)}</td>
              <td>{vakttekst(vaktnavn, mal.dato)}</td>
            </tr>
            <tr data-etter="">
              <th scope="row">Etter bytte</th>
              <td>{vakttekst(vaktnavn, mal.dato)}</td>
              <td>{vakttekst(vaktnavn, kilde.date)}</td>
            </tr>
          </tbody>
        </table>
        {mal.advarsler.length ? (
          <ul className="vfdialog__advarsler">
            {mal.advarsler.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        ) : null}
        <p>Vaktplanen endres først når {fornavn} har godtatt byttet.</p>
        {feil ? (
          <p className="vfdialog__feil" role="alert">
            {feil}
          </p>
        ) : null}
      </div>
    </Modallag>
  )
}
