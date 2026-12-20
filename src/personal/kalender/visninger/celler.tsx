/**
 * Byggeklossene i dag, uke, måned og tidslinjen: hva en celle (medarbeider og
 * dato) inneholder, kalendermerket, dekningsprikkene, piltastene og det en
 * celle trenger for boblen, flervalget og flyttingen. Visningene bruker bare
 * disse, så en celle ser og oppfører seg likt overalt.
 *
 * Kontrakten med flyttingen (`flytting/`) er bare disse attributtene; ingen
 * av dem kjenner hverandre ellers:
 *
 * - `data-flytt="<entry-id>"`: en status som kan dras (kalendermerket,
 *   månedskortet). Bare når den innloggede kan flytte den: vaktplanansvarlig,
 *   eller en egen status uten sperre (`useRett().sperre`) og uten lås.
 * - `data-flytt-tom="<personId>|<dato>"`: «Til stede», en tom celle som kan
 *   dras. Virtuell, ingen status lagres. Bare for vaktplanansvarlige, på dager
 *   medarbeideren er aktiv og `presenceDraggable` sier ja.
 * - `data-mal-dato="<dato>"` og `data-mal-person="<personId>"`: et slippmål.
 *   Med person er det cellen eller månedskortet til personen den dagen (et
 *   slipp rett på en annens status er et bytteforsøk). Med bare dato (dagen i
 *   måneden) flyttes personen med statusen til datoen.
 * - `data-rad` og `data-kol`: plassen i rutenettet, for piltastene.
 * - `aria-selected` i flervalg, `aria-current="date"` på i dag,
 *   `data-idag-fokus` på det I dag fokuserer uten en valgt medarbeiderrad (`iDagMaal`), og `data-rull="<px>"` på en
 *   ramme som ruller vannrett, med bredden til den faste navnekolonnen.
 *
 * Flyttingen setter selv `data-slippmal` på målet og `data-flyttes` på kilden.
 */
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { fortsetterEtter, piller, sluttekst, type Forlop } from '@delt/personal/forlop'
import { presenceDraggable } from '@delt/personal/move'
import { byDisplayPriority } from '@delt/personal/kombinasjoner'
import { cellIndex, cellKey, periodenesBrodager, rulesForDate } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, Person, RuleSet, StatusDefinition } from '@delt/personal/types'
import { klikkvalg, type Cellehandlinger } from '../cellehandlinger'
import { useFerietilstand } from '../../ferie/Feriekalender'
import type { Ferieavslag } from '../../ferie/api'
import { KIkon, StatusIkon } from '../deler'
import { useKalenderbilde } from '../Kalenderdata'
import { useKladd } from '../Kladdlag'
import { useRett } from '../rett'
import { dato, detaljtekst, erArbeidsdag, fridag, klokkeslett, skjultForklaring, statusdef, statustittel, toneKlasse, udekketTekst, type Dekning, type Statusopplysning, type Synlig } from '../visning'
import './visninger.css'

// --- I dag ----------------------------------------------------------------------------------

/**
 * Det I dag (knappen og T) fokuserer i visningen `rot` (A-DAG-03): cellen til
 * medarbeideren i raden som sist hadde fokus, på dagens dato, når den vises;
 * ellers det visningen har merket med `data-idag-fokus` (datoen i hodet).
 */
export function iDagMaal(rot: ParentNode, rad: string | null, iDag: IsoDate): HTMLElement | null {
  const celle = rad ? [...rot.querySelectorAll<HTMLElement>(`button[data-mal-person][data-mal-dato="${iDag}"]`)].find((el) => el.dataset.malPerson === rad) : undefined
  return celle ?? rot.querySelector<HTMLElement>('[data-idag-fokus]')
}

/** Medarbeideren i raden elementet står i, eller null utenfor rutenettet. */
export const radenTil = (el: EventTarget | null): string | null =>
  (el instanceof Element ? el.closest<HTMLElement>('[data-mal-person][data-mal-dato]')?.dataset.malPerson : undefined) ?? null

// --- Hva cellen inneholder ------------------------------------------------------------------

/** En celle (medarbeider og dato), slik alle visningene viser den. `tekst` er det skjermlesere og forklaringen sier. */
export type Celleinfo = {
  arbeidsdag: boolean
  tekst: string
  /**
   * Den innloggedes eget avslåtte ferieønske på dagen (#1044): en personlig beskjed, ikke en status, så den står ved
   * siden av det dagen ellers har, til hen sletter den. Bare hen ser den.
   */
  avslag?: Ferieavslag
} & (
  | {
      type: 'status'
      entry: CalendarEntry
      def: StatusDefinition
      detalj?: string
      endres: boolean
      /** Statusen er fra kladden (stiplet ramme, bare for vaktplanansvarlige). */
      kladd?: boolean
      /** Kladdvakten i cellen som statusen er i konflikt med. */
      konflikt?: StatusDefinition
      /** Ferie leder har godkjent (#1044): en liten grønn hake. */
      godkjent?: true
      /**
       * De andre statusene samme dag (#1028), etter den visuelle prioriteten: `entry` er hovedstatusen. Hver kan
       * trykkes, dras og forklares for seg; `tekst` sier alle.
       */
      andre?: Statuscelle[]
    }
  /** Kladden fjerner tildelingen (gjennomstreket); `def` er den som fjernes. */
  | { type: 'fjernes'; def: StatusDefinition }
  | { type: 'utenfor' }
  /** `bro`: en fridag forløpene og pillene går over (`periodenesBrodager`, #849; før og etter i dag likt, #989). */
  | { type: 'fri'; bro?: boolean }
  /** `flyttTom`: verdien til `data-flytt-tom` når Til stede kan dras herfra. */
  | { type: 'tilstede'; flyttTom?: string }
)

export type Statuscelle = Extract<Celleinfo, { type: 'status' }>

/** Forklaringen til en status: navnet, tid og merknad, og lås. */
export const statustekst = (def: StatusDefinition, entry: CalendarEntry, kladd?: { kladd?: boolean; konflikt?: StatusDefinition }, godkjent?: boolean): string =>
  [
    def.name,
    godkjent ? GODKJENT : null,
    kladd?.kladd ? 'kladd, ikke publisert' : null,
    kladd?.konflikt ? `i konflikt med ${kladd.konflikt.name} i kladden` : null,
    // En status fra en aktivitet har navnet som merknad (#891); uten den sier forklaringen bare hvor den kommer fra.
    entry.activity && !entry.note ? 'fra en aktivitet' : null,
    detaljtekst(entry),
    entry.locked ? 'låst' : null,
  ]
    .filter(Boolean)
    .join(', ')

/** Det forklaringen kan si om statusen (#1051): navnet, merknaden, klokkeslettet, lås og konflikt i kladden. */
export const opplysning = (x: { def: StatusDefinition; entry: CalendarEntry; konflikt?: StatusDefinition | undefined }): Statusopplysning => {
  const tid = klokkeslett(x.entry)
  const merknad = x.entry.note?.trim()
  return {
    navn: x.def.name,
    ...(merknad ? { merknad } : {}),
    ...(tid ? { tid: `Kl. ${tid}` } : {}),
    ...(x.entry.locked ? { laast: true } : {}),
    ...(x.konflikt ? { konflikt: `I konflikt med ${x.konflikt.name} i kladden` } : {}),
  }
}

/** Det som står om ferie leder har godkjent (#1044), i forklaringen og i statusboblen. */
export const GODKJENT = 'godkjent av leder'

/** Det som står om den innloggedes eget avslåtte ferieønske på en dag (#1044). */
export const AVSLATT = 'Ferieønsket ble ikke godkjent'

/** «Vakt 1 fjernes i kladden» */
export const fjernesTekst = (def: StatusDefinition): string => `${def.name} fjernes i kladden`

/** Kladden i en celle: om statusen er fra kladden, og kladdvakten den er i konflikt med. */
export function useKladdcelle(): (entry: CalendarEntry) => { kladd?: boolean; konflikt?: StatusDefinition } {
  const { state, today } = useKalenderbilde()
  const k = useKladd()
  return useCallback(
    (entry: CalendarEntry) => {
      const kladd = k.erKladd(entry)
      const c = k.iKonflikt(entry.personId, entry.date)
      const konflikt = c?.ny ? statusdef(state, rulesForDate(state, entry.date, today), c.ny.statusId) : undefined
      return { ...(kladd ? { kladd } : {}), ...(konflikt ? { konflikt } : {}) }
    },
    [k, state, today],
  )
}

/**
 * Kan den innloggede endre (flytte, slette) registreringen her?
 * Vaktplanansvarlige alt; ellers en egen status uten lås og uten sperre
 * (A-NY-17, A-NY-18). Lagringen kontrollerer det samme en gang til.
 */
export function useKanEndre(planlegger: boolean): (e: CalendarEntry) => boolean {
  const { sperreRegistrering } = useRett()
  // En status fra en aktivitet dras og slettes ikke: den overstyres i boblen (#828). Sperren gjelder registreringen,
  // så en egen vakt ved siden av andre statuser verken dras eller slettes (#1028).
  return useCallback((e: CalendarEntry) => !e.activity && (planlegger || (!e.locked && !sperreRegistrering(e))), [planlegger, sperreRegistrering])
}

/**
 * Celleinnholdet i visningen. Regnes ut per celle når den tegnes;
 * regelsettet per dag huskes, så tidslinjen ikke regner det samme om og om igjen.
 */
export function useCeller(ctx: Cellehandlinger): (person: Person, dag: IsoDate) => Celleinfo {
  const { state, today } = useKalenderbilde()
  const { aktivPaa, utenfor, planlegger } = ctx
  const kanEndre = useKanEndre(planlegger)
  const k = useKladd()
  const kladdcelle = useKladdcelle()
  const ferie = useFerietilstand()
  return useMemo(() => {
    const idx = cellIndex(state.entries)
    const regler = new Map<IsoDate, RuleSet>()
    const reglerFor = (d: IsoDate) => {
      let r = regler.get(d)
      if (!r) regler.set(d, (r = rulesForDate(state, d, today)))
      return r
    }
    const brodag = periodenesBrodager(state, today)
    return (person, dag) => {
      const rules = reglerFor(dag)
      const arbeidsdag = erArbeidsdag(rules, dag)
      const liste = idx.get(cellKey(person.id, dag))
      // Statusene dagen har, den viktigste først (#1028).
      const statuser = (liste && liste.length > 1 ? byDisplayPriority(rules, liste) : (liste ?? [])).flatMap((entry): Statuscelle[] => {
        const def = statusdef(state, rules, entry.statusId)
        if (!def) return []
        const kl = kladdcelle(entry)
        const godkjent = !kl.kladd && ferie.godkjent(entry)
        return [
          {
            type: 'status',
            arbeidsdag,
            entry,
            def,
            detalj: detaljtekst(entry),
            tekst: statustekst(def, entry, kl, godkjent),
            endres: kanEndre(entry),
            ...kl,
            ...(godkjent ? { godkjent: true as const } : {}),
          },
        ]
      })
      return medAvslag(ferie.avslagPaa(person.id, dag), () => {
        // En registrering vises alltid, også utenfor medarbeiderens perioder: ingenting forsvinner lydløst.
        const [hoved, ...andre] = statuser
        if (hoved) return andre.length ? { ...hoved, andre, tekst: [hoved, ...andre].map((x) => x.tekst).join('; ') } : hoved
        const fjernes = k.celle(person.id, dag)?.erstatter[0]
        const gammel = fjernes && statusdef(state, rules, fjernes.statusId)
        if (gammel) return { type: 'fjernes', arbeidsdag, def: gammel, tekst: fjernesTekst(gammel) }
        if (!aktivPaa(person.id, dag)) return { type: 'utenfor', arbeidsdag, tekst: utenfor(person.id, dag) }
        if (!arbeidsdag) return { type: 'fri', arbeidsdag, tekst: fridag(rules, dag) ?? 'Helg', ...(brodag(dag) ? { bro: true } : {}) }
        return {
          type: 'tilstede',
          arbeidsdag,
          tekst: 'Til stede',
          flyttTom: planlegger && presenceDraggable(state, { personId: person.id, date: dag }, today) ? `${person.id}|${dag}` : undefined,
        }
      })
    }
  }, [state, today, kanEndre, aktivPaa, utenfor, planlegger, k, kladdcelle, ferie])
}

/** Cellen med den innloggedes eget avslag (#1044) lagt til, også i navnet. */
function medAvslag(avslag: Ferieavslag | undefined, celle: () => Celleinfo): Celleinfo {
  const c = celle()
  return avslag ? { ...c, avslag, tekst: `${c.tekst}. ${AVSLATT}` } : c
}

/**
 * Når statusen i cellen slutter, når den fortsetter etter dagen (#843, #849;
 * alle statuser fra #864, også vakter): «t.o.m. 14. des.», «inntil videre».
 * Ellers ingenting, også på periodens siste dag (#1021).
 */
export function periodeslutt(info: Celleinfo, person: Pick<Person, 'id'>, dag: IsoDate, ctx: Pick<Cellehandlinger, 'forlop'>, today: IsoDate): string | undefined {
  if (info.type !== 'status') return undefined
  const f = ctx.forlop(person.id, dag)
  return fortsetterEtter(f, dag) ? sluttekst(f!, today) : undefined
}

// --- Pillene (#843) -----------------------------------------------------------------------------

/**
 * Cellens plass i en pille: tilstøtende dager i den samme fraværsperioden
 * eller gjentakelsen med den samme statusen (`piller`). Den første cellen har
 * hele pillen (`Statuspille`), som ligger over cellene den spenner over; hver
 * celle kan fortsatt trykkes, dras til og velges som ellers.
 */
export interface Pilleplass {
  del: 'start' | 'midt' | 'slutt'
  /** Antallet celler pillen har. */
  lengde: number
  /** «T.o.m. 14. des.» eller «Inntil videre»: står bare når slutten ikke synes (`usePilleslutter`). */
  slutt?: string
  /** Pillen fortsetter etter den siste viste dagen (ingen avrunding der). */
  videre?: boolean
  /** Pillen begynte før den første viste dagen. */
  forut?: boolean
  /**
   * Tittelen pillen står med (#1051): merknaden når alle dagene i den har den samme, ellers statusnavnet. Står på
   * hver celle i pillen, så forklaringen vet om dagens merknad synes.
   */
  tittel: string
}

/**
 * Nøkkelen som binder cellene i en pille: serien og statusen, og for en
 * periode av vanlige registreringer (vakter o.l., #864) statusen og forløpet
 * (`fra`), så to registreringer over en helg som ikke er én periode (#951),
 * heller ikke er én pille når helgen er skjult; ikke kladd eller konflikt.
 */
const pillenokkel = (info: Celleinfo, forlop: () => Pick<Forlop, 'fra'> | undefined): string | undefined => {
  if (info.type !== 'status' || info.kladd || info.konflikt) return undefined
  const { series, statusId } = info.entry
  return series ? `${series}|${statusId}` : `|${statusId}|${forlop()?.fra ?? info.entry.date}`
}

/**
 * Pillene i en rad: plassen per kolonne. `forlop` gir slutten, også når
 * pillen går forbi det som vises. Et forløp som fortsetter forbi kanten over
 * tomme fridager (Opplæring torsdag til fredag uka etter), går helt ut til
 * kanten, så det synes at det fortsetter (#849).
 */
export function pilleplasser(
  infos: readonly Celleinfo[],
  dager: readonly IsoDate[],
  personId: string,
  ctx: Pick<Cellehandlinger, 'forlop'>,
  today: IsoDate,
): Map<number, Pilleplass> {
  const ut = new Map<number, Pilleplass>()
  const bro = (x: Celleinfo) => x.type === 'fri' && !!x.bro
  const kant = dager.length - 1
  const kolonner = infos.map((_, i) => i)
  const nokkel = (i: number) => pillenokkel(infos[i]!, () => ctx.forlop(personId, dager[i]!))
  for (const p of piller(kolonner, nokkel, (i) => bro(infos[i]!))) {
    const { start } = p
    let siste = start + p.lengde - 1
    const f = ctx.forlop(personId, dager[siste]!)
    if (f && (f.apen || f.til > dager[kant]!) && infos.slice(siste + 1).every(bro)) siste = kant
    const lengde = siste - start + 1
    const videre = !!f && (f.apen || f.til > dager[dager.length - 1]!) && siste === dager.length - 1
    const forut = start === 0 && !!f && f.fra < dager[0]!
    const slutt = f ? sluttekst(f, today, { stor: true }) : undefined
    const forste = infos[start] as Statuscelle
    const merknader = new Set(infos.slice(start, siste + 1).flatMap((x) => (x.type === 'status' ? [x.entry.note?.trim() ?? ''] : [])))
    const tittel = merknader.size === 1 ? statustittel(forste.def, forste.entry) : forste.def.name
    const felles = { lengde, tittel, ...(videre ? { videre } : {}), ...(forut ? { forut } : {}) }
    ut.set(start, { del: 'start', ...felles, ...(slutt ? { slutt } : {}) })
    for (let i = start + 1; i <= siste; i++) ut.set(i, { del: i === siste ? 'slutt' : 'midt', ...felles })
  }
  return ut
}

/**
 * Klassene til en celle i en pille: cellene pillen spenner over, er slått
 * sammen uten skillelinjer (`visninger.css`).
 */
export const pilleklasse = (plass: Pilleplass | undefined): string =>
  !plass ? '' : [plass.del !== 'slutt' ? 'pille-hoyre' : '', plass.del !== 'start' ? 'pille-venstre' : ''].filter(Boolean).join(' ')

/**
 * Cellens del av en pille. Den første cellen har hele pillen: én flate over
 * cellene den spenner over, med ikonet, navnet, en pil over resten og
 * slutten til høyre for pilspissen. Innholdet legges i den synlige delen av
 * pillen, og det som ikke får plass, faller bort bakfra: først slutten, så
 * pilen, så tittelen (`visninger.css`, `usePilleslutter`). En prikk står der
 * dagen har klokkeslett, lås eller en merknad som ikke er pillens tittel, og
 * dempes med statusen når Fremhev ikke gjelder den.
 */
export function Pilledel({ info, plass, ctx }: { info: Statuscelle; plass: Pilleplass; ctx: Cellehandlinger }) {
  const { entry, def } = info
  const egen = !!entry.time || !!entry.locked || statustittel(def, entry) !== plass.tittel
  const dempet = ctx.fremhevet(entry) ? '' : ' kalendermerke--dempet'
  return (
    <>
      {plass.del === 'start' ? (
        <span
          className={`statuspille ${toneKlasse(def)}${dempet}`}
          style={{ '--lengde': plass.lengde } as React.CSSProperties}
          data-videre={plass.videre ? '' : undefined}
          data-forut={plass.forut ? '' : undefined}
          aria-hidden="true"
        >
          <span className="statuspille__innhold">
            <StatusIkon def={def} />
            <span className="statuspille__navn">{plass.tittel}</span>
            {info.godkjent ? <Godkjenthake /> : null}
            <span className="statuspille__pil" />
            {plass.slutt ? <span className="statuspille__slutt">{plass.slutt}</span> : null}
          </span>
        </span>
      ) : null}
      {egen ? <span className={`statuspille__prikk ${toneKlasse(def)}${dempet}`} aria-hidden="true" /> : null}
    </>
  )
}

/** Klassene til en celle i et rutenett: i dag, inneværende uke, fridag og utenfor medarbeiderens perioder. */
export function celleklasse(info: Celleinfo, dag: IsoDate, today: IsoDate, denneUka?: boolean): string {
  return [dag === today ? 'idag' : '', denneUka ? 'denne-uka' : '', info.arbeidsdag ? '' : 'fridag', info.type === 'utenfor' ? 'utenfor' : '']
    .filter(Boolean)
    .join(' ')
}

// --- Cellen ------------------------------------------------------------------------------------

/**
 * Det en celle trenger i dag, uke og tidslinjen: slippmålet, plassen for
 * piltastene, flervalget, navnet for skjermlesere, forklaringen der innholdet
 * ikke står som tekst, boblen ved trykk (og Enter) og sletting med
 * dobbeltklikk der det er lov (A-BOB-04). En annens tomme celle er inaktiv
 * for en kollega (`bareLese`, P7c): den kan fortsatt nås med piltastene, men
 * et trykk åpner ingenting (`Kalender.aapne`).
 */
export function cellemal(p: Person, x: IsoDate, info: Celleinfo, ctx: Cellehandlinger, plass: { rad: number; kol: number; tabbar?: boolean; hint?: Forklaring }) {
  const inaktiv = info.type !== 'status' && ctx.bareLese(p.id)
  return {
    type: 'button' as const,
    tabIndex: plass.tabbar === false ? -1 : 0,
    'data-rad': plass.rad,
    'data-kol': plass.kol,
    'data-mal-dato': x,
    'data-mal-person': p.id,
    'data-hint': plass.hint?.tekst,
    'data-hint-vist': plass.hint?.vist,
    'aria-label': `${p.name}, ${dato.langAar(x)}: ${info.tekst}`,
    'aria-selected': ctx.flervalg ? ctx.valgte.some((c) => c.personId === p.id && c.date === x) : undefined,
    'aria-disabled': inaktiv || undefined,
    onClick: (ev: React.MouseEvent<HTMLElement>) => ctx.aapne(p.id, x, ev.currentTarget, klikkvalg(ev)),
    onDoubleClick: info.type === 'status' ? dobbeltklikkCelle(ctx, info) : undefined,
  }
}

/**
 * Dobbeltklikk sletter statusen (A-BOB-04), men ikke i flervalg eller med
 * Ctrl/Cmd eller Shift: der velger klikkene bare cellene (A-FLT-01).
 */
export const dobbeltklikk = (ctx: Cellehandlinger, entry: CalendarEntry) =>
  ctx.flervalg ? undefined : (ev: React.MouseEvent) => (klikkvalg(ev).velg ? undefined : ctx.slett(entry))

/** Dobbeltklikk i en celle sletter statusen som ble trykket (#1028), ellers hovedstatusen, når den kan endres. */
function dobbeltklikkCelle(ctx: Cellehandlinger, info: Statuscelle) {
  const alle = [info, ...(info.andre ?? [])]
  if (ctx.flervalg || !alle.some((x) => x.endres)) return undefined
  return (ev: React.MouseEvent) => {
    const k = klikkvalg(ev)
    const x = (k.oppforing && alle.find((a) => a.entry.id === k.oppforing)) || info
    if (!k.velg && x.endres) ctx.slett(x.entry)
  }
}

/**
 * Statusmerket (#1051): ikonet for statusen, tittelen (merknaden, ellers statusnavnet) og klokkeslettet med
 * klokkeikonet, låsikonet og konflikten, dempet når Fremhev ikke gjelder statusen. Kan dras når den kan endres.
 * Kompakt (tidslinjen) er det bare ikonet, med en prikk i hjørnet når statusen har merknad, klokkeslett eller lås
 * (A-MRK-03); det står i forklaringen. I dagsvisningen står klokkeslettet på linje 2 (`visninger.css`), i uka det
 * som får plass (`tilpassStatusmerker`).
 */
export function Statusmerke({ info, kompakt, ctx }: { info: Statuscelle; kompakt?: boolean; ctx: Cellehandlinger }) {
  const { entry, def, detalj } = info
  const tid = kompakt ? undefined : klokkeslett(entry)
  return (
    <span
      className={['kalendermerke', toneKlasse(def), kompakt ? 'kalendermerke--kompakt' : '', ctx.fremhevet(entry) ? '' : 'kalendermerke--dempet']
        .filter(Boolean)
        .join(' ')}
      data-flytt={info.endres ? entry.id : undefined}
      data-oppforing={entry.id}
      data-kladd={info.kladd ? '' : undefined}
      data-konflikt={info.konflikt ? '' : undefined}
      aria-hidden="true"
    >
      <StatusIkon def={def} />
      {kompakt ? null : (
        <span className="kalendermerke__tekst">
          <span className="kalendermerke__navn">{statustittel(def, entry)}</span>
          {tid ? (
            <span className="kalendermerke__tid">
              <KIkon navn="klokke" className="kalendermerke__klokke" />
              <span className="kalendermerke__klokkeslett">{tid}</span>
            </span>
          ) : null}
        </span>
      )}
      {!kompakt && entry.locked ? <KIkon navn="lock" className="kalendermerke__merknad kalendermerke__las" /> : null}
      {kompakt && (detalj || entry.locked) ? <span className="kalendermerke__prikk" /> : null}
      {info.godkjent ? <Godkjenthake /> : null}
      {info.konflikt ? <KIkon navn="advarsel" className="kalendermerke__konflikt" /> : null}
    </span>
  )
}

/**
 * Statusene i en celle i uka (#1051): hver som sitt merke ved siden av hverandre, i høyst to rader. Det som ikke
 * får plass, faller bort i en fast rekkefølge (`tilpassStatusmerker`): først klokkeslettet, så klokkeikonet, så
 * tittelen, og til slutt de siste merkene, som samles i «+N». De fremhevede står først blant de andre, så et treff
 * ikke forsvinner i «+N» før de andre (`fremhevetForst`); med Fremhev på (`data-fremhev`) står «+N» i tonen til et
 * treff det samler, ellers dempet (`flereKlasse`). `data-forklaring` er det forklaringen kan si om hver.
 */
export function Statusmerkene({ info, ctx }: { info: Statuscelle; ctx: Cellehandlinger }) {
  const alle = [info, ...fremhevetForst(info.andre ?? [], ctx)]
  return (
    <span className="kalendermerkene" data-forklaring={JSON.stringify(alle.map(opplysning))} data-fremhev={ctx.fremhevet() ? undefined : ''}>
      {alle.map((x) => (
        <Statusmerke key={x.entry.id} info={x} ctx={ctx} />
      ))}
      <span className="kalendermerke__flere" />
    </span>
  )
}

/** Den lille grønne haken på ferie leder har godkjent (#1044). Forklaringen står i cellens navn. */
export const Godkjenthake = () => <KIkon navn="yes" className="kalendermerke__godkjent" />

/**
 * Den innloggedes eget avslåtte ferieønske på dagen (#1044): stiplet og rødt, med utropstegn; bare hen ser det. På en
 * dag uten annet står det med tekst; ved siden av statuser og i trange celler (`kompakt`) bare som utropstegnet.
 */
export const Avslagsmerke = ({ kompakt }: { kompakt?: boolean | undefined }) => (
  <span className={`ferieavslagsmerke${kompakt ? ' ferieavslagsmerke--kompakt' : ''}`} aria-hidden="true">
    <KIkon navn="advarsel" className="ferieavslagsmerke__ikon" />
    {kompakt ? null : <span className="ferieavslagsmerke__navn">Ikke godkjent</span>}
  </span>
)

/** Så mange av de andre statusene vises som ikon i uka og måneden før resten samles i «+N» (#1028). */
export const MAKS_TILLEGGSIKONER = 2

/**
 * De andre statusene i cellen (#1028). I dagsvisningen (`hele`) står hver som sitt merke, og kan dras; over en pille
 * ikonene, høyst `MAKS_TILLEGGSIKONER`, og «+N» for resten; i tidslinjen (`kompakt`) bare «+N». Det som ikke synes,
 * står i forklaringen (`cellehint`), og alt i cellens navn (`tekst`).
 */
export function Andrestatuser({ info, ctx, kompakt, hele }: { info: Statuscelle; ctx: Cellehandlinger; kompakt?: boolean; hele?: boolean }) {
  const andre = info.andre ?? []
  if (!andre.length) return null
  if (hele)
    return (
      <>
        {andre.map((a) => (
          <Statusmerke key={a.entry.id} info={a} ctx={ctx} />
        ))}
      </>
    )
  return <Tilleggsikoner ikoner={tilleggsikoner(andre, ctx, true)} fremhev={!ctx.fremhevet()} kompakt={kompakt} />
}

/** Et av ikonene til de andre statusene: dempet når Fremhev ikke gjelder det; `oppforing`: et trykk gjelder den registreringen. */
export interface Tilleggsikon {
  id: string
  def: StatusDefinition
  dempet?: boolean
  oppforing?: boolean
}

/**
 * Ikonene til de andre statusene, dempet hver for seg etter Fremhev (#1028). De fremhevede står først, så et treff
 * synes som ikon og ikke forsvinner i «+N»; ellers er rekkefølgen den visuelle prioriteten.
 */
export const tilleggsikoner = (andre: readonly { entry: CalendarEntry; def: StatusDefinition }[], ctx: Pick<Cellehandlinger, 'fremhevet'>, oppforing?: boolean): Tilleggsikon[] =>
  fremhevetForst(andre, ctx).map((a) => ({ id: a.entry.id, def: a.def, dempet: !ctx.fremhevet(a.entry), ...(oppforing ? { oppforing } : {}) }))

/** De andre statusene med de fremhevede først; ellers i samme rekkefølge (den visuelle prioriteten). */
export const fremhevetForst = <T extends { entry: CalendarEntry }>(andre: readonly T[], ctx: Pick<Cellehandlinger, 'fremhevet'>): T[] =>
  andre
    .map((a) => ({ a, dempet: Number(!ctx.fremhevet(a.entry)) }))
    .sort((x, y) => x.dempet - y.dempet)
    .map((x) => x.a)

/** Klassene til «+N»: i tonen til et treff det samler (`treff`), eller dempet med Fremhev på (`fremhev`) uten treff. */
export const flereKlasse = (treff: string | undefined, fremhev: boolean | undefined): string =>
  ['kalendermerke__flere', treff ? `kalendermerke__flere--treff ${treff}` : '', fremhev && !treff ? 'kalendermerke--dempet' : ''].filter(Boolean).join(' ')

/**
 * Ikonene til de andre statusene samme dag (#1028), høyst `MAKS_TILLEGGSIKONER`, og «+N» for resten; `kompakt` bare
 * «+N». Til pynt: navnene står i forklaringen til det de henger ved. Med Fremhev på (`fremhev`) står «+N» i tonen til
 * en fremhevet status blant dem det samler, og dempet når ingen av dem er fremhevet.
 */
export function Tilleggsikoner({ ikoner, kompakt, fremhev }: { ikoner: readonly Tilleggsikon[]; kompakt?: boolean | undefined; fremhev?: boolean }) {
  if (!ikoner.length) return null
  const viste = kompakt ? [] : ikoner.slice(0, MAKS_TILLEGGSIKONER)
  const skjulte = ikoner.slice(viste.length)
  const treff = fremhev ? skjulte.find((a) => !a.dempet) : undefined
  return (
    <span className="kalendermerke__tillegg" aria-hidden="true">
      {viste.map((a) => (
        // Et trykk eller dobbeltklikk på ikonet gjelder den statusen (`data-oppforing`, #1028).
        <span key={a.id} className={['kalendermerke__tilleggsikon', toneKlasse(a.def), a.dempet ? 'kalendermerke--dempet' : ''].filter(Boolean).join(' ')} data-oppforing={a.oppforing ? a.id : undefined}>
          <StatusIkon def={a.def} />
        </span>
      ))}
      {skjulte.length ? <span className={flereKlasse(treff && toneKlasse(treff.def), fremhev)}>+{skjulte.length}</span> : null}
    </span>
  )
}

/** En tildeling kladden fjerner: gjennomstreket, i statusens tone. */
export function Fjernes({ def, kompakt }: { def: StatusDefinition; kompakt?: boolean }) {
  return (
    <span className={['kalendermerke', 'kalendermerke--fjernes', toneKlasse(def), kompakt ? 'kalendermerke--kompakt' : ''].filter(Boolean).join(' ')} aria-hidden="true">
      <StatusIkon def={def} />
      {kompakt ? null : <s className="kalendermerke__navn">{def.name}</s>}
    </span>
  )
}

/**
 * Innholdet i én celle. Cellens navn (`cellemal`) sier det samme for
 * skjermlesere, så innholdet er bare det som synes. `tekst`: dagsvisningen,
 * der også Til stede, helg og helligdag står som tekst.
 */
export function Celleinnhold(p: { info: Celleinfo; kompakt?: boolean; ctx: Cellehandlinger; tekst?: boolean; pille?: Pilleplass }) {
  const { info, kompakt } = p
  if (!info.avslag) return <Cellegrunn {...p} />
  // Avslaget er en beskjed, ikke en status: alene på en ellers tom dag, ellers som utropstegnet ved siden av (#1044).
  if (info.type === 'tilstede') return <Avslagsmerke kompakt={kompakt} />
  return (
    <>
      <Cellegrunn {...p} />
      <Avslagsmerke kompakt />
    </>
  )
}

/** Det cellen viser uten den innloggedes eget avslag. */
function Cellegrunn({ info, kompakt, ctx, tekst, pille }: { info: Celleinfo; kompakt?: boolean; ctx: Cellehandlinger; tekst?: boolean; pille?: Pilleplass }) {
  if (info.type === 'status') {
    if (tekst) return <Statusmerke info={info} ctx={ctx} />
    if (!pille && !kompakt) return <Statusmerkene info={info} ctx={ctx} />
    return (
      <>
        {pille ? <Pilledel info={info} plass={pille} ctx={ctx} /> : <Statusmerke info={info} kompakt ctx={ctx} />}
        <Andrestatuser info={info} ctx={ctx} kompakt={kompakt} />
      </>
    )
  }
  if (info.type === 'fjernes') return <Fjernes def={info.def} kompakt={kompakt} />
  if (info.type === 'utenfor')
    return (
      <span className="celle__utenfor" aria-hidden="true">
        {kompakt ? null : info.tekst}
      </span>
    )
  if (info.type === 'fri')
    return tekst ? (
      <span className="dempet" aria-hidden="true">
        {info.tekst}
      </span>
    ) : null
  if (!info.flyttTom)
    return tekst ? (
      <span className="dempet" aria-hidden="true">
        {info.tekst}
      </span>
    ) : null
  return (
    <span
      className={`tilstede${kompakt ? ' tilstede--kompakt' : ''}${ctx.fremhevet() ? '' : ' kalendermerke--dempet'}`}
      data-flytt-tom={info.flyttTom}
      aria-hidden="true"
    >
      {kompakt ? null : info.tekst}
    </span>
  )
}

/**
 * Forklaringen ved pekeren og fokus på en celle (#1051): bare det cellen ikke viser. `tekst` er forklaringen når så
 * mye som mulig kan være skjult, og `vist` (når den er en annen) den når pillens tittel synes (`data-tittel-vist`,
 * satt av `malPiller`). Elementet eier `tekst` gjennom React; målingene snevrer den inn, aldri omvendt
 * (`forklaringstekst` i `deler.tsx`, `forklar` for statusene i uka).
 */
export interface Forklaring {
  tekst?: string | undefined
  vist?: string | undefined
}

/**
 * Forklaringen for en celle (`Forklaring`). Navnet og datoen står i rutenettet, og ikonet viser statusen. I en pille
 * og i tidslinjen (`kompakt`) står dagens klokkeslett og merknaden der, men merknaden ikke når den er pillens tittel
 * og tittelen synes; for de andre statusene står det som ikke synes: navnet når de er samlet i «+N». Statusene i en
 * vanlig celle i uka får det som står når bare ikonene synes; den målte forklaringen settes når det er målt hva som
 * får plass (`tilpassStatusmerker`).
 */
export function cellehint(info: Celleinfo, vis: { kompakt?: boolean; pille?: Pilleplass | undefined }, ctx: Pick<Cellehandlinger, 'fremhevet'>): Forklaring {
  if (info.type === 'status') {
    const andre = fremhevetForst(info.andre ?? [], ctx)
    // I uka står alle statusene som merker (`Statusmerkene`), over en pille de første ikonene i samme rekkefølge som i
    // `Andrestatuser`, og i tidslinjen bare «+N».
    const merker = vis.kompakt ? [] : vis.pille ? tilleggsikoner(andre, ctx).slice(0, MAKS_TILLEGGSIKONER).map((a) => a.id) : andre.map((a) => a.entry.id)
    const viste = new Set(merker)
    const ingen: Synlig = { ikon: true, tittel: false, tid: false }
    const med = (tittel: boolean) =>
      skjultForklaring([
        { ...opplysning(info), synlig: { ...ingen, tittel } },
        ...andre.map((a) => ({ ...opplysning(a), synlig: { ...ingen, ikon: viste.has(a.entry.id) } })),
      ])
    const tekst = med(false)
    const vist = vis.pille?.tittel === statustittel(info.def, info.entry) ? (med(true) ?? '') : tekst
    return { tekst, vist: vist === tekst ? undefined : vist }
  }
  if (info.type === 'fjernes' || (info.type === 'utenfor' && vis.kompakt)) return { tekst: info.tekst }
  return {}
}

// --- Statusene i uka (#1051) -----------------------------------------------------------------------

/** Den minste bredden en kortet ned tittel må ha for å stå (ellers står bare ikonet). */
const MINSTE_TITTEL = 40

/**
 * Trinnene en celle i uka går gjennom til statusene får plass (`data-trang`): 0 alt, 1 uten klokkeslett, 2 uten
 * klokkeikonet, 3 bare ikonene. Over det skjules de siste merkene ett for ett og telles i «+N».
 */
const TRINN = 3

/** Det som sist ble målt per celle: bredden og innholdet. En celle som er uendret, måles ikke på nytt. */
const malt = new WeakMap<HTMLElement, string>()

/**
 * Tilpasser statusene i hver celle i uka (`Statusmerkene`) til plassen og setter forklaringen på cellen etter det
 * som ble skjult. En celle med samme bredde og innhold som sist måles ikke på nytt, unntatt med `alleNaa` (når
 * skriften er lastet og tegnene får en annen bredde). Høyden spiller ingen rolle: merkene står i høyst to rader med
 * fast høyde. Alle cellene måles samtidig: i hver omgang kommer alle lesingene før skrivingene, og bare de som
 * ennå ikke får plass, går videre, så siden beregnes høyst noen få ganger uansett hvor mange celler uka har.
 */
export function tilpassStatusmerker(rot: ParentNode, alleNaa?: boolean) {
  const alle = [...rot.querySelectorAll<HTMLElement>('.kalendermerkene')]
  const sign = alle.map((el) => `${el.clientWidth}|${el.hasAttribute('data-fremhev')}|${el.dataset.forklaring ?? ''}`)
  let igjen = alle.filter((el, i) => alleNaa || malt.get(el) !== sign[i] || el.dataset.trang === undefined)
  alle.forEach((el, i) => malt.set(el, sign[i]!))
  for (let niva = 0; igjen.length; niva++) {
    for (const el of igjen) settNiva(el, niva)
    const maal = igjen.map((el) => ({ el, ...passer(el, niva) }))
    for (const m of maal) if (m.passer || niva >= TRINN + merkene(m.el).length - 1) forklar(m.el, m.avkortet)
    igjen = maal.filter((m) => !m.passer && niva < TRINN + merkene(m.el).length - 1).map((m) => m.el)
  }
}

const merkene = (el: HTMLElement) => [...el.children].filter((x): x is HTMLElement => x.classList.contains('kalendermerke'))

/** Trinnet (`data-trang`), og over `TRINN` de siste merkene skjult og talt i «+N». */
function settNiva(el: HTMLElement, niva: number) {
  const m = merkene(el)
  const skjulte = Math.max(0, niva - TRINN)
  el.dataset.trang = String(Math.min(niva, TRINN))
  m.forEach((x, i) => x.toggleAttribute('data-skjult', i >= m.length - skjulte))
  const flere = el.querySelector<HTMLElement>(':scope > .kalendermerke__flere')
  if (!flere) return
  flere.textContent = skjulte ? `+${skjulte}` : ''
  const fremhev = el.hasAttribute('data-fremhev')
  const treff = fremhev ? m.slice(m.length - skjulte).find((x) => !x.classList.contains('kalendermerke--dempet')) : undefined
  const klasse = flereKlasse(treff && [...treff.classList].filter((c) => c.startsWith('tone-')).join(' '), fremhev && skjulte > 0)
  if (flere.className !== klasse) flere.className = klasse
}

/** Om statusene får plass på trinnet: ingenting utenfor de to radene, og titlene hele (på trinn 2 bare lesbare). */
function passer(el: HTMLElement, niva: number): { passer: boolean; avkortet: boolean[] } {
  const navn = merkene(el).map((m) => m.querySelector<HTMLElement>('.kalendermerke__navn'))
  const avkortet = navn.map((n) => !n || n.offsetParent === null || n.scrollWidth > n.clientWidth + 1)
  const utenfor = el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1
  const titler = niva >= TRINN || navn.every((n, i) => !avkortet[i] || (niva === 2 && !!n && n.clientWidth >= MINSTE_TITTEL))
  return { passer: !utenfor && titler, avkortet }
}

/**
 * Forklaringen på cellen: det som er skjult (`skjultForklaring`), eller ingen. React setter den for når bare ikonene
 * synes (`cellehint`), og målingen snevrer den inn; blir cellen tom, tar React den bort.
 */
function forklar(el: HTMLElement, avkortet: boolean[]) {
  const celle = el.closest<HTMLElement>('[data-mal-person]')
  if (!celle) return
  let liste: Statusopplysning[] = []
  try {
    liste = JSON.parse(el.dataset.forklaring ?? '[]') as Statusopplysning[]
  } catch {
    liste = []
  }
  const trinn = Number(el.dataset.trang) || 0
  const m = merkene(el)
  const tekst = skjultForklaring(
    liste.map((o, i) => {
      const ikon = !m[i]?.hasAttribute('data-skjult')
      return { ...o, synlig: { ikon, tittel: ikon && trinn < TRINN && !avkortet[i], tid: ikon && trinn < 1 } }
    }),
  )
  if (tekst) {
    if (celle.dataset.hint !== tekst) celle.dataset.hint = tekst
  } else if (celle.hasAttribute('data-hint')) celle.removeAttribute('data-hint')
}

/** Tilpasser statusene i uka (`tilpassStatusmerker`) etter hver tegning, når rammen endrer størrelse og når skriften er lastet. */
export function useTilpassedeStatusmerker(ramme: React.RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    if (ramme.current) tilpassStatusmerker(ramme.current)
  })
  useLayoutEffect(() => {
    const r = ramme.current
    if (!r) return
    let bilde = 0
    const planlegg = () => {
      if (!bilde)
        bilde = requestAnimationFrame(() => {
          bilde = 0
          tilpassStatusmerker(r)
        })
    }
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(planlegg)
    ro?.observe(r)
    let borte = false
    void document.fonts?.ready.then(() => {
      if (!borte) tilpassStatusmerker(r, true)
    })
    return () => {
      borte = true
      ro?.disconnect()
      if (bilde) cancelAnimationFrame(bilde)
    }
  }, [ramme])
}

/**
 * Pillene i en rulleramme (#843): hver pille måles mot cellene den spenner
 * over (`--spenn`), og innholdet legges i den delen av pillen som synes,
 * mellom navnekolonnen og rammens høyre kant (`--fra`, `--synlig`). Slutten
 * står bare når den ikke synes (`data-utenfor`). Måles etter hver tegning og
 * når rammen ruller eller endrer størrelse.
 */
export function usePilleslutter(ramme: React.RefObject<HTMLElement | null>) {
  // Lytterne registreres for rammen som står (på nytt bare når den byttes); rulling samles til én måling per bilde.
  const lytter = useRef<{ el: HTMLElement; mal: () => void; stopp: () => void } | null>(null)
  useLayoutEffect(() => {
    const r = ramme.current
    if (lytter.current?.el !== r) {
      lytter.current?.stopp()
      lytter.current = r ? lyttPaa(r) : null
    }
    lytter.current?.mal()
  })
  useLayoutEffect(
    () => () => {
      lytter.current?.stopp()
      lytter.current = null
    },
    [],
  )
}

/**
 * Måler pillene i rammen (`usePilleslutter`): først bredden av alle, så den
 * synlige delen av hver, og til slutt om tittelen fikk plass på den synlige
 * linjen (`data-tittel-vist` på cellene pillen spenner over, så forklaringen
 * tar med merknaden når den ikke synes, `Forklaring`). I hver omgang kommer
 * alle lesingene før skrivingene, og en verdi som er den samme, skrives ikke,
 * så siden beregnes høyst tre ganger uansett hvor mange piller året har.
 */
export function malPiller(r: HTMLElement) {
  const piller = [...r.querySelectorAll<HTMLElement>('.statuspille')]
  const spenn = piller.map((el) => {
    const forste = el.parentElement
    const td = forste?.closest('td')
    const lengde = Number(el.style.getPropertyValue('--lengde')) || 1
    const rad = td?.parentElement ? [...td.parentElement.children] : []
    const fra = td ? rad.indexOf(td) : -1
    const celler = fra < 0 ? [] : rad.slice(fra, fra + lengde).flatMap((x) => [...x.querySelectorAll<HTMLElement>(':scope > [data-mal-person]')])
    const siste = rad[fra + lengde - 1]?.querySelector('.celle')
    return { celler, bredde: forste && siste ? siste.getBoundingClientRect().right - forste.getBoundingClientRect().left : 0 }
  })
  piller.forEach((el, i) => spenn[i]!.bredde > 0 && settStil(el, '--spenn', `${spenn[i]!.bredde}px`))
  const rect = r.getBoundingClientRect()
  const venstre = rect.left + (Number(r.dataset.rull) || 0)
  const hoyre = Math.min(rect.right, typeof window === 'undefined' ? rect.right : window.innerWidth || rect.right)
  const maal = piller.map((el) => el.getBoundingClientRect())
  piller.forEach((el, i) => {
    const p = maal[i]!
    const utenfor = el.dataset.videre !== undefined || (p.width > 0 && p.right > hoyre + 1)
    if (utenfor !== (el.dataset.utenfor !== undefined)) el.toggleAttribute('data-utenfor', utenfor)
    if (!p.width) return
    // Aldri forbi pillens slutt: en pille som er rullet helt forbi navnekolonnen, har ingen synlig del (#943), og
    // verdien står da stille, så rullingen ikke skriver til alle pillene den har passert.
    settStil(el, '--fra', `${Math.min(p.width, Math.max(0, venstre - p.left))}px`)
    settStil(el, '--synlig', `${Math.max(0, Math.min(p.right, hoyre) - Math.max(p.left, venstre))}px`)
  })
  // Tittelen synes når den står på den første linjen av innholdet; ellers er den brutt ned og skjult (`visninger.css`).
  const vist = piller.map((el) => (el.querySelector<HTMLElement>('.statuspille__navn')?.offsetTop ?? 1) < 1)
  piller.forEach((_, i) => {
    for (const c of spenn[i]!.celler) if (vist[i] !== c.hasAttribute('data-tittel-vist')) c.toggleAttribute('data-tittel-vist', vist[i])
  })
}

/** Skriver en egenskap bare når verdien er en annen (en lik verdi skal ikke gi ny beregning av siden). */
function settStil(el: HTMLElement, navn: string, verdi: string) {
  if (el.style.getPropertyValue(navn) !== verdi) el.style.setProperty(navn, verdi)
}

function lyttPaa(r: HTMLElement) {
  let bilde = 0
  const mal = () => {
    if (bilde) cancelAnimationFrame(bilde)
    bilde = 0
    malPiller(r)
  }
  const planlegg = () => {
    if (!bilde) bilde = requestAnimationFrame(mal)
  }
  r.addEventListener('scroll', planlegg, { passive: true })
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(planlegg)
  ro?.observe(r)
  return {
    el: r,
    mal,
    stopp: () => {
      r.removeEventListener('scroll', planlegg)
      ro?.disconnect()
      if (bilde) cancelAnimationFrame(bilde)
    },
  }
}

// --- Rammen ------------------------------------------------------------------------------------

/**
 * Rammen som ruller vannrett, og hjørnet over den faste navnekolonnen. Bredden
 * på navnekolonnen står i `data-rull` (I dag ruller datoen til høyre for den)
 * og i `--navnebredde` (der den faste månedsoverskriften i tidslinjen stanser).
 */
export function useNavnekolonne() {
  const ramme = useRef<HTMLDivElement>(null)
  const hjorne = useRef<HTMLTableCellElement>(null)
  useLayoutEffect(() => {
    const w = hjorne.current?.offsetWidth ?? 0
    if (!ramme.current) return
    ramme.current.style.setProperty('--navnebredde', `${w}px`)
    ramme.current.dataset.rull = String(w)
  })
  return { ramme, hjorne }
}

// --- Piltastene ----------------------------------------------------------------------------------

/** Hvor mange rader PageUp og PageDown hopper. */
const SIDE = 5

/**
 * Piltaster, PageUp/PageDown, Home/End (Ctrl: første og siste celle) mellom
 * cellene i et rutenett (`data-rad`, `data-kol`). Hull i rutenettet (skjulte
 * dager, tomme plasser) hoppes over. Enter og mellomrom er knappens egne og
 * åpner boblen (A-KAL-09); i tidslinjen er mellomrom håndverktøyet, og bare
 * Enter åpner (`panorering.ts`, #899).
 */
export function piltaster(e: React.KeyboardEvent<HTMLElement>) {
  if (e.altKey || e.metaKey || e.shiftKey) return
  const fra = (e.target as HTMLElement).closest?.<HTMLElement>('[data-rad][data-kol]')
  if (!fra || !e.currentTarget.contains(fra)) return
  const celler = new Map<string, HTMLElement>()
  let maksRad = 0
  let maksKol = 0
  for (const el of e.currentTarget.querySelectorAll<HTMLElement>('[data-rad][data-kol]')) {
    const r = Number(el.dataset.rad)
    const k = Number(el.dataset.kol)
    celler.set(`${r}|${k}`, el)
    maksRad = Math.max(maksRad, r)
    maksKol = Math.max(maksKol, k)
  }
  const r = Number(fra.dataset.rad)
  const k = Number(fra.dataset.kol)
  const finn = (r0: number, k0: number, dr: number, dk: number) => {
    for (let rr = r0, kk = k0; rr >= 0 && rr <= maksRad && kk >= 0 && kk <= maksKol; rr += dr, kk += dk) {
      const el = celler.get(`${rr}|${kk}`)
      if (el) return el
      if (!dr && !dk) return undefined
    }
    return undefined
  }
  const klem = (n: number, maks: number) => Math.min(Math.max(n, 0), maks)
  const mal = {
    ArrowUp: () => finn(r - 1, k, -1, 0),
    ArrowDown: () => finn(r + 1, k, 1, 0),
    ArrowLeft: () => finn(r, k - 1, 0, -1),
    ArrowRight: () => finn(r, k + 1, 0, 1),
    PageUp: () => finn(klem(r - SIDE, maksRad), k, 1, 0),
    PageDown: () => finn(klem(r + SIDE, maksRad), k, -1, 0),
    Home: () => (e.ctrlKey ? finn(0, 0, 0, 1) : finn(r, 0, 0, 1)),
    End: () => (e.ctrlKey ? finn(maksRad, maksKol, 0, -1) : finn(r, maksKol, 0, -1)),
  }[e.key]
  if (!mal || (e.ctrlKey && e.key !== 'Home' && e.key !== 'End')) return
  e.preventDefault()
  const neste = mal()
  if (!neste) return
  neste.focus({ preventScroll: true })
  neste.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}

// --- Datoene og dekningen -----------------------------------------------------------------------

/** Skjermleserteksten for en dato: full dato med år og udekket behov. Ikke «i dag»: det sier `aria-current` (A-DAG-02). */
export const datoEtikett = (x: IsoDate, dk: Dekning): string => [dato.langAar(x), udekketTekst(dk)].filter(Boolean).join(', ')

/** Behovene dagen der dekningen vises (`dekningFor`): ett ikon per vakttype, de udekkede stiplet i rødt og med tekst (A-DAG-01). */
export function Dekningsprikker({ d }: { d: Dekning }) {
  if (!d.slots.length) return null
  return (
    <span className="dekning">
      {d.slots.map((s) => (
        <span
          key={s.status.id}
          className={`dekning__prikk ${toneKlasse(s.status)}`}
          data-mangler={s.missing ? '' : undefined}
          data-hint={`${s.status.name}: ${!s.missing ? 'dekket' : s.missing > 1 ? `${s.missing} udekket` : 'udekket'}`}
        >
          <StatusIkon def={s.status} />
        </span>
      ))}
    </span>
  )
}

/** «Sårbar» eller «Svært sårbar» bemanning (#1047), til datooverskriftene; tallene står i hintet. */
export function Bemanningsmerke({ d }: { d: Dekning }) {
  if (!d.bemanning) return null
  return (
    <span className="kolhode__bemanning" data-niva={d.bemanning.niva} data-hint={d.bemanning.tekst} aria-hidden="true">
      <KIkon navn="advarsel" /> {d.bemanning.niva === 'kritisk' ? 'Svært sårbar' : 'Sårbar'}
    </span>
  )
}

/** «Udekket» med ikon, til datooverskriftene. */
export function Udekket({ d }: { d: Dekning }) {
  if (!d.udekket.length) return null
  return (
    <span className="kolhode__udekket">
      <KIkon navn="udekket" /> Udekket
    </span>
  )
}
