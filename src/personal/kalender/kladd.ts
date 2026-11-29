/**
 * Vaktplankladden slik databasen gir den (`personal.kladd_json`: kladden,
 * publisert omfang og den siste publiseringen, docs/personal-database.md),
 * lest om til domenets kladd (`@delt/personal/kladd`). Kommandoene for
 * kladden svarer alle med den samme formen.
 */
import type { Kladd, Kladdcelle } from '@delt/personal/kladd'
import type { IsoDate } from '@delt/personal/types'
import { lesOppforing } from './data'

const tekst = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const tall = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const liste = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const objekt = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** Den siste publiseringen, når den fortsatt kan trekkes tilbake. */
export interface SistePublisering {
  id: number
  /** Serverens tidspunkt for publiseringen og fristen for tilbaketrekking (ISO). */
  kl: string
  frist: string
  fra: IsoDate
  til: IsoDate
}

export interface Kladdsvar {
  publisertTil: IsoDate | null
  kladd: Kladd | null
  sistePublisering: SistePublisering | null
}

function lesCelle(v: unknown): Kladdcelle | null {
  const o = objekt(v)
  const personId = tekst(o.medarbeider)
  const date = tekst(o.dato)
  const revisjon = tall(o.revisjon)
  if (!personId || !date || revisjon === null) return null
  const ny = o.ny ? lesOppforing({ ...objekt(o.ny), revisjon }) : null
  const erstatter = o.erstatter ? lesOppforing(o.erstatter) : null
  if ((o.ny && !ny) || (o.erstatter && !erstatter)) return null
  return {
    personId,
    date,
    ny: ny?.entry ?? null,
    erstatter: erstatter?.entry ?? null,
    revisjon,
    erstatterRevisjon: erstatter?.versjon.revisjon ?? null,
    konflikt: o.konflikt === true,
  }
}

function lesKladd(v: unknown): Kladd | null {
  const o = objekt(v)
  const fra = tekst(o.fra)
  const til = tekst(o.til)
  const revisjon = tall(o.revisjon)
  if (!fra || !til || revisjon === null) return null
  return { fra, til, tillatPublisert: o.tillatPublisert === true, revisjon, celler: liste(o.celler).flatMap((c) => lesCelle(c) ?? []) }
}

function lesSistePublisering(v: unknown): SistePublisering | null {
  const o = objekt(v)
  const id = tall(o.id)
  const kl = tekst(o.kl)
  const frist = tekst(o.frist)
  const fra = tekst(o.fra)
  const til = tekst(o.til)
  return id !== null && kl && frist && fra && til ? { id, kl, frist, fra, til } : null
}

export function lesKladdsvar(v: unknown): Kladdsvar {
  const o = objekt(v)
  return { publisertTil: tekst(o.publisertTil), kladd: lesKladd(o.kladd), sistePublisering: lesSistePublisering(o.sistePublisering) }
}
