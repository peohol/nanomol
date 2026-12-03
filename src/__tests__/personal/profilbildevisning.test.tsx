// @vitest-environment jsdom
/**
 * Profilbildene i kalenderens avatarer (#690, docs/personal-pilot.md §1.6):
 * en medarbeider med bilde vises med bildet fra den signerte lenken, en uten
 * med initialene. Lenkene hentes som ellers i appen (`useAvatarlenker`), her
 * erstattet med faste lenker. Bare syntetiske navn.
 */
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const hentet = vi.hoisted(() => [] as { avatar_path: string; updated_at: string }[][])

vi.mock('../../auth/avatarer', () => ({
  useAvatarlenker: (profiler: { avatar_path: string; updated_at: string }[]) => {
    hentet.push(profiler)
    return new Map(profiler.map((p) => [p.avatar_path, `https://bilder.test/${p.avatar_path}`]))
  },
}))

const { Profilbilder } = await import('../../personal/profilbilder')
const { Avatar } = await import('../../personal/kalender/deler')

afterEach(cleanup)

describe('avatarene i kalenderen', () => {
  it('viser bildet når medarbeideren har et, ellers initialene', () => {
    const { container } = render(
      <Profilbilder
        medarbeidere={[
          {
            id: 'a',
            bilde: { sti: 'a/avatar.webp', endret: '2026-12-03T10:00:00Z' },
          },
          { id: 'b' },
        ]}
      >
        <Avatar navn="Ada Testesen" id="a" />
        <Avatar navn="Bo Prøvesen" id="b" />
        <Avatar navn="Cato Uten" />
      </Profilbilder>,
    )
    const [ada, bo, cato] = [...container.querySelectorAll('.kavatar')]
    expect(ada!.querySelector('img')?.getAttribute('src')).toBe('https://bilder.test/a/avatar.webp')
    expect(ada!.querySelector('img')?.getAttribute('alt')).toBe('')
    expect(bo!.querySelector('img')).toBeNull()
    expect(bo!.textContent).toBe('BP')
    expect(cato!.textContent).toBe('CU')
    // Bare bildene som finnes, med tidspunktet, så en ny versjon gir en ny lenke.
    expect(hentet.at(-1)).toEqual([{ avatar_path: 'a/avatar.webp', updated_at: '2026-12-03T10:00:00Z' }])
  })

  it('viser initialene utenfor en kalender med bilder', () => {
    const { container } = render(<Avatar navn="Ada Testesen" id="a" />)
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toBe('AT')
  })
})
