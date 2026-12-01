# Baba Bot – Plan

Inkoopbot voor trading cards voor BabaYan Enterprise. Een particulier stuurt foto's (voor- en achterkant) via een chatkanaal. Het systeem herkent de kaart, zoekt vergelijkbare verkopen (comps) op en zet een biedvoorstel klaar voor het team. Pas na menselijke goedkeuring gaat het bod naar de inzender.

Status (2026-12-01): fase 1 en 2 afgerond en gemerged; fase 3 gebouwd op `phase-3-pricing` (review volgt). Elke fase eindigt met een review-moment.

---

## 1. Genomen besluiten

| Onderwerp | Besluit |
|---|---|
| Kanaal | **Telegram** als eerste echte kanaal. Daarvoor eerst een lokale CLI- en upload-intake. |
| Drempel | Geldt **per kaart**, op marktwaarde (niet op het bod). |
| Bod | Percentage **per waardeband**, in te stellen in het dashboard. Duurdere kaarten kunnen een hoger percentage krijgen. Zie §6. |
| Max. kaarten | Maximaal **10 kaarten** per inzending krijgen een automatisch voorstel. Bij meer kaarten wordt de inzending een **collectie**: de pipeline draait wel (zodat het team de herkenning en comps ziet), maar er gaat nooit een automatisch bericht uit en het team beoordeelt alles. |
| Comps | Exacte matches bepalen de marktwaarde. Aangrenzende parallels en dezelfde speler in andere sets gelden als **context en indicatie**, altijd zichtbaar gelabeld. Zie §5. |
| Gegradeerd | We kopen ook gegradeerde kaarten in. Comps moeten dan van hetzelfde gradingbedrijf en dezelfde grade zijn. |
| Bewaartermijn | 30 dagen voor foto's en contactgegevens als er geen deal komt (instelbaar). |
| Rollen | `reviewer` en `admin`, inloggen met e-mail en wachtwoord. |
| Stack | TypeScript, Nuxt 4, Postgres (ook lokaal, via Docker), Drizzle ORM, pg-boss als job queue, Vitest. |
| Vision | Claude API, standaard `claude-opus-5-5`, met structured outputs. Model en effort zijn instelbaar, zodat de eval-set modellen kan vergelijken. |
| Checklist | Lokale data (JSON) als basis. **Toestemming voor Collectosk bevestigd (2026-12-01)**; een Collectosk-import vult de lokale data zodra `collectosk.com` in de netwerkinstellingen is toegestaan (zie §9). |
| Hosting | Nog open. De code wordt host-onafhankelijk (zie §8). Pas nodig in fase 5. |

---

## 2. Architectuur

```
            ┌──────────────┐
 Telegram ─▶│ ChannelAdapter│──┐            ┌─────────────────────┐
 CLI/upload▶│  (interface)  │  │            │  Review-dashboard   │
            └──────────────┘  ▼            │  (Nuxt 4, app/)      │
                       ┌─────────────┐      └──────────┬──────────┘
                       │ Intake      │                 │ API (server/)
                       │ + validatie │                 ▼
                       └──────┬──────┘      ┌─────────────────────┐
                              │ job         │      Postgres       │
                              ▼             │ (data + pg-boss)    │
   ┌────────────────── Pipeline-worker ─────┴─────────────────────┐
   │ extract ─▶ match checklist ─▶ canonieke naam ─▶ comps ─▶     │
   │ waardering + zone ─▶ (auto-afwijzing | wachtrij voor review) │
   └──────┬──────────────┬──────────────┬──────────────┬──────────┘
          ▼              ▼              ▼              ▼
   VisionProvider  ChecklistProvider PriceProvider  FxProvider
   (Anthropic |    (lokaal JSON |    (mock |        (mock | ECB)
    replay)         later meer)      SCP | HCI …)
```

**Principes**

- **Kernlogica buiten het framework.** `core/` bevat pure TypeScript zonder Nuxt- of DB-imports, zodat het met Vitest te testen is en ook in de worker en de scripts draait.
- **Elke externe afhankelijkheid zit achter een interface** in `core/ports/` en heeft een mock-implementatie in `adapters/`. Welke implementatie actief is, kies je via `.env`.
- **Elke pipeline-stap is een losse job** (pg-boss) met een retry-beleid. Valt een externe bron uit, dan krijgt de kaart status `waiting_external` met reden en aantal pogingen, zichtbaar in het dashboard. Niets faalt stil.
- **Categorieën zijn plugins.** `core/categories/football/` levert extractie-instructies, eventuele extra velden, de naamformatter en de comp-regels. Een categorie (bijvoorbeeld Pokémon) toevoegen betekent een nieuwe map plus registratie in `core/categories/registry.ts`.
- **Human-in-the-loop is afgedwongen in code.** Het uitgaande bericht met een bod kan alleen worden aangemaakt vanuit een `approve`-actie van een ingelogde gebruiker. De enige automatische uitzondering is de afwijzing onder de drempel, en die is uit te zetten.

### Interfaces (ports)

```ts
interface ChannelAdapter {
  id: 'cli' | 'upload' | 'telegram';
  onSubmission(handler: (s: IncomingSubmission) => Promise<void>): void;
  send(to: ContactRef, msg: OutgoingMessage): Promise<SendResult>;
  fetchPhoto(ref: PhotoRef): Promise<Buffer>;
}

interface VisionProvider {
  extract(input: { front: Image; back: Image; extra?: Image[]; category?: string })
    : Promise<{ result: Extraction; usage: ApiUsage }>;
}

interface ChecklistProvider {
  findSets(q: { category; manufacturer?; year?; name? }): Promise<ChecklistSet[]>;
  getCard(setId: string, cardNumber: string): Promise<ChecklistCard | null>;
  getVariants(setId: string, cardNumber: string): Promise<Variant[]>; // inserts/parallels + oplage
}

interface PriceProvider {
  id: string;
  findComps(q: CompQuery): Promise<{ comps: Comp[]; usage: ApiUsage }>;
  // CompQuery: canonieke naam + gestructureerde velden + grade + relatie (exact/adjacent/player)
}

interface FxProvider { rate(date: string, from: 'USD' | 'GBP', to: 'EUR'): Promise<FxRate>; }
interface PhotoStorage { put; get; delete; }   // lokaal schijf | S3-compatibel (R2/Hetzner)
```

Elke externe adapter wordt omhuld door een gedeelde **cache- en rate-limitlaag** (`core/infra/external.ts`) met per bron een eigen TTL en limiet (token bucket), en registreert per aanroep de kosten in `api_costs`.

---

## 3. Pipeline in detail

1. **Intake**: de adapter ontvangt foto's en groepeert ze tot kaarten (paren voor- en achterkant).
   - Validatie zonder API-kosten: aantal foto's, minimale resolutie, scherpte (Laplacian-variantie via `sharp`).
   - Is "één kaart per foto" niet goed te controleren zonder AI, dan doet de vision-stap dat (veld `cards_visible`). Bij meer dan één kaart vraagt de bot vriendelijk om nieuwe foto's.
   - Het eerste bericht aan een nieuw contact bevat de privacytekst.
   - Meer dan 10 kaarten: de inzending krijgt `is_collection = true`.
2. **Extractie**: één Claude-call per kaart met beide foto's en een JSON-schema via structured outputs. Elk veld heeft `{ value, confidence }`. De prompt verbiedt gokken: wat niet zichtbaar is, wordt `null` of krijgt een lage confidence. De prompt is versioned (`prompt_version`) en het resultaat wordt ruw opgeslagen.
3. **Checklist-match**: zoek de set en het kaartnummer op. Daarna kiest het model of een deterministische matcher **uit de bestaande varianten** de parallel en insert, met een scorelijst van kandidaten.
   - Ligt de top-2 van parallels dicht bij elkaar, dan krijgt de kaart de vlag `parallel_ambiguous` en wordt een verzoek om een extra foto onder een hoek klaargezet.
   - Kaartnummer niet in de checklist: vlag `checklist_miss`, naar een mens.
4. **Canonieke naam**: deterministisch opgebouwd uit de match, niet door AI. Format voetbal:
   `{season} {manufacturer} {set} #{number} {player} {insert?} {parallel?} {/print_run?} {Auto?} {Relic?} {GRADER grade?}`
   Voorbeeld: `2025-26 Topps Chrome UEFA Club Competitions #64 Lamine Yamal Gold Refractor /50`
5. **Comps**: alle actieve PriceProviders worden bevraagd. Elke comp wordt opgeslagen met bron, verkoopdatum, grade, prijs, valuta, EUR-bedrag, gebruikte koers en link.
6. **Waardering en zone**: zie §6.
7. **Routering**: kaart onder €40 (en auto-afwijzing aan) → automatische afwijzing. Alle andere kaarten gaan naar de reviewwachtrij met vlaggen.
8. **Review**: goedkeuren, bod aanpassen, afwijzen of een extra foto vragen. Alles komt in het audit log.
9. **Uitgaand bericht**: één bericht per inzending, met per kaart het bod of de afwijzing. Altijd met "onder voorbehoud van controle bij ontvangst". Bij akkoord van de inzender volgt een bericht met verzend- en betaalinstructies (placeholder).

### Statussen (per kaart)
`received → validating → (needs_photos) → extracting → matching → (needs_photos: parallel/hoek) → pricing → valuing → in_review | auto_rejected → approved | adjusted | rejected → sent → accepted | declined | expired`
Zijtakken: `waiting_external` (bron onbereikbaar, met retry) en `error` (met foutmelding, zichtbaar in het dashboard).

---

## 4. Datamodel (Drizzle / Postgres)

| Tabel | Belangrijkste velden |
|---|---|
| `users` | id, email, name, role (`reviewer`/`admin`), password_hash |
| `contacts` | id, channel, channel_user_id, display_name, language, privacy_shown_at, delete_after |
| `submissions` | id, contact_id, channel, status, card_count, is_collection, created_at, delete_after |
| `cards` | id, submission_id, position, category, status, status_reason, canonical_name, flags (jsonb), current_valuation_id |
| `photos` | id, card_id, side (`front`/`back`/`angle`/`closeup`), storage_key, width, height, sharpness, deleted_at |
| `extractions` | id, card_id, provider, model, prompt_version, fields (jsonb, met confidences), raw (jsonb), created_at |
| `checklist_sets` | id, category, manufacturer, season, name, release_date, source, imported_at |
| `checklist_cards` | id, set_id, number, player, team, subset |
| `checklist_variants` | id, set_id, card_number (nullable = hele set), kind (`base`/`insert`/`parallel`), name, print_run, finish_hint |
| `card_matches` | id, card_id, checklist_card_id, variant_id, candidates (jsonb met scores), method, confidence |
| `comps` | id, card_id, source, relation (`exact`/`adjacent_parallel`/`same_player`), title, sold_at, grade_company, grade, price, currency, price_eur, fx_rate, url, fetched_at |
| `valuations` | id, card_id, market_value_eur, method (`median_exact`/`indicative`/`no_data`), comp_count, zone, offer_pct, offer_eur, grading_candidate, flags, config_version_id |
| `review_actions` / `audit_log` | id, actor_user_id, entity, entity_id, action, before (jsonb), after (jsonb), created_at |
| `messages` | id, submission_id, direction, template_key, language, body, status, channel_message_id, sent_at |
| `api_costs` | id, submission_id, card_id, provider, operation, units, cost_eur, created_at |
| `config_versions` | id, data (jsonb, gevalideerd met zod), created_by, created_at. De actieve config is de nieuwste versie. Elke waardering verwijst naar de versie die gebruikt is. |
| `fx_rates` | date, base, quote, rate, source |
| `external_cache` | provider, key, value (jsonb), expires_at |

pg-boss beheert zijn eigen schema voor jobs.

---

## 5. Comps en marktwaarde

Comps krijgen een **relatie** en tellen verschillend mee:

1. **`exact`**: dezelfde kaart, dezelfde parallel, dezelfde grade (of ongegradeerd), binnen het instelbare venster (standaard 90 dagen). **Alleen deze bepalen de marktwaarde** (mediaan). Er zijn minimaal 3 nodig (instelbaar).
2. **`adjacent_parallel`**: dezelfde kaart, een hogere of lagere parallel (bijvoorbeeld /99 en /25 rond een /50). Wordt getoond als bandbreedte. Zijn er te weinig exacte comps, dan berekent het systeem een **indicatieve waarde** (methode `indicative`), groot gelabeld in het dashboard. De kaart gaat dan altijd naar een mens en er wordt geen automatisch voorstel gedaan.
3. **`same_player`**: dezelfde speler in andere sets of jaren, met vergelijkbare parallel of oplage. Alleen context voor de reviewer, telt nooit mee in een berekening.

Geen enkele comp: status `no_data`, altijd naar een mens. Kaarten uit sets die jonger zijn dan 6 weken (instelbaar) krijgen de vlag `too_new`.

Valuta: ECB-dagkoers, maal een correctiefactor voor de Nederlandse markt (standaard 0,90, instelbaar). De gebruikte koers wordt per comp opgeslagen.

---

## 6. Waardering, zones en bod (alles in `config_versions`)

```jsonc
{
  "floorMarketValueEur": 50,
  "zones": {
    "autoRejectBelowEur": 40, "autoRejectEnabled": true,
    "humanReviewBelowEur": 65,
    "closeupsAboveEur": 250        // bot vraagt close-ups vóór de review
  },
  "offerBands": [                   // percentage per marktwaarde van de kaart
    { "fromEur": 0,    "toEur": 100,  "pct": 0.55 },
    { "fromEur": 100,  "toEur": 250,  "pct": 0.60 },
    { "fromEur": 250,  "toEur": 1000, "pct": 0.65 },
    { "fromEur": 1000, "toEur": null, "pct": 0.70 }
  ],
  "rounding": { "toNearestEur": 5, "direction": "down" },
  "comps": { "windowDays": 90, "minExact": 3, "useAdjacentForIndicative": true },
  "newSetWeeks": 6,
  "fx": { "nlCorrectionFactor": 0.90 },
  "grading": { "psa10ToRawFactor": 3, "requireGoodCondition": true },
  "submission": { "maxCardsForAutoOffer": 10 },
  "retention": { "noDealDays": 30 }
}
```

- Het bod is het percentage van de band waarin de marktwaarde van **die kaart** valt. Daardoor krijgt één dure kaart vanzelf een hoger percentage dan meerdere goedkope kaarten. Bundelkorting of bundelbonus kan later als extra regel.
- €40–€50 valt onder de ondergrens, maar boven de grens voor auto-afwijzing. Die kaarten gaan naar een mens (zoals afgesproken).
- **Grading-kandidaat**: PSA 10-waarde ÷ ongegradeerde waarde ≥ factor, én de conditie-notities hebben geen zichtbare gebreken.
- De config is te bewerken op een admin-pagina in het dashboard. Elke wijziging maakt een nieuwe versie aan en komt in het audit log.

Tests (Vitest) dekken: mediaan en filtering van comps, zonegrenzen (precies op €40, €65 en €250), bodbanden en afronding, indicatieve waarde en `no_data`, grading-kandidaat, en de canonieke naam voor alle varianttypes.

---

## 7. Mappenstructuur

```
baba-bot/
├─ app/                      # Nuxt 4 frontend: dashboard (pagina's, componenten)
├─ server/                   # Nuxt API-routes, auth-middleware, Telegram-webhook
├─ core/                     # framework-vrije domeinlogica
│  ├─ ports/                 # interfaces (Channel, Vision, Checklist, Price, Fx, Storage)
│  ├─ categories/            # registry.ts + football/ (prompt, naamformat, comp-regels)
│  ├─ intake/                # validatie (scherpte, aantallen)
│  ├─ extraction/            # schema (zod), prompt, versie
│  ├─ checklist/             # matching + kandidaat-scoring
│  ├─ naming/                # canonieke naam
│  ├─ pricing/               # comp-selectie, valuta
│  ├─ valuation/             # marktwaarde, zones, bod, grading
│  ├─ messaging/             # templates nl/en
│  ├─ pipeline/              # job-definities en statusovergangen
│  ├─ config/                # zod-schema + defaults
│  └─ infra/                 # cache, rate limits, kostenregistratie
├─ adapters/
│  ├─ channels/              # cli, upload, telegram
│  ├─ vision/                # anthropic, replay (opgenomen responses)
│  ├─ checklist/             # local-json
│  ├─ prices/                # mock, sportscardspro, hobbycardindex
│  ├─ fx/                    # mock, ecb
│  └─ storage/               # local, s3
├─ db/                       # drizzle schema + migraties
├─ worker/                   # pipeline-worker (pg-boss)
├─ scripts/                  # eval.ts, import-checklist.ts, retention.ts, seed.ts
├─ fixtures/
│  ├─ cards/<slug>/          # front.jpg, back.jpg, expected.json, (recorded.json)
│  ├─ checklists/            # lokale checklistdata
│  └─ prices/                # mock-comps
├─ tests/
├─ docker-compose.yml        # postgres (+ later app/worker)
├─ .env.example
├─ CLAUDE.md
└─ PLAN.md
```

---

## 8. Hosting (besluit uiterlijk in fase 5)

- **Vercel Hobby (gratis) mag niet voor commercieel gebruik.** Daarnaast passen een langlopende worker en job queue niet goed bij serverless.
- **Advies: één kleine VPS in de EU** (bijvoorbeeld Hetzner, enkele euro's per maand) met Docker Compose: app, worker en Postgres. Daar zijn geen timeouts, werkt een Telegram-webhook gewoon en blijft de data in de EU (AVG). Back-ups via `pg_dump` naar object storage.
- **Alternatief zonder serverbeheer:** Vercel Pro (betaald) plus managed Postgres (Neon of Supabase, EU-regio). De worker draait dan via een cron-endpoint. Dat is duurder en complexer.
- De code ondersteunt beide: de worker is een los proces, maar kan ook batches verwerken via een beveiligde HTTP-route. Fotostorage gaat via `PhotoStorage` (lokaal of S3-compatibel).

---

## 9. Checklistbron en scraping

De brief zegt: geen scraper zonder bevestigde toestemming. "We kunnen gewoon scrapen" is geen toestemming van Collectosk. In de EU is een checklistdatabase bovendien beschermd door het databankenrecht, en hun voorwaarden kunnen scraping verbieden. Daarom:

- Fase 2 bouwt de `ChecklistProvider` op **lokale data** met een importscript voor JSON en CSV.
- Andere bronnen zonder dit probleem: officiële checklists die fabrikanten (Topps, Panini) zelf publiceren, handmatig geïmporteerd.
- Ik kan een korte e-mail aan Collectosk opstellen met een verzoek om toestemming of een data-export. Pas met een "ja" van hen bouw ik een `CollectoskProvider`.

---

## 10. Kosten en API-gebruik

- Schatting vision: ~€0,05–0,15 per kaart (2 foto's, Opus 5.5 met structured outputs). Een eval-run op 10 kaarten kost ongeveer €1–2. Afgesproken budget: tot €5 per eval-run zonder vooraf te vragen.
- Elke call komt in `api_costs`. Het dashboard toont de kosten per inzending.
- **Prijsbronnen** (vraag 4): dit zijn de betaalde API's waar we verkochte prijzen uit halen, zoals SportsCardsPro en HobbyCardIndex. Daar is een (meestal maandelijks) abonnement voor nodig. Tot er een account en sleutel zijn, gebruiken we mock-data. Advies: begin met één bron en kijk na een maand of een tweede iets toevoegt.
- Betaalde API's en echte berichten alleen na bevestiging.

---

## 11. Fasering

### Fase 1: Datamodel, extractie en eval
- Nuxt 4-project, Drizzle met Postgres (docker-compose), Vitest, lint en format.
- DB-schema en migraties voor alle tabellen uit §4 (alleen het noodzakelijke vullen we nu).
- `core/extraction`: zod-schema met per veld een confidence, prompt v1, en een `VisionProvider` voor Anthropic (structured outputs, fallback bij een refusal, kostenregistratie).
- `ReplayVisionProvider`: speelt opgenomen responses af, zodat tests en CI niets kosten.
- `scripts/eval.ts`: draait de extractie op `fixtures/cards/*` en rapporteert de nauwkeurigheid per veld, de calibratie van confidence (is "hoog" ook vaker goed?), de kosten en de duur. De output gaat naar een tabel in de terminal en naar `eval-results/<datum>-<model>-<prompt>.json` om runs te vergelijken. `--live` gebruikt de echte API, anders de replay.
- Intake-validatie (scherpte, aantallen) en een CLI-intake: `pnpm intake ./map-met-fotos`.
- **Review:** eval-resultaten op jouw 10 kaarten.

### Fase 2: ChecklistProvider en canonieke naam
- Importformaat (JSON/CSV) met voorbeeldsets voor de fixture-kaarten.
- `LocalChecklistProvider`, matching met kandidaat-scoring, vlaggen `parallel_ambiguous` en `checklist_miss`.
- Canonieke naam met uitgebreide tests. De eval breidt uit met checklist-match en canonieke naam.
- **Review**

### Fase 3: Prijzen, valuta en waardering
- `MockPriceProvider` (fixtures met exact/adjacent/same_player), `MockFx` en `EcbFxProvider` (gratis, geen sleutel nodig).
- Cache- en rate-limitlaag, kostenregistratie.
- Waardering, zones, bodbanden, indicatieve waarde, grading-kandidaat, alles met tests.
- Pipeline-worker met pg-boss en end-to-end via de CLI-intake.
- **Review**

### Fase 4: Review-dashboard
- Login en rollen, een wachtrij met filters (vlaggen, zone, status) en een detailpagina per inzending/kaart: foto's, velden met confidence, checklist-match, naam, comps met links per relatie, voorstel en vlaggen.
- Acties: goedkeuren, bod aanpassen, afwijzen, extra foto vragen. Collectieweergave voor meer dan 10 kaarten.
- Audit log, admin-pagina voor de config (versies), kostenoverzicht.
- **Review**

### Fase 5: Kanalen en berichten
- Upload-pagina als intake en een **Telegram-adapter** (webhook, foto's ophalen, groeperen van albums).
- Berichttemplates nl/en, privacytekst, vervolgbericht na akkoord (placeholder).
- Retentiejob (automatisch verwijderen), hosting-setup en deploy.
- **Review**, daarna een eerste test met echte berichten na jouw akkoord.

---

## 12. Nog open (niet blokkerend voor fase 1)
- Welke prijsbron(nen) en welk maandbudget? (Nodig vóór de echte providers in fase 3.)
- Toestemming van Collectosk, of welke alternatieve checklistbron?
- Hosting: VPS of Vercel Pro? (Fase 5.)
- Teksten van de privacyverklaring en de verzend- en betaalinstructies.
