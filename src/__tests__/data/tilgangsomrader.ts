/**
 * Hvilken del av P2 hver datainngang hører til (docs/p2-0-forberedelse.md,
 * docs/ousfar-nasjonal-p0-kartlegging.md §6.1):
 *
 * - `a` faginnhold og kliniske regler, med de felles kildedataene fagsidene viser;
 * - `b` samhandling og varsler: diskusjoner, idéer, oppgaver, varsler, direktelenker, grupper (P6),
 *   direktemeldinger (D5) og varslene om dem på enheten (push), og nanomeldingene;
 * - `c` profiler og bilder (alt i Supabase sitt `storage`), og det andre som bare er brukerens eget
 *   (innstillinger, favoritter);
 * - `d` stoffregisteret og administrasjon: synker, kildesaker, verktøysperrer,
 *   kuratering, fagmiljøer og tilgang, med funksjonsbryterne og testmiljøene (#598).
 *
 * Inngangene er tabellene og visningene nettleseren når, og funksjonene den
 * kan kalle. Reglene gjelder navnet (`skjema.tabell` eller funksjonens
 * signatur) og prøves i rekkefølge; første treff vinner.
 * `tilgangsinnganger.test.ts` stopper en inngang ingen regel treffer, så en ny
 * tabell eller funksjon må plasseres før den kommer inn.
 */
export const OMRADER = {
  a: 'Faginnhold og kliniske regler',
  b: 'Samhandling og varsler',
  c: 'Profiler og bilder',
  d: 'Stoffregister og administrasjon',
} as const

export type Omrade = keyof typeof OMRADER

export const OMRADEREGLER: readonly (readonly [Omrade, RegExp])[] = [
  ['c', /^(public\.profiles|public\.brukerinnstillinger)\b|^storage\.|^profiles_|^(min_profil|mine_synlige_profiler|brukeroversikt|profilkortdetaljer)\(|stoffavoritt|stilling/],
  ['b', /diskusjon|(^|[_.])ide(er|kommentarer|hjerter|besok|oversikt|traad|arkiv|_|\()|oppgave|varsl|direktelenke|grupp|^forsideoppsummering\(|direkte|chatvalg|chataktivitet|blokker|aktive_motparter|pushabonnement|enhetsvarsel|nanomelding|nanosamtale|nanoforfatter|^fjern_tekst\(/],
  ['d', /stoffkategori|stoffplassering|stoffstatus|stoffregister|stoffpapirkurv|plasser_stoff|(arkiver|slett|gjenopprett)_stoff/],
  ['d', /fagmiljo|personal_|vaktforesporsel|medlemskap|systemrolle|systemarkitekt|tilgang|administrator|passord|konto|(sett|endre)_rolle|endre_epost|innloggingsmodus|nokkelregistrering|mobilinnlogging|redaktoransvar|funksjon|testmiljo/],
  ['d', /datakilder|_status\(|fagsak|kildeovervak|verktoysperre|kuratering|autoerstatt|endringsagent|brukernavn|epost_er_gyldig|intern_auth_domene|er_admin|rettigheter/],
  [
    'a',
    /ressursomfang|utkast|revisjon|objekt|regelsett|regler|kommentar|referans|infosider|innhold|scenari|thc_|be_urin_|laborator|analytt|stoff|sideversjon|bivirkning|kjemi|cpic|cypinfo|farmakogenetikk|legemid|interaksjon|preparat|virkestoff|sokedata|endringslogg|maleenhet|historikk|forslag|presisering/,
  ],
]

/** Området inngangen hører til, eller `null` når ingen regel treffer. */
export function omradeFor(inngang: string): Omrade | null {
  return OMRADEREGLER.find(([, regel]) => regel.test(inngang))?.[0] ?? null
}
