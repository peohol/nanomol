-- Bivirkninger for fagsiden «ramipril» fra Triatec – preparatomtale (SPC).
-- Laget av scripts/lag-bivirkningsimport.ts fra importfila; se docs/bivirkninger.md.
select intern.endring_start('claude-monografkurator', '20261207141428_ramipril_triatec_bivirkninger.sql', 'Bivirkninger lagt inn fra Triatec – preparatomtale (SPC)');
select bivirkninger.importer($import${
  "format": "ousfar-bivirkninger/1",
  "stoff": "ramipril",
  "kilde": {
    "nokkel": "ramipril-triatec-tabletter",
    "type": "spc",
    "tittel": "Triatec – preparatomtale (SPC)",
    "preparat": "Triatec 2,5 mg, 5 mg og 10 mg tabletter",
    "innehaver": "Sanofi-Aventis Norge AS",
    "spc_versjon": "23.11.2026",
    "revisjonsdato": "2026-11-23",
    "lenke": "https://produktinformasjon.legemiddelsok.no/preparatomtaler/0000-08066.pdf",
    "kontrollert": "2026-12-07",
    "kontrollert_av": "claude-monografkurator",
    "importert_av": "claude-monografkurator",
    "merknad": "Tabellen i pkt. 4.8, lest ut av PDF-ens ordkoordinater og kontrollert mot sidebildene. Tabellen har fem frekvenskolonner; ingen bivirkninger er oppgitt som svært vanlige, og tabellen har ingen fotnoter."
  },
  "organsystemer": [
    {
      "organsystem": "blod_lymfe",
      "frekvenser": [
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "Eosinofili"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "Redusert antall hvite blodceller (inkludert nøytropeni eller agranulocytose), antall røde blodceller, hemoglobin, antall blodplater"
          ]
        },
        {
          "frekvens": "ikke_kjent",
          "bivirkninger": [
            "Beinmargssvikt",
            "Pancytopeni",
            "Hemolytisk anemi"
          ]
        }
      ]
    },
    {
      "organsystem": "immunsystemet",
      "frekvenser": [
        {
          "frekvens": "ikke_kjent",
          "bivirkninger": [
            "Anafylaktiske eller anafylaktoide reaksjoner",
            "Forhøyet antinukleær antistoff"
          ]
        }
      ]
    },
    {
      "organsystem": "endokrine",
      "frekvenser": [
        {
          "frekvens": "ikke_kjent",
          "bivirkninger": [
            "Uhensiktsmessig utskillelse av antidiuretisk hormon (SIADH-syndrom)"
          ]
        }
      ]
    },
    {
      "organsystem": "stoffskifte",
      "frekvenser": [
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "Økning av serumkalium"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "Anoreksi",
            "Nedsatt appetitt"
          ]
        },
        {
          "frekvens": "ikke_kjent",
          "bivirkninger": [
            "Redusert serumnatrium"
          ]
        }
      ]
    },
    {
      "organsystem": "psykiatriske",
      "frekvenser": [
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "Nedstemthet",
            "Angst",
            "Nervøsitet",
            "Rastløshet",
            "Søvnforstyrrelse, inkludert somnolens"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "Forvirring"
          ]
        },
        {
          "frekvens": "ikke_kjent",
          "bivirkninger": [
            "Endret oppmerksomhet"
          ]
        }
      ]
    },
    {
      "organsystem": "nevrologiske",
      "frekvenser": [
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "Hodepine",
            "Svimmelhet"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "Vertigo",
            "Parestesi",
            "Ageusia",
            "Dysgeusi"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "Tremor",
            "Balanseforstyrrelse"
          ]
        },
        {
          "frekvens": "ikke_kjent",
          "bivirkninger": [
            "Cerebral iskemi inkludert iskemisk slag og transitoriske iskemiske anfall",
            "Svekkede psykomotoriske evner",
            "Brennende følelse",
            "Endret luktesans"
          ]
        }
      ]
    },
    {
      "organsystem": "oye",
      "frekvenser": [
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "Synsforstyrrelser inkludert sløret syn"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "Konjunktivitt"
          ]
        }
      ]
    },
    {
      "organsystem": "ore_labyrint",
      "frekvenser": [
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "Svekket hørsel",
            "Tinnitus"
          ]
        }
      ]
    },
    {
      "organsystem": "hjerte",
      "frekvenser": [
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "Myokardiskemi inkludert angina pectoris eller hjerteinfarkt",
            "Takykardi",
            "Arytmi",
            "Hjertebank",
            "Perifert ødem"
          ]
        }
      ]
    },
    {
      "organsystem": "kar",
      "frekvenser": [
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "Hypotensjon",
            "Ortostatisk blodtrykksfall",
            "Synkope"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "Rødme"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "Vaskulær stenose",
            "Hypoperfusjon",
            "Vaskulitt"
          ]
        },
        {
          "frekvens": "ikke_kjent",
          "bivirkninger": [
            "Raynauds fenomen"
          ]
        }
      ]
    },
    {
      "organsystem": "respirasjon",
      "frekvenser": [
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "Ikke-produktiv kilende hoste",
            "Bronkitt",
            "Sinusitt",
            "Dyspné"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "Bronkospasme inkludert forverret astma",
            "Tett nese"
          ]
        }
      ]
    },
    {
      "organsystem": "gastrointestinale",
      "frekvenser": [
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "Gastrointestinal inflammasjon",
            "Forstyrrelser i fordøyelsen",
            "Abdominalt ubehag",
            "Dyspepsi",
            "Diaré",
            "Kvalme",
            "Oppkast"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "Pankreatitt (fatale tilfeller er blitt rapportert i uvanlige tilfeller med ACE-hemmere)",
            "Forhøyet nivå av pankreasenzymer",
            "Angioødem i tynntarm",
            "Smerter i øvre buk, inkludert gastritt",
            "Forstoppelse",
            "Munntørrhet"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "Glossitt"
          ]
        },
        {
          "frekvens": "ikke_kjent",
          "bivirkninger": [
            "Aftøs stomatitt"
          ]
        }
      ]
    },
    {
      "organsystem": "lever_galle",
      "frekvenser": [
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "Økt nivå av leverenzym og/eller konjugert bilirubin"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "Kolestatisk ikterus",
            "Hepatocellulær skade"
          ]
        },
        {
          "frekvens": "ikke_kjent",
          "bivirkninger": [
            "Akutt leversvikt",
            "Kolestatisk eller cytolytisk hepatitt (unntaksvis fatalt)"
          ]
        }
      ]
    },
    {
      "organsystem": "hud",
      "frekvenser": [
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "Utslett, særlig makulopapulær"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "Angioødem; i svært sjeldne tilfeller kan luftveisobstruksjonen som skyldes angioødem ha et fatalt utfall",
            "Kløe",
            "Hyperhidrose"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "Eksfoliativ dermatitt",
            "Urtikaria",
            "Onykolyse"
          ]
        },
        {
          "frekvens": "svaert_sjeldne",
          "bivirkninger": [
            "Fotosensitivitetsreaksjon"
          ]
        },
        {
          "frekvens": "ikke_kjent",
          "bivirkninger": [
            "Toksisk epidermal nekrolyse",
            "Stevens-Johnsons syndrom",
            "Erythema multiforme",
            "Pemfigus",
            "Forverret psoriasis",
            "Psoriasislignende dermatitt",
            "Pemfigoid eller lichenoid eksantem eller enantem",
            "Alopesi"
          ]
        }
      ]
    },
    {
      "organsystem": "muskel_skjelett",
      "frekvenser": [
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "Muskelspasmer",
            "Myalgi"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "Artralgi"
          ]
        }
      ]
    },
    {
      "organsystem": "nyre_urinveier",
      "frekvenser": [
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "Nedsatt nyrefunksjon, inkludert akutt nyresvikt",
            "Økt urinmengde",
            "Forverring av allerede eksisterende proteinuri",
            "Økning av serumurea",
            "Økning av serumkreatinin"
          ]
        }
      ]
    },
    {
      "organsystem": "kjonnsorganer_bryst",
      "frekvenser": [
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "Forbigående erektil impotens",
            "Nedsatt libido"
          ]
        },
        {
          "frekvens": "ikke_kjent",
          "bivirkninger": [
            "Gynekomasti"
          ]
        }
      ]
    },
    {
      "organsystem": "generelle",
      "frekvenser": [
        {
          "frekvens": "vanlige",
          "bivirkninger": [
            "Brystsmerter",
            "Tretthet (fatigue)"
          ]
        },
        {
          "frekvens": "mindre_vanlige",
          "bivirkninger": [
            "Feber"
          ]
        },
        {
          "frekvens": "sjeldne",
          "bivirkninger": [
            "Asteni"
          ]
        }
      ]
    }
  ]
}$import$::jsonb);