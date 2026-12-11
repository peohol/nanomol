/**
 * Pekerlogikken ved dra og slipp (personal-design.md §4, A-FLY-08, A-FLY-09),
 * som rene funksjoner, så de kan prøves uten nettleser: geometrien for den
 * retningsstyrte, roterende presisjonsmarkøren fra vaktplan#5 (portert fra
 * prototypens `src/ui/calendar/move/pointer.ts`), når et trykk blir et drag,
 * hvor spissen står over fingeren og hvor fort det rulles nær kanten.
 *
 * Markørens spiss er slippunktet: målet under spissen er det som markeres og
 * det som brukes, også under automatisk rulling. Kortet henger bak markøren,
 * motsatt av bevegelsesretningen, så målet under spissen alltid synes.
 */

export interface Punkt {
  x: number
  y: number
}

export interface Storrelse {
  w: number
  h: number
}

/** Et rektangel slik `getBoundingClientRect` gir det. */
export interface Rekt {
  left: number
  top: number
  right: number
  bottom: number
}

/** Markørens utgangsverdier. Justert i nettleseren; ikke absolutte krav (A-FLY-09). */
export const MARKOR = {
  /** Lengden fra spiss til bakkant, i px. */
  lengde: 22,
  /** Luft mellom markørens bakkant og kortets kant. */
  luft: 4,
  /** Bevegelser kortere enn dette endrer ikke retningen (mot skjelving). */
  minsteSteg: 4,
  /** Tidskonstant for rotasjonen (ms). Større er roligere. */
  dreiMs: 70,
  /** Tidskonstant for kortets følgebevegelse (ms). */
  folgMs: 45,
} as const

/** Terskler for trykk og drag. Designverdier som kan justeres etter praktisk prøving. */
export const TRYKK = {
  /** Så langt (px) må musen flyttes med knappen nede før det er et drag; kortere er et klikk. */
  draTerskel: 5,
  /** Så lenge (ms) må fingeren ligge stille før et drag begynner på berøring. */
  langtTrykk: 380,
  /** Beveger fingeren seg mer enn dette (px) før det lange trykket, er det vanlig rulling. */
  rulleToleranse: 10,
  /** På berøring står spissen så langt over fingeren (30–40 px, personal-design.md §4). */
  overFingeren: 36,
  /** Spissen holdes minst så langt (px) innenfor skjermkanten. */
  skjermkant: 8,
} as const

/** Automatisk rulling nær kanten av vinduet eller rullefeltet. */
export const KANTRULLING = {
  /** Bredden (px) av sonen langs kanten der det rulles. */
  sone: 48,
  /** Største steg (px) per runde, helt ute ved kanten. */
  maksSteg: 18,
  /** Tid (ms) mellom hver runde. */
  intervallMs: 30,
} as const

// --- Markøren -------------------------------------------------------------------------------

/** Korteste vinkelforskjell fra a til b, i radianer (−π, π]. */
export function vinkelforskjell(a: number, b: number): number {
  let d = (b - a) % (2 * Math.PI)
  if (d > Math.PI) d -= 2 * Math.PI
  if (d <= -Math.PI) d += 2 * Math.PI
  return d
}

/** Andel av avstanden som tas igjen etter `dt` ms med tidskonstant `tau`, uavhengig av bildefrekvensen. */
export function utjevning(dt: number, tau: number): number {
  return tau <= 0 ? 1 : 1 - Math.exp(-Math.max(0, dt) / tau)
}

/** Avstanden fra et rektangels sentrum til kanten langs retningen `vinkel`. */
export function kantavstand(str: Storrelse, vinkel: number): number {
  const ux = Math.abs(Math.cos(vinkel))
  const uy = Math.abs(Math.sin(vinkel))
  const iBredden = ux > 1e-6 ? str.w / 2 / ux : Infinity
  const iHoyden = uy > 1e-6 ? str.h / 2 / uy : Infinity
  return Math.min(iBredden, iHoyden)
}

/** Kortets sentrum: bak spissen, motsatt av retningen, med avstand etter kortets størrelse. */
export function kortsentrum(spiss: Punkt, vinkel: number, str: Storrelse): Punkt {
  const bak = MARKOR.lengde + MARKOR.luft + kantavstand(str, vinkel)
  return { x: spiss.x - Math.cos(vinkel) * bak, y: spiss.y - Math.sin(vinkel) * bak }
}

/** Ny retning etter en bevegelse, eller `null` når bevegelsen er for liten til å bety noe. */
export function retningFra(fra: Punkt, til: Punkt): number | null {
  const dx = til.x - fra.x
  const dy = til.y - fra.y
  return Math.hypot(dx, dy) < MARKOR.minsteSteg ? null : Math.atan2(dy, dx)
}

export function lerp(a: Punkt, b: Punkt, t: number): Punkt {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

/**
 * Hvor langt oppstarten har kommet (0–1): kortet blir liggende der det var,
 * og markøren kommer gradvis til syne etter hvert som pekeren går bort fra
 * kortets sentrum.
 */
export function oppstart(start: Punkt, spiss: Punkt, str: Storrelse): number {
  const rekkevidde = MARKOR.lengde + Math.hypot(str.w, str.h) / 2
  return Math.max(0, Math.min(1, Math.hypot(spiss.x - start.x, spiss.y - start.y) / rekkevidde))
}

// --- Trykket ----------------------------------------------------------------------------------

/**
 * Hva en bevegelse med knappen nede eller fingeren på betyr før draget har
 * begynt: `vent` (fortsatt et klikk eller et trykk), `dra` (musen er flyttet
 * forbi terskelen) eller `rull` (fingeren flyttet seg før det lange trykket:
 * vanlig rulling, som ikke skal ødelegges). På berøring begynner draget bare
 * etter det lange trykket (`TRYKK.langtTrykk`), aldri ved bevegelse.
 */
export function trykkbevegelse(start: Punkt, naa: Punkt, beroring: boolean): 'vent' | 'dra' | 'rull' {
  const avstand = Math.hypot(naa.x - start.x, naa.y - start.y)
  if (beroring) return avstand > TRYKK.rulleToleranse ? 'rull' : 'vent'
  return avstand >= TRYKK.draTerskel ? 'dra' : 'vent'
}

/**
 * Spissen for et pekerpunkt: pekeren selv med mus og penn; på berøring
 * `TRYKK.overFingeren` px over fingertuppen, så målet ikke skjules av
 * fingeren. Øverst ved skjermkanten står den under fingeren i stedet.
 */
export function spissFor(p: Punkt, beroring: boolean): Punkt {
  if (!beroring) return p
  const over = p.y - TRYKK.overFingeren
  return { x: p.x, y: over < TRYKK.skjermkant ? p.y + TRYKK.overFingeren : over }
}

// --- Automatisk rulling ------------------------------------------------------------------------

/** Steget (px) ved avstanden `d` fra kanten: 0 utenfor sonen, størst helt ute ved kanten. */
export function kantsteg(d: number): number {
  if (d >= KANTRULLING.sone) return 0
  return Math.ceil(((KANTRULLING.sone - Math.max(0, d)) / KANTRULLING.sone) * KANTRULLING.maksSteg)
}

/**
 * Hvor mye det skal rulles (dx, dy) når spissen er nær kanten av `rekt`.
 * `innrykk` er det som dekker kanten innenfra: en fast navnekolonne til
 * venstre i tidslinjen (`data-rull`) eller toppmenyen øverst i vinduet. Utenfor
 * rektangelet rulles det ikke.
 */
export function kantrulling(spiss: Punkt, rekt: Rekt, innrykk: { venstre?: number; topp?: number } = {}): { dx: number; dy: number } {
  const venstre = rekt.left + (innrykk.venstre ?? 0)
  const topp = rekt.top + (innrykk.topp ?? 0)
  if (spiss.x < rekt.left || spiss.x > rekt.right || spiss.y < rekt.top || spiss.y > rekt.bottom) return { dx: 0, dy: 0 }
  const dx = spiss.x - venstre < KANTRULLING.sone ? -kantsteg(spiss.x - venstre) : rekt.right - spiss.x < KANTRULLING.sone ? kantsteg(rekt.right - spiss.x) : 0
  const dy = spiss.y - topp < KANTRULLING.sone ? -kantsteg(spiss.y - topp) : rekt.bottom - spiss.y < KANTRULLING.sone ? kantsteg(rekt.bottom - spiss.y) : 0
  return { dx, dy }
}
