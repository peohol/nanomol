/**
 * Profilbildene til medarbeiderne i personalkalenderen (#690,
 * docs/personal-pilot.md §1.6): de samme bildene som resten av appen viser,
 * med de samme reglene. Grunnlaget gir stien til hvert bilde
 * (`personal_grunnlag`), og lenkene hentes som for brukerlista
 * (`useAvatarlenker`): bare til bildene i profilene den innloggede ser.
 * Uten bilde vises initialene.
 */
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useAvatarlenker } from '../auth/avatarer'
import type { Medarbeider } from './medarbeidere/modell'

type Medbilde = Pick<Medarbeider, 'id' | 'bilde'>

/** Lenkene til profilbildene, etter medarbeiderens ID. */
export function useProfilbildelenker(medarbeidere: readonly Medbilde[]): ReadonlyMap<string, string> {
  const medBilde = useMemo(() => medarbeidere.filter((m): m is Required<Medbilde> => !!m.bilde), [medarbeidere])
  const lenker = useAvatarlenker(
    medBilde.map((m) => ({
      avatar_path: m.bilde.sti,
      updated_at: m.bilde.endret,
    })),
  )
  return useMemo(() => new Map(medBilde.flatMap((m) => (lenker.has(m.bilde.sti) ? [[m.id, lenker.get(m.bilde.sti)!] as const] : []))), [medBilde, lenker])
}

const Kontekst = createContext<ReadonlyMap<string, string>>(new Map())

/** Gir lenkene videre til avatarene under (`useProfilbilde`). */
export function Profilbilder({ medarbeidere, children }: { medarbeidere: readonly Medbilde[]; children: ReactNode }) {
  return <Kontekst.Provider value={useProfilbildelenker(medarbeidere)}>{children}</Kontekst.Provider>
}

/** Lenken til profilbildet til medarbeideren, eller `undefined` uten bilde. */
export function useProfilbilde(medarbeider: string | undefined): string | undefined {
  const lenker = useContext(Kontekst)
  return medarbeider ? lenker.get(medarbeider) : undefined
}
