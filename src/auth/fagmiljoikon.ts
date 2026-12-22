import { IKONER, type Ikonnavn } from '../components/ikon/register'

/** Ikonet et fagmiljø vises med når databasen ikke oppgir et appen kjenner: prøverørene. */
export const STANDARD_FAGMILJOIKON: Ikonnavn = 'laboratorium'

/** Ikonet til et fagmiljø (`fagmiljoer.ikon`) når appen har det; ellers {@link STANDARD_FAGMILJOIKON}. */
export const fagmiljoikon = (v: unknown): Ikonnavn =>
  typeof v === 'string' && Object.hasOwn(IKONER, v) ? (v as Ikonnavn) : STANDARD_FAGMILJOIKON
