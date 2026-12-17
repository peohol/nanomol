/**
 * Koblingene mellom stoffsider og virkestoff i FEST som legges inn med en
 * migrasjon, i stedet for én og én i redigeringen.
 *
 * En kobling er det samme kortet som redigeringen lager (`legemiddelkobling`
 * i panelet «Preparater»): FESTs ID for virkestoffet, og navnet FEST gir det.
 * Den gir siden preparatene, interaksjonene og det andre fra
 * legemiddeldataene (`docs/legemiddeldata.md`). Koblingene er valgt for hånd
 * og kontrollert mot FEST-kopien, aldri av navnelikhet alene; navnet hentes
 * fra FEST når migrasjonen kjøres.
 *
 * Fagsider som lages fra nå, kobles når de lages (`fest` i `ny_fagside`,
 * `docs/kurateringsgrener.md`); her står de som ble laget uten.
 *
 * Modulen brukes av skriptet som lager migrasjonen og av testene, ikke av
 * appen.
 */
import { innlogging, lit } from './import'
import { VERKTOY_FESTKOBLINGER } from '../verktoy/fagsider'
import { stoffslug } from '../domain/stoffregister'

export interface Festkobling {
  /** Navnet på stoffsiden. Har siden flere virkestoff, står den én gang for hvert. */
  side: string
  /** FESTs ID for virkestoffet. Saltene følger med av seg selv. */
  fest_id: string
  /** Hvorfor dette virkestoffet, når det ikke har samme navn som siden. */
  merknad?: string
}

/**
 * Stoffsidene uten analyttkode fra kildene om serumkonsentrasjoner
 * (`supabase/import/stoffsider/`).
 */
export const STOFFSIDE_FESTKOBLINGER: readonly Festkobling[] = [
  { side: 'Atomoksetin', fest_id: 'ID_C6B0601C-B7F9-49F5-B977-01717103A917' },
  { side: 'Fenobarbital', fest_id: 'ID_B5FF582C-3B3D-4EE0-95E5-27C784AF90E4' },
  { side: 'Fenytoin', fest_id: 'ID_009F9FE6-F548-46A5-89EB-26B4D3CBDF23' },
  { side: 'Flunitrazepam', fest_id: 'ID_101A6BCA-98AF-4D0A-B9EF-1917D86B7227' },
  { side: 'Gabapentin', fest_id: 'ID_A46CFA9C-F01A-4F03-AF5C-28A5579898DB' },
  { side: 'Karbamazepin', fest_id: 'ID_8418C9B9-33E9-4757-9224-7D3A76E776B6' },
  { side: 'Ketobemidon', fest_id: 'ID_0BFAF9DC-D8E2-4779-AB7E-2EF0473E4099' },
  { side: 'Levetiracetam', fest_id: 'ID_C0B8977C-98C2-4BAC-8133-49CF59934213' },
  {
    side: 'Litium',
    fest_id: 'ID_36AEA22F-E6BC-4CF0-9A3F-2E9341A7B5F6',
    merknad: 'Litiumion, som litiumsaltene i preparatene er salter av. «Litium» i FEST har ingen preparater.',
  },
  { side: 'Metylfenidat', fest_id: 'ID_6CACB000-6973-4B2F-9C99-4C1A3DD58F25' },
  { side: 'Okskarbazepin', fest_id: 'ID_4F71C73E-B25D-404B-9835-3C3DF9D89231' },
  { side: 'Petidin', fest_id: 'ID_512D22D6-CA39-4D2B-B6FC-012A0241529A' },
  { side: 'Sertindol', fest_id: 'ID_79EE8CA6-168F-444A-9C83-2F6110A42CF0' },
  { side: 'Topiramat', fest_id: 'ID_A8E3BC2D-A60C-4AA6-B069-5D09BC84ADE0' },
  {
    side: 'Valproat',
    fest_id: 'ID_A61E2EDC-D6B4-4E52-89F4-3D10F0E03E38',
    merknad: 'Valproinsyre, som natriumvalproat og divalproeksnatrium er salter av.',
  },
]

/**
 * Amfetaminsiden (AMF1): referanseområdet gjelder deksamfetamin og
 * lisdeksamfetamin, ikke racemisk amfetamin (`supabase/import/tdm/AMF1.json`).
 */
export const AMFETAMIN_FESTKOBLINGER: readonly Festkobling[] = [
  {
    side: 'Amfetamin',
    fest_id: 'ID_94B3D11A-B6E3-4139-8F0E-8FE9B5B12D62',
    merknad: 'Deksamfetamin, med saltene i Attentin, Dexatin og Dexfarm.',
  },
  {
    side: 'Amfetamin',
    fest_id: 'ID_90176257-5082-40EB-9F18-687F7AC07352',
    merknad: 'Lisdeksamfetamin, med saltene i Elvanse og generika.',
  },
]

/**
 * GHB- og ketaminsidene. GHB er det samme stoffet som natriumoksybat, som er
 * legemiddelet. Ketaminsiden viser både racemisk ketamin og esketamin.
 */
export const GHB_KETAMIN_FESTKOBLINGER: readonly Festkobling[] = [
  {
    side: 'GHB',
    fest_id: 'ID_E5DA647E-762B-47A9-AABF-1DF049027829',
    merknad: 'Natriumoksybat, natriumsaltet av GHB, i Xyrem og generika.',
  },
  { side: 'Ketamin', fest_id: 'ID_BE99AE1B-6C05-4E5F-A879-E7251B67947B', merknad: 'Racemisk ketamin (Ketalar, Ketamin Abcur).' },
  { side: 'Ketamin', fest_id: 'ID_6C27065E-76FB-4EEA-B045-DE70AB6D7A06', merknad: 'Esketamin (Ketanest, Spravato).' },
]

/**
 * THC-siden. FEST kaller THC (delta-9-tetrahydrocannabinol) dronabinol.
 * Cannabidiol kobles ikke: da ville siden også vist preparater med bare CBD.
 */
export const THC_FESTKOBLINGER: readonly Festkobling[] = [
  {
    side: 'THC',
    fest_id: 'ID_83377FF5-A0F5-4CB1-9BF3-0606A68958D7',
    merknad: 'Dronabinol, i Sativex (sammen med cannabidiol), Marinol og cannabispreparatene på godkjenningsfritak.',
  },
]

/**
 * Cannabidiolsiden (CBD). Viser Epidyolex, Sativex (sammen med THC) og
 * cannabispreparatene på godkjenningsfritak som inneholder CBD.
 */
export const CBD_FESTKOBLINGER: readonly Festkobling[] = [
  { side: 'Cannabidiol', fest_id: 'ID_FFF3536F-BE29-4191-A09A-ABC119C37984' },
]

/**
 * Rusmiddelkodene som er legemidler (se `RUSMIDLER_INDIKASJONER` i
 * `indikasjoner.ts`). Metadonsiden viser også levometadon, den virksomme
 * enantiomeren, og hydroksybupropion, som bare er en metabolitt, viser
 * preparatene med bupropion.
 */
export const RUSMIDLER_FESTKOBLINGER: readonly Festkobling[] = [
  { side: 'Alprazolam', fest_id: 'ID_0C2B08A1-B726-4C1C-988F-D1DDD0DAACEC' },
  { side: 'Buprenorfin', fest_id: 'ID_F5C79CF4-0293-448F-92E1-B8136F3A138F' },
  { side: 'Diazepam', fest_id: 'ID_30219EB4-5E5B-486A-BC91-3FFC69096ED5' },
  { side: 'Fentanyl', fest_id: 'ID_2EC14444-4ECE-442A-BCBA-40A2173750B3' },
  {
    side: 'Hydroksybupropion',
    fest_id: 'ID_4FE84EA2-FC1B-44A6-8D70-2A118B211697',
    merknad: 'Bupropion: hydroksybupropion er den aktive metabolitten og finnes ikke som legemiddel selv.',
  },
  { side: 'Klonazepam', fest_id: 'ID_76C0CD6C-AFB4-4346-8387-09573B2CDBDD' },
  { side: 'Kodein', fest_id: 'ID_82E89E1B-9C06-4E57-BB4D-AB3DA8B33FD4' },
  { side: 'Metadon', fest_id: 'ID_335943E0-9530-4E09-9A5C-116D9BA35468', merknad: 'Racemisk metadon.' },
  { side: 'Metadon', fest_id: 'ID_7A7394E3-2826-4CDE-8AB1-538BB8DB1AD5', merknad: 'Levometadon (Levopidon).' },
  { side: 'Morfin', fest_id: 'ID_3EAD2C2E-9707-44CF-99A0-1FB6BE599975' },
  { side: 'Nitrazepam', fest_id: 'ID_130EEA0C-93B8-41C6-8938-A7DC9AEDEBCF' },
  { side: 'Oksazepam', fest_id: 'ID_68C8AD1D-5261-42DE-9DBE-E8103D4D7E44' },
  { side: 'Oksykodon', fest_id: 'ID_A6032CF1-3E82-48B3-9D92-937838527447' },
  { side: 'Tapentadol', fest_id: 'ID_54B6DB98-E83E-43AB-A259-BCFE879BBC46' },
  { side: 'Tramadol', fest_id: 'ID_9A7618F7-90F5-44EE-89E8-29BF06A684EA' },
  { side: 'Zolpidem', fest_id: 'ID_9EAED86D-1D9F-458A-B626-DB9EEA5A7731' },
  { side: 'Zopiklon', fest_id: 'ID_8B254174-7197-4AF9-8A78-739A805012BE' },
]

/**
 * Antihypertensivene (`supabase/import/antihypertensiver/`). Sidene heter som
 * stoffet i stoffregisteret.
 */
export const ANTIHYPERTENSIV_FESTKOBLINGER: readonly Festkobling[] = [
  { side: 'Amlodipin', fest_id: 'ID_7747F0C0-30CC-438E-B66F-68C2C14E710F' },
  { side: 'Atenolol', fest_id: 'ID_B7952198-5997-46EB-B182-785CBD0D7007' },
  {
    side: 'Bendroflumetiazid',
    fest_id: 'ID_02AE4CD3-BCA2-487C-974D-20E65AED89B2',
    merknad: 'Finnes i FEST bare sammen med kalium (Centyl med kaliumklorid).',
  },
  { side: 'Bisoprolol', fest_id: 'ID_BED4501F-4CD5-4EE4-98FA-2FB1096EAEF1' },
  { side: 'Bumetanid', fest_id: 'ID_987C2CCC-48D6-4DEB-A68B-0082BF25876A' },
  { side: 'Diltiazem', fest_id: 'ID_F337071D-AA12-4D72-9DA5-CB3AD91D2759' },
  { side: 'Doksazosin', fest_id: 'ID_42781DEA-BCA0-48B5-8DD8-1269B99F2910' },
  { side: 'Enalapril', fest_id: 'ID_5A4991C1-1D06-46A2-9B95-D7C72864CD0E' },
  { side: 'Eplerenon', fest_id: 'ID_D76A9CFA-D219-430B-AD5F-255A9BB6949A' },
  { side: 'Furosemid', fest_id: 'ID_966A96B7-BC79-4152-A555-4C76A2391920' },
  { side: 'Hydroklortiazid', fest_id: 'ID_605B1311-43E9-45BC-83D7-828D4F53C523' },
  { side: 'Irbesartan', fest_id: 'ID_BBC7FCDA-3571-4325-B576-645784F29DC1' },
  {
    side: 'Kandesartan',
    fest_id: 'ID_05B987BF-55BC-4935-9578-9A5AA725B430',
    merknad: 'Kandesartancileksetil, forløperen (prodrug) som omdannes til kandesartan.',
  },
  { side: 'Karvedilol', fest_id: 'ID_646B1EE5-9372-48A6-8E68-2B7C290289CD' },
  { side: 'Labetalol', fest_id: 'ID_1AAC4109-128E-4D4C-B251-23E462DD1B7D' },
  { side: 'Lerkanidipin', fest_id: 'ID_A164C4B8-7BD0-4408-97AE-16E10A14250C' },
  { side: 'Lisinopril', fest_id: 'ID_DCB94A58-2AD7-40B6-A515-7EE19E299F09' },
  { side: 'Losartan', fest_id: 'ID_A3ED2C34-50C9-46E7-9482-5E5B55E2BBC0' },
  { side: 'Metoprolol', fest_id: 'ID_F1A5819E-781F-4ADA-92F6-B009B48750A5' },
  { side: 'Nifedipin', fest_id: 'ID_D2B69C47-BEFE-4345-B4E7-D59049EF41DD' },
  { side: 'Ramipril', fest_id: 'ID_C9D2BF2D-A0F8-46EC-9861-FE58536C8A41' },
  { side: 'Spironolakton', fest_id: 'ID_6F33B108-8842-4D25-9746-6397759275CA' },
  { side: 'Telmisartan', fest_id: 'ID_D4F3353B-CA8D-442D-86DF-C3052BFB4C7F' },
  { side: 'Valsartan', fest_id: 'ID_90CC1E37-24DD-496F-A7F5-D9B8B816E900' },
  { side: 'Verapamil', fest_id: 'ID_DB91861C-E102-47D6-8ED7-F0C118195F67' },
]

/**
 * Kokain- og etanolsidene (`KOKAIN_MDMA_ETANOL_FAGSIDER` i `nyefagsider.ts`),
 * koblet til moderstoffet i FEST, så saltene følger med. MDMA finnes ikke i
 * FEST og kobles ikke. Kontrollert mot FEST-filen fra 8. oktober 2026.
 */
export const KOKAIN_ETANOL_FESTKOBLINGER: readonly Festkobling[] = [
  {
    side: 'Kokain',
    fest_id: 'ID_05E35980-D626-4A37-94CB-EB16E8E80921',
    merknad: 'Med kokainhydroklorid. FEST har bare sykehuspreparater (øyedråper og pulver).',
  },
  {
    side: 'Etanol',
    fest_id: 'ID_3A955613-130E-40CC-8841-24E7B2A32E6D',
    merknad: 'Med kvalitetene FEST fører som salter av etanol (96 %, vannfri, denaturert osv.).',
  },
]

/**
 * De 17 fagsidene for virkestoffene SSE analyserer (`SSE_FAGSIDER` i
 * `nyefagsider.ts`, #868), som ble laget uten kobling (#960). Kontrollert mot
 * FEST-kopien 17.12.2026: alle finnes, ingen er utgått eller et salt av noe
 * annet. Brivaracetam ble koblet i en kurateringsgren 15.12.2026 og står med
 * så migrasjonen ser at koblingen er den samme.
 */
export const SSE_FESTKOBLINGER: readonly Festkobling[] = [
  { side: 'Brivaracetam', fest_id: 'ID_0A5671D8-3663-49C0-91AF-E8190C92469D' },
  {
    side: 'Eslikarbazepin',
    fest_id: 'ID_6FE4D01F-D419-459A-804A-AC79011BC5BC',
    merknad:
      'Eslikarbazepinacetat, som preparatene (Zebinix) står på. «Eslikarbazepin» i FEST er en egen oppføring uten preparater, og ingen av dem fører den andre som salt eller ester.',
  },
  { side: 'Etosuksimid', fest_id: 'ID_7098F7AE-65C2-4DA6-A183-EAB2D30B8C1C' },
  { side: 'Felbamat', fest_id: 'ID_A5678E70-6696-417E-A858-325845AAACE3' },
  { side: 'Fenfluramin', fest_id: 'ID_C3460F71-C44E-451A-9E1F-F0373C343E31' },
  { side: 'Klobazam', fest_id: 'ID_C3744127-03C0-4FF0-A4D3-F48DE6EDB012' },
  { side: 'Lakosamid', fest_id: 'ID_99090935-9315-402B-94D3-AD01CA65E867' },
  { side: 'Perampanel', fest_id: 'ID_CEEA7C60-3B26-413D-944D-74D551E750CA' },
  { side: 'Pregabalin', fest_id: 'ID_9761B95A-2515-4E51-BD52-BA8ABBA0B565' },
  { side: 'Primidon', fest_id: 'ID_D268C451-8906-42D9-B9FF-D0FAB5825A90' },
  {
    side: 'Retigabin',
    fest_id: 'ID_B959B82F-DAF7-447F-9D49-3E14044F188B',
    merknad: 'Riktig virkestoff, men FEST har ingen preparater (Trobalt er avregistrert); siden sier det.',
  },
  { side: 'Rufinamid', fest_id: 'ID_D6E85995-2BBF-4691-AEAF-B800FD904190' },
  { side: 'Senobamat', fest_id: 'ID_6E342BBB-FF7C-4908-B1A6-A83E41EA1D88' },
  { side: 'Stiripentol', fest_id: 'ID_F91F6210-8EF0-4897-9377-C307CDE9877A' },
  { side: 'Sultiam', fest_id: 'ID_1092358B-B776-4BB7-BACD-4D016729D722' },
  { side: 'Tiagabin', fest_id: 'ID_AE407A04-3FA3-412B-8AB5-A070ADD9B80B' },
  { side: 'Zonisamid', fest_id: 'ID_699024C2-9267-4996-9F13-650FA3CA2ADE' },
]

/**
 * Koblinger som alt er vedtatt i en tidligere import, men aldri ble lagt inn
 * fordi siden hadde et annet navn da den ble kjørt. Hydroksybupropion het
 * etter analytten til 29.09.2026, dagen etter `rusmidler_fest_kobling`.
 */
export const ETTERSLEPTE_FESTKOBLINGER: readonly Festkobling[] = RUSMIDLER_FESTKOBLINGER.filter((k) => k.side === 'Hydroksybupropion')

/** Hver import av koblinger, i rekkefølge, med navnet migrasjonen fikk. */
export const FESTKOBLINGSIMPORTER: readonly { migrasjon: string; koblinger: readonly Festkobling[] }[] = [
  { migrasjon: 'stoffsider_fest_kobling', koblinger: STOFFSIDE_FESTKOBLINGER },
  { migrasjon: 'amfetamin_fest_kobling', koblinger: AMFETAMIN_FESTKOBLINGER },
  { migrasjon: 'ghb_ketamin_fest_kobling', koblinger: GHB_KETAMIN_FESTKOBLINGER },
  { migrasjon: 'thc_fest_kobling', koblinger: THC_FESTKOBLINGER },
  { migrasjon: 'cbd_fest_kobling', koblinger: CBD_FESTKOBLINGER },
  { migrasjon: 'rusmidler_fest_kobling', koblinger: RUSMIDLER_FESTKOBLINGER },
  { migrasjon: 'antihypertensiver_fest_kobling', koblinger: ANTIHYPERTENSIV_FESTKOBLINGER },
  { migrasjon: 'verktoy_fest_kobling', koblinger: VERKTOY_FESTKOBLINGER },
  { migrasjon: 'kokain_etanol_fest_kobling', koblinger: KOKAIN_ETANOL_FESTKOBLINGER },
  { migrasjon: 'sse_fest_kobling', koblinger: [...SSE_FESTKOBLINGER, ...ETTERSLEPTE_FESTKOBLINGER] },
]

/** Kilden revisjonene får i historikken. */
export const FESTKOBLINGSKILDE = 'Koblet til virkestoffet i FEST'

/**
 * SQL-en som legger inn koblingene, som administratoren `admin`, publisert:
 * ett kort per side, med virkestoffene i den rekkefølgen de står, og navnene
 * FEST gir dem. Siden finnes etter nøkkelen navnet gir (`stoffslug`), ikke
 * etter navnet. Reglene er de samme som for appen og agentene
 * (`intern.festkoblingsdata` og `intern.koble_side_til_fest`, migrasjonen
 * `festkobling_ved_opprettelse`): finnes ett av virkestoffene ikke, er det
 * utgått eller et salt, hoppes hele siden over, så en kobling med flere
 * virkestoff aldri blir halv. Den hopper også over en side som ikke er
 * publisert, en som alt har en annen kobling eller et upublisert utkast til
 * den, og en med en aktiv kurateringsgren (den kobles i grenen eller i samråd
 * med Fag, `docs/kurateringsgrener.md`). Hver side får en melding om hva som
 * skjedde, og til slutt en oppsummering. En side som alt har nøyaktig denne
 * koblingen, er uendret, så migrasjonen kan kjøres igjen uten å gjøre noe.
 * Uten administratoren gjør den ingenting, som i testdatabasen.
 *
 * Migrasjonene til og med `kokain_etanol_fest_kobling` ble laget med
 * tidligere utgaver (etter sidens navn, og med det som fantes av
 * virkestoffene); de står som de ble kjørt.
 */
export function festkoblingSql(koblinger: readonly Festkobling[], admin: string): string {
  const rader = koblinger.map((k, i) => `      (${lit(stoffslug(k.side))}, ${lit(k.fest_id)}, ${i})`).join(',\n')
  return `-- Fagsidene kobles til virkestoffene i FEST
do $kobling$
declare
  administrator uuid;
  forfatter public.profiles;
  k record;
  side uuid;
  data jsonb;
  utfall text;
  koblet integer := 0;
  uendret integer := 0;
  hoppet integer := 0;
begin
${innlogging(admin, 'hopp over')}
  select * into forfatter from public.profiles p where p.id = administrator;
  perform set_config('far.revisjonskilde', ${lit(FESTKOBLINGSKILDE)}, true);

  for k in
    select t.nokkel, array_agg(t.fest_id order by t.nr) as fest_ider
    from (values
${rader}
    ) as t(nokkel, fest_id, nr)
    group by t.nokkel
    order by min(t.nr)
  loop
    side := (
      select i.objekt_id from public.infosider i
      where i.tilstand = 'publisert' and i.slug = k.nokkel
        and not exists (select 1 from public.stoffstatus x where x.stoff = i.slug and x.status in ('papirkurv', 'fjernet'))
    );
    if side is null then
      raise notice '%: hoppet over, fant ingen publisert fagside med nøkkelen.', k.nokkel;
      hoppet := hoppet + 1;
      continue;
    end if;
    if exists (select 1 from kuratering.grener g where g.infoside = side and kuratering.er_aktiv(g.status)) then
      raise notice '%: hoppet over, siden har en aktiv kurateringsgren.', k.nokkel;
      hoppet := hoppet + 1;
      continue;
    end if;
    begin
      data := intern.festkoblingsdata(jsonb_build_object('fest_id', to_jsonb(k.fest_ider)));
      utfall := intern.koble_side_til_fest(side, data, forfatter);
    exception when sqlstate '22023' or sqlstate 'PT404' or sqlstate 'PT409' then
      raise notice '%: hoppet over, %', k.nokkel, sqlerrm;
      hoppet := hoppet + 1;
      continue;
    end;
    raise notice '%: %.', k.nokkel, case utfall when 'uendret' then 'har alt denne koblingen' else 'koblet' end;
    if utfall = 'uendret' then uendret := uendret + 1; else koblet := koblet + 1; end if;
  end loop;
  raise notice 'Koblet % sider, % hadde alt koblingen, % ble hoppet over.', koblet, uendret, hoppet;
end
$kobling$;`
}
