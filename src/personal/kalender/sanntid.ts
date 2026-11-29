/**
 * Sanntidens tilstand i kalenderen (A-KAL-01, §8.7): om dørklokken er
 * tilkoblet, og hva som må hentes på nytt etter siste tilkobling før det som
 * vises, kan regnes som ferskt. Én tilstandsmaskin, så kanalen, månedene og
 * grunnlaget (medarbeiderne, oppsettet og rollen) ikke friskmeldes hver for seg.
 *
 * - Mens kanalen er nede, kommer andres endringer ikke inn av seg selv.
 * - Når den er tilkoblet, må alt som er hentet (og det som hentes nå), og
 *   grunnlaget, hentes én gang til; bare en henting som begynte etter
 *   tilkoblingen (`nr`), tar noe ut av det som gjenstår.
 * - En måned tas ikke ut fordi den ikke ringer: bare når den er hentet.
 *
 * Beskjeden vises fra kanalen først går ned, til alt er hentet igjen etter en
 * ny tilkobling. Før første frakobling vises ingenting, også mens kanalen
 * kobles til første gang.
 */
export interface Sanntid<M extends string = string> {
  kanal: 'kobler' | 'oppe' | 'nede'
  /** Øker ved hver tilkobling. */
  nr: number
  /** Månedene som må hentes etter tilkoblingen. */
  maneder: ReadonlySet<M>
  /** Grunnlaget må hentes etter tilkoblingen. */
  grunnlag: boolean
  /** Kanalen har vært nede siden kalenderen sist var fersk: beskjeden vises. */
  varsel: boolean
}

export const SANNTID_START: Sanntid<never> = { kanal: 'kobler', nr: 0, maneder: new Set(), grunnlag: false, varsel: false }

const fersk = (s: Sanntid<string>) => s.kanal === 'oppe' && !s.maneder.size && !s.grunnlag

/** Beskjeden står bare til alt er hentet igjen. */
const ryddet = <M extends string>(s: Sanntid<M>): Sanntid<M> => (s.varsel && fersk(s) ? { ...s, varsel: false } : s)

export const frakoblet = <M extends string>(s: Sanntid<M>): Sanntid<M> => ({ ...s, kanal: 'nede', varsel: true })

/** Tilkoblet, første gang eller igjen: `maneder` er alt som er hentet eller hentes nå. */
export const tilkoblet = <M extends string>(s: Sanntid<M>, maneder: Iterable<M>): Sanntid<M> => ({
  ...s,
  kanal: 'oppe',
  nr: s.nr + 1,
  maneder: new Set(maneder),
  grunnlag: true,
})

/** Månedene er hentet av et kall som begynte ved tilkobling `nr`. */
export function manederHentet<M extends string>(s: Sanntid<M>, nr: number, maneder: Iterable<M>): Sanntid<M> {
  if (nr !== s.nr || s.kanal !== 'oppe') return s
  const igjen = new Set(s.maneder)
  for (const m of maneder) igjen.delete(m)
  return igjen.size === s.maneder.size ? s : ryddet({ ...s, maneder: igjen })
}

/** Grunnlaget er hentet av et kall som begynte ved tilkobling `nr`. */
export const grunnlagHentet = <M extends string>(s: Sanntid<M>, nr: number): Sanntid<M> =>
  nr !== s.nr || s.kanal !== 'oppe' || !s.grunnlag ? s : ryddet({ ...s, grunnlag: false })

/** Kan kalenderen være foreldet nå (beskjeden)? */
export const kanVaereForeldet = (s: Sanntid<string>): boolean => s.varsel
