import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { visningsnavn, type Profil, type Profilkort } from '@delt/profil'
import { useAvatarlenker } from '../../auth/avatarer'
import { useKjenteProfilkort, useProfiloppslag, type Profiloppslag } from '../../auth/profilkort'
import { useProfil } from '../../auth/okt'
import { Avatar, type Avatarstorrelse } from '../konto/Avatar'
import { Profilutlos } from '../profilkort/Profilkort'

/**
 * Det trådene trenger — i idévinduet og i diskusjonene: hvem som er logget
 * inn, om det er en systemarkitekt (som administrerer idéene, D8), og
 * profilene og profilbildene til dem som har skrevet noe. Profilene slås opp
 * etter id i det felles minnet når en forfatter vises (`useProfiloppslag`,
 * #530); svaret om systemarkitekten hentes av den som viser trådene.
 */
interface Forfatterkontekst {
  meg: Profil
  systemarkitekt: boolean
  profiler: Profiloppslag
  lenker: ReadonlyMap<string, string>
}

const Kontekst = createContext<Forfatterkontekst | null>(null)

export function Forfatterkilde({ systemarkitekt = false, children }: { systemarkitekt?: boolean; children: ReactNode }) {
  const meg = useProfil()
  const profiler = useProfiloppslag()
  const kjente = useKjenteProfilkort()
  // Den innloggede slås ikke opp i minnet (`useForfatter`), så eget bilde tas med her.
  const bildegrunnlag = useMemo(() => [meg, ...kjente.filter((k) => k.id !== meg.id)], [meg, kjente])
  const lenker = useAvatarlenker(bildegrunnlag)
  const verdi = useMemo(() => ({ meg, systemarkitekt, profiler, lenker }), [meg, systemarkitekt, profiler, lenker])
  return <Kontekst.Provider value={verdi}>{children}</Kontekst.Provider>
}

export function useForfatterkontekst(): Forfatterkontekst {
  const verdi = useContext(Kontekst)
  if (!verdi) throw new Error('Tråden mangler forfatterkonteksten sin.')
  return verdi
}

/** Profilen til en forfatter. Den innloggede er alltid med, også før profilene er hentet. */
export function useForfatter(id: string | null): Profilkort | null {
  const { meg, profiler } = useForfatterkontekst()
  if (id === null) return null
  if (id === meg.id) return meg
  return profiler.get(id) ?? null
}

/** Lenken til profilbildet til en forfatter, når hen har et. */
function useForfatterlenke(profil: Profilkort | null): string | null {
  const { lenker } = useForfatterkontekst()
  return profil?.avatar_path ? (lenker.get(profil.avatar_path) ?? null) : null
}

/**
 * Profilbildet til en forfatter, eller en tom sirkel for en slettet kommentar.
 * Med `kort` står profilkortet bak bildet (`Profilutlos`); det brukes der
 * bildet ikke står inni en annen knapp, og navnet står ved siden av med
 * {@link Forfatternavn}.
 */
export function Forfatterbilde({ id, storrelse, kort = false }: { id: string | null; storrelse: Avatarstorrelse; kort?: boolean }) {
  const profil = useForfatter(id)
  const lenke = useForfatterlenke(profil)
  if (!profil) return <span className={`avatar avatar--${storrelse} avatar--tom`} aria-hidden="true" />
  const bilde = <Avatar profil={profil} lenke={lenke} storrelse={storrelse} />
  return kort ? (
    <Profilutlos person={profil} lenke={lenke} variant="peker">
      {bilde}
    </Profilutlos>
  ) : (
    bilde
  )
}

/** Navnet til en forfatter, med profilkortet bak; uten profil «Ukjent bruker». */
export function Forfatternavn({ id, className }: { id: string | null; className?: string }) {
  const profil = useForfatter(id)
  const lenke = useForfatterlenke(profil)
  return (
    <Profilutlos person={profil} lenke={lenke} className={className}>
      {profil ? visningsnavn(profil) : 'Ukjent bruker'}
    </Profilutlos>
  )
}

export function useForfatternavn(id: string | null): string {
  const profil = useForfatter(id)
  return profil ? visningsnavn(profil) : 'Ukjent bruker'
}
