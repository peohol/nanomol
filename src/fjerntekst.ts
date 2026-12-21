/**
 * «Fjern teksten» (#446, docs/pasientopplysninger.md, K1–K4): en
 * systemarkitekt fjerner teksten der appen ellers ikke lar noen fjerne den —
 * en overført idé og tråden dens, det som står i en arkivert gruppe, et
 * endringsforslag og tidslinjen. Databasen (`public.fjern_tekst`) avgjør hvem
 * som får, bytter teksten med «Teksten er fjernet.» og fører det i
 * tilgangsloggen uten teksten.
 */
import { lesbarFeil } from './auth/databasefeil'
import { klient } from './auth/klient'

/** Hva teksten står i. */
export type Tekstslag = 'ide' | 'idekommentar' | 'gruppeoppgave' | 'endringsforslag' | 'forslagshendelse'

export async function fjernTekst(slag: Tekstslag, id: string | number): Promise<void> {
  const { error } = await klient().rpc('fjern_tekst', { slag, id: String(id) })
  if (error) throw lesbarFeil(error)
}
