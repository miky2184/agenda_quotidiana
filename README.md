# Agenda Quotidiana Digitale

PWA self-hosted e multi-utente (famiglia, su invito) con la calma visiva di un'agenda cartacea.
Il documento di riferimento è il PRD; lo sviluppo procede per fasi.

**Stato: tutte le fasi del PRD completate (1–9), più le liste condivise.**
- Fase 1: scheletro del monorepo, database, autenticazione multi-utente su invito, deploy Docker/Nginx.
- Fase 2: temi `classic` / `minimal` / `dark` e fogli `lined` / `dotted` / `plain` sincronizzati su DB; doppia pagina (iPad landscape, desktop) e colonna singola (iPhone, iPad portrait) con swipe e mini-toolbar sopra la tastiera; editor Tiptap con `blockId`, `/ora`, `#tag` e `@menzioni` case-insensitive con autocomplete; autosave (bozza locale immediata + debounce 500 ms) con pallino di stato.
- Fase 3: `#todo` (case-insensitive) estratti dagli appunti in "Da fare oggi" con badge cliccabile sincronizzato in entrambe le direzioni; attività manuali; rollover dai giorni precedenti con banner "Importa"; scadenze ("entro venerdì") e attività ricorrenti; rimando rapido (domani / lunedì / data); vista `/todos`; calendari Google `.ics` sincronizzati ogni 15 minuti (ricorrenze, eccezioni, eventi di tutto il giorno); meteo automatico Open-Meteo per la località scelta; Libreria `/library` con copertine annuali, statistiche e indice mensile.
- Fase 4: Dossier `/dossier` con l'indice di tutti i `#tag` e le `@persone` e il fascicolo cronologico dei soli paragrafi pertinenti, su tutti gli anni (con stampa); collegamenti `[[YYYY-MM-DD]]` con autocomplete digitando `[[` e footer *Citata il…* sulla data citata; box *In questo giorno* con gli appunti dello stesso giorno degli anni passati. Toccando un chip nell'editor appare una pillola per aprire il Dossier o la data; con Cmd/Ctrl+click si apre subito.
- Fase 5: PWA installabile (`vite-plugin-pwa`, guscio dell'app in precache, aggiornamento su conferma); offline-first con Dexie (`agenda_db_<user_id>`): pagine, coda di sincronizzazione e ultime letture sul dispositivo, cancellate al logout; ricerca `Cmd/Ctrl+K` su tutti gli anni con FTS italiano + `pg_trgm` (prefissi, refusi, filtri `#tag`/`@persona`) su appunti e attività; route secondarie caricate su richiesta.
- Fase 6: promemoria senza sintassi dalla campanella (toolbar, tastiera iPhone, attività): scorciatoie, data e ora, ripetizione giornaliera/settimanale/mensile con fine *per N volte* o *fino al giorno*; badge cliccabile `🔔 28 dic · 12:00` / `🔔 Ogni giorno 08:00 (2/7)`; scheda *Promemoria attivi* in `/todos`; Web Push VAPID multi-dispositivo con cron ogni minuto; canale di riserva Telegram / email.
- Fase 7: stampa A4 verticale di un giorno, una settimana, un mese, un intervallo (fino a un anno) o del Dossier; pannello opzioni da `Cmd/Ctrl+P`, header, Libreria e Dossier (calendario, attività, copertina, *salta giorni vuoti*); una pagina per giornata con intestazione e frase del giorno ripetute su ogni foglio; righe e attività con `#noprint` / `#privato` escluse (icona stampante barrata a schermo).
- Fase 8: foto del giorno (iPhone HEIC/JPEG, trascinamento o fotocamera) ridimensionate da `sharp` senza metadati EXIF/GPS, galleria polaroid con didascalia, lightbox e OCR italiano offline in background (`tesseract.js`) cercabile da `Cmd/Ctrl+K`; nota vocale trascritta in italiano e aggiunta agli appunti come `**HH:MM —** testo`; blocco schizzo per Apple Pencil (pressione, palm rejection, evidenziatore, gomma, annulla/ripeti) salvato come tratti e reso in SVG dal server; flag *non stampare* su foto e schizzi.
- Fase 9: *Chiedi alla tua Agenda* nella modale `Cmd/Ctrl+K`: domande in linguaggio naturale su tutti gli anni, risposta in streaming basata solo sui propri appunti (e sul testo delle foto) con le date citate cliccabili; ricerca semantica `pgvector` filtrata per `user_id`, indicizzazione incrementale in background; provider configurabile OpenAI / Gemini / Ollama; le righe `#privato` non vengono mai inviate all'AI.
- Liste condivise (`/lists`, oltre il PRD): spesa, desideri e altre liste indipendenti dai giorni, condivisibili con altri membri della famiglia; voci con quantità e nota, spunta visibile a tutti, *Svuota presi*; un `#tag` personale porta le righe degli appunti nella lista.
- Luoghi (`/places`, oltre il PRD): tasto 📍 nell'editor per inserire cinema, teatri, ristoranti o indirizzi cercati su OpenStreetMap o vicini alla posizione attuale; luoghi personali memorizzati, aperti in Apple Mappe / Google Maps, con l'elenco dei giorni in cui compaiono.

## Struttura

```
client/   React 19 + TypeScript + Vite + Tailwind v4 (SPA, temi via CSS custom properties)
server/   Node 22 + Fastify 5 + Drizzle ORM + PostgreSQL
  drizzle/        migrazioni SQL (0000_init.sql = tabelle 1–10 del PRD + user_sessions)
  src/db/seed/    366 santi del giorno + 366 frasi del giorno (incluso 29 febbraio)
deploy/   nginx.conf.example per https://miky2184.duckdns.org:5443
design/   asset grafici originali (icona, kit copertine, logo)
```

## Sviluppo locale

Requisiti: Node ≥ 22, un PostgreSQL raggiungibile (≥ 16; in produzione 18).

```bash
cp .env.example .env          # poi imposta DATABASE_URL e COOKIE_SECURE=false
npm install
npm run dev:server            # Fastify su :3000 (applica le migrazioni e il seed all'avvio)
npm run dev:client            # Vite su :5173, con proxy /api → :3000
```

Apri http://localhost:5173. Al primo avvio, quando la tabella `users` è vuota, compare **Crea il primo account**: quell'account diventa `admin`.

Comandi utili: `npm run build`, `npm run typecheck`, `npm test`, `npm run db:migrate`, `npm run db:seed`.

### Test

`npm test` lancia i test di server e client (Vitest):

- **unitari**, sempre: unione delle versioni tra dispositivi, tag, ricorrenze dei promemoria e delle attività, scadenze "entro …", link condivisi e anteprime, protezione SSRF, testo per l'AI, Markdown e ZIP dell'esportazione;
- **API**, solo se `TEST_DATABASE_URL` punta a un database di prova: l'app viene costruita come in produzione e si provano registrazione e inviti, salvataggio con conflitto (409), separazione tra familiari, foto, esportazione, promemoria, scadenze, attività ricorrenti, Da leggere con codice personale e logout. **Il database viene svuotato**: il nome deve contenere `test`.

```bash
createdb agenda_test
TEST_DATABASE_URL=postgres://postgres@localhost:5432/agenda_test npm test
```

Su GitHub la stessa suite gira a ogni PR e a ogni push su `main` (`.github/workflows/ci.yml`, con PostgreSQL 18), insieme a typecheck e build.

## Autenticazione

- Il **primo utente** si registra liberamente e riceve il ruolo `admin`. Una registrazione serializzata con advisory lock impedisce che si creino due admin.
- Gli **utenti successivi** si registrano solo con uno di questi due codici:
  - `INVITE_CODE` definito in `.env`, condiviso e riutilizzabile;
  - un **token monouso** generato dall'admin in *Impostazioni → Famiglia & inviti*. Il link copiato ha la forma `/register?invite=…`.
- La **sessione** è un cookie `agenda_session` `HttpOnly`, `Secure` e `SameSite=Lax`, con durata 30 giorni. Nel DB si salva solo l'hash SHA-256 del token, quindi il logout revoca davvero la sessione.
- Il **rate-limit** di `/api/auth/login` è di 5 tentativi ogni 15 minuti per IP, ricavato da `X-Forwarded-For` dietro Nginx. La registrazione è limitata a 10 tentativi all'ora.
- Le **password** sono protette con `scrypt` nativo di Node, senza dipendenze native da compilare.

### API

| Metodo | Percorso | Note |
|---|---|---|
| GET | `/api/health` | verifica anche il DB |
| GET | `/api/auth/status` | `{ needsSetup }` |
| POST | `/api/auth/register` | `{ username, displayName, password, inviteCode? }` |
| POST | `/api/auth/login` | rate-limited |
| POST | `/api/auth/logout` | |
| GET | `/api/auth/me` | utente della sessione (`mustChangePassword` dopo un reset dell'amministratore) |
| GET · DELETE · POST | `/api/account/sessions` · `/api/account/sessions/:id` · `/api/account/sessions/logout-others` | dispositivi collegati / scollega uno / scollega tutti gli altri |
| POST | `/api/account/password` | cambio password `{current, next}`: gli altri dispositivi escono |
| GET/POST/DELETE | `/api/invites[/:token]` | solo admin |
| GET | `/api/users` | solo admin (anagrafica, mai contenuti) |
| GET | `/api/daily-context/:date` | santo, frase, meteo ed eventi del giorno |
| GET | `/api/geocode?q=` | ricerca località (Open-Meteo) |
| GET/PATCH | `/api/settings` | tema, foglio, santo/frase/meteo, località meteo |
| GET/PUT | `/api/pages/:date` | appunti del giorno (il server estrae testo, `#tag`, `@menzioni` e sincronizza le attività e i collegamenti `[[data]]`; con `baseUpdatedAt` risponde 409 e la versione attuale se un altro dispositivo ha salvato nel frattempo) |
| GET | `/api/pages?from=&to=` | giorni con appunti (pallini del calendario) |
| GET | `/api/tags?kind=tag\|mention&q=` | autocomplete per frequenza |
| GET/POST | `/api/tasks?date=` · `/api/tasks` | attività del giorno (crea le copie delle ricorrenti) / nuova attività manuale (`dueDate` facoltativa) |
| PATCH/DELETE | `/api/tasks/:id` | completamento; titolo, scadenza ed eliminazione solo per le manuali (409 per le `#todo`); eliminare la copia di una ricorrente salta quel giorno |
| POST | `/api/tasks/:id/move` | rimando: `{ to }`, l'originale resta con "→ data" |
| GET | `/api/tasks/open` | tutte le attività aperte (vista `/todos`); delle ricorrenti solo la copia di oggi |
| GET | `/api/tasks/due?date=` | attività di altri giorni che scadono in quella data (se è oggi, anche quelle già scadute) |
| GET/POST | `/api/tasks/carryover` | attività rimaste aperte nei giorni precedenti / importale (le ricorrenti escluse) |
| GET/POST | `/api/recurring` | attività ricorrenti / nuova regola (`{title, frequency: daily\|weekly\|monthly, weekdays, monthDay, startDate, endDate}`) |
| PATCH/DELETE | `/api/recurring/:id` | modifica (vale da oggi in poi) / eliminazione (le copie spuntate restano) |
| GET/POST | `/api/links?status=unread\|read` · `?date=` · `/api/links` | Da leggere: link salvati (con i conteggi) / salva un link (`{url, note}`; lo stesso link torna in cima) |
| PATCH/DELETE | `/api/links/:id` | `{read, note, title}` / eliminazione |
| POST | `/api/links/:id/refresh` | rilegge l'anteprima dalla pagina |
| GET/POST/DELETE | `/api/tokens` · `/api/tokens/:id` | codici personali per il Comando rapido (il codice si vede solo alla creazione) |
| POST | `/api/share` | salvataggio dal Comando rapido: `Authorization: Bearer <codice>`, JSON `{url}` o `{text}`; risponde in testo semplice |
| GET/POST | `/api/calendar/feeds` | calendari `.ics` (l'aggiunta sincronizza subito e rifiuta URL non validi) |
| PATCH/DELETE | `/api/calendar/feeds/:id` | nome e colore / rimozione |
| POST | `/api/calendar/feeds/:id/sync` | sincronizzazione manuale |
| GET/PUT/DELETE · POST | `/api/calendar/events/:id` · `/api/calendar/events` | eventi creati nell'app (`{title, location, notes, allDay, startDate, startTime, endDate, endTime, recurrence, until, alertMinutes, color, memberIds}`; modifica ed eliminazione solo per chi l'ha creato) |
| POST | `/api/calendar/events/:id/leave` | toglie dalla propria agenda un evento ricevuto in condivisione |
| GET/POST/DELETE | `/api/calendar/ics-link` | link `.ics` personale: stato / nuovo link (sostituisce il precedente) / disattiva |
| GET | `/api/calendar/ics/:codice.ics` | pubblico con il codice: calendario iCalendar in sola lettura con i propri eventi e quelli condivisi |
| GET | `/api/library` · `/api/library/:year` | volumi per anno / giorni scritti dell'anno |
| GET | `/api/overview?from=&to=` | riepilogo di più giorni (max 42) per le viste settimana e mese: prime righe degli appunti (senza #privato), attività, eventi, promemoria con le ricorrenze, meteo salvato, foto e schizzi |
| GET | `/api/export` | archivio ZIP con tutti i dati dell'utente |
| GET | `/api/dossier` | indice dei `#tag` e delle `@persone` (giorni, ultima citazione) |
| GET | `/api/dossier/:kind/:name` | fascicolo: `kind` = `tag` o `mention`, solo i paragrafi che li citano (`?print=1`: senza `#noprint` / `#privato`) |
| GET | `/api/pages/:date/versions` · `/api/pages/:date/versions/:id` | cronologia della pagina: versioni conservate / una versione con le differenze riga per riga rispetto ad ora |
| POST | `/api/pages/:date/versions/:id/restore` | prima del ripristino conserva la pagina attuale e restituisce il documento scelto (il client lo salva come una modifica) |
| GET | `/api/pages/:date/memory` | backlink `[[data]]` (*Citata il…*) e *In questo giorno* |
| GET | `/api/reminders?date=` · `/api/reminders/active` | promemoria attivi di un giorno / di tutta la storia |
| POST | `/api/reminders` | `{ date, title, blockId \| taskId, triggerAt, recurrenceType, totalOccurrences?, endDate?, critical? }` |
| PATCH/DELETE | `/api/reminders/:id` | modifica (con `triggerAt` si ripianifica da capo), sospensione, eliminazione |
| GET | `/api/push/key` · `/api/push/devices` | chiave pubblica VAPID / dispositivi abilitati |
| POST | `/api/push/subscribe` · `/api/push/unsubscribe` · `/api/push/test` | abilita / disabilita questo dispositivo, notifica di prova |
| GET/PATCH | `/api/settings/notifications` | canale di riserva (il token Telegram non torna mai al client) e avvisi automatici `{dueDigestTime: "HH:MM" \| null, notifyLists}` |
| POST | `/api/settings/notifications/test` | prova Telegram o email |
| GET | `/api/print/days?from=&to=&events=&tasks=&photos=&skipEmpty=` | giorni da stampare (max 366), già senza righe private |
| GET | `/api/search?q=&from=&to=&in=` | ricerca: parole (prefissi e refusi) + filtri `#tag` / `@persona` nella stessa query; periodo `from`/`to` (`AAAA-MM-GG`, inclusi) e tipi `in=pages,tasks,photos,links`; senza parole bastano i filtri (appunti e link) |
| GET/POST/DELETE | `/api/searches` · `/api/searches/:id` | ricerche salvate (`{name, query, period, from, to, kinds}`; al massimo 30) |
| GET/POST | `/api/attachments?date=` | foto del giorno / carica una foto (multipart, max 25 MB) |
| GET | `/api/attachments/:id/file` · `/api/attachments/:id/thumb` | immagine (2048 px) e miniatura (640 px), solo per il proprietario |
| PATCH/DELETE | `/api/attachments/:id` | didascalia e *non stampare* / elimina foto e file |
| POST | `/api/attachments/:id/ocr` | rilancia l'OCR fallito |
| GET/POST | `/api/documents?date=` | documenti del giorno / allega un documento (multipart, max 25 MB: PDF, Word, Excel, PowerPoint, OpenDocument, testo, CSV) |
| GET | `/api/documents/:id/file[?download=1]` | file originale, solo per il proprietario: PDF e testo si aprono nel browser (sandbox), il resto si scarica |
| PATCH/DELETE | `/api/documents/:id` | nota sul documento / elimina documento e file |
| POST | `/api/sketches` | nuovo schizzo (`{date, data, hideInPrint}`) |
| GET/PATCH/DELETE | `/api/sketches/:id` | tratti dello schizzo / modifica / elimina |
| GET | `/api/sketches/:id/svg` | SVG generato dal server (ETag) |
| GET | `/api/voice/status` · POST `/api/voice/transcribe` | trascrizione disponibile? / audio → testo |
| POST | `/api/calendar/sync` | riscarica subito i calendari dell'utente (tasto sync) |
| GET | `/api/family` | membri della famiglia (solo id e nome), per condividere una lista |
| GET/POST | `/api/lists` | liste dell'utente (membri, tag personale, voci da prendere) / nuova lista `{name, icon?}` |
| GET/PATCH/DELETE | `/api/lists/:id` | lista con le voci / rinomina o cambia icona / elimina (solo chi l'ha creata) |
| PUT | `/api/lists/:id/members` · `/api/lists/:id/tag` · POST `/api/lists/:id/leave` | condivisione `{userIds}` / tag personale `{tag}` / lascia la lista |
| PUT | `/api/lists/:id/muted` | `{muted}`: niente notifiche per le voci aggiunte dagli altri a questa lista |
| POST | `/api/lists/:id/items` · `/api/lists/:id/clear-checked` | nuova voce `{title, quantity?, note?}` / svuota i presi |
| PATCH/DELETE | `/api/lists/:id/items/:itemId` | modifica o spunta / elimina |
| GET | `/api/places` · POST `/api/places` | luoghi memorizzati (giorni, ultima volta) / memorizza un luogo scelto `{name, address?, category?, lat?, lon?, sourceRef?}` |
| GET | `/api/places/search?q=` · `/api/places/nearby?lat=&lon=` | ricerca su OpenStreetMap (Photon) / posti vicini alla posizione |
| GET/PATCH/DELETE | `/api/places/:id` | scheda con i paragrafi dei giorni in cui compare / rinomina / togli |
| GET | `/api/ai/status` | AI attiva? giorni indicizzati e in attesa |
| GET/POST | `/api/templates` | modelli di pagina dell'utente / nuovo modello (`{name, contentJson, weekdays}`; senza schizzi né id di riga) |
| PATCH/DELETE | `/api/templates/:id` | modifica / eliminazione di un modello |
| GET | `/api/events?client=` | aggiornamenti in tempo reale (Server-Sent Events): avvisi `change` con tipo (`page`, `tasks`, `reminders`, `photos`, `lists`) e giorno o lista, mai contenuti |
| GET | `/api/admin/users` | solo amministratore: familiari con dispositivi collegati e ultimo accesso |
| POST · DELETE | `/api/admin/users/:id/reset-password` · `/api/admin/users/:id/sessions` | solo amministratore: password provvisoria (mostrata una volta) / scollega tutti i dispositivi |
| GET | `/api/admin/status?fresh=1` | solo amministratore: versione, database (dimensione, conteggi, tabelle), spazio occupato e disco, servizi (AI, trascrizione, notifiche, email, OCR), sessioni, calendari con errori |
| GET | `/api/admin/backups` | solo amministratore: ultimo backup notturno e storico, letti da `BACKUP_DIR` |
| GET/POST | `/api/admin/maintenance/orphans` · `/api/admin/maintenance/:action` | solo amministratore: anteprima delle foto orfane / manutenzione (`orphans`, `calendars`, `ai-index`, `sessions`, `sketches`) |
| POST | `/api/ai/ask` | domanda (`{question, history?}`) → risposta in streaming NDJSON: `sources`, `delta`…, `done` / `error` |

### Variabili opzionali (Fase 3)

- `APP_TIMEZONE` (default `Europe/Rome`): fuso usato per "oggi", per il meteo e per gli eventi di tutto il giorno.
- `ALLOW_PRIVATE_URLS=true`: permette feed `.ics` su indirizzi privati o `localhost`. Per default sono bloccati, contro gli abusi di tipo SSRF; serve solo per i test.
- `TRUST_PROXY_HOPS` (default `1`): quanti proxy stanno davanti all'app (con il solo Nginx è 1). Serve a leggere l'IP vero del client da `X-Forwarded-For` senza fidarsi di valori inventati; `0` se l'app è esposta direttamente.
- Il server deve poter uscire verso `api.open-meteo.com`, `geocoding-api.open-meteo.com` e gli host dei calendari.

## Viste settimana e mese

Dal selettore **Giorno · Settimana · Mese** nell'intestazione (da tablet in su) o dal calendario dell'intestazione (anche su iPhone).

- **Settimana** (`/week/<lunedì>`): sette riquadri da lunedì a domenica, come un planner, con eventi dei calendari, promemoria (anche le ripetizioni future dei ricorrenti), attività da spuntare e le prime righe degli appunti; l'ottavo riquadro riassume la settimana (attività completate, eventi, giorni scritti).
- **Mese** (`/month/AAAA-MM`): griglia da lunedì a domenica con le prime voci di ogni giorno; sul telefono pallini colorati. Toccando un giorno lo si vede per intero nel riquadro accanto (sotto, su iPhone); doppio clic apre la pagina.
- Le righe **#privato** non compaiono nelle anteprime: la panoramica si guarda di sfuggita, anche su un tablet condiviso. Restano visibili nella pagina del giorno.
- Si sfoglia con le frecce, con **← →** da tastiera (**T** torna a oggi) o con uno swipe; **⌘/Ctrl+P** propone la stampa della settimana o del mese aperti. Offline si vede l'ultima copia salvata sul dispositivo.

## Modelli di pagina

Strutture di partenza per gli appunti, personali per ogni familiare: un diario serale, il piano della settimana, la traccia di una riunione. Si creano in *Impostazioni → Modelli di pagina*, da zero o partendo da tre esempi pronti, con lo stesso editor degli appunti.

- **Inserimento**: dall'icona dei modelli accanto ad *Appunti*. Su una pagina vuota il modello diventa la pagina, altrimenti si aggiunge in fondo; si annulla con ⌘Z/Ctrl+Z.
- **Giorni della settimana**: un modello può essere proposto in certi giorni (es. il piano della settimana il lunedì). La pagina vuota di quei giorni mostra un suggerimento da toccare, che si può chiudere per quel giorno. Non viene mai inserito da solo, così sfogliare i giorni non crea pagine.
- **Segnaposto**: `{data}`, `{giorno}`, `{mese}`, `{anno}` e `{settimana}` diventano i dati del giorno della pagina (es. "Riunione del {data}" → "Riunione del lunedì 4 gennaio 2027"). Righe con #tag, @persone e #todo funzionano come se fossero scritte a mano.
- Gli schizzi non entrano nei modelli (appartengono a un giorno preciso); ogni inserimento crea righe nuove, quindi attività e promemoria restano separati tra un giorno e l'altro. I modelli sono anche nell'esportazione ZIP (`dati/modelli.json`).
- La migrazione `0009` crea la tabella `page_templates`: parte da sola all'avvio.

## Scadenze e attività ricorrenti

- **Scadenza**: in una riga `#todo` basta scrivere *entro …*: "pagare il bollo entro il 31/12 #todo", "entro venerdì", "entro domani", "entro fine mese", "entro 10 gennaio". La data si calcola dal giorno della pagina (una data senza anno già passata va all'anno dopo) e la frase sparisce dal titolo dell'attività. Per le attività manuali la scadenza si sceglie dal menu *⋯ → Scadenza*. Rimandata, l'attività si porta dietro la scadenza.
- Dove si vede: sotto ogni attività ("scade domani", "scaduta il 3 gen" in rosso); nella pagina del giorno, sotto le attività, quelle di altri giorni che scadono lì (oggi anche le scadute); in *To-Do* le attività con scadenza stanno in cima, dalla più urgente.
- **Ricorrenti**: ogni giorno, certi giorni della settimana (es. i feriali) o un giorno del mese (nei mesi più corti l'ultimo giorno). Si creano con l'icona *Ripeti* accanto ad "Aggiungi un'attività" nella pagina del giorno, o nella scheda *To-Do → Ricorrenti*, dove si modificano e si eliminano.
- La copia di un giorno nasce quando quel giorno viene mostrato (pagina, settimana, mese, To-Do di oggi): niente arretrati per i giorni mai aperti. Se un giorno non la spunti si chiude da sola: resta nel suo giorno ma non finisce tra le attività aperte né nel banner "Importa". Eliminare la copia di un giorno salta solo quel giorno.
- Modificare una regola cambia le copie da oggi in poi non ancora toccate; eliminarla toglie le copie aperte e lascia quelle spuntate come storia. Scadenze e regole sono anche nell'esportazione ZIP (`dati/attivita.json`, `dati/ricorrenti.json`).
- La migrazione `0010` crea la tabella `recurring_tasks` e aggiunge scadenza e regola di provenienza alle attività: parte da sola all'avvio.

## Da leggere

Un raccoglitore di link da leggere dopo (`/links`, icona del segnalibro nell'intestazione): ogni link è una scheda con titolo, descrizione, immagine e sito, letti dal server sulla pagina (Open Graph o `<title>`), e si apre nel browser. *Da leggere* e *Letti*, una nota facoltativa, ricerca, condivisione e copia del link. Lo stesso link salvato di nuovo non si duplica: torna in cima tra i da leggere. I link salvati in un giorno compaiono anche nella sua pagina.

- **#tag nella nota**: un link salvato con «#cucina» nella nota entra nel *Dossier* di #cucina, accanto ai paragrafi degli appunti, al giorno in cui è stato salvato (e conta nell'indice dei tag); se a #cucina hai collegato una lista condivisa, diventa anche una voce della lista con il pulsante per aprire il link. Come per le righe degli appunti: la voce si aggiorna quando cambiano il titolo o la nota, sparisce se togli il tag o elimini il link (se non era già spuntata), non entra mai con un tag privato; collegando un tag a una lista entrano anche i link degli ultimi 30 giorni. Nella nota i #tag sono chip che aprono il Dossier.
- **iPhone**: Safari non permette alle PWA di comparire nel menu Condividi, quindi si usa un Comando rapido «Salva nell'Agenda» con un codice personale (*Impostazioni → Salva link da iPhone*, con la guida passo passo). Un passo facoltativo della guida chiede una nota (anche con #tag) a ogni salvataggio. Il codice può solo aggiungere link, si vede una volta sola (nel database c'è solo l'impronta SHA-256) e si elimina quando si vuole; ogni familiare ha il suo.
- **Android**: l'app installata compare nel menu Condividi (Web Share Target) e apre *Da leggere* con il link pronto.
- **Computer**: un segnalibro da trascinare nella barra dei preferiti, oppure si incolla il link.
- L'anteprima segue le regole dei calendari: niente indirizzi della rete interna, redirect controllati, tempo e dimensione limitati. Le immagini restano sul sito d'origine (caricate senza referrer). I link sono nell'esportazione ZIP (`dati/link.json`).
- La migrazione `0011` crea le tabelle `saved_links` e `api_tokens`; la `0012` aggiunge i #tag dei link (ricavati anche dalle note già scritte) e il collegamento tra voci di lista e link: partono da sole all'avvio.

## Eventi nell'app

Oltre ai calendari `.ics` in sola lettura, gli eventi si creano nell'agenda: nella pagina del giorno, sezione *Calendario*, il **+** (o *Aggiungi un evento*); toccando un evento creato nell'app lo si riapre.

- **Evento**: titolo, a orario o tutto il giorno (anche su più giorni), luogo, note e colore. Cambiando l'inizio la fine si sposta con lui.
- **Ripetizione**: ogni giorno, settimana, mese o anno, con una data di fine facoltativa. Resta alla stessa ora anche col cambio dell'ora legale; come nei calendari, «ogni mese il 31» salta i mesi corti e il 29 febbraio compare solo negli anni bisestili. Modificare o eliminare un evento ripetuto vale per tutte le ripetizioni.
- **Avviso**: una notifica push all'ora dell'evento o da 5 minuti a un giorno prima (per gli eventi di tutto il giorno: il giorno stesso, il giorno prima o una settimana prima, alle 9:00). Se l'ora dell'avviso è già passata quando crei l'evento, arriva subito; se il server era spento, arriva solo se l'evento non è già finito. Senza dispositivi push usa il canale di riserva.
- **Condivisione**: scegliendo dei familiari l'evento compare anche nella loro agenda (come «Agenda di …») e ricevono l'avviso. Solo chi l'ha creato lo modifica; gli altri possono toglierlo dalla propria agenda.
- **Calendario dell'iPhone**: in *Impostazioni → Calendari → Eventi dell'Agenda sull'iPhone* si crea un link personale `.ics` da abbonare (*Apri nel Calendario*, poi *Iscriviti*), con i propri eventi e quelli condivisi; funziona anche con Google Calendar. È in sola lettura e senza avvisi (li manda già l'app). Il link si vede solo appena creato, nel database c'è solo l'impronta SHA-256; crearne uno nuovo disattiva il vecchio.
- Gli eventi compaiono nelle viste giorno, settimana e mese e nella stampa, accanto a quelli dei calendari `.ics`, e sono nell'esportazione ZIP (`dati/eventi.json`).
- La migrazione `0015` crea le tabelle `app_events`, `app_event_members` ed `event_feed_tokens`: parte da sola all'avvio.

## Account e sicurezza

- **Cambia password**: *Impostazioni → Account e sicurezza*. Serve quella attuale; gli altri dispositivi escono e lì serve la nuova.
- **Dispositivi collegati**: nella stessa sezione, ogni accesso con tipo di dispositivo e browser, ultimo accesso e indirizzo. Un dispositivo perso o sconosciuto si scollega a distanza (anche le sue connessioni in tempo reale si chiudono), oppure *Scollega tutti gli altri*.
- **Password dimenticata**: in *Amministrazione → Familiari* l'amministratore genera una **password provvisoria** (tipo `abcd-efgh-jkmn`, mostrata una volta sola, da dettare o mandare). Tutti i dispositivi di quel familiare escono; al primo accesso deve sceglierne una sua, e finché non lo fa il server accetta solo il cambio password. Dalla stessa scheda si scollegano tutti i dispositivi di un familiare (telefono perso).
- La migrazione `0016` aggiunge alle sessioni un identificativo pubblico, l'ultimo accesso e l'indirizzo, e agli utenti la password provvisoria: parte da sola all'avvio. Le sessioni già aperte restano valide.

## Documenti allegati

- Nella pagina del giorno, la graffetta allega PDF, ricevute, documenti Word/Excel/PowerPoint/OpenDocument e file di testo o CSV (anche più file o trascinandoli), fino a 25 MB l'uno.
- Il tipo si riconosce dal contenuto del file, non dal nome: HTML, SVG, eseguibili e archivi sono rifiutati. I file si scaricano solo dal proprietario, con `nosniff`; testo e Office anche con una Content-Security-Policy `sandbox` (i PDF no, altrimenti i browser non li mostrano).
- Il testo dei PDF (quelli con testo vero, non le scansioni) e dei file di testo viene estratto in background ed entra nella ricerca (tipo *Documenti*), nell'indice di *Chiedi alla tua Agenda* e nell'esportazione (`documenti/<data>/` e `dati/documenti.json`). Dei file Office si conservano nome e nota.
- I file stanno in `UPLOADS_DIR/documents/<utente>/`: il backup della cartella degli upload li include già.
- La migrazione `0017` crea la tabella `daily_documents`: parte da sola all'avvio.

## Ricerca con filtri

Nella modale `Cmd/Ctrl+K`, sotto il campo di ricerca, una riga di filtri:

- **Periodo**: sempre, ultima settimana, ultimo mese, ultimo anno, quest'anno o un intervallo di date (anche solo l'inizio o solo la fine).
- **Tipi**: Appunti, Attività, Foto, Link (nessuno scelto = tutti).
- **# @**: i tag e le persone che usi, presi dal Dossier; un tocco li aggiunge alla ricerca (o li toglie).
- I **link salvati** di *Da leggere* compaiono tra i risultati (titolo, descrizione, nota, sito e indirizzo) e si aprono nel browser; con i #tag della nota si filtrano come gli appunti.
- Bastano anche solo i filtri: «#viaggi» o «quest'anno» senza parole mostrano appunti e link; attività e foto hanno bisogno di parole.
- **Salva** dà un nome alla ricerca con i suoi filtri: le ricerche salvate compaiono a modale vuota, si applicano con un tocco e si eliminano dal cestino. I periodi relativi («ultimo mese») restano relativi al giorno in cui le usi. Sono nell'esportazione ZIP (`dati/ricerche.json`).
- La migrazione `0013` crea la tabella `saved_searches`: parte da sola all'avvio.

## Aggiornamenti in tempo reale

Quello che si scrive su un dispositivo compare sugli altri in meno di un secondo, senza ricaricare: la pagina del giorno (unendo le modifiche come sempre, senza spostare il cursore), le attività, i promemoria, le foto, le viste settimana e mese e le **liste condivise**, dove le voci aggiunte o spuntate da un familiare arrivano subito anche agli altri.

- Ogni scheda aperta tiene una connessione Server-Sent Events con il server (`/api/events`). Gli avvisi dicono solo *cosa* è cambiato (tipo, giorno, lista): i dati si riscaricano con le API di sempre e i soliti controlli di accesso. Una scheda non riceve l'avviso delle proprie modifiche.
- Se la connessione cade (rete, app in background su iPhone, riavvio del server) il browser la riapre da solo e alla riconnessione riallinea tutto. Senza connessione resta il controllo periodico di prima (pagina ogni 30 s, liste ogni 10 s).
- Al logout le connessioni di quella sessione si chiudono; il numero di dispositivi connessi si vede in *Amministrazione → Sistema*.
- **Nginx**: nessuna modifica alla configurazione d'esempio. Il server manda `X-Accel-Buffering: no` (niente buffer) e un battito ogni 25 secondi, sotto il `proxy_read_timeout` di 120 s.

## Cronologia della pagina

Dall'icona dell'orologio accanto ad *Appunti* si vedono le versioni precedenti del giorno, con cosa è cambiato rispetto ad ora (righe tolte in rosso, aggiunte in verde) o la versione completa, e si può ripristinarne una.

- Il server conserva com'era la pagina **all'inizio di ogni sessione di scrittura** (al primo salvataggio dopo 10 minuti senza versioni), **prima di una cancellazione consistente** (almeno 80 caratteri e il 30% del testo, al massimo una volta al minuto: protegge anche da un'unione tra dispositivi andata storta) e **prima di ogni ripristino**. Si tengono le ultime 50 versioni di ogni giorno.
- Il ripristino entra nell'editor come una modifica qualsiasi: si annulla con ⌘Z/Ctrl+Z, e la versione sostituita resta comunque nella cronologia. Se intanto un altro dispositivo ha scritto, le modifiche si uniscono come al solito.
- Ognuno vede solo la cronologia delle proprie pagine. Serve la connessione; le versioni sono nel database, quindi anche nel backup notturno.
- La migrazione `0008` crea la tabella `page_versions`: parte da sola all'avvio.

## Amministrazione

In *Impostazioni → Amministrazione* (`/admin`, solo per l'amministratore) una pagina riassume lo stato dell'agenda, con un semaforo per backup, disco, calendari, AI e trascrizione. Mostra solo numeri e stati: mai il contenuto delle agende dei familiari né gli indirizzi dei loro calendari.

- **Backup**: data e dimensione dell'ultimo backup notturno, se è verificato (`SHA256SUMS`), quanti file contiene e lo storico recente. Verde entro 30 ore, giallo fino a 3 giorni, rosso oltre o se manca il dump. Serve la cartella dei backup montata in sola lettura: il `docker-compose.yml` monta `/srv/agenda/backups` su `/backups` e imposta `BACKUP_DIR=/backups`.
- **Sistema**: versione, avvio, database (dimensione, righe per tipo di contenuto, tabelle più grandi), spazio di foto e schizzi e spazio libero sul disco, sessioni attive.
- **Servizi**: AI (provider, giorni indicizzati e in attesa), Whisper raggiungibile, notifiche push (dispositivi registrati), email, OCR in coda o falliti; **calendari** con l'ultima sincronizzazione e l'ultimo errore (es. URL scaduto).
- **Manutenzione**: elimina le foto orfane (file senza più una riga nel database, più vecchi di un'ora: prima mostra quante sono e quanto occupano), sincronizza subito tutti i calendari, ricostruisce l'indice dell'AI, cancella le sessioni scadute e le bozze di schizzi abbandonate. Ogni operazione resta nel log del server.

La migrazione `0007` aggiunge ai calendari le colonne dell'ultimo errore: parte da sola all'avvio.

## PWA e offline

- **Installazione**: su iPhone/iPad, Safari → *Condividi* → *Aggiungi alla schermata Home*; su desktop, l'icona di installazione nella barra degli indirizzi (Chrome/Edge).
- **Offline**: l'app si apre anche senza rete. Le pagine già viste (e i giorni attorno a oggi, precaricati) si leggono dal dispositivo. Si può scrivere su qualunque giorno: le modifiche finiscono nella coda locale e partono da sole al ritorno della connessione o del server; finché restano lì il pallino è rosso, e grigio quando il dispositivo è offline senza nulla in sospeso.
- **Più dispositivi**: ogni salvataggio dichiara la versione da cui parte. Se nel frattempo un altro dispositivo ha salvato, le due versioni si uniscono riga per riga e non si sovrascrive nulla:
  - riga cambiata da una sola parte → vince quella modifica;
  - stessa riga cambiata da entrambi → restano tutte e due, una sotto l'altra;
  - righe nuove → entrano al loro posto.
  Quello che stai scrivendo non si perde mai: il cursore resta dov'è e *Annulla* continua a valere per le tue modifiche. Le pagine scritte offline si uniscono allo stesso modo quando partono.
- **Aggiornamento**: la pagina aperta scarica da sola le modifiche degli altri dispositivi ogni 30 secondi (se è visibile) e quando si torna sulla scheda.
- **Tasto sync** (in alto a destra, col pallino di stato): invia subito le modifiche in coda e scarica quelle degli altri dispositivi, insieme a calendari, meteo e collegamenti del giorno.
- **Ricerca, Dossier e attività** richiedono la rete per i dati aggiornati; offline mostrano l'ultima copia salvata, se esiste.
- **Aggiornamenti**: dopo un nuovo deploy compare *Nuova versione disponibile · Aggiorna*. La pagina non si ricarica mai da sola mentre si scrive.
- **Logout**: elimina il database locale e ogni contenuto dell'utente dal dispositivo.

## Calendari

- Il server riscarica i calendari `.ics` ogni 15 minuti, più una volta subito dopo l'avvio.
- La pagina del giorno rilegge eventi e meteo quando torni sulla scheda (al massimo una volta al minuto).
- Il tasto sync chiede al server di riscaricare subito tutti i tuoi calendari (saltando quelli aggiornati nell'ultimo minuto).

## Tag personalizzabili

In *Impostazioni → Tag* ogni utente sceglie le proprie liste (maiuscole indifferenti, più tag per lista, *Predefiniti* per tornare all'inizio):

| Lista | Predefinito | Effetto |
|---|---|---|
| Attività | `#todo` | la riga diventa un'attività di *Da fare* (es. aggiungi `#dafare`) |
| Non stampare | `#noprint` | la riga resta a schermo ma non si stampa |
| Privati | `#privato` | la riga non si stampa e non viene mai letta dall'AI |

Cambiando i tag attività si ricalcolano le attività di tutti i giorni (quelle completate restano). Cambiando i tag privati si rifà l'indice AI.

## Liste condivise

Da *Liste* (icona cestino nell'header, nel menu ⋯ su iPhone) si creano liste che non appartengono a un giorno: spesa, regali, farmacia…

- **Condivisione**: chi crea la lista sceglie con quali membri della famiglia condividerla. Tutti i membri aggiungono, modificano e spuntano le voci. Rinominare, condividere ed eliminare spetta solo a chi l'ha creata; gli altri possono lasciarla.
- **Voci**: `2 latte`, `500g farina`, `3x yogurt` separano da sole la quantità. Toccando una voce si modificano testo, quantità e nota. Le voci spuntate finiscono in *Presi* con chi le ha prese; *Svuota* le toglie.
- **Dagli appunti**: nelle impostazioni della lista ogni membro può collegare un proprio `#tag` (per esempio `#spesa`). Una riga come `#spesa uova bio` in qualsiasi giorno diventa una voce della lista (e così un link salvato in *Da leggere* con `#spesa` nella nota, come voce cliccabile), e se modifichi la frase la voce si aggiorna. Collegando il tag entrano subito anche le righe degli ultimi 30 giorni. Un tag porta a una sola lista. Le righe con un tag privato non entrano mai in una lista, perché le liste si condividono.
- **Aggiornamento**: la lista aperta si riscarica ogni 10 secondi, al ritorno sulla scheda e col tasto sync. Offline si legge l'ultima copia, ma per modificarla serve la rete.

## Luoghi

Mentre scrivi, il tasto 📍 della toolbar (anche nella barra sopra la tastiera su iPhone) apre la ricerca dei luoghi:

- **Cerca** per nome o indirizzo ("Anteo", "Teatro alla Scala", "via Roma 10"): i risultati vengono da OpenStreetMap e privilegiano la località del meteo.
- **Sono qui** usa il GPS del dispositivo e propone i posti vicini.
- **I tuoi luoghi**: ogni luogo scelto viene memorizzato e ricompare fra i recenti, anche offline. Si può anche usare un nome scritto a mano, senza indirizzo.

Negli appunti il luogo è il suo nome con una puntina. Il testo resta normale, quindi ricerca, AI e stampa lo leggono. Toccandolo si vedono indirizzo e categoria, si apre in **Apple Mappe** o **Google Maps** e si va a **Tutti i giorni qui**. In *Dossier → Luoghi* ci sono tutti i luoghi con i giorni in cui compaiono; da lì si rinominano o si tolgono.

I luoghi sono personali: ogni utente vede solo i propri. Le ricerche partono dal server, quindi l'IP dei dispositivi non esce, e restano in cache 24 ore. Al servizio arrivano solo il testo cercato e un punto di riferimento (località del meteo arrotondata a ~1 km, o la posizione per *Sono qui*). Il servizio predefinito è Photon di Komoot (`https://photon.komoot.io`); per usarne uno proprio, imposta `PLACES_SEARCH_URL`.

## Promemoria e notifiche

- **Attivazione**: *Impostazioni → Notifiche → Attiva le notifiche*, su ogni dispositivo (consenso esplicito). Su iPhone/iPad serve l'app installata sulla schermata Home (iOS 16.4+).
- **Invio**: un cron ogni minuto invia i promemoria scaduti e calcola il successivo alla stessa ora locale (`APP_TIMEZONE`), anche al cambio dell'ora legale; "ogni mese il 31" cade l'ultimo giorno dei mesi corti. Se il server resta spento, al riavvio arriva una sola notifica e le occorrenze perse contano nel *per N volte*. Un promemoria legato a un'attività già completata non viene inviato.
- **Riserva**: Telegram (token del bot da @BotFather + chat ID) e/o email (richiede `SMTP_*` sul server). Si usa per i promemoria *importanti* e quando nessun dispositivo riceve la push.
- **Scadenze del giorno**: ogni mattina (alle 08:00, o all'ora scelta in *Impostazioni → Notifiche → Avvisi automatici*, o spento) una notifica con le attività che scadono oggi o sono già scadute; toccandola si apre il giorno. Niente notifica se non c'è niente in scadenza, mai due nello stesso giorno; se l'ora scelta è già passata si parte da domani. Senza dispositivi push usa il canale di riserva.
- **Liste condivise**: quando un familiare aggiunge voci a una lista condivisa (a mano, dagli appunti con il #tag della lista o da un link salvato), gli altri membri ricevono una notifica sola dopo un minuto di calma (al massimo cinque): «Anna ha aggiunto latte, pane e uova». Le voci già spuntate o tolte nel frattempo non contano, e una frase corretta negli appunti non riavvisa. Si spengono per tutte le liste nelle impostazioni o per una lista sola dalle sue impostazioni.
- La migrazione `0014` aggiunge le preferenze degli avvisi e il silenzio per lista: parte da sola all'avvio, e il primo riepilogo arriva la mattina dopo il deploy.
- **Chiavi VAPID**: generate al primo avvio in `UPLOADS_DIR/.vapid.json` (o da `VAPID_*`). Vanno conservate: cambiarle obbliga a riattivare le notifiche su ogni dispositivo.

## Stampa

- **Come**: `Cmd/Ctrl+P` (o l'icona stampante) apre il pannello; *Anteprima e stampa* mostra i fogli e apre la finestra di stampa del browser, da cui si può anche salvare in PDF. Sulla pagina di anteprima `Cmd/Ctrl+P` è la stampa normale del browser.
- **Formato**: A4 verticale, carta bianca, inchiostro `#1A1A1A` e accento `#7A283B` con qualunque tema. Ogni giornata è una tabella: data, settimana e santo in testa e la frase del giorno in fondo si ripetono su ogni foglio di una giornata lunga.
- **Righe private**: paragrafi, voci di elenco (con le sotto-voci), attività ed eventi che contengono `#noprint` o `#privato`, con qualsiasi maiuscola, non vengono stampati. Il filtro è sul server. Un giorno con solo righe private conta come vuoto.
- **Foto e schizzi**: le foto finiscono in fondo alla giornata come polaroid, gli schizzi al loro posto negli appunti. Si escludono dall'icona stampante nel lightbox o nell'editor dello schizzo, oppure tutte insieme togliendo *Foto* dal pannello. Una didascalia con `#noprint` / `#privato` esclude la foto.
- **Consiglio**: per stampare un anno intero meglio il computer; da telefono il pannello avvisa sopra i 60 giorni.

## Foto, voce e schizzi

- **Foto**: dal pulsante immagine (toolbar o barra sopra la tastiera) o trascinandole sulla pagina; su iPhone si sceglie tra fotocamera e libreria. Il server ruota secondo l'EXIF, ridimensiona e salva solo JPEG puliti (niente GPS) in `UPLOADS_DIR/photos/<utente>/`; le immagini passano sempre dall'API autenticata. Va incluso nel backup insieme al database.
- **OCR**: italiano, completamente offline, una foto alla volta in background (all'avvio, dopo ogni caricamento e ogni 10 minuti). Il modello è nel pacchetto `@tesseract.js-data/ita`; la cache sta in `UPLOADS_DIR/.tesseract`. Il testo letto si vede nel lightbox e si trova con `Cmd/Ctrl+K`.
- **Note vocali**: registrate nel browser (fino a 5 minuti) e mandate a un servizio di trascrizione compatibile con l'API OpenAI `/audio/transcriptions`, in italiano; l'audio non viene salvato. Si configura con:
  - `WHISPER_API_URL`: base dell'API, es. `https://api.openai.com/v1` o un server locale (`faster-whisper-server`, `whisper.cpp`, LocalAI…);
  - `WHISPER_API_KEY`: chiave, se richiesta;
  - `WHISPER_MODEL` (default `whisper-1`).
  
  **Whisper locale (gratuito, l'audio non esce di casa)**: il `docker-compose.yml` include il servizio `whisper` ([Speaches](https://github.com/speaches-ai/speaches), solo CPU), raggiungibile dall'agenda sulla rete interna senza porte aperte. Nel `.env`:

  ```
  WHISPER_API_URL=http://whisper:8000/v1
  WHISPER_API_KEY=agenda
  WHISPER_MODEL=Systran/faster-whisper-small
  ```

  Poi `docker compose up -d` e, la prima volta, si scarica il modello (qualche centinaio di MB, resta nel volume `whisper-models`):

  ```bash
  docker exec agenda-quotidiana wget -qO- --post-data='' http://whisper:8000/v1/models/Systran/faster-whisper-small
  ```

  `Systran/faster-whisper-medium` è più preciso ma più lento (2–3 GB di RAM). Se una nota dà *Servizio di trascrizione non raggiungibile*, `docker logs agenda-quotidiana | grep trascrizione` e `docker logs agenda-whisper` dicono perché.

  Senza `WHISPER_API_URL` il microfono avvisa che la trascrizione non è attiva. Il microfono richiede HTTPS; se Nginx aggiunge un `Permissions-Policy`, deve consentire `microphone=(self)`.
- **Schizzi**: dalla matita nella toolbar. Tela a tutta pagina con tre penne, evidenziatore, gomma (cancella il tratto intero), annulla/ripeti (`Cmd/Ctrl+Z`) e *Più spazio*. Con l'Apple Pencil il dito e il palmo non disegnano. Si salvano i tratti (non un'immagine) e il server genera l'SVG; uno schizzo tolto dagli appunti viene eliminato dopo 7 giorni.

## Chiedi alla tua Agenda (AI)

- **Come**: `Cmd/Ctrl+K` → *Chiedi all'Agenda*. La risposta usa solo i tuoi appunti e il testo delle tue foto, cita le date (toccale per aprire il giorno) e mostra le giornate consultate. Si possono fare domande di seguito ("e a febbraio?"); *Nuova conversazione* riparte da zero. Date come "ieri", "28 dicembre" o "10/3/2025" nella domanda vengono cercate direttamente.
- **Privacy**: ogni utente interroga solo la propria agenda (tutte le query filtrano per `user_id`). Le righe e le didascalie con un tag privato (default `#privato`, vedi *Tag personalizzabili*) non vengono indicizzate e non escono mai dal server. Con OpenAI o Gemini il resto degli appunti pertinenti viene inviato al provider per generare la risposta; con Ollama resta tutto in casa.
- **Indicizzazione**: un lavoro in background (ogni minuto) trasforma le giornate cambiate in vettori. Rifà solo i brani modificati e aspetta 15 secondi dall'ultima modifica. Al primo avvio legge tutto l'archivio, e intanto la tab mostra quanti giorni mancano. Se cambi `AI_EMBED_MODEL`, l'indice si ricostruisce da solo.

### 1. pgvector sull'host (una volta)

```bash
sudo apt install postgresql-18-pgvector
sudo -u postgres psql -p 5433 -d agenda -c "CREATE EXTENSION IF NOT EXISTS vector;"
```

Poi riavvia l'agenda: all'avvio crea la tabella `daily_embeddings` (indice HNSW). Senza pgvector l'app funziona lo stesso, e la tab AI spiega cosa manca.

### 2. Provider (nel `.env`)

| `AI_PROVIDER` | Costo | Cosa serve | Modelli di default |
|---|---|---|---|
| `openai` | a consumo (pochi centesimi al mese per una famiglia) | `AI_API_KEY` | chat `gpt-4o-mini`, embedding `text-embedding-3-small` |
| `gemini` | ha un livello gratuito, con limiti | `AI_API_KEY` da Google AI Studio | chat `gemini-2.5-flash`, embedding `gemini-embedding-001` |
| `ollama` | gratis, sul NUC | Ollama raggiungibile dal container | chat `gemma3:4b`, embedding `bge-m3` |

Opzionali: `AI_CHAT_MODEL`, `AI_EMBED_MODEL`, `AI_BASE_URL` (qualunque altro servizio compatibile con l'API OpenAI). Dopo una modifica: `docker compose up -d --force-recreate agenda`.

**Ollama**: va raggiunto dal container come Whisper. Il modo più semplice è aggiungerlo al `docker-compose.yml`:

```yaml
  ollama:
    image: ollama/ollama
    container_name: agenda-ollama
    restart: unless-stopped
    volumes:
      - ollama-models:/root/.ollama
```

Aggiungi anche `ollama-models:` sotto `volumes:`. Nel `.env` metti `AI_PROVIDER=ollama` e `AI_BASE_URL=http://ollama:11434/v1`, poi scarica i modelli: `docker exec agenda-ollama ollama pull bge-m3` e `docker exec agenda-ollama ollama pull gemma3:4b`. Su CPU le risposte arrivano in qualche secondo, a pezzi.

**Diagnosi**: `docker logs agenda-quotidiana | grep AI` mostra il provider attivo (*AI pronta: …*) e gli eventuali problemi (pgvector mancante, chiave non valida, servizio non raggiungibile).

## Deploy (host Ubuntu)

1. **Database** sul PostgreSQL 18 dell'host:
   ```sql
   CREATE ROLE agenda LOGIN PASSWORD '…';
   CREATE DATABASE agenda OWNER agenda;
   \c agenda
   CREATE EXTENSION IF NOT EXISTS pg_trgm;
   CREATE EXTENSION IF NOT EXISTS pgcrypto;
   ```
   Crea le estensioni come superuser, perché un utente non privilegiato potrebbe non poterlo fare. Poi consenti l'accesso dalla rete Docker:
   - in `postgresql.conf`: `listen_addresses = 'localhost,172.17.0.1'`;
   - in `pg_hba.conf`: `host agenda agenda 172.16.0.0/12 scram-sha-256`.
2. **Cartella upload**, inclusa nello script di backup:
   ```bash
   sudo mkdir -p /srv/agenda/uploads && sudo chown 1000:1000 /srv/agenda/uploads
   ```
3. **Configurazione**: `cp .env.example .env`, poi imposta `DATABASE_URL=postgres://agenda:…@host.docker.internal:5433/agenda` (la porta del cluster: verificala con `pg_lsclusters`) e, se vuoi, `INVITE_CODE`.
4. **Avvio**: `docker compose up -d --build`. Il container ascolta solo su `127.0.0.1:3000` e all'avvio applica migrazioni e seed.
5. **Nginx**: copia `deploy/nginx.conf.example`, poi esegui `sudo nginx -t && sudo systemctl reload nginx`.

## Backup

Due livelli, complementari.

**1. Backup notturno del server** (`deploy/backup.sh`): ogni notte crea in `/srv/agenda/backups/AAAA-MM-GG_HHMM/`
- `db.dump`: `pg_dump` del database in formato custom, verificato con `pg_restore --list` subito dopo;
- `uploads/`: foto, documenti allegati, schizzi e chiavi VAPID delle notifiche. I file già presenti nel backup precedente sono hard link, quindi ogni notte occupa solo lo spazio delle foto nuove.

Tiene gli ultimi 14 backup e il primo di ogni mese per 12 mesi. Installazione sul NUC (dalla cartella del repository):

```bash
sudo install -m 755 deploy/backup.sh /usr/local/sbin/agenda-backup
sudo install -m 644 deploy/agenda-backup.service deploy/agenda-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now agenda-backup.timer
sudo systemctl start agenda-backup.service && journalctl -u agenda-backup -n 20
```

Le impostazioni predefinite valgono per il deploy descritto sopra (database `agenda`, cluster sulla porta 5433, upload in `/srv/agenda/uploads`). Per cambiarle crea `/etc/default/agenda-backup`, per esempio:

```bash
PG_PORT=5433
KEEP_DAYS=14
KEEP_MONTHS=12
# Copia su un secondo disco: un backup sullo stesso disco non protegge da un guasto del disco.
OFFSITE_DIR=/media/backup-usb/agenda
```

Lo stato dell'ultimo backup si vede anche in *Impostazioni → Amministrazione*. `systemctl list-timers agenda-backup` mostra la prossima esecuzione; `/srv/agenda/backups/ULTIMO_BACKUP` contiene la data dell'ultimo riuscito. Il file `.env` non è incluso: salvane una copia a parte, una volta.

**Ripristino** (es. da `2026-12-25_0315`):

```bash
docker compose stop agenda
sudo -u postgres dropdb -p 5433 agenda
sudo -u postgres createdb -p 5433 -O agenda agenda
sudo -u postgres pg_restore -p 5433 -d agenda /srv/agenda/backups/2026-12-25_0315/db.dump
sudo rsync -a --delete /srv/agenda/backups/2026-12-25_0315/uploads/ /srv/agenda/uploads/
docker compose start agenda
```

**2. Esportazione personale**: in *Impostazioni → I tuoi dati* ogni familiare scarica un archivio ZIP con le sue giornate in Markdown (leggibili con qualsiasi editor, anche senza l'app), le foto, gli schizzi in SVG e tutti i dati in JSON (attività, promemoria, liste, luoghi, calendari, impostazioni). Non contiene password, sessioni né il token di Telegram. Massimo 5 esportazioni l'ora per utente.
