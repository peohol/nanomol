/**
 * Ikonene i personalkalenderen, tegnet i samme stil som OUSFARs register
 * (`src/components/ikon/register.ts`, 24-rutenett, roller og semantiske
 * farger), overført fra prototypen (`design/shared/ikoner.ts`). De ligger her
 * og ikke i registeret, så tegningene bare kommer med personalkoden.
 *
 * Statusikonene bruker fargen `system`, som settes av elementet rundt
 * (`--system-farge`, statusens tone), så samme tegning får tonen i lyst og
 * mørkt tema. De animeres ikke (personal-design.md §3). Hvilket ikon en status
 * har, er data i oppsettet (`StatusDefinition.icon`); `STATUSTEGNING` gir
 * tegningen for hver nøkkel.
 */
import type { Ikonanimasjon as Anim, Ikondefinisjon, Ikondel, Ikonfarge, Rolle } from '../../components/ikon/register'

type Farge = Ikonfarge | null

const P = (d: string, role: Rolle, col?: Farge, anim?: Anim): Ikondel => ({
  t: 'path',
  a: { d },
  role,
  col,
  anim,
})
const C = (cx: number, cy: number, r: number, role: Rolle, col?: Farge, anim?: Anim): Ikondel => ({ t: 'circle', a: { cx, cy, r }, role, col, anim })
const R = (x: number, y: number, width: number, height: number, rx: number, role: Rolle, col?: Farge, anim?: Anim): Ikondel => ({
  t: 'rect',
  a: { x, y, width, height, rx },
  role,
  col,
  anim,
})
const G = (kids: Ikondel[], anim?: Anim): Ikondel => ({ t: 'g', kids, anim })
const I = (parts: Ikondel[], ga?: Anim): Ikondefinisjon => ({
  vb: 24,
  parts,
  ...(ga ? { ga } : {}),
})

const skjold = 'M12 3l7.5 3v5.5c0 4.4-3.1 7.8-7.5 9.5-4.4-1.7-7.5-5.1-7.5-9.5V6z'

export const KALENDERIKONER = {
  // --- Statusene (uten animasjon) ---------------------------------------
  vakt: I([P(skjold, 'f1', 'system')]),
  vakt1: I([P(skjold, 'f1', 'system'), P('M10.6 9.6 12.6 8v7.8', 'l', 'i-ink')]),
  vakt2: I([P(skjold, 'f1', 'system'), P('M9.9 10a2.2 2.2 0 1 1 3.7 1.6L9.9 15.6h4.4', 'l', 'i-ink')]),
  referent: I([
    R(4.5, 3.5, 11, 15, 2, 'f1', 'system'),
    P('M7.5 8h5M7.5 11h3.5', 'l', 'i-ink'),
    G([P('M19.8 9.2 13 16l-1 3.2 3.2-1 6.8-6.8z', 'f2', 'system'), P('M19.8 9.2l2.2 2.2', 'l', 'i-ink')]),
  ]),
  opplaering: I([
    P('M12 3.5a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2v.5h5v-.5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3.5z', 'f1', 'system'),
    P('M9.8 19.5h4.4M10.5 21.5h3', 'l', 'i-ink'),
    C(12, 9.5, 1.6, 'f2', 'system'),
  ]),
  borte: I([C(12, 12, 8.5, 'f1', 'system'), P('M9 9l6 6M15 9l-6 6', 'l', 'i-ink')]),
  ferie: I([
    P('M3 13.5l3-1 4 2 5-9.5c.6-1.1 1.9-1.5 3-.9s1.5 1.9.9 3l-5 9.5 1.6 4.2-2 1-3-3.5-3.6 1.2', 'f1', 'system'),
    P('M3 13.5l3-1 4 2', 'l', 'i-ink'),
    C(17.8, 5.6, 0.9, 'h', null),
  ]),
  hjemmekontor: I([
    P('M5 10.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-8.5L12 4.5z', 'f1', 'system'),
    G([R(9.5, 12.5, 5, 4, 0.8, 'f2', 'system'), P('M12 16.5v2', 'l', 'i-ink')]),
    P('M3 12l9-8 9 8', 'l'),
  ]),
  forskning: I([
    P('M9.5 3.5h4l-.5 3 2.5 6.5-3 1.2-2.6-6.6z', 'f1', 'system'),
    C(15, 16.5, 3, 'f2', 'system'),
    P('M5 20.5h14M8 20.5c0-2.5 1.4-4.5 3.6-5.4', 'l', 'i-ink'),
  ]),
  undervisning: I([
    P('M2.5 9.5 12 5l9.5 4.5L12 14z', 'f1', 'system'),
    P('M6.5 11.5v4c0 1.5 2.5 3 5.5 3s5.5-1.5 5.5-3v-4', 'f2', 'system'),
    P('M21.5 9.5v5', 'l', 'i-ink'),
  ]),
  // Møte (#878): kaffekoppen fra registeret (`kaffe`), i statusens tone og uten animasjon.
  mote: I([
    P('M4.5 10h12v4.5a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5z', 'f1', 'system'),
    P('M16.5 11.5h1.3a2.6 2.6 0 0 1 0 5.2h-1.9', 'l', 'i-ink'),
    P('M4.5 10h12', 'l', 'i-ink'),
    P('M3 21.2h15', 'l', 'i-ink'),
    P('M8.3 7.6c-1-1-1-2 0-3s1-2 0-3M12.7 7.6c-1-1-1-2 0-3s1-2 0-3', 'l', 'i-line'),
  ]),
  avspasering: I([C(12, 12, 8.5, 'f1', 'system'), P('M12 7.5V12l3 2', 'l', 'i-ink'), P('M5.5 4.5 3.5 7.5h3.5', 'l', 'i-ink')]),
  fri: I([
    C(12, 12, 4.4, 'f2', 'system'),
    P('M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7', 'l', 'i-ink'),
  ]),
  onske: I([
    P('M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v9a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 4v-4A2.5 2.5 0 0 1 4 14.5z', 'f1', 'system'),
    P('M10 8.3a2 2 0 1 1 2.8 1.9c-.5.2-.8.7-.8 1.3v.5', 'l', 'i-ink'),
    C(12, 14.2, 0.9, 'h', null),
  ]),

  // --- Kalenderen ---------------------------------------------------------
  pil: I([P('M4.5 12h15', 'l', 'i-ink'), G([P('M13.5 6l6 6-6 6', 'l', 'accent')], 'bumpR')]),
  idag: I([R(3.5, 5, 17, 15.5, 2.5, 'f1', 'glass'), P('M3.5 9.5h17M8 3v4M16 3v4', 'l', 'i-ink'), C(12, 15, 2.2, 'h', null, 'pop')]),
  flytt: I([P('M12 3v18M3 12h18', 'l', 'i-ink'), G([P('M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3', 'l', 'accent')], 'pop')]),
  merknad: I([
    P('M5 4.5h10l4 4v11a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 19.5V6A1.5 1.5 0 0 1 5 4.5z', 'f1', 'glass'),
    P('M15 4.5v4h4', 'l', 'i-ink'),
    P('M7.5 12h8M7.5 15.5h5', 'l', 'i-ink', 'draw'),
  ]),
  fritak: I([P(skjold, 'f1', 'accent2'), P('M8.5 15.5l7-7', 'l', 'i-ink', 'pop')]),
  angre: I([P('M9 5 4.5 9.5 9 14', 'l', 'i-ink', 'bumpL'), P('M4.5 9.5H14a5.5 5.5 0 0 1 0 11h-3', 'l', 'accent')]),
  gjenta: I([
    P('M18.5 9A7.5 7.5 0 0 0 5 9.5', 'l', 'i-ink'),
    P('M5.5 15a7.5 7.5 0 0 0 13.5-.5', 'l', 'accent'),
    G([P('M18.5 4.5V9H14', 'l', 'i-ink'), P('M5.5 19.5V15H10', 'l', 'accent')], 'pop'),
  ]),
  gjorom: I([P('M15 5l4.5 4.5L15 14', 'l', 'i-ink', 'bumpR'), P('M19.5 9.5H10a5.5 5.5 0 0 0 0 11h3', 'l', 'accent')]),
  filter: I([P('M3.5 5h17l-6.5 8v6l-4 2v-8z', 'f1', 'accent'), P('M3.5 5h17', 'l', 'i-ink')]),
  utvalg: I([
    R(3.5, 3.5, 7, 7, 1.5, 'f1', 'accent'),
    R(13.5, 3.5, 7, 7, 1.5, 'f2', 'accent', 'pop'),
    R(3.5, 13.5, 7, 7, 1.5, 'f2', 'accent', 'pop'),
    R(13.5, 13.5, 7, 7, 1.5, 'f1', 'accent'),
  ]),
  udekket: I([P('M12 3.5 21 19H3z', 'f1', 'danger'), P('M12 9.5v4', 'l', 'i-ink'), C(12, 16.4, 0.9, 'h', null, 'pop')]),
  sjekk: I([C(12, 12, 9, 'f1', 'accent'), P('M8 12.4l2.7 2.7L16.2 9.5', 'l', 'i-ink')]),
  /** Grupper etter: to grupper med en overskrift og linjer under. */
  inndeling: I([
    R(3.5, 3.5, 17, 7.5, 2, 'f1', 'accent'),
    R(3.5, 13, 17, 7.5, 2, 'f2', 'accent'),
    P('M7 7.25h7M7 16.75h10', 'l', 'i-ink'),
  ]),
  // --- Fanene i kalenderen (#652); Medarbeidere og Aktiviteter bruker registerets `grupper` og `aktiviteter`. ---
  /** Kalender: et kalenderblad med dagene som et rutenett. */
  kalender: I([
    R(3.5, 5, 17, 15.5, 2.5, 'f1', 'glass'),
    P('M3.5 9.5h17M8 3v4M16 3v4', 'l', 'i-ink'),
    G(
      [0, 1, 2].flatMap((k) => [0, 1].map((r) => R(6.75 + k * 4, 11.75 + r * 4, 2.5, 2.5, 0.6, k === 1 && r === 0 ? 'f1' : 'f2', 'danger'))),
      'pop',
    ),
  ]),
  /** Mine vakter: en person med vaktskjoldet. */
  minevakter: I([
    C(9.5, 8, 3.5, 'f2', 'info'),
    P('M3 20a6.5 6.5 0 0 1 13 0z', 'f2', 'info'),
    G([P('M17.5 10.5l4 1.6v3c0 2.3-1.7 4.2-4 5.1-2.3-.9-4-2.8-4-5.1v-3z', 'f1', 'info'), P('M16 15.4l1.2 1.2 2.4-2.4', 'l', 'i-ink')], 'pop'),
  ]),
  /** Vaktfordeling: en vaktplan med navn til venstre og vakter i rutene. */
  vaktfordeling: I([
    R(3.5, 4, 17, 16, 2.5, 'f1', 'glass'),
    P('M3.5 9h17M9 4v16', 'l', 'i-ink'),
    R(11.25, 11, 3, 3, 0.7, 'f1', 'accent'),
    G([R(15.5, 15.25, 3, 3, 0.7, 'f1', 'accent')], 'pop'),
  ]),
  /** Regler: et oppsett med to skyveknapper, for bemanningsbehovet og fordelingen. */
  regler: I([
    R(3.5, 4, 17, 16, 2.5, 'f1', 'glass'),
    P('M7 9.5h10M7 14.5h10', 'l', 'i-ink'),
    G([C(10, 9.5, 1.9, 'f1', 'rosa'), C(14.5, 14.5, 1.9, 'f1', 'rosa')], 'pop'),
  ]),
  /** Klokkeslettet foran en aktivitet (#793): en urskive med viserne. */
  klokke: I([C(12, 12, 8.5, 'f1', 'glass'), P('M12 7.5V12l3 2', 'l', 'i-ink')]),
  /** Sorter etter (⇅): en pil opp og en pil ned. */
  sorter: I([P('M8.5 19.5V4.5M4.5 8.5l4-4 4 4', 'l', 'i-ink'), G([P('M15.5 4.5v15M11.5 15.5l4 4 4-4', 'l', 'accent')], 'bumpR')]),
  // --- Fullsidevisningen (#902) ---
  /** Fullsidevisning: skjermen med piler ut mot hjørnene. */
  fullside: I([R(3.5, 3.5, 17, 17, 2.5, 'f1', 'glass'), G([P('M10 10 6 6M6 10V6h4M14 14l4 4M18 14v4h-4', 'l', 'i-ink')], 'pop')]),
  /** Avslutt fullsidevisning: pilene inn fra hjørnene igjen. */
  avsluttFullside: I([R(3.5, 3.5, 17, 17, 2.5, 'f1', 'glass'), G([P('M6 6l4 4M10 6v4H6M18 18l-4-4M14 18v-4h4', 'l', 'i-ink')], 'pop')]),
  /** Radhøyden: to rader og en pil opp og ned ved siden av. */
  radhoyde: I([
    R(3.5, 4.5, 10, 6, 1.5, 'f1', 'accent'),
    R(3.5, 13.5, 10, 6, 1.5, 'f2', 'accent'),
    G([P('M18 4.5v15M15.5 7l2.5-2.5L20.5 7M15.5 17l2.5 2.5 2.5-2.5', 'l', 'i-ink')], 'pop'),
  ]),
} satisfies Record<string, Ikondefinisjon>

export type Kalenderikon = keyof typeof KALENDERIKONER

/** Tegningen for hver ikonnøkkel i statuskatalogen. En ukjent nøkkel får det nøytrale ikonet. */
export const STATUSTEGNING: Readonly<Record<string, Kalenderikon>> = {
  shield: 'vakt',
  'shield-1': 'vakt1',
  'shield-2': 'vakt2',
  pencil: 'referent',
  bulb: 'opplaering',
  cross: 'borte',
  sun: 'fri',
  plane: 'ferie',
  house: 'hjemmekontor',
  microscope: 'forskning',
  cap: 'undervisning',
  clock: 'avspasering',
  question: 'onske',
  kaffe: 'mote',
}
