/**
 * Godkjenningen av en ny tilgangsnøkkel (#736, docs/tilgangsnokler.md).
 *
 * supabase-js gjør hele registreringen selv: utfordringen fra Auth,
 * spørsmålet til enheten og svaret tilbake til Auth. Rett før svaret sendes,
 * godkjenner den ferske økten nøyaktig den nøkkelen enheten nettopp lagde
 * (`public.godkjenn_tilgangsnokkel`), og databasen lagrer bare en nøkkel som
 * er godkjent slik. Denne mellomleddet i `fetch` gjør godkjenningen med
 * den samme økten (de samme hodene) som svaret til Auth, og sender svaret
 * videre bare når godkjenningen gikk. Alt annet går rett gjennom.
 */

/** Feilkodene appen får tilbake fra registreringen når godkjenningen ble avvist. */
export const GODKJENNINGSFEIL = {
  fersk: 'nanomol_fersk_innlogging',
  avvist: 'nanomol_nokkel_ikke_godkjent',
} as const

const SVAR_TIL_AUTH = /\/auth\/v1\/passkeys\/registration\/verify$/

function adresse(inn: RequestInfo | URL): string {
  return typeof inn === 'string' ? inn : inn instanceof URL ? inn.href : inn.url
}

function avslag(code: string, message: string): Response {
  return new Response(JSON.stringify({ code, message }), { status: 403, headers: { 'content-type': 'application/json' } })
}

export function medNokkelgodkjenning(neste: typeof fetch): typeof fetch {
  return async (inn, init) => {
    const url = new URL(adresse(inn))
    if (init?.method !== 'POST' || !SVAR_TIL_AUTH.test(url.pathname)) return neste(inn, init)

    let svar: { challenge_id?: unknown; credential?: { id?: unknown } }
    try {
      svar = JSON.parse(typeof init.body === 'string' ? init.body : '')
    } catch {
      return avslag(GODKJENNINGSFEIL.avvist, 'Svaret fra enheten kunne ikke leses.')
    }
    const hoder = new Headers(init.headers)
    const godkjenning = await neste(`${url.origin}${url.pathname.replace(SVAR_TIL_AUTH, '/rest/v1/rpc/godkjenn_tilgangsnokkel')}`, {
      method: 'POST',
      headers: {
        apikey: hoder.get('apikey') ?? '',
        authorization: hoder.get('authorization') ?? '',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ utfordring: svar.challenge_id, nokkel: svar.credential?.id }),
    })
    if (!godkjenning.ok) {
      const feil = (await godkjenning.json().catch(() => ({}))) as { code?: string; message?: string }
      return avslag(feil.code === '28000' ? GODKJENNINGSFEIL.fersk : GODKJENNINGSFEIL.avvist, feil.message ?? 'Nøkkelen ble ikke godkjent.')
    }
    return neste(inn, init)
  }
}
