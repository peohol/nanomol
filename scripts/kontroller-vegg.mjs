/**
 * Kontrollerer at innloggingsveggen faktisk står.
 *
 * Veggen virker bare så lenge det kliniske innholdet ligger i den pakken
 * kanten beskytter. Drar en fremtidig endring noe av det ut i den åpne delen
 * — for eksempel ved at innloggingssiden kommer til å importere en klinisk
 * modul — ville veggen stått igjen som en tom gest, uten at noe så feil ut.
 *
 * Kontrollen leser av kildekartene hvilke moduler som faktisk havnet i hver
 * pakke, og snur bevisbyrden: egen kode utenfor veggen må stå oppført her med
 * en grunn. Alt annet feiler. En ny modul er dermed beskyttet fra den blir
 * til, uansett hva den heter og hvor den ligger — det er bare veien ut som
 * krever et bevisst valg.
 *
 * Kjøres som siste ledd i `npm run build`, også på Vercel: blir delingen
 * feil, feiler byggingen i stedet for at appen legges ut åpen.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * Node kjører dette skriptet direkte etter Vite-bygget og kan derfor ikke
 * importere TypeScript-kilden på alle støttede Node-versjoner. Les den ene
 * byggekonstanten fra kilden i stedet for å duplisere den her.
 */
function lesKliniskPakkenavn() {
  const kilde = readFileSync(fileURLToPath(new URL('../src/auth/vegg.ts', import.meta.url)), 'utf8')
  const treff = kilde.match(/export const KLINISK_PAKKE\s*=\s*['"]([^'"]+)['"]/)
  if (!treff?.[1]) throw new Error('Fant ikke KLINISK_PAKKE i src/auth/vegg.ts')
  return treff[1]
}

const KLINISK_PAKKE = lesKliniskPakkenavn()

/**
 * Egne moduler som har lov til å ligge utenfor veggen, med grunnen til det.
 * Dette er den eneste veien ut. En modul hører hjemme her bare hvis den
 * trengs før innlogging og ikke bærer klinisk innhold — altså ingen
 * analyttnavn, enheter, terskler, formler, fortolkningsregler eller
 * kommentartekster, verken direkte eller gjennom det den importerer.
 */
export const APNE_MODULER = new Map(
  Object.entries({
    'inngangen og økten, som avgjør om resten i det hele tatt lastes': [
      'src/main.tsx',
      'src/auth/klient.ts',
      'src/auth/api.ts',
      'src/auth/okt.tsx',
      'src/auth/mellomlager.ts',
      'src/auth/oktskifte.ts',
      'src/auth/tilgangsstans.ts',
      // Hvor lenge økten varer («Hold meg innlogget», #731).
      'src/auth/oktlagring.ts',
      'src/domain/tilgang.ts',
      'src/components/konto/Port.tsx',
      // Et nytt forsøk når den kliniske delen ikke lot seg hente ved oppstarten.
      'src/oppdatering/nylasting.ts',
      // Hentingen av den kliniske delen, og av sidene i den, først når de trengs.
      'src/oppdatering/senere.ts',
    ],
    'varslene om nye chatmeldinger på enheten, som avsluttes ved utlogging (docs/chatvarsler.md); ingen faglig innhold': [
      'src/chatvarsler/api.ts',
      'src/chatvarsler/enhet.ts',
      // Bindingen til kontoen som er logget inn, fjernet ved utlogging (#805).
      'src/chatvarsler/binding.ts',
      // Abonnementet lagres bare med innloggingen til kontoen som slo på.
      'src/auth/kontobundet.ts',
      'src/auth/annenkonto.ts',
      // Innloggingssiden sier fra om varsler som står igjen i nettleseren.
      'src/components/varsler/Uavklartevarsler.tsx',
      'src/enhetsvarsler/feiltekst.ts',
      // Hvilke nettlesere som ikke tilbys varsler (docs/databehandlere.md §2.4).
      'supabase/functions/_delt/pushtjenester.ts',
    ],
    'skjermbildene en bruker møter før innlogging er fullført': [
      'src/components/konto/Innlogging.tsx',
      // Innloggingen med engangskode (#731): modusen siden følger, kodelengden og ventetiden, og hva en gyldig e-postadresse er.
      'src/auth/innloggingsmodus.ts',
      'supabase/functions/_delt/engangskode.ts',
      'supabase/functions/_delt/epost.ts',
      // Meldingene innloggingen gir, og oppslaget én gang per sidevisning (modusen, piloten).
      'src/auth/meldinger.ts',
      'src/auth/sidevisningsoppslag.ts',
      // Innloggingen med tilgangsnøkkel (#736, docs/tilgangsnokler.md): piloten, domenet og kallet til Auth.
      'src/auth/tilgangsnokler.ts',
      'supabase/functions/_delt/tilgangsnokkel.ts',
      // Godkjenningen av en ny nøkkel i klientens nettkall (bare ved registrering, etter innlogging).
      'src/auth/nokkelgodkjenning.ts',
      // Innloggingen med mobilen (#757, docs/mobilinnlogging.md): PC-ens forespørsel, QR-koden og krypteringen.
      'src/auth/mobilinnlogging.ts',
      'src/components/konto/Mobilinnlogging.tsx',
      'supabase/functions/_delt/mobilinnlogging.ts',
      'supabase/functions/_delt/base64url.ts',
      'src/components/konto/Forstegangsoppsett.tsx',
      'src/components/konto/Felt.tsx',
      'src/components/konto/Avatar.tsx',
      'src/components/konto/Logomerke.tsx',
      'src/components/konto/Bildevelgerlast.tsx',
      'src/components/konto/Bildevelger.tsx',
      'src/auth/bilde.ts',
    ],
    'felles grensesnittdeler uten faglig innhold': [
      'src/components/Button.tsx',
      // Venteindikatoren, ved oppstarten og i laget som sperrer appen (docs/venteindikator.md).
      'src/components/venting/Venteindikator.tsx',
      'src/components/venting/kurve.ts',
      'src/components/venting/Ventefelt.tsx',
      'src/components/konto/Oppstart.tsx',
      'src/components/venting/Ventelag.tsx',
      'src/components/venting/ventelag.ts',
      'src/hooks/useForsinket.ts',
      'src/components/Tips.tsx',
      'src/components/Shortcut.tsx',
      'src/components/Ikonknapp.tsx',
      'src/components/ikon/Ikon.tsx',
      'src/components/ikon/register.ts',
      'src/components/toppmeny/Temaknapp.tsx',
      'src/domain/tipsplassering.ts',
      'src/domain/systemvalg.ts',
      'src/hooks/useSystemvalg.ts',
      'src/hooks/useShortcutVisibility.tsx',
      'src/hooks/useOverlag.ts',
    ],
    'meldingen om en ny versjon, som også skal nå den som står på innloggingssiden': [
      'src/components/Oppdateringsmelding.tsx',
      'src/oppdatering/versjon.ts',
      'src/oppdatering/byggopplysninger.ts',
      // Versjonene til bygget, beregnet når det bygges (vite.config.ts); endringsloggen ligger i en egen modul bak veggen.
      'virtual:ousfar-bygg',
      'src/oppdatering/sider.ts',
      'src/oppdatering/bevaring.ts',
      'src/oppdatering/Bevaring.tsx',
      'src/oppdatering/forberedelse.ts',
      'src/hooks/useJevnligSjekk.ts',
      // Når fanen sist ble brukt (tast, trykk, peker), for klokka i useJevnligSjekk; bare et tidspunkt.
      'src/hooks/bruk.ts',
    ],
    'reglene for brukernavn og passord, delt med Edge-funksjonene': [
      'supabase/functions/_delt/brukernavn.ts',
      'supabase/functions/_delt/passord.ts',
      'supabase/functions/_delt/profil.ts',
    ],
    'appens navn og adresser, som innloggingssiden viser (docs/nanomol-navnebytte.md)': ['supabase/functions/_delt/identitet.ts'],
  }).flatMap(([grunn, stier]) => stier.map((sti) => [sti, grunn])),
)

/**
 * Laboratoriets egne data, som ikke skal ligge i noen pakke, heller ikke bak
 * veggen: analyttkatalogen står per fagmiljø i databasen og hentes for
 * fagmiljøet fortolkningen gjelder (P4c, docs/fagmiljoer.md, «Analyttkatalogen
 * per fagmiljø»). Lå OUS sin katalog i pakken, ville den kunnet bli brukt i et
 * annet fagmiljø. Filene er importgrunnlaget for skriptene og testene.
 */
export const LABORATORIEDATA = new Map(
  Object.entries({
    'importgrunnlaget for analyttkatalogen til OUS Klinisk farmakologi': [
      'src/domain/ouskatalog.ts',
      'src/domain/analytes.ts',
      'src/data/analytter.json',
      'src/data/antihypertensiver.json',
      'src/data/aliaser.json',
      'src/data/analyttkoblinger.json',
    ],
  }).flatMap(([grunn, stier]) => stier.map((sti) => [sti, grunn])),
)

/**
 * Tekstbiter som bare finnes i det kliniske innholdet. En ekstra skanse, i
 * tilfelle innhold skulle komme inn en vei kildekartene ikke viser.
 */
export const KLINISKE_SPOR = ['Referanseområde', 'ringegrense', 'Paroksetin', 'THC-syre']

/** `../../src/domain/valg.ts` → `src/domain/valg.ts`. */
export function ryddSti(kilde) {
  return kilde.replace(/^(\.\.\/)+/, '')
}

/**
 * De kliniske pakkene en pakke importerer direkte (`import … from`,
 * `import "…"`, `export … from`), ikke dem den henter når de trengs
 * (`import("…")`).
 */
export function statiskeKliniskeImporter(innhold) {
  const monster = new RegExp(String.raw`\b(?:import|export)\s*(?:[^'"();]*?\bfrom\s*)?["']\./(${KLINISK_PAKKE}-[^'"]+)["']`, 'g')
  return [...new Set([...innhold.matchAll(monster)].map((treff) => treff[1]))]
}

/** Alt som ikke er hentet inn utenfra, er vårt eget og skal bak veggen. */
function erEgenKode(sti) {
  return !sti.includes('node_modules/')
}

/**
 * Selve regelen, skilt fra lesingen av `dist/` så den kan prøves ut.
 *
 * `beskyttede` er navnene på de kliniske pakkene, `apne` resten. For hver åpen
 * pakke oppgis modulene den er satt sammen av og teksten som utleveres;
 * `kilder: null` betyr at kildekartet manglet, og da vet vi ingenting.
 * `beskyttedeKilder` er de samme opplysningene for de kliniske pakkene, som
 * heller ikke skal ha laboratoriets data i seg ({@link LABORATORIEDATA}).
 */
export function kontroller({ beskyttede, apne, beskyttedeKilder = [] }) {
  const feil = []
  const brukteUnntak = new Set()

  // Hoveddelen, og én pakke for hver side appen henter når den vises
  // (`src/oppdatering/senere.ts`). Alle begynner med det samme navnet.
  if (beskyttede.length === 0) {
    feil.push(`Fant 0 kliniske pakker (ventet minst én som begynner med «${KLINISK_PAKKE}-»).`)
  }

  for (const { navn, kilder } of [...beskyttedeKilder, ...apne]) {
    for (const kilde of kilder ?? []) {
      const sti = ryddSti(kilde)
      if (LABORATORIEDATA.has(sti)) feil.push(`${sti} ligger i ${navn}: ${LABORATORIEDATA.get(sti)} hører ikke hjemme i appen.`)
    }
  }

  for (const { navn, kilder, innhold } of apne) {
    // Uten kildekart vet vi ikke hva pakken består av, og kan ikke si at
    // veggen står. Da skal kontrollen feile, ikke gå stille gjennom.
    if (!kilder) {
      feil.push(`Mangler kildekart for ${navn}; kan ikke kontrollere hva pakken inneholder.`)
      continue
    }

    for (const kilde of kilder) {
      const sti = ryddSti(kilde)
      if (!erEgenKode(sti)) continue
      if (APNE_MODULER.has(sti)) {
        brukteUnntak.add(sti)
        continue
      }
      feil.push(`${sti} ligger i ${navn}, som utleveres uten innlogging.`)
    }

    for (const spor of KLINISKE_SPOR) {
      if (innhold?.includes(spor)) {
        feil.push(`«${spor}» står i ${navn}, som utleveres uten innlogging.`)
      }
    }

    // En åpen pakke kan hente en klinisk når appen skal vises (`import(…)`),
    // men ikke kreve den for å kjøre: da ville innloggingssiden trengt noe
    // veggen stenger, og kode den trenger, ha havnet bak veggen.
    for (const klinisk of statiskeKliniskeImporter(innhold ?? '')) {
      feil.push(`${navn} krever ${klinisk} for å kjøre, men den ligger bak veggen.`)
    }
  }

  // En oppføring som ikke lenger trengs, skal bort igjen. Ellers vokser hullet
  // i veggen av seg selv, og en modul kan havne utenfor uten at noen tok
  // stilling. Bare verdt å si fra om når resten stemmer.
  if (feil.length === 0) {
    for (const sti of APNE_MODULER.keys()) {
      if (!brukteUnntak.has(sti)) {
        feil.push(`${sti} står oppført som åpen, men ligger ikke utenfor veggen. Fjern oppføringen.`)
      }
    }
  }

  return { feil: [...new Set(feil)], brukteUnntak }
}

/** Leser pakkene byggingen la igjen, slik `kontroller` vil ha dem. */
function lesBygget(mappe) {
  const filer = readdirSync(mappe).filter((navn) => navn.endsWith('.js'))
  const pakke = (navn) => ({
    navn,
    kilder: existsSync(`${mappe}/${navn}.map`)
      ? (JSON.parse(readFileSync(`${mappe}/${navn}.map`, 'utf8')).sources ?? [])
      : null,
    innhold: readFileSync(`${mappe}/${navn}`, 'utf8'),
  })
  const beskyttede = filer.filter((navn) => navn.startsWith(`${KLINISK_PAKKE}-`))
  return {
    beskyttede,
    beskyttedeKilder: beskyttede.map(pakke),
    apne: filer.filter((navn) => !navn.startsWith(`${KLINISK_PAKKE}-`)).map(pakke),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const bygget = lesBygget(fileURLToPath(new URL('../dist/assets', import.meta.url)))
  const { feil, brukteUnntak } = kontroller(bygget)

  if (feil.length > 0) {
    console.error('\nInnloggingsveggen holder ikke:\n')
    for (const linje of feil) console.error(`  • ${linje}`)
    console.error(
      '\nEgen kode utenfor veggen må stå oppført i APNE_MODULER i dette' +
        '\nskriptet, med en grunn. Trengs modulen ikke før innlogging, hører den' +
        '\nhjemme bak veggen i stedet. Se src/auth/vegg.ts.\n',
    )
    process.exit(1)
  }

  console.log(
    `Innloggingsveggen står: de ${bygget.beskyttede.length} kliniske pakkene er beskyttet, og de ${bygget.apne.length}` +
      ` åpne pakkene inneholder bare de ${brukteUnntak.size} modulene som er ført opp som åpne.`,
  )
}
