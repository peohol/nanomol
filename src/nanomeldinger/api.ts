/**
 * Kallene og dørklokken til nanomeldingene gjennom appens klient
 * (docs/nanomeldinger.md). Kallene selv står i `kall.ts`.
 */
import { klient } from '../auth/klient'
import { lagAbonner, type Dorklokkekilde } from '../gruppechat/dorklokke'
import { lagNanoapi } from './kall'

/** Samtaleradene: én rad per samtale i `public.nanosamtaler`, uten tekst. Radsikkerheten avgjør hvem som får hendelsene. */
export const NANOKILDE: Dorklokkekilde = { tabell: 'nanosamtaler', nokkel: 'id', hendelser: '*' }

export const nanoapi = lagNanoapi(klient)
export const abonnerPaNanomeldinger = lagAbonner(klient, NANOKILDE)
