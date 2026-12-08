# Father's Tool Box site (fatherstoolbox.com)

A design polish of version 3 (`../fatherstoolbox-site-v3`, left untouched). Wording, facts and Scripture are unchanged; only the design moved.

## Design changes from version 3
- **Palette**: limestone page instead of cream paper. Lapis (ultramarine) is now the main accent for buttons, links and initials. Vermilion is kept for rubrics only, as in a missal, and gold leaf marks what is holy.
- **Type**: one family, EB Garamond, used like a printer would. Labels are red small capitals in place of tracked sans-serif caps, each page headline opens with a lapis versal initial, and numbers use old-style figures. Inter is no longer loaded.
- **One moment of motion**: when the page loads, light passes once through the stained glass window. Nothing else animates, and the effect is off for visitors who ask for reduced motion.
- **The liturgical year drawn to scale**: a band shows the current liturgical year, from the First Sunday of Advent onward, in its real proportions with a "Today" marker. It is computed in `liturgy.js`.
- **Less chrome**: the ribbon of service names, the i/ii/iii numerals on services (they are not a sequence), the arrows on buttons and the italic red words in headlines are gone. Roman numerals stay on How We Work, because that is a real sequence.
- How We Work sits in a deep lapis band. The closing call is a vellum holy card with a gold rule, and the services sit on a single vellum leaf.

---

## Carried over from version 3

### Catholic content (from v3)
- **Hero window**: a Gothic stained glass window, a rose window with the Chi-Rho at its centre above two lancets bearing Alpha and Omega (Revelation 22:13).
- **Liturgical season**: a top band ("Laudetur Iesus Christus") shows the Church's current season with its colour. `public/liturgy.js` works it out in the visitor's browser (Easter computus; US calendar, where Epiphany is the Sunday between Jan 2 and 8). Checked against 2024 to 2027 dates.
- **Through the liturgical year** (home): Advent, Christmas, Ordinary Time, Lent, Triduum, Easter and Pentecost, with liturgical colours and what the parish communicates in each. Today's season is marked "Now".
- **Scripture** throughout (NABRE, checked against bible.usccb.org): Romans 10:14 (home), Romans 10:17 (About), Matthew 7:7 (Contact), and one verse for each How We Work step: Luke 14:28, James 1:22, Proverbs 27:23, 1 Thessalonians 5:21. Shortened verses end in an ellipsis.
- **Services** now list concrete parish items (Mass, Confession and Adoration times, sacrament preparation, OCIA, bulletin, Advent/Lent/Holy Week schedules, livestreams).
- **About** adds "In the Church's tradition": Vatican II's decree *Inter Mirifica* (1963, which also began World Communications Day) and St. Francis de Sales, named patron of writers and the Catholic press by Pius XI in 1923.
- **Contact form** adds an optional "Your role" (Pastor, Parochial vicar, Deacon, Parish staff, ...) and "Parish or diocese". `src/worker.js` includes both in the email.
- Footer: "Ad maiorem Dei gloriam" and a short invocation of St. Francis de Sales. The 404 page asks St. Anthony's help.

## What is here
- `public/`: the static site (pages, `styles.css`, `liturgy.js`, `favicon.svg`, self-hosted EB Garamond under the SIL OFL; the Inter font files are unused leftovers). Google Tag Manager (container GTM-NX2D9ZXR) loads on every public page for analytics; the admin pages are left out. Nothing else loads from third parties.
- `functions/api/contact.js`: a Cloudflare Pages Function that sends the contact form to darwin.sayo@gmail.com through Resend.

## Deploy (Cloudflare Pages, connected to this GitHub repo)
Every push to `main` deploys automatically.

Stylesheets and scripts are linked with a version tag, such as `/styles.css?v=20261114`. When you change a `.css` or `.js` file, change the tag on every page that loads it, so browsers fetch the new copy instead of an old cached one.

1. Cloudflare dashboard, Workers & Pages, Create, Pages, Import an existing Git repository. Pick `darwinsayo/fatherstoolbox-site`.
2. Build settings: Framework preset None, build command empty, build output directory `public`. Save and Deploy.
3. Pages project, Custom domains, Set up a custom domain: add `fatherstoolbox.com`, then `www.fatherstoolbox.com`.

## Pages
Home (`index.html`), About, Resources (`resources.html`, which lists Parish times under `/parishtimes/` the Liturgical calendar under `/calendar/`, the fill-in-the-blank homily under `/homily/` and The Library under `/library/`), Contact and a 404 page.

## Contact form (Resend)
1. In Resend, make sure fatherstoolbox.com is a verified sending domain (or use another verified domain; see `CONTACT_FROM`).
2. Pages project, Settings, Variables and Secrets (Production): add `RESEND_API_KEY` as a secret. Optional: `CONTACT_FROM`, `CONTACT_TO`.
3. Redeploy (Deployments, latest, Retry deployment), then send a test from the Contact page.
Until the key is set, the form answers "not set up yet" instead of sending.

## Preview locally
`npx wrangler pages dev public`, then open http://localhost:8788.

---

## Parish times (moved from manymanytoes.com)

- `public/parishtimes/` holds the "All dioceses" page and one live map each for the Diocese of Covington (53 parishes), the Diocese of Lexington (58), the Archdiocese of Cincinnati (93, Cincinnati area) and the Diocese of Kansas City-St. Joseph (88, added 14 Nov 2026) the Diocese of Oakland (75, California, added 14 Nov 2026) and the Archdiocese of San Francisco (90, California, added 15 Nov 2026). Each map is a single self-contained HTML file; the parish data and times live in the `DATA` object inside its `<script>`.
- They were ported from the Eleventy site as-is. Only the look changed to match this site (limestone, lapis, EB Garamond), plus links and the site name in the search-engine data.
- `parishcheck/` is the private list of parishes to check by hand. It sits outside `public/`, so it is never published. `.pages.yml` lets Pages CMS edit it, as before.
- Rules for the times: only the parish's own website counts (Facebook is not a website), never guess, confession with no end time gets 30 minutes, no communion services. Times are shown as the parish posts them: Eastern for the Kentucky and Cincinnati maps, Central for Kansas City-St. Joseph and Pacific for Oakland and San Francisco, whose pages label their times and live clocks.

---

## Liturgical calendar (`/calendar/`)

- The Roman Rite as observed in the dioceses of the United States: the General Roman Calendar plus the Proper Calendar for the USA. Month view, day detail (rank, color, season and week, Sunday and weekday cycles, optional memorials, transfers, holy days of obligation), a to-scale season band, the year's movable dates and holy days, and an `.ics` download of solemnities, feasts and holy days (memorials optional).
- `public/calendar/rubrics.js` adds, for each day, "At the altar" (Gloria, Creed, Alleluia, Sequence, flowers and music, vestments, funeral, ritual and votive Masses, fasting and abstinence), a Liturgy of the Hours guide (psalter week, which Office, Te Deum, Evening Prayer I, links to Universalis for the texts) and a note on the season. Each rule cites the GIRM, GILH, Universal Norms or Code of Canon Law; no liturgical text is reproduced.
- `public/calendar/ordo.js` does all the liturgical work, in the browser, for any year from 1970 to 2199. Movable celebrations come from rules (Easter computus, Advent, Epiphany on the Sunday between Jan 2 and 8, Ascension on Sunday or, as an option, Thursday in the provinces of Boston, Hartford, New York, Omaha and Philadelphia), and precedence and transfers follow the Table of Liturgical Days. Saints are one table, `SAINTS`, at the top of the file.
- Readings are linked to bible.usccb.org, never copied.
- `node tests/ordo.test.js` checks the Easter computus against a second algorithm (1583 to 4099), checks the seasons against `liturgy.js` every day 1970 to 2199, checks transfer rules against years when they happened, and compares every day of 2025, 2026 and 2027 with the USCCB calendars (`tests/usccb/*.txt`, facts read from the USCCB PDFs).
- When the Church adds a saint or the USCCB changes the US calendar: add a line to `SAINTS` (with the first year, so earlier years stay as they were), add the next year's USCCB calendar to `tests/usccb/`, and run the test.

## The fill-in-the-blank homily (`/homily/`)
A lighthearted word game about parish life. Templates, word lists, patron saints and the word filter are in `public/homily/homily.js`; its content rules are at the top of that file. Everything runs in the browser and nothing is stored. Check it with `node tests/homily.test.js`.

## The Library (`/library/`)

A small shelf of public-domain Catholic books to read on the site, listed under Resources. Each book is split into chapter pages. Readers can search across the books and highlight passages.

- **Where things are.** `library/books/*.json` holds each book as cleaned text (one file per book: its title, author, edition credit, parts and chapters). `library/build.mjs` turns those files into the pages under `public/library/`. `public/library/library.css`, `library.js` and `search.js` are written by hand. Everything else under `public/library/` is generated, and is committed because the site has no build step on Cloudflare.
- **After any change** to a book file, to `library/build.mjs`, or to the site's header, menu or footer, run `sh library/rebuild.sh` from the repository root (it needs Node 18 or later and downloads Pagefind 1.6.0 the first time). It rewrites the pages, takes the header and footer from `public/resources.html` so they always match the rest of the site, and rebuilds the search index in `public/library/pagefind/`. If `library.css` or a script changes, raise `VERSION` in `library/build.mjs` so browsers fetch the new file.
- **Search** is [Pagefind](https://pagefind.app): the index is a set of small static files, and the search runs in the reader's browser. Nothing is sent to a server.
- **Highlights, text size, day or night, and "continue reading"** are saved in the reader's own browser (`localStorage`, keys starting `ftb.library.`). There are no accounts. Clearing site data removes them, so the My highlights page offers a download.
- **Editions.** Only public-domain editions are used, and each book's pages credit the edition. `library/coming.json` lists books promised but not yet prepared, which the front page names until they are built (all five are built now, so it is empty).
- **Introduction to the Devout Life** comes from three library scans of the same printing (Frederick Pustet & Co., undated, about 1900) on the Internet Archive: `introductiontodefran`, `introductiontode00franuoft` and `introductiontode0000fran_h2t6`. `library/import/devout_life.py` compares the three scans word by word and keeps the reading two of them agree on, then applies `library/import/devout_life_fixes.json`: chapter titles, each chapter's opening words (the ornamental initials cannot be read by a scanner), about 300 corrections of words the scans or the printer got wrong, and the edition's three footnotes. To correct a slip in the text, add a `[wrong, right]` pair under that chapter's number in `words` and run the importer again (`pip install english-words`, then `python3 library/import/devout_life.py <folder holding the three scans' *_djvu.html files from archive.org>`), then `sh library/rebuild.sh`. The two corrected Scripture references (Gen. xxviii and Ps. xciv, misprinted in the edition) are in the same file.
- **The Imitation of Christ** is Bishop Challoner's Catholic translation (Cummiskey, Philadelphia, 1838), taken from an Archive.org scan of the printing (`imitation-TheFollowingOfChrist1838.txt`) and compared against the 1819 London printing. `library/import/challoner.py <folder holding the two scans>` cleans the scan's recognition errors (rules in the script, hand repairs in `library/import/challoner_fixes.json`; `--report` lists what it could not settle). The text has been spot-read, not proofread in full. Then `sh library/rebuild.sh`.
- **The other three books** come from Project Gutenberg's plain-text ebooks (fetched through Archive.org's copies; Gutenberg's own header, licence and name are dropped). `library/import/gutenberg.py` imports *The Baltimore Catechism No. 2* (ebook 14552) and *Orthodoxy* (ebook 130); `library/import/douay_rheims.py` imports the Douay-Rheims Bible (Challoner revision, ebook 8300). Run `python3 -I library/import/gutenberg.py <folder holding pg14552.txt and pg130.txt>` or `python3 -I library/import/douay_rheims.py <folder holding pg8300.txt>`, then `sh library/rebuild.sh`. The ebook of the Bible has typing slips: wrong verse numbers, a few lost verses and about 150 misspelled words. `library/import/douay_rheims_fixes.json` lists every repair (exact text replacements, missing verses supplied from the 1914 John Murphy Company printing on Archive.org, and whole-word spelling fixes), and `python3 -I library/import/douay_rheims.py <folder> --report` lists any place where the verse numbers still do not run in order (it should print 0). Psalms 9 and 113 continue their verse numbers past the point where the printing starts again at 1, so that each verse has its own number.

## Events and RSVPs
Events are organized by parish:

- `/events/`: all upcoming events across parishes, with a parish filter (`public/events/index.html`).
- `/parishes/<parish>/`: one parish's events.
- `/parishes/<parish>/events/<event>/`: an event page. Each event page is its own hand-designed HTML file (the Advent flyer look lives in `advent-lessons-carols`). Placeholders are highlighted yellow (`class="ph"`).
- `public/events.json` lists the parishes and events that the two list pages show.
- Short links in `public/_redirects`: `/event/` and `/adventcarols` (Advent Lessons & Carols), `/openhouse` (Father Harry's Open House), `/christmaswalk` (Warm Up at Urlage Hall during the Christmas Walk), `/raffle` (its raffle entry page; entries are saved as event `christmas-walk-raffle`).

**Add a parish:** add it to `events.json` and copy `public/parishes/st-cecilia/index.html` to `public/parishes/<slug>/index.html` (change the name, text and `data-parish`).
**Add an event:** copy an existing event folder to `public/parishes/<parish>/events/<event>/`, edit it, (if it has an RSVP form) change the two hidden `parish` and `event` fields in the form. An event with no RSVP, like the concert, simply has no form. Add a matching entry to `events.json` (with `"rsvp": true` if the page has a form).

RSVPs post to `functions/api/rsvp.js`, which stores them in a Cloudflare D1 database (no email service needed), saved with the parish and event slugs. One-time setup: Cloudflare dashboard, Storage & Databases, D1, create a database (for example `fatherstoolbox-rsvps`); run `db/schema.sql` in its Console tab; then Pages project, Settings, Bindings, add a D1 database binding named `RSVP_DB` (Production, and Preview if wanted) and redeploy. Until the binding exists the form shows an error message. Responses for one parish: `SELECT * FROM rsvps WHERE parish = 'st-cecilia' ORDER BY id;`.

Headcount forms: a form that sends `adults` and `children` (the Open House) has its total saved as `attending`, and the adults, children, phone and dietary note saved as lines in `note`. Email is optional for the events listed in `EMAIL_OPTIONAL` in `rsvp.js`.

Duplicate RSVPs: before saving, `rsvp.js` compares the reply with the ones already saved for the same parish and event. A reply with the same email (any case), the same phone (any formatting), or the same name ("The Smith Family" = "Smith") is not saved, unless the two give different emails or different phones (two households that share a name). The form then gets status 409, and the Open House page says the RSVP is already in and gives the office phone and email for changes. Check it with `node tests/rsvp.test.mjs`.

## Open House headcount (private)
`/admin/openhouse/` (not linked anywhere, `noindex`) shows the Father Harry's Open House RSVPs: people coming, adults, children, the allergy and dietary list, every reply with a Remove button for duplicates, and a CSV download. It uses the same `ADMIN_PASSWORD` secret as the raffle page. The API is `functions/api/admin/openhouse.js`.

## Open House guest count (public)
The RSVP section of the Open House page shows how many days are left to reply (through December 8, Eastern time) and, once 20 guests (adults plus children) have replied, a line such as "42 guests are coming so far". The number comes from `functions/api/openhouse-count.js` (`GET /api/openhouse-count`), which returns only the total, never names or details, and returns nothing until the total reaches `SHOW_AFTER` (20). Change `SHOW_AFTER` in that file to show it sooner or later. To preview without real replies, add `?preview-guests=42` (a made-up count) or `?preview-date=2026-12-08` (another day) to the page address.

## Raffle drawing (private)
`/admin/raffle/` (not linked anywhere, `noindex`) lists the Christmas Walk raffle entries (name and email), draws a winner with crypto randomness, lets you draw alternates (a drawn entry is never drawn twice) and downloads the entries as CSV (with phone and whether they ticked "add me to Urlage Hall event emails"). One entry counts per email address. Draws are recorded in the `raffle_draws` D1 table, which the function creates itself. It is protected by the `ADMIN_PASSWORD` secret: Pages project, Settings, Variables and Secrets, add `ADMIN_PASSWORD` (type Secret, Production), then redeploy. The password is never in the repo. The API is `functions/api/admin/raffle.js`.

## Pastoral plan dashboard and worksheet (private)
`/pastoralplan2/` is Father's dashboard (password `ADMIN_PASSWORD`): his worksheet progress for the areas he chose, the link to share for input, responses by role (with a reminder when the pastoral council, finance council or staff have not answered), and every response with theme buttons and a private note he can save. Tagged themes add up into a list showing how often each came up and from which roles; tapping one filters the responses. Tags and notes are saved in the `tags` and `note` columns of `plan_input` (added automatically) and appear in the spreadsheet download. The worksheet's questions live in `public/pastoralplan2/parts.js`, shared by both pages.

`/pastoralplan2/worksheet/` (not linked anywhere, `noindex`) is a fill-in worksheet for St. Cecilia's pastoral plan. It asks for the `ADMIN_PASSWORD` once, then saves every answer as you type. Father and Darwin open the same page and see the same answers. The API is `functions/api/pastoralplan2.js`, which keeps all answers as JSON in one row of a `worksheets` table in the `RSVP_DB` D1 database (created on first use). Two people editing at once only overwrite the fields they changed. "Copy all answers" gives a plain-text version for email. Each part and each goal folds open and shut, one part at a time. A part or goal that Father has opened and left with items blank turns red with "items left, come back", and its tab gets a red dot. A goal counts as finished once it has a sentence and a first objective. When Father folds a part or goal shut by hand, the next one opens. The Print report button (and the browser's own Print) lays out a clean report with only the answered items, goals as tables, and a signature line for the pastor. The page opens with a choice screen: cards for Father's own words, the parish snapshot, measures and review, and seven priority areas (worship, formation, evangelization and welcome, service and outreach, stewardship and facilities, youth and young adults, school and religious education). He picks up to three priority areas, and only the chosen sections appear. His choices are saved with his answers (fields starting `sel_`). Unchosen sections are hidden, never deleted, and any answers in them still appear in the printed report and copied text.

## Pastoral plan input (public form, private answers)
`/pastoralplan2/input/` (not linked anywhere, `noindex`) lets councils, staff, ministry leaders and parishioners share input. A drop-down asks who they are speaking for (pastoral council, finance council, parish staff, ministry leader or volunteer, parishioner, parent or family, young person or young adult, someone else) and then shows a short set of questions for that role plus three questions for everyone. Name is required and comes first. Anyone with the link can send answers, but nobody can read them back. The API is `functions/api/pastoralplan2-input.js`, which stores each response in a `plan_input` table in `RSVP_DB` (created on first use), with a hidden honeypot field and a limit of 20 responses a minute. `/pastoralplan2/responses/` (password, same `ADMIN_PASSWORD`) lists the answers by role with counts, a spreadsheet download and a copy-as-text button. The worksheet links to it.

## Extraordinary Ministers and Lectors schedule (private)
`/schedules/ministers/` (not linked anywhere, `noindex`) is the parish schedule for Extraordinary Ministers of Holy Communion and lectors. It asks for the `ADMIN_PASSWORD` once (remembered in the browser under `ftb.schedules.pw`), and everyone with the password sees and edits the same schedule.

- **Tabs:** Schedule (Masses by day; three EMHC stations and one lector each, picked from drop-downs, with warnings when someone is away, already serving that day or not marked for that role, and a "Fill open stations fairly" button), Ministers (the roster, with roles, contact, away dates and commissioning status, plus paste-a-list), Masses & times (regular Mass times, create Masses for a stretch of dates, holy days and major feasts, stations for each kind of Mass, homebound visit days) and Print & share (copy as text, printable page, sign-up sheet with blank lines on open spots, spreadsheet, one person's dates and a calendar file).
- **Defaults:** regular Masses Saturday 4:00 PM and Sunday 9:00 and 11:00 AM; three EMHCs and one lector per Mass; two ministers per homebound visit. All of these can be changed on the page.
- **Saving:** `functions/api/schedules.js` (`GET` and `POST /api/schedules?m=ministers`) keeps the whole schedule as JSON in one row of a `schedules` table in `RSVP_DB` (created on first use). Each save sends only the people, Masses or settings that changed, so two people editing at once do not undo each other's work. Open pages pick up others' changes every 30 seconds. Check it with `node tests/schedules.test.mjs`.
- **Online sign-up form:** `/schedules/ministers/signup/` is public (no password, `noindex`). People give their name, phone number and email address, choose a password, tick EMHC, Lector or both, and tick the regular Mass times they are available for (taken from the schedule's regular Mass times). `functions/api/schedules-signup.js` (`GET` lists only the regular Mass times, never names; `POST` saves one sign-up, with a honeypot field and limits of 20 a minute and 300 waiting) keeps each sign-up in the schedule's `signups` list. Nothing goes on the schedule until the coordinator presses **Add to schedule** on the Ministers tab, which adds the person (or updates them, matched by name) with their roles and available times. "Fill open stations fairly" then only places people at their available times, and the Schedule tab warns when someone is put at a time they did not choose. The link is on the Print & share tab. Check it with `node --no-warnings tests/schedules-signup.test.mjs`.
- **Each minister's own page:** `/schedules/ministers/me/` (`noindex`). They log in with their email and password and see four small month calendars (the parish schedules four months at a time; the Schedule tab and "Create Masses" also default to the next four months) (serving days filled in wine, open places in their roles and at their times in a dashed gold ring, away days struck through; tap a day for the Mass), their next Masses with a calendar-file download, their details, the Mass times they are available for and their away dates (both editable, and used by the schedule), their phone number, and a password change. `functions/api/minister.js` handles it: passwords are stored only as PBKDF2-SHA256 hashes in a `minister_accounts` table, sessions are an HttpOnly cookie whose token is stored hashed in `minister_sessions` (30 days), and ten wrong passwords pause a login for 15 minutes. A person's login is the `login` email on their roster entry, set when the coordinator adds their sign-up. For someone added by hand, or who forgets their password, the coordinator sets a password in that person's Edit dialog (`action: "setpw"`, which needs `ADMIN_PASSWORD`). The page never shows other people's names. Check it with `node --no-warnings tests/minister.test.mjs` (the tests use Node's built-in SQLite as a stand-in for D1, see `tests/fake-d1.mjs`).
- **Calendar, cancelling and filling places:** on their page a minister taps any day to mark that they can't serve (or undo it); it saves at once. Days that still need someone in their role, at a time they can make, glow gold, and they can take such a place themselves (first come, first served; the coordinator gets a notice). To cancel a place they tap the day, press Cancel and confirm. The place opens, that day is marked as away, the coordinator gets a notice on the Schedule tab, and everyone available then (right role, not away, free that day, time ticked) gets an email through Resend (`RESEND_API_KEY`; sender `SCHEDULE_FROM`, else `CONTACT_FROM`) with a link straight to the open place. Open stations also glow on the coordinator's schedule, and "Fill open stations fairly" only uses people on days and times they can serve.
- **How often:** the sign-up form, each minister's page and the Edit dialog have "How often would you like to serve?" (as often as needed, about once a week, about twice a month, about once a month). "Fill open stations fairly" never gives someone more Masses in a month than they asked for (5, 2 or 1; no limit for "as often as needed") and leans toward those who asked to serve more; the schedule warns when someone is placed more often than they asked.
- **Holy days:** besides the regular weekend times, people can tick "Holy days and major feasts". Masses of the "Solemnity / holy day" kind (added from Masses & times) then only go to those who ticked it, unless they ticked nothing at all.
- The page is one self-contained file. The liturgical season colours come from its own small calendar (Advent, Christmas, Lent, Easter, Ordinary Time and the rose Sundays).
