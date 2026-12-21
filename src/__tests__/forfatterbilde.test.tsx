// @vitest-environment jsdom
/**
 * Eget profilbilde i trådene (#530): den innloggede slås ikke opp i det
 * felles minnet for profilkortene, men bildet hennes eller hans skal likevel
 * vises, også når ingen annen har hentet profilen. Bare syntetiske personer.
 */
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Profil } from '@delt/profil'

const MEG: Profil = {
  id: '00000000-0000-4000-8000-000000000001',
  username: 'meg',
  first_name: 'Syntetisk',
  last_name: 'Meg',
  role: 'user',
  avatar_path: 'meg/bilde.webp',
  updated_at: '2026-12-01T00:00:00Z',
  created_at: '2026-01-01T00:00:00Z',
  must_change_password: false,
  onboarding_completed: true,
}

const hentProfilkortFor = vi.fn(async () => [])
vi.mock('../auth/api', () => ({ hentProfilkortFor }))
vi.mock('../auth/okt', () => ({ useProfil: () => MEG }))
// Bildelenkene lages av stiene til profilene den får; her uten lagringen.
vi.mock('../auth/avatarer', () => ({
  useAvatarlenker: (profiler: readonly { avatar_path: string | null }[]) =>
    new Map(profiler.flatMap((p) => (p.avatar_path ? [[p.avatar_path, `https://bilder.invalid/${p.avatar_path}`] as const] : []))),
}))

const { Forfatterbilde, Forfatterkilde } = await import('../components/traad/Forfatterkontekst')

afterEach(cleanup)

describe('forfatterbildet', () => {
  it('viser eget profilbilde uten at profilen er hentet', () => {
    const { container } = render(
      <Forfatterkilde>
        <Forfatterbilde id={MEG.id} storrelse="liten" />
      </Forfatterkilde>,
    )
    expect(container.querySelector('img')?.getAttribute('src')).toBe('https://bilder.invalid/meg/bilde.webp')
    expect(hentProfilkortFor).not.toHaveBeenCalled()
  })
})
