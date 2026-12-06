/**
 * Edge-funksjonene i en vanlig Deno, for kontrollene i det lokale
 * testmiljøet (`startFunksjoner` i src/__tests__/qa/lokalmiljo.ts), der
 * edge-runtime i Docker ikke når npm (som bak en mellomtjener med eget
 * sertifikat). Koden er den samme som rulles ut: hver funksjon importeres
 * som den er, `Deno.serve` fanges, og alle svarer fra én port under
 * `/functions/v1/<navn>`, som hos Supabase. Ligger utenfor
 * supabase/functions/, så den aldri rulles ut.
 *
 *   deno run -A --no-config --node-modules-dir=none scripts/lokale-edgefunksjoner.ts
 *
 * med SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY og SUPABASE_SECRET_KEY fra den
 * lokale Supabase, og porten i PORT.
 */
type Behandler = (request: Request) => Response | Promise<Response>

const behandlere = new Map<string, Behandler>()
const ekte = Deno.serve
let gjeldende = ''

// deno-lint-ignore no-explicit-any
;(Deno as any).serve = (...argumenter: unknown[]) => {
  const siste = argumenter.at(-1) as Behandler | { handler: Behandler }
  behandlere.set(gjeldende, typeof siste === 'function' ? siste : siste.handler)
  return { finished: Promise.resolve(), shutdown: async () => {}, ref() {}, unref() {} }
}
const mappe = new URL('../supabase/functions/', import.meta.url)
for (const oppforing of Deno.readDirSync(mappe)) {
  if (!oppforing.isDirectory || oppforing.name.startsWith('_')) continue
  gjeldende = oppforing.name
  try {
    await import(new URL(`${oppforing.name}/index.ts`, mappe).href)
  } catch (feil) {
    // En funksjon som trenger noe miljøet ikke har (nøkler til varsler), står over.
    console.error(`${oppforing.name} står over:`, feil instanceof Error ? feil.message : feil)
  }
}
Deno.serve = ekte

const port = Number(Deno.env.get('PORT') ?? '54399')
Deno.serve({ port, hostname: '127.0.0.1', onListen: () => console.log(`klar på ${port}: ${[...behandlere.keys()].join(', ')}`) }, (request) => {
  const [, , navn] = new URL(request.url).pathname.split('/').filter(Boolean)
  const behandler = behandlere.get(navn ?? '')
  return behandler ? behandler(request) : new Response('Ukjent funksjon.', { status: 404 })
})
