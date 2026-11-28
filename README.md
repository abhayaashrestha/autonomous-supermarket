# Abhaya Shrestha Autonomous Market
**CSE3CWA / CSE5006 Assignment 4: Autonomous Supermarket
(Simulation, Intelligent Operations & Commercial Assurance)**
Student: **Abhaya Shrestha**, student ID **22640875**
A full-stack web application that builds a small, unattended, IGA-style
supermarket, the fictional Abhaya Shrestha Autonomous Market, near
Swanston Street and Melbourne Town Hall, operates it for 60 simulated
days with a rule-based Store Brain, and reports the result to a remote
manager. The website shows:
- the Model Declaration
- the 60-Day Commercial Report (all four client acceptance areas)
- a Daily Report for every day
- Commercial Assurance checks that trace every figure back to the
stored history
**Submitted Run: `RUN-0001-FADC0875`** (seed 22640875, my
student ID; 30 of 30 assurance checks pass).
| Layer | Technology |
|---|---|
| Frontend | React 18, React Router 6, Recharts, Vite 6; Archivo
variable font bundled locally (works offline) |
| Backend | Node.js, Express 4 |
| Storage | SQLite via `better-sqlite3` (single file, no external
service) |
| Tests | Node's built-in test runner (`node:test`) |
---
## 1. Install and run
**Requirements:** Node.js **20.19+ or 22 LTS**
(developed and tested on 22.22) and npm 10. No environment variables are
needed. On Windows, macOS and Linux, `better-sqlite3` installs a
prebuilt binary; no compiler is normally required.
```bash
npm install # installs root, server and client workspaces
npm run dev # API on http://localhost:3001 and web app on
http://localhost:5173
```
Open **http://localhost:5173\*\*. The app opens the Submitted Run
automatically.
You can also run a single server that serves the built app:
```bash
npm start # builds the client, then serves everything on
http://localhost:3001
```
Optional environment variables: `PORT` (API port, default 3001) and
`ASM_DB_PATH` (alternative database file).
### Other commands
| Command | What it does |
|---|---|
| `npm run check` | Pre-submission check (about a minute). Confirms
the Submitted Run passes assurance and was made from the current model
and catalogue, the reports and findings build, the README names the run
and has no placeholders, the website builds and the tests pass. It lists
anything still to do. `-- --quick` skips the build and tests. |
| `npm run package` | Runs the check, then builds and verifies
`autonomous-supermarket-submission.zip` in the folder above the
project, leaving out `node_modules`, build output and temporary files.
|
| `npm run verify` | Runs all 30 Commercial Assurance checks on the
Submitted Run (exit code 1 on any failure). Pass a run ID to check
another run: `npm run verify -- <run ID>`. |
| `npm test` | Runs three complete simulations on temporary
databases and requires every assurance check to pass. Also tests that
history cannot be updated, deleted or extended, and that the Store Brain
respects the cash constraint. |
| `npm run create-run` | Adds a new, separate 60-day run (random
seed, or `npm run create-run -- 1234`). |
| `npm run plan-opening` | Checks
`server/data/seed/catalogue_draft.csv` and previews the
opening-inventory plan against the A$40,000 budget. Add `-- write` to
save `catalogue.json`. |
| `npm run calibrate-traffic -- <file.csv> --sensor "<name>"
--capture 0.01 --apply` | Reads a City of Melbourne Pedestrian
Counting System CSV and writes measured day-of-week factors and hourly
arrival shares into `modelConfig.js`. Saves the evidence to
`server/data/seed/traffic_calibration.json`. Run without `--sensor`
to list the sensors in the file. |
| `npm run create-submitted-run -- <seed> --replace` | Deletes the
database file and creates a fresh one with a new Submitted Run from the
current model and catalogue. Without `--replace` it refuses to touch
an existing Submitted Run. |
## 2. Database and the Submitted Run
- **Location:** `server/data/supermarket.db`. This one file
contains the catalogue, the Submitted Run and its complete history. It
uses SQLite's rollback journal (not WAL), so nothing lives in side
files.
- **Loading:** the server opens this file on start-up. It
creates missing tables, but it **never deletes, re-seeds or
rewrites** existing data. The `submission` table marks
`RUN-0001-FADC0875` as the Submitted Run, and the app opens it by
default.
- **Creating a new run:** in the app, choose **All runs and
new run** on the directory board, then **Run a new 60-day
simulation** (optionally with a seed). A run takes about 2 seconds.
It is stored alongside the Submitted Run and does not change it. Results
differ between seeds because customer behaviour is stochastic. Use the
**Switch run** menu on the directory board to view another run.
- **Immutability:** 45 SQLite triggers reject any `UPDATE` or
`DELETE` on run, history and daily-record tables, and reject new rows
for a run that is already completed. The API has no edit or delete
routes; the only write is `POST /api/runs`, which appends a new run.
## 3. Where to find each required item in the app
| Requirement | Location in the app |
|---|---|
| Submitted Run and Run ID | Yellow shelf label at the top of the left
directory board (Run ID and seed, on every page); **Overview**
(completion status, configuration fingerprint, assurance result) |
| Model/setup screen: budget, cash, product data | **Store setup
and products** |
| Model Declaration | **Model declaration** |
| Part 1: Business Performance | **Part 1: Business
performance** |
| Part 2: Inventory and Autonomous Operations | **Part 2:
Inventory and operations** (includes condition → action → outcome
cases) |
| Part 3: three findings and recommendations | **Part 3: Diagnosis
and recommendations** |
| Part 4: Commercial Assurance | **Part 4: Commercial
assurance** |
| Daily Reports, Days 1-60 | **Daily Z-reports** (day strip,
dropdown, previous/next); each day prints as an end-of-day Z-report. The
Overview trading calendar also links to every day. |
| Tracing figures to stored records | Every product name links to its
60-day timeline. Every order links to its trace (trigger, cash, lot,
sales, expiry), and every day links to its Daily Report. **Sales
receipts** lists every sale with the stock lots it drew from, and
**Store Brain log** lists every event with its measurements.
Assurance tables link to days and transactions, and CSV exports are on
the Assurance page. |
## 4. Architecture and data flow
```
catalogue.json (reviewed seed) ──► catalogue_products (SQLite, model
input)
│
modelConfig.js (customer model, ▼
Store Brain rules) ──► createRun(): freeze + SHA-256 hash config,
snapshot products into run_products
│ (transaction 1: run configuration recorded before Day 1)
▼
simulate(): Day 1..60 in memory
opening: receive orders → remove expired lots
trading: customers by hour → missions → baskets → FIFO lot sales
closing: Store Brain review → cash-checked orders (arrive next day)
│ (transaction 2: append full history + completion record)
▼
SQLite history (append-only): customers, transactions,
transaction_items, lost_sales,
inventory_lots, inventory_movements, replenishment_orders, cash_ledger,
brain_events,
daily_product_state, daily_summary, run_completions
│
┌───────────────────────────┼─────────────────────────────┐
▼ ▼ ▼
reports/ (Parts 1-3, daily, assurance/ (30 checks recomputed
declaration.js (from the
product, order, txn views) from raw records vs stored figures) run's own
frozen config)
└──────────── Express JSON API (/api/runs/:runId/...) ────┘
▼
React app (client/src/pages)
```
Model configuration, recorded history and derived reports are kept
separate. Reports and checks are computed at request time from stored
records; no report figure is stored as an editable value. Money is
stored as integer cents everywhere, so reconciliations are exact.
```
server/src/sim/ modelConfig.js (all assumptions), demandPlanner.js,
engine.js, rng.js
server/src/brain/ storeBrain.js (rule-based Store Brain)
server/src/runs/ runService.js (freeze, simulate, persist, submit)
server/src/db/ schema.js (tables, indexes, append-only triggers),
connection.js
server/src/reports/ report.js, findings.js, declaration.js
server/src/assurance/ assurance.js
server/src/routes/ api.js
server/scripts/ createSubmittedRun.js, createRun.js, verify.js,
planOpeningInventory.js,
calibrateTraffic.js, check.js, package.js
server/test/ simulation.test.js
client/src/ App.jsx, lib.js, components/ui.jsx, pages/*.jsx, styles.css
```
## 5. Model summary
The full, parameter-level explanation is the **Model
declaration** page, which is generated from the run's frozen
configuration.
**Product world.** There are 71 products in 8 categories, with
Melbourne CBD convenience-supermarket prices and category-specific
margins (overall about 42%). 28 products are perishable, with shelf
lives from 1 day (sushi) to 60 days (butter).
The opening inventory is A$39,826.20, within the A$40,000 budget. It
covers about 16 days of expected demand for non-perishables and 1-6 days
for perishables, depending on shelf life. Low-velocity lines carry a
24-unit minimum presentation stock. `npm run plan-opening` reproduces
the opening plan from `catalogue_draft.csv` using the `openingPlan`
settings in `modelConfig.js`.
**Customers and demand.**
- Daily customers = 547 × day-of-week factor (Mon 0.88, Tue 0.95, Wed
1.00, Thu 1.05, Fri 1.13, Sat 1.10, Sun 0.85) × rain factor (0.9 on rain
days, probability 30%) × noise (sd 7%).
- Arrivals by hour follow measured weekday shares (commute, lunch and a
17:00 after-work peak) and weekend shares (one broad peak at 13:00, very
little before 09:00).
- **Calibration source.** The day-of-week factors and hourly
shares are measured from the City of Melbourne Pedestrian Counting
System, sensor **Swa31** (Swanston Street, location_id 41),
using hourly counts for all 365 days of 2025 between 07:00 and 23:00.
The sensor averaged 31,090 pedestrians on a Sunday and 41,214 on a
Friday. The base of 547 customers assumes **1.5% of passing
pedestrians** shop at the store on an average weekday; that capture
rate is an assumption, not a measurement. The extracted figures are
saved in `server/data/seed/traffic_calibration.json` and can be
reproduced with `npm run calibrate-traffic`.
- Each customer has one of five missions. The mix depends on hour and
day type, and the mission sets the basket size and category mix.
- Within a category, products are chosen by popularity weight.
Day-level category shocks (sd 12%) shift demand between categories.
- Rain triggers umbrella add-ons.
- Unavailable items are substituted within the category 50% of the
time, otherwise recorded as lost sales.
- 25% of perishable purchases take the newest lot (date-checking
shoppers).
**Store Brain (rule-based).** The Brain sees only stock by lot, its own observed demand and cash. It forecasts demand as the 7-day mean of observed first-choice demand (units sold plus unmet requests), blended with the opening-plan estimate during the first week. It then
applies these rules:
- **Low stock:** usable stock for tomorrow (excluding units
expiring at the next opening) at or below the reorder point (1.5, 2.5 or 3 days by class) triggers an order up to the class target.
- **Sold out:** recorded with the hour it happens, and given
top priority at close.
- **Expiry:** expired lots are removed before opening;
near-expiry stock is flagged at close and excluded from usable stock.
- **Slow movers:** more than 21 days of cover with no recent
stockout triggers a flag (with hysteresis) and suppresses replenishment.
- **Short-life fresh lines:** ordered daily, with a weekly
self-adjusting order factor.
- **Cash:** orders are funded by priority (sold out, then
fresh, then low stock; highest daily gross profit first) above an
A$1,000 reserve, and cut or skipped if unaffordable.
- **Lead time:** one day. No orders are placed on Day 60.
**## **## 6. ## 6. AI collaboration
I used Claude (Anthropic) during this project to help with parts of the coding. It helped me get a working starting point, but I still had to check whether the model made sense, whether the results matched the evidence, and whether the application met the assignment requirements. I made changes when something looked wrong or when an assumption needed better support. What I worked on and changed One of the biggest things I did was check the customer traffic assumptions. The first version treated the store like a typical CBD shop, with most customers coming during the working week and much quieter weekends. I was not confident that this was right for a store on Swanston Street, so I looked for actual local data instead of leaving the assumption as it was. I found the City of Melbourne Pedestrian Counting System, downloaded the hourly counts for 2025, and identified the Swa31 sensor on Swanston Street using its location ID. I used the data to adjust the model's daily traffic factors and hourly arrival patterns. The results showed that Saturday was almost as busy as Friday, while Sunday and Monday were quieter. Weekend traffic also peaked around 13:00. The data measures people walking past the location, not people entering the store, so I kept the 1.5% customer capture rate as an assumption rather than presenting it as a measured figure. This change affected more than just the traffic numbers. With the higher expected traffic, the opening stock plan went over the A$40,000 budget by A$1,924.80.I adjusted the non-perishable opening stock cover from 17 days to 16 days to bring the plan within budget. I also went back to the Part 3 findings and checked them against the updated run. The original finding about umbrellas and weather was no longer convincing, so I replaced it. I kept the fresh-food issue, but changed the explanation to reflect the quieter Sunday-to-Tuesday period rather than treating the whole weekend as quiet. I also checked the inventory results because some of them seemed too neat to be realistic. With strict first-in-first-out sales, products with shelf lives of 2 to 10 days had no write-offs. I changed the customer behaviour so that 25% of perishable purchases came from the newest lot, representing shoppers who check dates, and added day-to-day changes in category demand. This gave the simulation more variation and helped avoid relying on an overly simple version of customer behaviour. Another issue was the slow-mover flag in the Store Brain. It was switching on and off on alternate days, which made the behaviour look unstable. I changed the rule to use hysteresis, with the clearing threshold set at 75% of the flag threshold. This means the flag does not immediately switch off as soon as the measurement drops slightly below the original threshold. I also spent time checking performance and fixing smaller issues. One Commercial Assurance query was taking several minutes to run. I investigated the database join, corrected it, and added indexes to the relevant columns. After that, all 30 checks ran in about two seconds. A cash-priority test was also expecting the wrong product to be funded first. I checked the Store Brain's priority rules and found that the test fixture was wrong, so I corrected the test rather than changing the application logic unnecessarily. There was a separate issue with a dual-axis chart that appeared blank because the weekend shading did not have an axis ID. I fixed the chart configuration and checked screenshots to make sure it displayed properly. I also checked how the figures in the reports could be followed back to the stored records. For example, products link to their timelines, orders link to their triggers and stock movements, and sales receipts show which stock lots were used. The Commercial Assurance checks recalculate figures from the stored records, which makes it easier to verify where the results came from.
Before submitting, I ran the pre-submission check and automated tests. I checked that the Submitted Run matched the current model and catalogue, that the reports and findings could be generated, that the website built successfully, and that the tests passed. The submitted run is
RUN-0001-FADC0875, using my student ID as the seed, and all 30
Commercial Assurance checks pass.
How I used AI
Claude helped me with parts of the Node.js and Express backend, SQLite, database, simulation engine, Store Brain, assurance checks, tests, React
interface, and helper scripts. It also helped draft parts of the product,catalogue, customer assumptions, report analysis, Part 3 findings, and this README. I reviewed the output and made changes where the results
did not make sense or where the model needed better evidence.The pedestrian-data research, the decision to recalibrate the traffic, the follow-up changes to the stock plan, and the review of the findings were important parts of my contribution. I am responsible for the final submission and need to be able to explain the model and its limitations. In the video, I will explain the traffic assumptions, how the Store Brain prioritises orders, why I made the
changes described above, and how the assurance checks help verify the reported results.

Known limitations**
- **Only traffic is measured.** Day-of-week and hourly patterns
come from the Swa31 pedestrian sensor, but the 1.5% capture rate,
shopping missions, basket sizes, product popularity, the rain effect and
the substitution rate are reasoned assumptions. The sensor counts people
walking past in both directions, not store entries, and the same capture
rate is applied to every day and hour.
- **Product margin is the only cost inside the model.** It
excludes rent, fit-out, utilities, refrigeration, hardware, monitoring
staff, payment fees and supplier credit terms. Closing cash is not
profit (see Finding 2).
- **No theft, damage or shrinkage** is modelled, which is a
material simplification for an unattended store. There are no markdowns,
promotions, price changes or price elasticity.
- **Suppliers are idealised:** they always deliver exactly what
was ordered, the next morning. Shelf and backroom capacity is only
approximated through cover targets.
- **The Store Brain's forecast is not day-of-week or weather
aware.** This is deliberate and analysed in Finding 1, but it means
its fresh-food and weather-driven decisions are imperfect.
- **The cash constraint never binds in the Submitted Run.** It
is implemented, recorded on every order and covered by an automated
test.
- **Findings are tied to the Submitted Run.** The written Part
3 narrative was validated only against it; for other runs the app shows
the same evidence metrics without the narrative.