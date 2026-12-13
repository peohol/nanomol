import { useEffect, useMemo, useState } from 'react'
import { useRettigheter } from '../auth/rettigheter'
import { useSystemarkitekt } from '../auth/systemrolle'
import { FORSIDEADRESSE, FORTOLKNINGSADRESSE, forslagsadresse, gruppeadresse, type Rute } from '../domain/rute'
import type { Stoffregister } from '../domain/stoffregister'
import { useFavoritter } from '../favoritter/Favorittkilde'
import { hentForslagTilMeg } from '../forslag/behandling'
import { useGrupper } from '../grupper/kilde'
import { hentEndringer, VERSJON } from '../data/endringslogg'
import { ENDRINGER_PER_SIDE } from '../domain/versjon'
import { useBevart } from '../oppdatering/Bevaring'
import { usePersonalvalg } from '../personaltilgang'
import { VERKTOY } from '../verktoy/register'
import { useVerktoyeneVises } from '../verktoy/synlighet'
import { CHATIKON } from './chat/chatvisning'
import { useChatstatus, visGruppesamtale } from './chat/chatstyring'
import { visEndringslogg } from './endringsloggvisning'
import { apneIdelag, idemarkeringer, idestatus } from './ideer/idevisning'
import { adminstatus, adminvalg, apneAdminpanel } from './konto/adminvisning'
import { fagmeny } from './meny/fagmeny'
import { antall, kunneIkkeSjekkes, oppfolging } from './markor/markering'
import { markeringerINiva, rensNiva, type Menypunkt, type Menyniva } from './meny/menytre'

/** Navnet på hovedmenyens øverste nivå, i toppfeltet og for skjermlesere. */
export const HOVEDMENYEN = 'Meny'

export interface Hovedmenyvalg {
  /** Om menyen står åpen: da hentes tallet på forslag som venter. */
  apen: boolean
  /** Lukker menyen med fokus tilbake til menyknappen, før en handling åpner et vindu. */
  lukk: () => void
  /** Siden brukeren står på, for å merke den i menyen. */
  rute: Rute
  register: Stoffregister
}

/**
 * Hovedmenyens tre (Issue #604; `docs/navigasjon.md`, «Hovedmenyen»): Forsiden,
 * Fortolkning, Fag, Personal, Grupper, Chat og Endringsforslag, og under dem
 * Apputvikling og Administrasjon, med det brukeren har tilgang til. Helt
 * nederst, og dempet, står endringsloggen med versjonen (Issue #867). Visningen
 * står i `Sidemeny`, modellen i `meny/menytre.ts`.
 *
 * `markeringer` er alt som venter i treet (`markor/markering.ts`), og står
 * på menyknappen mens menyen er lukket: det som krever oppfølging (en
 * invitasjon som venter på svar, det som bør ses over i administrasjonen, en
 * sjekk som feilet) og det som er usett (nye kommentarer på idéene). Chatten
 * har sin egen boble, og forslagene sitt tall i kontomenyen, så de står bare
 * som tall i menyen.
 */
export function useHovedmenyen({ apen, lukk, rute, register }: Hovedmenyvalg) {
  const rettigheter = useRettigheter()
  const systemarkitekt = useSystemarkitekt()
  const { invitasjoner, feilet: grupperFeilet } = useGrupper()
  const chat = useChatstatus()
  const ideer = idestatus.bruk()
  const admin = adminstatus.bruk()
  const favoritter = useFavoritter()
  const visVerktoy = useVerktoyeneVises()
  const [visUnderkategorier, setVisUnderkategorier] = useBevart('sidemeny/underkategorier', true)
  const behandler = rettigheter.behandlerForslag
  const personal = usePersonalvalg(rettigheter, rute, apen)
  const [tilMeg, setTilMeg] = useState(0)
  useEffect(() => {
    if (!apen) return
    let gjelder = true
    hentForslagTilMeg(behandler).then(
      (antall) => gjelder && setTilMeg(antall),
      () => undefined,
    )
    return () => {
      gjelder = false
    }
  }, [apen, behandler])

  // Stoffregisteret er den største delen av treet, og bygges bare på nytt når
  // noe i det er endret.
  const fag = useMemo(
    () =>
      fagmeny({
        register,
        favoritter,
        verktoy: visVerktoy ? VERKTOY : [],
        visUnderkategorier,
        settVisUnderkategorier: setVisUnderkategorier,
        rute,
      }),
    [register, favoritter, visVerktoy, visUnderkategorier, setVisUnderkategorier, rute],
  )

  /** Et vindu eller chatten åpnes etter at menyen er lukket, så fokus kommer tilbake til menyknappen. */
  const etter = (handling: () => void) => () => {
    lukk()
    handling()
  }

  // En invitasjon venter på svar til den er tatt imot eller avslått: den krever oppfølging.
  const gruppemarkeringer = [
    ...(invitasjoner.length > 0 ? [oppfolging(`${antall(invitasjoner.length, 'invitasjon venter', 'invitasjoner venter')} på svar`)] : []),
    ...(grupperFeilet ? [kunneIkkeSjekkes('Invitasjonene')] : []),
  ]

  const hoved: Menypunkt[] = [
    { id: 'forside', navn: 'Forsiden', ikon: 'hjem', adresse: FORSIDEADRESSE, gjeldende: rute.side === 'forside' },
    { id: 'fortolkning', navn: 'Fortolkning', ikon: 'interp', adresse: FORTOLKNINGSADRESSE, gjeldende: rute.side === 'fortolkning' },
    fag,
    // OUSFAR Personals sider, de samme som fanene der, bare for dem med
    // personalfunksjonen i fagmiljøet de arbeider i (`src/personaltilgang.ts`,
    // #606, #925). Uten valg vises ikke grenen.
    {
      id: 'personal',
      navn: 'Personal',
      ikon: 'kalender',
      undermeny: { navn: 'Personal', avsnitt: [{ id: 'personal', punkter: personal }] },
    },
    {
      id: 'grupper',
      navn: 'Grupper',
      ikon: 'grupper',
      adresse: gruppeadresse(),
      gjeldende: rute.side === 'grupper',
      markeringer: gruppemarkeringer,
    },
    {
      id: 'chat',
      navn: 'Chat',
      ikon: CHATIKON,
      vis: chat.finnes,
      handling: etter(() => visGruppesamtale(null)),
      gjeldende: rute.side === 'chat',
      merke: chat.uleste > 0 ? `${chat.uleste} uleste` : undefined,
    },
    {
      id: 'forslag',
      navn: 'Endringsforslag',
      ikon: 'foresla',
      adresse: forslagsadresse(),
      gjeldende: rute.side === 'forslag',
      merke: tilMeg > 0 ? `${tilMeg} til deg` : undefined,
    },
  ]

  const apputvikling: Menypunkt = {
    id: 'apputvikling',
    navn: 'Apputvikling',
    ikon: 'ideoppgaver',
    undermeny: {
      navn: 'Apputvikling',
      avsnitt: [
        {
          id: 'apputvikling',
          punkter: [
            { id: 'ideer', navn: 'Idéer for appen', ikon: 'idea', handling: etter(() => apneIdelag('ideer')), markeringer: idemarkeringer(ideer) },
            {
              id: 'oppgaver',
              navn: 'Planlagte oppgaver',
              ikon: 'oppgaver',
              vis: systemarkitekt,
              handling: etter(() => apneIdelag('oppgaver')),
              hint: 'Systemarkitekt',
            },
          ],
        },
      ],
    },
  }

  const administrasjon: Menypunkt = {
    id: 'administrasjon',
    navn: 'Administrasjon',
    ikon: 'shield',
    undermeny: {
      navn: 'Administrasjon',
      avsnitt: [
        {
          id: 'administrasjon',
          punkter: adminvalg(rettigheter).map((v) => ({
            id: v.panel,
            navn: v.tekst,
            ikon: v.ikon,
            handling: etter(() => apneAdminpanel(v.panel)),
            markeringer: admin[v.panel],
          })),
        },
      ],
    },
  }

  // Få bruker den, så den står nederst og dempet. De nyeste føringene hentes
  // alt når pekeren eller fokuset kommer til valget, så loggen som regel står
  // ferdig når den åpnes. Feiler det, prøver loggen igjen selv.
  const endringslogg: Menypunkt = {
    id: 'endringslogg',
    navn: 'Endringslogg',
    ikon: 'history',
    merke: `v${VERSJON}`,
    merkeetikett: `versjon ${VERSJON}`,
    handling: etter(() => visEndringslogg()),
    forhent: () => void hentEndringer(ENDRINGER_PER_SIDE).catch(() => undefined),
  }

  const rot: Menyniva = rensNiva({
    navn: HOVEDMENYEN,
    avsnitt: [
      { id: 'hoved', punkter: hoved },
      { id: 'appen', punkter: [apputvikling, administrasjon] },
      { id: 'om', punkter: [endringslogg], nederst: true },
    ],
  })

  return { rot, markeringer: markeringerINiva(rot) }
}

export type Hovedmenyen = ReturnType<typeof useHovedmenyen>
