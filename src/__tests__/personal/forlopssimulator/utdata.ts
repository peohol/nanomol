/**
 * Forløpssimulatoren: hvor resultatene og sporene legges. Utenfor repoet, i
 * systemets mappe for midlertidige filer, eller i `FORLOP_UT` når den er satt.
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MAPPE = process.env.FORLOP_UT || join(tmpdir(), 'forlopssimulator')

/** Stien til en fil i utdatamappen (som lages ved behov). */
export function utfil(navn: string): string {
  mkdirSync(MAPPE, { recursive: true })
  return join(MAPPE, navn)
}

/** Sporet etter et forløp med brudd, og det krympede sporet. */
export const sporfil = (fro: number | string) => utfil(`spor-${fro}.json`)
export const krympetfil = (fro: number | string) => utfil(`krympet-${fro}.json`)
