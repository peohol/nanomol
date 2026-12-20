/**
 * Feilene fra idéenes kall mot Supabase (`src/ideer/api.ts`): databasens egen
 * begrunnelse vises når den har en (`lesbarFeil`), som i diskusjonene, og et
 * hjerte som alt står der, er ingen feil.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Svar = { data: unknown; error: { code?: string; message?: string } | null }
const svar: { neste: Svar } = { neste: { data: null, error: null } }

vi.mock('../auth/klient', () => {
  /** Et spørreobjekt som svarer det testen har satt, uansett hvilke ledd som hektes på. */
  const sporring = (): unknown =>
    new Proxy(() => undefined, {
      get: (_, navn) => (navn === 'then' ? (ok: (s: Svar) => unknown) => Promise.resolve(svar.neste).then(ok) : sporring),
      apply: () => sporring(),
    })
  return { klient: () => ({ rpc: () => sporring(), from: () => sporring() }) }
})

import { arkiverIde, opprettKommentar, settHjerte } from '../ideer/api'

beforeEach(() => {
  svar.neste = { data: null, error: null }
})

describe('feilene fra idéene', () => {
  it('viser databasens begrunnelse når den har en', async () => {
    svar.neste = { data: null, error: { code: 'P0001', message: 'Idéen er arkivert og kan ikke kommenteres.' } }
    await expect(opprettKommentar('ide', null, { type: 'doc', content: [] })).rejects.toThrow('Idéen er arkivert og kan ikke kommenteres.')
    await expect(arkiverIde('ide')).rejects.toThrow('Idéen er arkivert og kan ikke kommenteres.')
  })

  it('gir den generelle meldingen med den tekniske feilen når databasen ikke har en begrunnelse', async () => {
    svar.neste = { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } }
    await expect(opprettKommentar('ide', null, { type: 'doc', content: [] })).rejects.toThrow('Noe gikk galt. Prøv igjen. Teknisk feil: 42501 new row violates row-level security policy')
  })

  it('regner ikke et hjerte som alt står der, som en feil, men andre feil vises', async () => {
    svar.neste = { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
    await expect(settHjerte('ide', null, 'bruker', true)).resolves.toBeUndefined()
    svar.neste = { data: null, error: { code: 'P0001', message: 'Idéen er arkivert.' } }
    await expect(settHjerte('ide', null, 'bruker', true)).rejects.toThrow('Idéen er arkivert.')
    await expect(settHjerte('ide', null, 'bruker', false)).rejects.toThrow('Idéen er arkivert.')
  })
})
