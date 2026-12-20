/**
 * Feilene fra kallene Personal gjør mot databasen, gjort om til tekst som kan
 * vises (#1110, A4-01).
 *
 * Funksjonene i databasen skriver meldingene sine på norsk med stor
 * forbokstav, for at de skal vises. Men ikke alt som begynner med stor
 * bokstav, er skrevet for brukeren: når kallet ikke når fram, gir
 * klientbiblioteket nettleserens egen feil uten kode («TypeError: Failed to
 * fetch»), og når innloggingen ikke gjelder lenger, svarer data-API-et «JWT
 * expired». En melding er derfor databasens bare når feilen har en av
 * databasens koder (SQLSTATE). De to bruddene får egne tekster, og alt annet
 * den generelle meldingen med koden (`uventetFeil`).
 */
import { lesbarFeil, uventetFeil, type Databasefeil } from '../auth/databasefeil'

/** Kallet fikk ikke svar fra databasen: nettet er borte (`nett`), eller innloggingen gjelder ikke lenger (`utlogget`). */
export type Kallbrudd = 'nett' | 'utlogget'

/** Tekstene for et brudd: `generelt` der noe hentes eller gjøres, `lagring` der en endring i kalenderen ikke ble lagret. */
export const KALLBRUDD: Readonly<Record<Kallbrudd, { generelt: string; lagring: string }>> = {
  nett: {
    generelt: 'Fikk ikke kontakt med tjeneren. Sjekk nettforbindelsen og prøv igjen.',
    lagring: 'Fikk ikke lagret endringen. Sjekk nettforbindelsen og prøv igjen.',
  },
  utlogget: {
    generelt: 'Du er logget ut. Logg inn igjen og prøv på nytt.',
    lagring: 'Du er logget ut, så endringen ble ikke lagret. Logg inn igjen og prøv på nytt.',
  },
}

/** Et kall som ikke fikk svar fra databasen. Meldingen er den generelle teksten for bruddet. */
export class Brutt extends Error {
  constructor(readonly brudd: Kallbrudd) {
    super(KALLBRUDD[brudd].generelt)
    this.name = 'Brutt'
  }
}

/** Databasens egne feilkoder (SQLSTATE): fem sifre eller store bokstaver, som `22023` og `PT409`. */
const SQLSTATE = /^[0-9A-Z]{5}$/
/** Data-API-ets koder for at innloggingen mangler eller ikke gjelder lenger (HTTP 401). */
const UTLOGGET_KODE = /^PGRST30[123]$/
/** Meldingen når tilgangstokenet er utløpt eller ugyldig, om koden skulle mangle. */
const UTLOGGET_MELDING = /^JWT\b/i
const kodeI = (feil: Databasefeil) => feil.code?.trim() ?? ''
const meldingI = (feil: Databasefeil) => feil.message?.trim() ?? ''

/**
 * Bruddet feilen sier at kallet endte med, eller `null` når databasen eller
 * data-API-et svarte med noe annet. Uten kode har ingen av dem svart:
 * klientbiblioteket gir da nettleserens egen feil («TypeError: Failed to
 * fetch»), eller teksten fra noe på veien.
 */
export function kallbrudd(feil: Databasefeil): Kallbrudd | null {
  const kode = kodeI(feil)
  if (UTLOGGET_KODE.test(kode) || (!SQLSTATE.test(kode) && UTLOGGET_MELDING.test(meldingI(feil)))) return 'utlogget'
  return kode ? null : 'nett'
}

/**
 * Teksten som kan vises for feilen: databasens egen melding når den er
 * skrevet for brukeren (en av databasens koder, og stor forbokstav), ellers
 * den generelle meldingen med koden. Et brudd ({@link kallbrudd}) har egen
 * tekst; bruk {@link bruddEller} når feilen skal kastes.
 */
export function feiltekst(feil: Databasefeil): string {
  const brudd = kallbrudd(feil)
  if (brudd) return KALLBRUDD[brudd].generelt
  const melding = meldingI(feil)
  return SQLSTATE.test(kodeI(feil)) && /^\p{Lu}/u.test(melding) ? melding : uventetFeil(feil)
}

/** {@link Brutt} når kallet ikke fikk svar; ellers feilen `ellers` lager av det databasen svarte. */
export function bruddEller(feil: Databasefeil, ellers: (feil: Databasefeil) => Error): Error {
  const brudd = kallbrudd(feil)
  return brudd ? new Brutt(brudd) : ellers(feil)
}

/** `lesbarFeil` for Personals kall: et brudd får sin egen tekst, resten går som i resten av appen. */
export const lesbarKallfeil = (feil: Databasefeil): Error => bruddEller(feil, (f) => lesbarFeil(f))

/** Teksten når en endring i kalenderen ikke ble lagret: bruddets egen tekst for lagring, ellers feilens melding. */
export function lagringsfeiltekst(feil: unknown): string {
  if (feil instanceof Brutt) return KALLBRUDD[feil.brudd].lagring
  return feil instanceof Error ? feil.message : String(feil)
}
