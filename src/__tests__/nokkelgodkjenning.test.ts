/**
 * Godkjenningen av en ny tilgangsnøkkel i `fetch` (#736,
 * `src/auth/nokkelgodkjenning.ts`): svaret fra enheten går til Auth bare etter
 * at den samme økten har godkjent nøkkelen i databasen.
 */
import { describe, expect, it, vi } from 'vitest'
import { GODKJENNINGSFEIL, medNokkelgodkjenning } from '../auth/nokkelgodkjenning'

const BASE = 'https://prosjekt.supabase.co'
const SVAR = `${BASE}/auth/v1/passkeys/registration/verify`
const HODER = { apikey: 'publiserbar', Authorization: 'Bearer fersk-okt', 'Content-Type': 'application/json;charset=UTF-8' }
const KROPP = JSON.stringify({ challenge_id: '6303cfef-a5b0-408e-84e9-154b86fe4359', credential: { id: 'AbCdEfGhIjKlMnOpQrStUv', type: 'public-key' } })

function nett(godkjenning: Response) {
  return vi.fn(async (inn: RequestInfo | URL, _init?: RequestInit) =>
    String(inn).endsWith('/rest/v1/rpc/godkjenn_tilgangsnokkel') ? godkjenning : new Response('{"id":"ny"}', { status: 200 }),
  )
}

describe('godkjenningen av en ny tilgangsnøkkel', () => {
  it('slipper alt annet rett gjennom', async () => {
    const neste = nett(new Response(null, { status: 204 }))
    await medNokkelgodkjenning(neste)(`${BASE}/auth/v1/passkeys/registration/options`, { method: 'POST', headers: HODER, body: '{}' })
    await medNokkelgodkjenning(neste)(`${BASE}/rest/v1/profiles`, { method: 'GET' })
    expect(neste.mock.calls.map(([inn]) => String(inn))).toEqual([`${BASE}/auth/v1/passkeys/registration/options`, `${BASE}/rest/v1/profiles`])
  })

  it('godkjenner nøkkelen med den samme økten før svaret går til Auth', async () => {
    const neste = nett(new Response(null, { status: 204 }))
    const svar = await medNokkelgodkjenning(neste)(SVAR, { method: 'POST', headers: HODER, body: KROPP })
    expect(svar.status).toBe(200)
    expect(neste).toHaveBeenCalledTimes(2)
    const [forste, valg] = neste.mock.calls[0]!
    const [andre] = neste.mock.calls[1]!
    expect(String(forste)).toBe(`${BASE}/rest/v1/rpc/godkjenn_tilgangsnokkel`)
    expect(new Headers(valg!.headers).get('authorization')).toBe('Bearer fersk-okt')
    expect(new Headers(valg!.headers).get('apikey')).toBe('publiserbar')
    expect(JSON.parse(String(valg!.body))).toEqual({ utfordring: '6303cfef-a5b0-408e-84e9-154b86fe4359', nokkel: 'AbCdEfGhIjKlMnOpQrStUv' })
    expect(String(andre)).toBe(SVAR)
  })

  it('sender ikke svaret til Auth når databasen avviser, og sier om en ny kode trengs', async () => {
    for (const [kode, venter] of [
      ['28000', GODKJENNINGSFEIL.fersk],
      ['42501', GODKJENNINGSFEIL.avvist],
    ] as const) {
      const neste = nett(new Response(JSON.stringify({ code: kode, message: 'nei' }), { status: 403 }))
      const svar = await medNokkelgodkjenning(neste)(SVAR, { method: 'POST', headers: HODER, body: KROPP })
      expect(svar.status).toBe(403)
      expect(((await svar.json()) as { code: string }).code).toBe(venter)
      expect(neste.mock.calls.map(([inn]) => String(inn))).toEqual([`${BASE}/rest/v1/rpc/godkjenn_tilgangsnokkel`])
    }
  })
})
