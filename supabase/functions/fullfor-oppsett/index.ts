/**
 * Førstegangsoppsettet, fullført i ett kall.
 *
 * Brukeren har logget inn med et midlertidig passord og kommer ikke inn i
 * appen før dette er gjort. Passordbyttet og profilopplysningene settes
 * sammen, og kontoen åpnes først når begge sitter. En bruker kan derfor ikke
 * hoppe over passordbyttet ved å skrive rett til profiltabellen: kolonnene
 * `must_change_password` og `onboarding_completed` kan bare settes herfra.
 *
 * Med innlogging med engangskode (docs/innlogging.md, «Førstegangsoppsettet»)
 * avgjør innloggingen om brukeren velger passord, ikke bare modusen:
 *
 *  - logget inn med et passord (det midlertidige), og Nanomol bruker
 *    fortsatt passord: brukeren velger sitt eget, som blir reserveveien inn.
 *    Auth avslutter da alle øktene; svaret sier hvilken adresse appen logger
 *    inn på nytt med (den gjeldende, ikke den brukernavnet gir);
 *  - logget inn med kode: passordet byttes ikke, og øktene står. Et
 *    midlertidig passord fra en administrator fjernes, så det slutter å virke.
 *
 * Passord logges aldri, verken det gamle eller det nye.
 */
import { oppsettMedPassord } from '../_delt/engangskode.ts'
import { passordFeil } from '../_delt/passord.ts'
import { avatarSti, navnFeil, normaliserNavn } from '../_delt/profil.ts'
import { Avvist, endepunkt, tekstfelt } from '../_edge/kontekst.ts'
import { innloggingsmodus } from '../_edge/kontooperasjoner.ts'

Deno.serve(
  endepunkt(async ({ kropp, innlogget, admin, metode }) => {
    const medPassord = oppsettMedPassord(await innloggingsmodus(admin), metode)
    const passord = medPassord ? tekstfelt(kropp, 'passord') : null
    const fornavn = normaliserNavn(tekstfelt(kropp, 'fornavn'))
    const etternavn = normaliserNavn(tekstfelt(kropp, 'etternavn'))

    // Brukernavnet hentes her, ikke fra kroppen, så regelen ikke kan lures.
    const { data: egen, error: oppslagsfeil } = await admin.from('profiles').select('username').eq('id', innlogget.id).single()
    if (oppslagsfeil) throw oppslagsfeil
    const feil =
      (passord === null ? null : passordFeil(passord, egen.username)) ??
      navnFeil(fornavn, 'Fornavn') ??
      navnFeil(etternavn, 'Etternavn')
    if (feil) throw new Avvist(feil)

    // Bildet er valgfritt, men stien må være brukerens egen. Ellers kunne en
    // profil pekt på bildet til noen andre.
    const egetBilde = avatarSti(innlogget.id)
    const harBilde = kropp.avatarSti !== undefined && kropp.avatarSti !== null
    if (harBilde && kropp.avatarSti !== egetBilde) {
      throw new Avvist('Profilbildet hører ikke til denne kontoen.', 403)
    }

    // Passordet først: går det galt, står kontoen igjen som før, og brukeren
    // kan prøve på nytt. Motsatt rekkefølge ville sluppet noen inn i appen
    // med det midlertidige passordet fortsatt i behold.
    const { error: passordlagringsfeil } =
      passord !== null
        ? await admin.auth.admin.updateUserById(innlogget.id, { password: passord })
        : innlogget.must_change_password
          ? await admin.rpc('kontooperasjon_fjern_midlertidig_passord', { bruker: innlogget.id })
          : { error: null }
    if (passordlagringsfeil) {
      const melding = passordlagringsfeil.message.toLowerCase()
      if (melding.includes('password')) {
        throw new Avvist('Passordet ble ikke godtatt. Velg et annet.', 400)
      }
      throw passordlagringsfeil
    }

    const { data, error } = await admin
      .from('profiles')
      .update({
        first_name: fornavn,
        last_name: etternavn,
        ...(harBilde ? { avatar_path: egetBilde } : {}),
        must_change_password: false,
        onboarding_completed: true,
      })
      .eq('id', innlogget.id)
      .select('*')
      .single()

    if (error) throw error
    if (passord === null) return { profil: data }

    // Øktene er avsluttet med passordbyttet. Appen logger inn på nytt med
    // adressen kontoen har nå.
    const { data: konto, error: kontofeil } = await admin.auth.admin.getUserById(innlogget.id)
    if (kontofeil) throw kontofeil
    return { profil: data, epost: konto.user.email }
  }),
)
