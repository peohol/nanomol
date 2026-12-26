/**
 * Rekkevidden til hver ressurs i OUSFAR: P4a, klassifiseringen i
 * docs/ousfar-nasjonal-p0-kartlegging.md §3.
 *
 * Objektene (fagsider, kort, referanser, regelsett, kommentarer) har
 * rekkevidden sin per rad i `ressursomfang`, satt av regelen
 * `intern.ressursomfang_for`. Her står resten: hver tabell og visning i
 * databasen, og de statiske datafilene i klientpakken og repoet.
 * `ressursomfang.test.ts` krever at lista og databasen (og filene) stemmer
 * nøyaktig, slik at ingen ressurs står uten rekkevidde. En ny tabell stopper
 * testen til den står her.
 *
 * Lista beskriver hva ressursen er, ikke hvem som får lese den i dag: det
 * endres først i P2.
 */

export const REKKEVIDDER = {
  /** Rekkevidden står per objekt i `ressursomfang`; tabellen er objektet eller en del av det. */
  objekt: 'per objekt',
  /** Følger rekkevidden til objektet, fagsiden eller siden radene hører til. */
  avledet: 'avledet',
  /** Felles for alle fagmiljøer. */
  felles: 'felles',
  /** Hører til det opprinnelige fagmiljøet, OUS Klinisk farmakologi (D1). */
  lokal: 'lokal',
  /** Den enkelte brukerens egne rader. */
  personlig: 'personlig',
  /** Felles forvaltning: systemarkitektene, OUSFAR Fag eller OUSFAR Verktøy. */
  forvaltning: 'felles forvaltning',
  /** Tilgangsmodellen selv: kontoer, fagmiljøer, roller, rekkevidder og loggen. */
  tilgang: 'tilgang',
  /** Hver rad hører til fagmiljøet den står med (`fagmiljo_id`), og når ingen andre. */
  fagmiljo: 'per fagmiljø',
} as const

export type Rekkevidde = keyof typeof REKKEVIDDER

export interface Klassifisering {
  rekkevidde: Rekkevidde
  /** Hvorfor, med raden i P0 §3 eller det rekkevidden avledes av. */
  grunnlag: string
}

const k = (rekkevidde: Rekkevidde, grunnlag: string): Klassifisering => ({ rekkevidde, grunnlag })

const OBJEKT = (hva: string) => k('objekt', `Del av objektet ${hva}`)
const FAGSIDE = k('avledet', 'Fagsidene er felles (§3)')
const SIDENOKKEL = k(
  'avledet',
  'Fra sidenøkkelen: stoff:/register: felles, fortolkning: lokal (§3), gruppe: gruppen (P6); per rad siden P2b (omfang, fagmiljo_id, gruppe_id)',
)
const IDE = k('avledet', 'De felles idéene og de planlagte oppgavene er felles (§3); en gruppeidé hører til gruppen (gruppe_id, P6b)')
const OFFENTLIG_KILDE = k('felles', 'Offentlig kilde (§3)')

/**
 * Tabellene og visningene, som `skjema.tabell`. `skjema.*` gjelder alle i
 * skjemaet som ikke står for seg.
 */
export const TABELLER: Readonly<Record<string, Klassifisering>> = {
  // Objektene og historikken deres.
  'public.redigerbare_objekter': k('objekt', 'Registeret over objektene'),
  'public.objekttilstander': k('objekt', 'Utkast og publisert per objekt'),
  // P5 B: forslagene følger rekkevidden til ressursen de gjelder, og ses bare av forslagsstilleren og behandlerne.
  'public.endringsforslag': k('avledet', 'P5: følger ressursen forslaget gjelder (fagside eller regelsett); leses bare gjennom funksjonene'),
  'public.endringsforslag_hendelser': k('avledet', 'P5: tidslinjen følger forslaget; leses bare gjennom funksjonene'),
  'public.objektrevisjoner': k('objekt', 'Revisjonene per objekt'),
  'public.objektpubliseringer': k('objekt', 'Publiseringene per objekt'),
  'public.objektstatus': k('objekt', 'Visning per objekt'),
  'public.objekthistorikk': k('objekt', 'Visning per objekt'),
  'public.objektutgaver': k('objekt', 'Visning per objekt'),
  'public.infosider': OBJEKT('infoside'),
  'public.innholdselementer': OBJEKT('innholdselement'),
  'public.referanser': OBJEKT('referanse'),
  'public.laboratorieanalytter': OBJEKT('laboratorieanalytt'),
  'public.analyttkomponenter': OBJEKT('laboratorieanalytt'),
  'public.intervallregelsett': OBJEKT('intervallregelsett'),
  'public.intervallregler': OBJEKT('intervallregelsett'),
  'public.kommentarer': OBJEKT('kommentar'),
  'public.scenarioregelsett': OBJEKT('scenarioregelsett'),
  'public.scenarier': OBJEKT('scenarioregelsett'),
  'public.scenarioanalytter': OBJEKT('scenarioregelsett'),
  'public.scenarioforhold': OBJEKT('scenarioregelsett'),
  'public.scenarioforholdsledd': OBJEKT('scenarioregelsett'),
  'public.scenarioparametere': OBJEKT('scenarioregelsett'),
  'public.scenariopavist': OBJEKT('scenarioregelsett'),
  'public.scenarioplasseringer': OBJEKT('scenarioregelsett'),
  'public.scenarioplasseringskoder': OBJEKT('scenarioregelsett'),
  'public.scenariotekster': OBJEKT('scenarioregelsett'),
  'public.scenariovilkar': OBJEKT('scenarioregelsett'),
  'public.thc_regelsett': OBJEKT('thc_regelsett'),
  'public.thc_bruksmonstre': OBJEKT('thc_regelsett'),
  'public.thc_konsentrasjonsnivaer': OBJEKT('thc_regelsett'),
  'public.thc_kurver': OBJEKT('thc_regelsett'),
  'public.thc_sikkerhetsmarginer': OBJEKT('thc_regelsett'),
  'public.thc_tekstbolker': OBJEKT('thc_regelsett'),

  // Det som hører til objektene eller fagsidene.
  'public.referansekoblinger': k('avledet', 'Objektet som siterer referansen'),
  'public.gjeldende_referansekoblinger': k('avledet', 'Objektet som siterer referansen'),
  'public.referansebruk': k('avledet', 'Objektet som siterer referansen'),
  'public.innholdsendringer': k('avledet', 'Objektene endringen gjelder'),
  'public.innholdshendelser': k('avledet', 'Objektene hendelsen gjelder'),
  'public.sideversjoner': FAGSIDE,
  'public.slettede_stoffsider': FAGSIDE,
  'public.slettede_referanser': k('felles', 'Referansebasen er felles (§3)'),
  'public.stoffsider_uten_kode': FAGSIDE,
  'bivirkninger.*': FAGSIDE,

  // Stoffregisteret og felles oppslag.
  'public.stoffkategorier': k('felles', 'Stoffregisteret er felles (§3)'),
  'public.stoffplasseringer': k('felles', 'Stoffregisteret er felles (§3)'),
  'public.stoffstatus': k('felles', 'Stoffregisteret er felles (§3)'),
  // P4c: analyttkatalogen per fagmiljø, med fagmiljøet per rad (fagmiljo_id). Bare
  // gjennom `les_analyttkatalog()`, for arbeidskonteksten (docs/fagmiljoer.md).
  'public.analyttkatalog_metoder': k('lokal', 'P4c: fagmiljøets analysemetoder, per rad'),
  'public.analyttkatalog_oppforinger': k('lokal', 'P4c: fagmiljøets analyttkatalog, per rad'),
  'public.analyttkatalog_koder': k('lokal', 'P4c: fagmiljøets analyttkoder, per rad'),
  // #562: modellen for benzoylekgonin i urin, høyst én per fagmiljø. Bare gjennom
  // `les_be_urin_modell()`, for arbeidskonteksten (docs/benzoylekgonin-urin.md).
  'public.be_urin_modeller': k('lokal', '#562: fagmiljøets modell for benzoylekgonin i urin, per rad'),
  'public.maleenheter': k('felles', 'Felles oppslag (§2.7)'),
  'public.endringsagenter': k('felles', 'Felles oppslag (§2.7)'),
  'public.autoerstatt_regler': k('felles', 'Felles oppslag (§2.7)'),

  // Samhandling.
  'public.diskusjoner': SIDENOKKEL,
  'public.diskusjonskategorier': SIDENOKKEL,
  'public.diskusjonskommentarer': SIDENOKKEL,
  'public.diskusjonshjerter': SIDENOKKEL,
  'public.diskusjon_skjulte_tekster': SIDENOKKEL,
  'public.diskusjonsklokker': SIDENOKKEL,
  'public.ideer': IDE,
  'public.idekommentarer': IDE,
  'public.idehjerter': IDE,
  'public.oppgaver': k('forvaltning', 'Planlagte oppgaver styres av systemarkitektene (§2.8, D8)'),
  'public.gruppeoppgaver': k('avledet', 'P6b: gruppenes egne oppgaver, per gruppe (gruppe_id); leses bare gjennom funksjonene'),
  'public.gruppechatter': k('avledet', 'P7: én rad per gruppechat (gruppe_id), uten tekst; leses av dem som leser gruppen når chatten er på'),
  'public.gruppemeldinger': k('avledet', 'P7: meldingene i gruppechatten, per gruppe (gruppe_id); leses bare gjennom funksjonene'),
  'public.gruppereaksjoner': k('avledet', 'Reaksjonene i gruppechatten, per melding; bare gjennom funksjonene'),
  'public.gruppechat_lest': k('personlig', 'P7: hvor langt brukeren har lest i chatten; bare gjennom funksjonene'),
  'public.nanosamtaler': k('avledet', 'Nanomeldinger: én rad per samtale (fagmiljo_id, eller ingen for den nasjonale), uten tekst; leses av dem som leser samtalen'),
  'public.nanomeldinger': k('avledet', 'Nanomeldinger: meldingene, per samtale (samtale_id); leses bare gjennom funksjonene, og slettes etter 168 timer'),
  'public.nanoreaksjoner': k('avledet', 'Nanomeldinger: reaksjonene, per melding; bare gjennom funksjonene'),
  'public.nanolest': k('personlig', 'Nanomeldinger: hvilke meldinger brukeren har sett; bare gjennom funksjonene'),
  'public.direktesamtaler': k('personlig', 'D5: én samtale per brukerpar, uten tekst; leses bare av de to deltakerne'),
  'public.direktemeldinger': k('personlig', 'D5: meldingene mellom to brukere; bare gjennom funksjonene, og bare for de to'),
  'public.direktereaksjoner': k('personlig', 'Reaksjonene i direktemeldingene, per melding; bare gjennom funksjonene, og bare for de to'),
  'public.direktesamtale_status': k('personlig', 'D5: egen lesestatus, demping og skjuling per direktesamtale; bare gjennom funksjonene'),
  'public.direktemelding_blokkeringer': k('personlig', 'D5: hvem brukeren har blokkert fra direktemeldinger; bare gjennom funksjonene'),
  'public.chatvalg': k('personlig', 'D5: «Tillat direktemeldinger» og «Vis når jeg er aktiv»; bare gjennom funksjonene'),
  'public.chataktivitet': k('personlig', 'D5: om brukeren har vært aktiv de siste to minuttene; ingen historikk'),
  'public.pushabonnementer': k('personlig', 'Varslene om nye chatmeldinger: brukerens egne enheter; bare gjennom funksjonene'),
  'intern.chatvarselko': k('personlig', 'Varslene om nye chatmeldinger: ID-ene til nye meldinger som skal varsles, brukes aldri etter ti minutter; bare for Edge-funksjonen'),
  'intern.chatvarselutsendinger': k('personlig', 'Varslene om nye chatmeldinger som venter på push-tjenesten: endepunkt, samtale og forsøk, brukes aldri etter ti minutter; bare for Edge-funksjonen'),
  'intern.driftsfiler': k('forvaltning', '#1225: filer driftsskriptene tar vare på mellom kjøringene (historikken til databasemålingen); bare for arbeidsflytene og Management API'),
  'intern.enhetsvarselformal': k('forvaltning', 'Varsler på enheten: formålene, med funksjonen, tilgangen og kontrollen hvert formål har; bare gjennom funksjonene'),
  'public.enhetsvarselvalg': k('personlig', 'Varsler på enheten: brukerens eget valg per formål; bare gjennom funksjonene'),
  'intern.epostko': k('personlig', '#1243: e-poster som venter på å bli sendt til den enkelte (vaktforespørslene), ryddes et døgn etter at de er ferdige; bare for tjenesten'),
  'intern.enhetsvarsler': k('personlig', 'Varsler på enheten: planlagte varsler til den enkelte, ryddes ett døgn etter fristen; bare for formålene og Edge-funksjonen'),

  // Personlig.
  'public.brukerinnstillinger': k('personlig', 'Innstillinger (§3)'),
  'public.visningsfagmiljoer': k('personlig', 'Fagmiljøet en systemarkitekt har valgt å se fortolkningen for, uten medlemskap'),
  'public.stoffavoritter': k('personlig', 'Favoritter (§3)'),
  'public.varsler': k('personlig', 'Varsler (§3); avgrenset også til fagmiljøet (fagmiljo_id, P2b) eller gruppen (gruppe_id, P6) det gjelder'),
  'public.diskusjonsbesok': k('personlig', 'Hva brukeren har lest'),
  'public.idebesok': k('personlig', 'Hva brukeren har lest'),

  // Forvaltning.
  'public.agentprofiler': k('forvaltning', 'KI-agentene'),
  'public.kildefunn': k('forvaltning', 'Kildesaker (§3), OUSFAR Verktøy'),
  'public.kildefunn_hendelser': k('forvaltning', 'Kildesaker (§3), OUSFAR Verktøy'),
  'public.kildefunn_tiltak': k('forvaltning', 'Kildesaker (§3), OUSFAR Verktøy'),
  'public.kildeovervaking_kjoringer': k('forvaltning', 'Kildeovervåkingen, OUSFAR Verktøy'),
  'public.verktoysperrer': k('forvaltning', 'Verktøysperrer (§3), OUSFAR Verktøy'),
  'kuratering.*': k('forvaltning', 'Kurateringsgrenene (§3), OUSFAR Fag'),
  'datakilder.*': k('forvaltning', 'Styringen av datasynkene'),

  // Tilgangsmodellen.
  'public.profiles': k('tilgang', 'Kontoene'),
  // Stillingslista: felles for alle fagmiljøer, endres bare av systemarkitektene (docs/stillinger.md).
  'public.stillingskategorier': k('forvaltning', 'Stillingslista; endres av systemarkitektene'),
  'public.stillinger': k('forvaltning', 'Stillingslista; endres av systemarkitektene'),
  // Stillingen per dag (#602): følger profilen, leses bare av serverens funksjoner.
  'intern.stillingshistorikk': k('tilgang', 'Kontoene: stillingen til hver bruker per dag; bare gjennom serverens funksjoner'),
  'intern.fjernede_stillinger': k('forvaltning', 'Stillingslista: stillinger som er fjernet, men står i stillingshistorikken'),
  'public.kontoreservasjoner': k('tilgang', 'Kontoene'),
  'public.fagmiljoer': k('tilgang', 'P1.1'),
  'public.medlemskap': k('tilgang', 'P1.1'),
  'public.systemroller': k('tilgang', 'P1.1'),
  'public.fagmiljoadministratorer': k('tilgang', 'P1.1'),
  'public.tilgangslogg': k('tilgang', 'P1.1'),
  'public.ressursomfang': k('tilgang', 'P4a: rekkevidden selv'),
  'intern.passordreservasjoner': k('tilgang', 'P1.2a: tilbakestillinger av passord som er i gang'),
  'public.grupper': k('tilgang', 'P6: gruppene, i ett fagmiljø eller på tvers; leses bare gjennom funksjonene'),
  'public.gruppemedlemskap': k('tilgang', 'P6: medlemmene og invitasjonene i gruppene; leses bare gjennom funksjonene'),
  'intern.kontosperrer': k('tilgang', 'P3: kontoene som er sperret i Auth fordi de står uten aktivt medlemskap'),
  'intern.innloggingsmodus': k('tilgang', '#731: hvordan mennesker logger inn (passord, overgang, kode); endres bare med migrasjon'),
  'intern.tekniske_kontoer': k('tilgang', '#731: kontoene automatikken logger inn med passord; endres bare med migrasjon'),
  'intern.epostbekreftelser': k('tilgang', '#731: når postkassen til kontoen sist ble bekreftet med en engangskode; bare for kroken'),
  'intern.epostoverforinger': k('tilgang', '#731: kontoene som fikk en OUS-adresse i overgangen, med den interne adressen, så overføringen kan føres tilbake'),
  'intern.tilgangsnokkel_pilot': k('tilgang', '#736/#757/#779: bryterne for tilgangsnøklene, innloggingen med mobilen og om de gjelder alle medlemmene; endres bare med migrasjon'),
  'intern.nokkelregistreringer': k('tilgang', '#736: åpne registreringer av en ny tilgangsnøkkel etter en fersk innlogging, i ett minutt'),
  'intern.nokkelgodkjenninger': k('tilgang', '#736: nøkkel-ID-en en fersk økt har godkjent for registrering; brukes opp av nøkkelen'),
  'intern.mobilinnlogginger': k('tilgang', '#757: forespørsler om innlogging på en PC med mobilen; hashen av PC-ens hemmelighet og innloggingen kryptert til PC-en, slettes etter ti minutter'),
  'public.funksjoner': k('tilgang', '#598: funksjonene som kan slås av og på per fagmiljø; leses bare gjennom funksjonene'),
  'public.funksjonsbrytere': k('tilgang', '#598: tilstanden til hver funksjon per fagmiljø; leses bare gjennom funksjonene'),
  'public.funksjonsgodkjenninger': k('tilgang', '#598: fagmiljøene en funksjon er godkjent for ordinær bruk i; endres bare med migrasjon fra eierprosjektet'),
  'public.redaktoransvar': k('forvaltning', 'P5: redaktøransvaret for en ressurs, fortolkningen i et fagmiljø eller fagsidene; leses bare gjennom funksjonene'),

  // Personalkalenderen (#616, docs/personal-database.md).
  'personal.*': k('fagmiljo', '#616: personalkalenderen; bare gjennom funksjonene, med funksjonen `personal` og rollen i fagmiljøet'),
  'public.personal_klokker': k(
    'fagmiljo',
    '#631: dørklokken for personalkalenderen, én rad per fagmiljø, måned og slag, uten innhold; leses av dem som har funksjonen `personal` i fagmiljøet, fritaksradene bare av dem som kan gi vaktfritak',
  ),
  'public.personal_foresporselklokker': k(
    'fagmiljo',
    '#1242: dørklokken for vaktforespørslene, én rad per medarbeider, uten innhold; leses bare av kontoene som er medarbeideren',
  ),

  // Offentlige kilder.
  'legemiddeldata.*': OFFENTLIG_KILDE,
  'farmakologiportalen.*': OFFENTLIG_KILDE,
  'cypinfo.*': OFFENTLIG_KILDE,
  'pubchem.*': OFFENTLIG_KILDE,
}

export interface StatiskKlassifisering extends Klassifisering {
  /** Nøklene på toppnivå i en JSON-fil som er lokale når resten er felles. */
  lokaleDeler?: readonly string[]
  /** Beslutningen klassifiseringen venter på; uavklart behandles som lokalt. */
  uavklart?: string
}

const s = (rekkevidde: Rekkevidde, grunnlag: string, mer: Partial<StatiskKlassifisering> = {}): StatiskKlassifisering => ({
  rekkevidde,
  grunnlag,
  ...mer,
})

const OUS_KILDE = s('lokal', 'OUS sitt kildedokument for fortolkningen (§2.5)')
const VERKTOY = s('lokal', 'Verktøyene i verktøymenyen (§3)', { uavklart: 'OUSFAR Verktøy (P0 §9)' })

/**
 * De statiske ressursene, som stier i repoet. Alle filer rett under
 * `src/data/` og `originaldata/` skal stå her; modulene under `src/domain/`
 * med klinisk innhold står i tillegg (P0 §2.5). Lokale filer flyttes til
 * databasen i P4c; et nytt fagmiljøs innhold skal aldri inn her.
 */
export const STATISKE_RESSURSER: Readonly<Record<string, StatiskKlassifisering>> = {
  'src/data/analytter.json': s('lokal', 'OUS sine analyttkoder, metoder og måleområder (§3)'),
  'src/data/antihypertensiver.json': s('lokal', 'OUS sine analyttkoder, metoder og måleområder (§3)'),
  'src/data/aliaser.json': s('lokal', 'Søkeord per analyttkode (§3)'),
  'src/data/analyttkoblinger.json': s('lokal', 'Koblingene fra OUS sine analyttkoder til stoffene (§3); importgrunnlag (P4c)'),
  'src/data/stoffregister.json': s('felles', 'Stoffene er felles (§3); koblingene står i analyttkatalogen (P4c)'),
  'src/data/forbindelser.ts': s('felles', 'Forbindelsesregisteret (§3)'),
  'src/data/faste-grenser.ts': s('felles', 'Forskriftens faste grenser for påvirkning, like for alle (§3)'),
  'src/data/endringslogg.ts': s('felles', 'Appens endringslogg (§3)'),
  'src/data/endringshistorikk.ts': s('felles', 'Appens endringslogg: det frosne arkivet med de eldre føringene (§3)'),
  'src/data/endringer': s('felles', 'Appens endringslogg: én fil per endring etter arkivet (§3)'),
  'src/data/verktoy': VERKTOY,
  'src/verktoy/regler': VERKTOY,
  'src/domain/analyttkatalog.ts': s('felles', 'Formen katalogen har; innholdet står per fagmiljø i databasen (P4c)'),
  'src/domain/ouskatalog.ts': s('lokal', 'Importgrunnlaget for OUS-katalogen (P4c); bare skript og tester, aldri i klientpakken'),
  'src/domain/analytes.ts': s('lokal', 'Leser OUS-filene til importgrunnlaget (P4c); aldri i klientpakken'),
  'src/domain/analysemetoder.ts': s('felles', 'Fargene og filteret; metodene står i katalogen (P4c)'),
  'src/domain/rus.ts': s('felles', 'Rusmodulene slik fortolkningen bruker dem; modulene står i katalogen (P4c)'),
  'src/domain/etg.ts': s('felles', 'Tilfellene av scenarioregelsettet; tekstene står i databasen (P4c)'),
  'src/domain/thc.ts': s('felles', 'Gjenkjenner THC-syremodulen; koden og metoden står i katalogen (P4c)'),
  'src/domain/thcMotor.ts': s('felles', 'Motoren er felles (§3)'),
  'src/domain/thcKurver.ts': s('lokal', 'THC-kurvene er lokale til deling er særskilt godkjent (D4, #374)'),
  'originaldata/kommentarer.pdf': OUS_KILDE,
  'originaldata/Psykofarmaka.pdf': OUS_KILDE,
  'originaldata/THC-COOH.xlsm': s('lokal', 'OUS sitt THC-regneark; lokalt etter D4 (#374)'),
  'originaldata/AHT.docx': OUS_KILDE,
  'originaldata/antihypertensiver.docx': OUS_KILDE,
  'originaldata/rusmidler.md': OUS_KILDE,
}
