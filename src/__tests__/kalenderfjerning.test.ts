/**
 * Oppslaget medlemsadministrasjonen gjør før et medlemskap avsluttes
 * (`kalenderfjerningVedAvslutning`, docs/fagmiljoer.md «Medlemskap og
 * kontosperring»): setningene fra personalkalenderen, ingenting når
 * kalenderen ikke finnes eller ikke er tilgjengelig, og en feil når ingen vet.
 * Selve oppslaget i databasen prøves i `personal/ansettelse.bekreftelse.db.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const kall = vi.hoisted(() => ({
  svar: { data: null as unknown, error: null as { code: string; message: string } | null },
  sist: null as { navn: string; args: Record<string, unknown> } | null,
}))
vi.mock('../auth/klient', () => ({
  klient: () => ({
    rpc: async (navn: string, args: Record<string, unknown>) => {
      kall.sist = { navn, args }
      return kall.svar
    },
  }),
  huskOkten: vi.fn(),
  glemOktenPaEnheten: vi.fn(),
}))

const { kalenderfjerningVedAvslutning } = await import('../auth/api')

const TEKST = 'I personalkalenderen fjernes 1 publisert vakt for Tor Testesen. Det kan ikke angres.'

describe('kalenderfjerningVedAvslutning', () => {
  beforeEach(() => {
    kall.svar = { data: null, error: null }
    kall.sist = null
  })

  it('spør Personal om brukeren i fagmiljøet og gir teksten som den er', async () => {
    kall.svar = { data: { fjernes: { vakter: 1 }, kvalifikasjoner: 0, tekst: TEKST }, error: null }
    expect(await kalenderfjerningVedAvslutning('bruker-1', 'fagmiljo-1')).toBe(TEKST)
    expect(kall.sist).toEqual({ navn: 'personal_fjernes_ved_avslutning', args: { fagmiljo: 'fagmiljo-1', bruker: 'bruker-1' } })
  })

  it('gir ingenting når ingenting fjernes', async () => {
    kall.svar = { data: { fjernes: null, kvalifikasjoner: 0, tekst: null }, error: null }
    expect(await kalenderfjerningVedAvslutning('b', 'f')).toBeNull()
  })

  it.each(['P0002', '42501'])('gir ingenting når kalenderen svarer %s', async (code) => {
    kall.svar = { data: null, error: { code, message: 'Finnes ikke.' } }
    expect(await kalenderfjerningVedAvslutning('b', 'f')).toBeNull()
  })

  it('feiler ved alle andre svar, så ingen tror at ingenting fjernes', async () => {
    kall.svar = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }
    await expect(kalenderfjerningVedAvslutning('b', 'f')).rejects.toThrow('Noe gikk galt. Prøv igjen.')
  })
})
