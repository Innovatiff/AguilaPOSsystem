# Águila POS

Point of sale, back office and product catalog for Águila Marketplace
(Leamington, ON). Plain HTML, CSS and JavaScript with native ES modules. No
framework, no bundler, no build step: the repo root is the site. Firebase
(Firestore + Auth) for data and staff login. UI in Spanish, money in CAD
integer cents, never floats.

Five apps share the site, the data and the service worker:

| app | where | who | what |
|---|---|---|---|
| **Back office** | site root (`index.html`, `movimientos.html`, `transacciones.html`, `turnos.html`, `reportes.html`, catalog pages, `solicitudes.html`, `inventario.html`, `gestion/`) | **admins only** | today's sales live, **live register activity**, **transactions with receipts and audit history**, shifts with hours and cash over/short, reports, products and tags, **requests from the Catálogo app and the registers**, **inventory: what came in and how much, and how many there are in the store and in the warehouse (bodega)**, employees, registers, stores, POS settings |
| **Caja** (register) | `caja/` | every active staff member | sell: scan, weigh, department keys, discounts and returns approved by a second person (another staff member or an admin), cash/debit/credit, receipts; each cashier opens and closes **their own shift with only their 6-digit PIN**, and the close prints their Z report with what they sold and their hours. **Customer display** on a second screen or a tablet: `caja/cliente.html` |
| **Catálogo** | `catalogo/` | staff an admin allowed (**Empleados → Puede usar la app Catálogo**) | search and scan products, edit their data (**never the price, unit or tax class**), print shelf tags, **receive deliveries** (what came in, how many), and **request** new products (without price) and removals, which an admin resolves in the back office. No way into the back office |
| **Consulta de precios** | `caja/consulta.html` | every active staff member | price check on a phone (camera) or a PC (USB scanner) |
| **Teléfono** | `telefono/` | **admins only** | the back office as a phone app: today's sales live, tickets, shifts (with admin close), prices and new products with the camera, requests, live activity and reports; see [Teléfono](#teléfono-the-back-office-as-a-phone-app-telefono) |

## Layout

| path | what |
|---|---|
| `index.html`, `js/inicio.js` | back office home: sold today, tickets, average ticket, HST, sales by hour, payment methods, registers with an open shift, latest tickets |
| `movimientos.html`, `js/bo-movimientos.js`, `js/eventos.js` | live register activity (`eventos/`): every sale started, item added, price change, discount, void, approval, payment, completed sale, cancellation, return, cash movement and shift open/close, newest first, as it happens |
| `transacciones.html`, `js/bo-transacciones.js` | every completed, voided (cancelled ticket) or returned transaction of a date range: filters (associate, register, status, audit flags, payment method), search by receipt number or item name (or scan the receipt), receipt with reprint and its audit history, CSV. `ventas.html` redirects here |
| `inventario.html`, `js/pantalla-inventario.js`, `js/inventario.js`, `js/recepciones.js`, `js/existencias.js` | **Ajuste rápido**: scan or type a product and count how many there are in the store and in the warehouse (boxes × pieces per box + loose), expiry date and country of origin; the stock table per store (now in the store and in the warehouse: last count minus register sales, plus deliveries; total, expiry, origin, last count) with CSV. Receive deliveries (scan or search products, pieces or kg, supplier, invoice) and see what came in: per product (how much, in how many deliveries, last one, suppliers) and per delivery; admins can void a delivery; CSV. Also in the Catálogo app as **Recibir mercancía** |
| `turnos.html`, `js/bo-turnos.js` | open shifts now and shifts of a period: hours, sales, expected/counted cash, over/short; shift detail with its Z (or X) report, verification against the sales, admin close |
| `reportes.html`, `js/bo-reportes.js`, `js/reporte-impreso.js`, `css/reporte-impreso.css` | reports of a period from the shift summaries: totals, tax, by day, payment methods, by person (hours), by register, top products, department sales, control counters; CSV, and a printed sheet designed for paper (see **Reportes** below) |
| `telefono/`, `js/tel-*.js`, `css/telefono.css`, `js/i18n/en-telefono.js` | the admin phone app (one page): sign-in, bottom tabs, screens and sheets that follow the phone's back button; it reads and writes through the same data modules as the pages above |
| `gestion/cajas.html`, `gestion/configuracion.html`, `gestion/tiendas.html`, `gestion/empleados.html`, `gestion/datos.html` | registers, POS settings, stores (receipt header), employees (email, PIN, Catálogo permission), CSV import/export |
| `solicitudes.html`, `js/gestion-solicitudes.js`, `js/solicitudes.js` | requests from the Catálogo app and the registers: add a product (the admin sets price and tax class) or remove one; requests for the same barcode are resolved together; badge with the pending count in the sidebar |
| `catalogo/`, `js/catalogo-solicitudes.js`, `herramientas/paginas-catalogo.mjs` | the staff Catálogo app: `entrar.html` (email + PIN), products, receive deliveries, quick capture, tags, barcode sheet, my requests. Its products, inventory, capture, tags, barcode sheet and packed-in-store pages are generated from the back office ones (`node herramientas/paginas-catalogo.mjs`; a unit test checks they are up to date); the shared screens switch to staff mode by app and role |
| `js/nip.js`, `js/clave-caja.js` | PIN-only sign-in at the register: HMAC of the PIN with the register key (`secretos/caja`) |
| `productos.html`, `captura.html`, `imprimir.html`, `prueba-etiquetas.html` | catalog: products, scan-and-add, shelf tags, tag test page |
| `codigos.html`, `js/pantalla-codigos.js`, `js/hoja-codigos.js`, `css/codigos.css` | **Hoja de códigos**: letter sheets of barcodes to keep at the register (PLU or package code of each product), see [Barcode sheet](#barcode-sheet-for-the-register-hoja-de-códigos). Also in the Catálogo app |
| `empacados.html`, `js/pantalla-empacados.js`, `js/empaque.js`, `js/empacados.js` | **Empacados en tienda**: products packed in the store with their own new barcode (`4…`), and their bag labels printed many at once. Also in the Catálogo app |
| `caja/index.html`, `js/caja*.js`, `css/caja.css` | the register: screens, ticket, payment, shift dialogs, local storage |
| `caja/consulta.html`, `js/consulta.js` | staff price check and PIN change |
| `caja/cliente.html`, `js/cliente.js`, `js/pantalla-cliente.js`, `css/cliente.css` | customer display facing the customer (items as they are scanned, prices, total, payment, change): on a second screen of the register computer (fed inside the browser) or on a tablet |
| `js/cliente-tableta.js`, `js/pantalla-remota.js` | customer display on a tablet: an admin pairs it with a register once; the register updates `pantallas/{id}` in Firestore and the tablet reads it without signing in |
| `js/ticket.js` | ticket math in integer cents: lines, discounts, HST once per ticket, Canadian cash rounding, payments, receipt number (pure, unit tested) |
| `js/turnos.js` | shift summary (X/Z), cash count, summing shifts for reports (pure, unit tested) |
| `js/recibo.js`, `css/recibo.css`, `js/code128.js` | thermal receipts (80/58 mm) and reports printed through the browser; Code 128 barcode of the receipt number (and of the PLUs on the barcode sheet) |
| `js/pos-datos.js`, `js/config-pos.js`, `js/verificador.js` | POS data in Firestore, POS settings with defaults, offline PIN verifier (PBKDF2 hash) |
| `js/bo.js`, `js/grafica.js`, `js/dom.js`, `js/nav.js` | back office helpers, SVG charts, DOM builder, sidebar navigation |
| `js/idioma.js`, `js/i18n/`, `js/traducir-pagina.js`, `js/idioma-temprano.js`, `js/boton-idioma.js` | Spanish / English: `t()` and dates per language, the English dictionaries by area, the static-page translator and the language button (see [Languages](#languages-español--english)) |
| `herramientas/revisar-idioma.mjs` | lists every user-facing text without English (also run by the unit tests) |
| `js/identidad.js`, `js/cuentas.js`, `js/personal.js`, `js/auth.js` | code ↔ account mapping and PIN rules, account creation, staff names, login guard |
| `js/esquema.js`, `js/productos.js`, `js/upca.js`, `js/precios.js`, `js/etiquetas.js`, `js/csv.js`, `js/escaner.js` | catalog schema, product data, barcodes, prices, tags, CSV, camera scanner |
| `css/etiquetas.css` | the shelf tag: every physical size is a `:root` variable in mm |
| `sw.js`, `manifest.webmanifest`, `caja/*.webmanifest`, `icons/` | installable PWAs; app shell cached, versioned per deploy. `icons/aguila.svg` is the logo (white eagle on orange); the `icono-*.png` files are rendered from it |
| `vendor/` | Firebase SDK and ZXing decoder vendored as ESM (no CDN at runtime) |
| `firestore.rules`, `firestore.indexes.json` | security rules and indexes |
| `pruebas/` | unit tests, rules tests (emulator) and browser end-to-end tests (`pruebas/e2e/`) |
| `docs/esquema.md` | data model and invariants |

## Local setup

1. `npm install` (dev tooling only: emulator, test runner, esbuild).
2. Copy `js/config.example.js` to `js/config.js` and paste the web app config
   from the Firebase console. `js/config.js` is git-ignored.
3. `npm run servir` and open <http://localhost:5500/> (back office) or
   <http://localhost:5500/caja/> (register). ES modules need HTTP; a `file://`
   URL will not work.

Against the emulators instead of the real project: `npm run emuladores`, and in
`js/config.js` set `export const emuladores = { host: '127.0.0.1' };`.

## Tests

- `npm test` starts the Firestore emulator and runs the unit and rules tests
  (Java 21 required for the emulator). `pruebas/reglas/holgura.test.mjs`
  measures how much evaluation budget each POS rule has left (Firestore stops
  evaluating a request after a fixed number of expressions); keep it green
  when touching the rules.
- `npm run test:unitarias` runs only the pure unit tests (ticket math, cash
  rounding, shift summary, Code 128 decoded back with ZXing, barcodes, CSV,
  the figures of the phone app…).
- `npm run test:e2e` runs the browser scenarios in `pruebas/e2e/` against the
  Auth and Firestore emulators: `caja` (assign a computer, open a shift, sell,
  approvals, return, cash drop, lock, close with Z), `cruzada` (cross-team
  approval on two registers at once: a cashier's own PIN is refused, the
  cashier of the other register approves a discount and a return, a second
  discount asks again, a price change or an open-price amount over the limit
  still asks for an admin, a ticket whose approval does not fit is stopped
  before the payment, each sale is stored with who approved it and the rules
  accept it), `cronometro` (the register's stopwatch: codes typed by the
  scanner and by hand are timed, one that waits for a weight is not; a charge
  is timed in three parts against a print that takes a known time; a reprint
  is not a charge; the figures survive a reload and hold nothing but times;
  the drawer test prints a copy, records the drawer opening and times the
  space bar; and with the stopwatch file missing from the server the register
  still opens, sells and prints), `backoffice` (dashboard,
  journal, shifts, reports, registers, settings), `reporte` (the printed
  report over a seeded store week of some 3,000 tickets, printed to a real
  PDF: every figure of the front page against the tickets added up one by one,
  every table adds up to its total, the front page takes exactly one letter
  sheet for a day, a week, two weeks, a month and an empty period, the brand
  orange reaches the paper without "Background graphics", the tables of the
  following pages say what the screen says, English, a register filter, the
  screen's warnings carried onto the sheet, the screen itself unchanged, and
  with the sheet's stylesheet or module missing the report still opens and
  prints the way it looks on screen), `idioma` (the whole register
  in English: receipts, X and Z reports, switching language mid-sale, the
  customer display following the register, live activity read in English),
  `codigos` (the barcode sheet: every printed code read back, one letter page
  per sheet, the banana's code scanned at the register with a simulated
  scale), `pantalla` (two emulated screens: the register opens the customer
  display by itself on the other one, full screen with the first key, scans
  typed on it reach the register, a reload does not open another, and with
  pop-ups blocked or without the window permission it says so and offers the
  button), `sinred` (the register with the network really cut, see below),
  `telefono` (the admin phone app on an emulated phone over a seeded store
  day: sign-in for admins only, every tab, closing an open shift, a price
  change with its history, the camera reading a known and an unknown code,
  approving and rejecting requests, English; what a finger must not be able
  to do — a double tap does not close a shift, closing without a cash count
  is asked separately; what the app must say — another station changed the
  price, the phone is in another time zone, a read failed and is retried, a
  save was queued or rejected later; and the network really cut: it reopens
  with what the phone has, says so, refuses to verify or close a shift on
  old data, and sends what was done offline when the signal returns; the
  same with wifi that has no internet behind it, where the phone believes
  it is online),
  plus access, employees, products, capture, printing and phone. It serves a temporary copy of the site
  with `js/config.js` pointing at the emulators, so your real config is
  untouched. `npm run test:e2e -- caja` runs a single scenario. Screenshots land
  in `pruebas/e2e/salida/`. Needs `npx playwright install chromium` once (or
  set `CHROMIUM_E2E` to a Chromium binary).
- `safari`, the last scenario, is the only one that does not run in Chromium:
  it opens every app, in Spanish and in English, in the Safari engine
  (WebKitGTK, driven through its WebDriver) and walks the phone app through
  the language switch that froze it. Chromium loads modules differently, so
  nothing else in the suite sees what only breaks on an iPhone. It needs
  system packages that `npm install` does not bring
  (`apt-get install webkit2gtk-driver xvfb`); without them, or where WebKit
  does not start, it prints **SE OMITE** and passes, so look for its checks
  before publishing a change to the phone app or to how modules load (a new
  `<script type="module">`, anything in `js/idioma.js`). It is WebKit for
  Linux, not iOS Safari: the same engine, not the same browser.

`sinred` puts the site and both emulators behind TCP tunnels it can cut
(`pruebas/e2e/red-cortable.cjs`, ports 5510, 18080, 19099 and 5519): *refuse*
(no wifi), *hang* (wifi but no internet: requests never answer) and *come back
without telling the browser* (the old connections stay mute). It uses a browser
profile on disk, so closing and reopening the browser is turning the computer
off and on. It checks that selling, printing and unlocking never wait for the
network, that the register reopens locked with its shift in seconds, that
every sale, cash movement and stock movement reaches the server exactly once
when the internet returns, and that turning the computer off *while a receipt
is printing* loses nothing.

## Access model

**Only registered staff can sign in.** A Firebase Authentication account gets
in only if `staff/{usuario}` exists, is `activo`, and points at that account.
Admins register everyone in **Back office → Empleados**, which creates the
Authentication account and the record together. Nobody is deleted: people are
deactivated, and access ends the moment that happens.

Every staff member is registered with their **email** and a **6-digit PIN
(NIP de colaborador) that nobody else has**. Empleados assigns an internal
number (6 digits, nobody types it) and creates the Authentication account
behind it, with the synthetic email `<number>@codigo.aguilapos.firebaseapp.com`
(`DOMINIO_CODIGOS` in `js/identidad.js`, mirrored in `firestore.rules`) and the
PIN as its password.

- **Register: only the PIN.** On a register computer that an admin set up, the
  cashier types just the 6 digits. The register computes
  `HMAC-SHA-256(register key, PIN)` and reads `nips/<that hash>` = `{ codigo,
  version }` to know whose PIN it is, then signs in to that account with the
  PIN. The register key lives in `secretos/caja` (only admins read it) and is
  saved on each register when an admin sets it up; without it nobody can turn a
  PIN into a lookup, so the index cannot be probed from outside a register.
  Approvals at the register are the approver's PIN too (an admin's, or
  another staff member's for a discount or a return).
- **Price check, Catálogo and back office: email + PIN.** `correos/<email>` =
  `{ codigo }` (one public document, no listing) tells which account the email
  belongs to. Admins with an email + password account keep using their password
  (a password has at least 8 characters, so it is never mistaken for a PIN).
- **Back office: admins only.** Anyone else who signs in at `login.html` is told
  to use the register, the price check or the Catálogo app, and is signed out.
- **Catálogo: admins and staff with the Catálogo permission** (a checkbox in
  Empleados). The Catálogo app has its own session and its own pages; nothing
  in it links to the back office.
- **PINs are set by admins** (Empleados → **Cambiar NIP**; an admin changes
  their own in Mi cuenta). A PIN change creates a fresh account for the same
  number (`<number>.2@…`), moves the `nips/` entry and cuts the old PIN off at
  once. The login screens learn the current version from `accesos/<number>`.
- Records from before email + PIN keep working where they can; Empleados lists
  who still needs an email and a 6-digit PIN.

Every write is signed with the person's stable **usuario** (the code, or the
email); the rules verify it. The register, the price check and the back office
each keep their own Firebase session, so on one computer a cashier can have
their shift open while an admin uses the back office in another window.

**Prices belong to the admins.** Only an admin creates products, changes a
price, the unit, the tax class, or deactivates a product; price changes are
written together with their `priceHistory` entry. Staff with the Catálogo
permission may edit everything else (names, codes, size, stores, supplier) and
mark tags as printed; a new product or a removal is a **request**
(`solicitudes/`) that an admin resolves in the same batch that writes the
product. Any cashier may also request a new product from the register (see
*New product* under the register), with what was charged only as a reference. The one exception is **products packed in the store** (Empacados en
tienda): staff with the Catálogo permission create them with their price and
tax class, and may later change their price (with its `priceHistory` entry) or
tax class, because they are the ones packing them. A product only counts as
packed in store if it was created that way (with its `empacados/` record in
the same batch), so no other product can become one. The rules enforce all of
it, not just the screens.

## First-time setup

Once per Firebase project:

1. Firebase console → Authentication → Sign-in method → enable **Email/Password**.
2. Authentication → Settings → **User actions** → keep **Enable create (sign-up)**
   ON. Empleados needs it to create accounts from the browser. It is safe: an
   account without an active record cannot read or write anything.
3. Create your own admin account: Authentication → Users → **Add user**
   (email + password). Then Firestore → collection `staff` → document ID = your
   email in lowercase with `nombre` (string), `rol` = `admin` (string),
   `activo` = `true` (boolean). The back office completes the rest of the record
   the first time you open it.
4. Publish the rules: paste `firestore.rules` into the console's Rules tab, or
   `npx firebase login` and `npm run reglas:desplegar`.
5. Sign in at `login.html` and, in this order:
   - **Tiendas**: each store with its name, address, phone, email and HST number
     (they print at the top of every receipt). The **Productos** column counts
     the catalog products in each store; **Todos los productos aquí** puts every
     product (active or not) in that store only, for when everything is sold in
     a single store. It asks first, changes only the products' store (prices and
     the rest stay the same) and goes 400 at a time; a product the rules reject
     is retried alone and named, so the rest still change.
   - **Empleados**: everyone, with their email and a 6-digit PIN (admins too, if
     they will use the register), and tick **Puede usar la app Catálogo** for
     whoever may edit the catalog.
   - **Cajas**: one per register (number 1–99; it appears in receipt numbers).
   - **Configuración**: tax name and rate (HST 13 %), suggested opening float,
     open-price limit, blind count, receipt width (80/58 mm) and footer, and the
     department keys of the register (each with its name in Spanish and,
     optionally, in English; the factory ones come with both). **Imprimir
     recibo de prueba** checks the receipt printer of the computer you are on
     (see *Receipts* below).
6. On each register computer, open `https://<site>/caja/` in Chrome: an admin
   signs in with their email and PIN (or password) and picks which register
   that computer is. Done once per computer: it stores the register and the
   register key, and from then on cashiers type only their PIN.
7. Staff with the Catálogo permission open `https://<site>/catalogo/` on their
   phone or PC and sign in with their email and PIN (installable on the phone).

## Back office

A sidebar (folding into a menu button on narrow screens) groups the pages:

- **Inicio**: sold today (all registers, with tax), tickets and returns, average
  ticket, HST collected, sales by hour (chart with its table), payment methods,
  which registers have a shift open and how much they sold, the latest tickets.
  Live, and it rolls over to the new day at midnight.
- **Movimientos en vivo**: each register action as it happens, newest first:
  time with seconds, what happened (Venta iniciada, Artículo agregado, Pago,
  Venta completada, Venta cancelada, Artículo anulado, Precio cambiado,
  Descuento, Autorización, Devolución, Efectivo, Turno abierto/cerrado), who,
  which register and the detail ("Venta 261104-01-0001 completada — $17.51 (4
  artículos, efectivo), cambio $0.49"). Completed sales and payments in green,
  voids and cancellations in red; new rows slide in highlighted. Filters by
  day, register, associate and type; by default the latest 60 of the day,
  **Ver todos los movimientos** brings the whole day. A row with a receipt
  opens its transaction.
- **Transacciones**: every completed, voided (cancelled ticket, no receipt) or
  returned transaction of a range (Hoy, 7 días, 14 días or any dates, up to 31
  days), live: receipt, when ("mié, 4 de nov 01:19 p.m."), associate, register,
  items, payment methods, audit flags (discount, price change, voided items,
  approved, open-price sale, return without receipt), status and total.
  Filters for each column and a search by receipt number or item name; scan
  the receipt barcode to open any ticket of any day. A transaction opens its
  receipt as printed, **Reimprimir** (marked COPIA) and its **audit history**:
  every live movement of that ticket, in order. CSV export.
  (`ventas.html` now redirects here.)
- **Turnos**: shifts open right now, and the shifts of a period with hours at
  the register, tickets, sales, expected cash, counted cash and the difference
  (over/short). The detail shows the Z report (X if still open), the tickets and
  cash movements of the shift, **Imprimir corte**, **Verificar contra las
  ventas** (recomputes the stored summary from the tickets), and for a shift left
  open, **Cerrar este turno** (an admin closes it, optionally with the counted
  cash; it is recorded as closed by that admin). Hours per person as CSV.
- **Reportes**: any date range, from the summary every shift stores when it
  closes: total, net sales, tax base and HST for the accountant, sales by day,
  payment methods, per person (shifts, hours, tickets, sales, average, cash
  over/short), per register, top products, department (open-price) sales and
  control counters (voided lines, cancelled tickets, discounts, price changes,
  approvals, drawer openings, cash drops, payouts). Print or CSV. Shifts still
  open are listed and join the report when they close. The count of sale
  tickets is labelled **Tickets/clientes** ("Tickets/customers" in English) on
  the screen, in the CSV, on the printed sheet and in the phone app's
  Reportes: the manager reads it as the customers served in the period (one
  paid sale is one customer; returns and cancelled tickets are not in it).

  **Imprimir** does not print the screen: it prints a sheet made for paper
  (`js/reporte-impreso.js`, `css/reporte-impreso.css`; letter, brand orange),
  and the screen stays as it is. The first page is the summary of the period
  on one sheet: the store, the title (daily, weekly, monthly or plain "sales
  report", by the length of the period) and its dates, one sentence with what
  was sold and how it was paid, four tiles (total with tax, net sales, the
  tax rate applied to the whole total, average sale before tax), how the total
  adds up, payment methods with their share, sales by day with bars (by hour
  for a single day, by week from 15 days on, by month past 98 days), sales by
  person, corrections (voided lines, cancelled tickets, returns) and the notes
  that explain the figures (the tax collected against the "rate of the total"
  tile, cash rounding, an open shift, a computer in the wrong time zone). The
  following pages repeat the tables the owner asked to keep, read from the
  screen so paper and screen never disagree: taxes, by register, top
  products, open-price sales by department and the control counters. The
  per-person table with hours, average and cash over/short stays on the
  screen (and in the CSV); on paper the front page carries the per-person
  summary.
  Every table adds up exactly (integer cents; shares by largest remainder).
  The front page measures itself before printing and tightens its spacing
  just enough to stay on one sheet. Two things the old register's report had
  are not here because the POS does not store them: the number of payments
  per payment type, and sales by department for every product (only
  open-price sales carry a department; the rest would need a department on
  each product, which is a change to the product schema).
- **Catálogo**: Productos, Solicitudes, Captura rápida, Etiquetas, **Hoja de
  códigos** (see [Barcode sheet](#barcode-sheet-for-the-register-hoja-de-códigos)), Prueba de
  etiquetas, Importar / exportar (see below), **Empacados en tienda** (see the
  Catálogo app below: the same page), and **Inventario**:
  - *Ajuste rápido* (button at the top): scan the product with the USB scanner
    (or the phone camera) or type its code, PLU or name; then, all optional,
    how many there are **in the store** and **in the warehouse (bodega)** as
    boxes, pieces per box (kilos per box for weighed products) and loose
    pieces, the **expiry date** and the **country of origin**. The total is
    worked out as you type. Whatever is left empty stays as it was, so the
    store and the warehouse can be counted separately, by different people, at
    the same time. A barcode scanned into a quantity field is refused instead
    of being saved as a quantity. After saving it is ready for the next scan.
  - *Existencias: tienda y bodega*: per store, each product with how many
    there are now in the store, in the warehouse and in total, expiry date
    (marked when it expires within 7 days or already expired), country and the
    last count (when and who). Search, "only what expires soon", CSV, and
    tapping a row opens its adjustment. **Now = the last count, minus what the
    registers sold since (store), plus what came in since (warehouse)**: each
    sale at the register takes its pieces (or kilos) out of the store and a
    return puts them back; each delivery with a store adds to that store's
    warehouse and voiding it takes it out again. Under each number: how it was
    counted and what was sold or received since. Counting a place again starts
    it over. A place that was never counted shows only what moved; a store
    number below zero (shelves restocked from the warehouse without counting)
    is marked "Contar de nuevo". Department (open-price) sales and products
    without stock in that store do not move anything, and nothing here ever
    blocks or delays a sale.
  - *Recibir mercancía*: store, supplier, invoice or delivery note, note; scan
    each product with the USB scanner (or the phone camera) or find it by PLU
    or name. Scanning the same product again adds one piece; `24*` before the
    code adds 24. Weighed products ask for the kilos. A barcode that is not in
    the catalog can still be received with a typed name ("sin registrar").
    What has been scanned survives a page reload until it is registered. The
    store defaults to the person's own; without a store, a note says the
    delivery will not be added to any warehouse.
  - *Lo que llegó*: for Hoy, 7 or 30 days or any dates (up to 92), filtered by
    store, supplier or a search: deliveries, pieces, kilos and distinct
    products; **por producto** how much came in, in how many deliveries, the
    last one and from which suppliers; and each **entrega** with its lines.
    An admin can **Anular entrada** (it stays visible, struck through, and
    stops counting). CSV export, one row per line.
  Neither sales, deliveries nor counts change the products' `existencias`
  field: stock lives in its own collection (`existencias/`, see
  [docs/esquema.md](docs/esquema.md)) and the catalog schema is untouched.
- **Empleados**, **Cajas**, **Tiendas**, **Configuración** (see setup).

## Teléfono: the back office as a phone app (`/telefono/`)

The back office redesigned for one hand and a small screen. It is a separate
one-page app (`telefono/index.html`): the computer pages are untouched and
stay the place for printing, CSV files and setup. **Admins only**: it has its
own sign-in screen (email and password, or code and PIN) and an account that
is not an admin is told so and signed out again. It uses the same Firebase app
as the back office, so on one device the session is shared with the computer
pages, and it reads and writes through the same data modules and the same
security rules: it needs no rules of its own.

Open `https://<site>/telefono/` on the phone and install it from **Más →
Instalar en el teléfono** (Android, Chrome: **Instalar ahora**, or the menu →
*Install app*; iPhone, Safari: Share → *Add to Home Screen*). From then on it
opens full screen from its own icon.

Five tabs at the bottom:

- **Hoy**: sold today in all registers (with tax, returns subtracted), tickets,
  average ticket and tax collected (a dash until the first figures arrive,
  never a zero that is not true); a live indicator (*En vivo*, *Conectando…*,
  *Sin conexión* or *Sin actualizar*); notices for pending requests and for
  today's shortages (tap to open them); every register with who has it open
  and how much it has sold (a shift left open since an earlier day is marked
  *Abierta desde el …*); sales by hour (chart with its table); payment
  methods; the latest tickets and the shifts closed today (by closing time,
  so a shift opened yesterday and closed this morning is there too).
- **Ventas**: every transaction of today, yesterday, the last 7 days or chosen
  dates (up to 31 days at a time): search by receipt number or item, filters
  (status, audit flag, payment method, register, associate), and each ticket
  with its items, payment, audit history, the receipt as it prints (**Reimprimir
  recibo** sends a copy marked COPIA to the phone's own print dialog), its
  shift and, for a return, its original ticket. Cancelled tickets are listed
  too and never count as sold.
- **Turnos**: the shifts open right now and those of a period (today,
  yesterday, 7 days, this month) with totals, hours, shortages and overages. A
  shift explains its cash step by step (float, cash sales, returns, drops,
  cash in, payouts, then expected, counted and over/short), shows its X or Z
  report (and can print it), verifies the stored report against the sales and
  lets the admin
  **close a shift that was left open**: counted cash and a note,
  stored as a forced close in the admin's name exactly as `turnos.html` does.
  Like there, the report is computed from what the server holds at that
  moment, so closing needs a connection. Closing **without** a cash count is
  possible but asked separately (*Cerrar sin contar* / *Contar primero*, with
  *Contar primero* where the finger already is), because a shift closed that
  way can never be checked against the drawer.
- **Productos**: search by name, brand or code, or scan with the camera;
  filters for pending tags and inactive products. A product shows its price,
  code, tax class, stores, last printed tag and price history. The admin can
  **change the price** (per pound for products sold by weight), deactivate or
  reactivate it, and **add a new product**, also straight from a scanned code
  that is not in the catalog. A price change goes through the same function as
  on the computer: the price history is written and the tag is left pending.
  Editing names or codes and printing tags stay on the computer.
- **Más**: **Solicitudes** (approve an add request by setting its price and tax
  class, with the requests for the same barcode resolved together; reject with
  a note), **Movimientos en vivo** (each register action as it happens, filter
  by type, tap a row to open its receipt), **Reportes** (today, 7 days, this
  month, last month or chosen dates: totals, by day, payment methods, by
  person, by register, top products, departments, tax and control counters,
  with filters by store and register; printing and CSV stay on the computer),
  links to the pages that only exist in the computer version, language,
  install, and sign out.

Every screen and bottom sheet is an entry in the browser history, so the
phone's **back** button or gesture closes the one on top instead of leaving
the app. Without internet the app still opens (service worker) with the saved
session and the last data the phone received (Firestore's local cache), says
*Sin conexión*, and returns to *En vivo* by itself. A price or an approval
entered without signal is queued, the notice says *se enviará al recuperar la
señal*, and it is sent when the signal returns.

A phone is used with one thumb, on the move and on bad signal, so the app is
built to say what it knows instead of showing a number that looks final:

- **Taps.** A sheet that has just opened, and the footer of a screen that has
  just opened, ignore taps for half a second (`GUARDA_TOQUES_MS` in
  `js/tel-ui.js`): the second tap of a double tap would otherwise land on the
  confirm button that appears under the finger.
- **Saved data.** When what is on screen came from the phone's own copy
  (offline), Hoy, Ventas, Turnos, a shift and Reportes say so above the
  figures (*Sin conexión: se muestra lo guardado en este teléfono…*) and read
  again by themselves when the server answers. **Verificar** does not compare
  a stored report against saved sales (it would say *no cuadra* without it
  being true), and a shift cannot be closed. The phone saying it has network
  is not enough: on wifi with no internet behind it nothing arrives from the
  server, so after a few seconds (`GRACIA_SIN_SERVIDOR_MS` in
  `js/tel-datos.js`) the indicator and the notice say *Sin conexión* just the
  same.
- **Time zone.** "Today", days and hours follow the phone's clock. If the
  phone is in another time zone than the store (`js/zona-horaria.js`), every
  screen with daily figures says so, because its days do not match the
  store's.
- **Failed reads.** If the server refuses or drops any of the reads the app
  keeps open (sales, registers, shifts, requests, the catalog), the indicator
  stops saying *En vivo* and says *Sin actualizar*, Hoy shows a notice to tap
  to retry, and one toast stays until it is solved; the last figures stay on
  screen.
- **Another station.** If the price changes elsewhere while its sheet is open
  on the phone, saving is refused and the sheet says what the price is now.
- **Queued saves.** A save that could not be confirmed is watched until the
  server answers: a shift close that is still on its way keeps a toast up
  (*El cierre quedó en cola… No lo cierres otra vez*), a save the server ends
  up rejecting is reported with a toast that does not go away by itself even
  if its screen was closed, and signing out with unsent changes warns that
  they will not be sent until the next sign-in on that phone.

| file | what |
|---|---|
| `telefono/index.html`, `telefono/manifest.webmanifest`, `css/telefono.css` | the page, its install manifest (scope `/telefono/`) and its styles (light theme, safe areas for notches, large touch targets) |
| `js/tel-app.js` | start-up, sign-in, the shell with the tab bar |
| `js/tel-ui.js` | the phone UI kit: tabs, screens that slide in, bottom sheets, lists, tiles, charts, toasts |
| `js/tel-datos.js` | the live data the tabs share (today's sales and shifts, registers, stores, pending requests, the catalog on demand) and the connection state |
| `js/tel-calculos.js` | every figure the app shows, as pure functions over the same sale and shift summaries the register writes (unit tested in `pruebas/unitarias/telefono.test.mjs`) |
| `js/tel-hoy.js`, `js/tel-ventas.js`, `js/tel-turnos.js`, `js/tel-productos.js`, `js/tel-mas.js`, `js/tel-solicitudes.js`, `js/tel-movimientos.js`, `js/tel-reportes.js`, `js/tel-piezas.js` | the tabs and their screens |
| `js/i18n/en-telefono.js` | its English |

## The register (`/caja/`)

Designed for a 1024 × 768 touch screen and up, with keyboard and USB scanner.

**Hardware per register**

- Windows PC with Google Chrome, the store's network, a touch screen or mouse.
- **USB barcode scanner** in keyboard mode (it types the code and Enter). No
  driver or API: the register listens to the keyboard.
- **Thermal receipt printer** (80 mm, or 58 mm in Configuración) set as the
  Windows default printer. Receipts print through Chrome's normal print
  pipeline (`@media print`, `css/recibo.css`); no ESC/POS. For receipts without
  a dialog, launch Chrome with `--kiosk-printing` (see *Direct printing* below)
  and print once from the dialog with the receipt printer, margins None (the
  test receipt in Configuración is the easy way to do it).
- **Cash drawer** connected to the receipt printer: enable "open cash drawer"
  (Cash drawer / Peripheral device) in the printer driver, so every printed
  receipt or slip opens it. "Abrir cajón" prints a small slip for that reason.
- Card terminal (Moneris or similar) stand-alone: the cashier charges on the
  terminal and records the approved payment in the register.
- **Scale** (optional): a Kilotech KRS-SWP, or another scale that speaks
  its "SW ECR" protocol, on the 9-pin serial cable or a USB-serial adapter.
  Chrome talks to it directly (Web Serial): nothing to install besides the
  adapter's own driver. See *The scale* below. Without one, weighed items
  ask for the pounds. Price-embedded scale labels (UPC starting with 2) are
  read automatically either way.

**A cashier's day**

1. **Open the shift**: only the 6-digit PIN on the register's start screen, then the
   opening float. The field starts empty: type what you counted in the drawer
   (the usual amount from Configuración is shown as a hint, and its quick
   buttons only fill the field). The expected cash at close starts from this
   number, so a float accepted without counting makes the close come out off.
   An amount typed without a decimal point of $1,000 or more asks first (on the
   sale line `499` means $4.99; in these windows `499` means $499.00). An
   opening slip prints.
2. **Sell**: scan; or type a PLU (4–5 digits; weighed items wait for the scale); or
   type letters to search by name; `3×` (or `3*`) then scan adds three; type a
   price and touch a department key for items without a code (`499` = $4.99).
   An unknown barcode asks what it is and sells it (see *New product*
   below). Lines can be changed:
   quantity, weight, price, discount, void. **Cobrar** (F10): first choose how
   the customer pays, every time: **E** cash, **D** debit, **C** credit, **O**
   other (or touch the button). Nothing is chosen in advance, so Enter alone
   never records a card sale as cash; after a partial payment the method is
   chosen again for the rest. Cash has quick bills and the change in big digits
   (cash totals round to 5 ¢, Canada has no pennies); split payments are
   allowed. A card or "other" payment cannot be more than what is still owed
   (there is no change or cashback to record): the register says so instead of
   cutting the amount. The receipt prints by itself. Once the server has the ticket, what was sold comes out of the
   store's stock (Inventario), for products that have stock there.
3. **Needs a second person** (cross-team approval): a **discount** (line or
   ticket) or a **return** is approved by *another* staff member or by an
   admin, who types their own PIN on that register (a separate session; the
   cashier stays signed in, and so does the approver on their own register).
   Nobody approves their own: the PIN of the cashier of that shift is refused,
   and the rules refuse it too. Any active staff member can approve, whether
   or not they have a shift open. **Needs an admin**, as before: a **price
   change** and an **open-price amount above the limit** (per line: `3×` a
   $150 item counts as $450), also inside a return that a colleague approved.
   An admin's approval covers everything on that ticket. A colleague's covers
   what they approved: the return, or that one discount (another discount on
   the same ticket, or changing it, asks for a PIN again), and a price change
   or a large open-price amount then asks for an admin, whose approval takes
   over. Voiding every line of a sale ends its approval, so the next customer
   needs a new one. Before the payment opens the register checks that the
   ticket's approval fits what the ticket carries, and asks for it if not, so
   the server never refuses a sale that was already paid. Admins selling at
   the register need no approval. The receipt, the transaction and the live
   activity say who approved.
4. **Returns** (F8): scan the original receipt (or type its number, or "Sin
   recibo"), get the approval, scan the items, refund in cash or to the card.
5. **Other functions** (F9): reprint, tickets of the shift, open drawer, cash
   drop to the safe, cash in, payout from the drawer, X report (mid-shift),
   lock, close shift, customer display, full screen, keyboard shortcuts. **En espera** (F6) holds
   up to 6 tickets. Cancelled tickets and voided lines are recorded. The printer
   opens the drawer with everything it prints, so a reprinted receipt or an X
   report is recorded as a drawer opening with its reason ("Copia del ticket …",
   "Corte X"). "Abrir cajón" first asks whether money goes out (to pay for
   something, or to the safe or the owner) or comes in: those are recorded as a
   payout, cash drop or cash in, with their amount, so the close subtracts or adds
   them. A plain drawer opening does not change the expected cash (money taken
   out that way shows up as a shortage), so it needs a reason. Those amounts are in
   dollars and show what will be recorded in big digits; one typed without a
   decimal point of $100 or more asks first ("2000" is $2,000.00, not $20.00).
   The on-screen keypad replaces a selected value, like the keyboard.
6. **Lock** when stepping away (button or Ctrl+B); the PIN unlocks it.
   Reloading the page or a power cut keeps the shift and the ticket in progress,
   and the register comes back locked.
7. **Close the shift**: count the drawer by bills and coins (blind count: the
   expected amount is not shown), confirm with the PIN. The **Z report** prints:
   tickets, gross/net sales, discounts, returns, HST, payment methods, opening
   float, cash sales, drops, expected vs counted and the difference, the
   **count by bills and coins** (how many of each, from $100 down to 5¢, with
   its amount and the total counted; if the cashier typed only the total, a
   note says so), voids, cancellations, drawer openings, approvals, first/last
   receipt and the **hours at the register**. The register returns to its start
   screen.

Keyboard: F1 shortcuts, F2 price check, F3 search, F4/Supr void line, F5
quantity (weight on a weighed line), F6 hold, F7 ticket discount, F8 return, F9 more, F10 pay, ↑/↓ select
a line, +/− one more/less, Esc clear. In the payment window: E cash, D debit,
C credit, O other, then Enter.

If a register or back-office computer is not on Ontario time (Windows often
ships set to Pacific time), the register's start screen and every back-office
page say so, and the register's clock turns yellow: receipts, shift reports and
the days in reports would carry that computer's time. Set only the time zone to
Eastern Time (Toronto) in Windows, without moving the clock by hand, and reopen
Chrome.

The clock itself is checked too: when someone signs in at the register (and
whenever the computer's clock is changed with the register open) it is compared
with the server. If it is off by 3 minutes or more, the server would reject the
sales (it accepts at most 5 minutes ahead), so the register says by how much and
what time it really is in Ontario, turns its clock red, and does not open a
shift or take payments until it is fixed (Windows: Settings → Time & language →
Date & time → "Set time automatically").

**Rules that keep the money right** (`js/ticket.js`, `firestore.rules`):
integer cents everywhere; catalog prices are before tax; HST is computed once
per ticket on the taxable base after discounts, rounded half up; cash totals
round to 5 ¢ and the rounding is stored; a ticket is either a sale or a return
(all negative); sales and cash movements are immutable; the rules check that
the totals add up, that the payments cover the total, that the ticket belongs
to the cashier's own shift, the server time of each ticket, and that discounts,
price changes and returns carry an approval for that shift: an admin's, or
another staff member's (never the cashier's own) for a discount or a return
without price changes. An approval is a document in `autorizaciones/` written
by the approver's own session: `tipo` is `modificacion` or `devolucion` for an
admin's, `descuento-cruzado` or `devolucion-cruzada` for a colleague's
(`js/ticket.js` has the table; `crearAutorizacion` and `autorizacionCoincide`
in `firestore.rules` enforce it).

**Receipt numbers** look like `261102-01-0042`: date, register number and the
day's sequence on that register (kept on that computer). The receipt prints it with a Code 128 barcode,
so scanning a receipt finds it in the back office or in a return.

**Without internet** the register keeps selling: tickets queue on the computer
and are sent when the connection comes back (the status pill in the top bar
shows how many are pending), the PIN unlocks against a local hash (never the
PIN itself), and the shift can be closed. The register does not sign anyone out
while something is still unsent: after a close without internet it shows
"Enviando…" on the start screen until everything reaches the server, then is
ready for the next person. (Firestore keeps each person's queue apart: signing
out would leave those tickets on that computer until the same person signed in
there again, and the shift would still look open.) Opening a shift,
approvals and signing in need the internet.

### Stopwatch (Más → Cronómetro)

A measuring tool for one question: when staff say the register is slow, where
do the seconds go on *that* computer? `js/cronometro.js` times every charge
and every code as they happen and `Más (F9) → Cronómetro` shows the result in
one table made to be photographed. It only measures: it changes nothing in the
sale, writes nothing to the server, and what it keeps (in `localStorage`,
key `aguila.pos.cronometro`) is times and counts, never products, amounts or
people. The last 300 charges, 800 codes and 30 drawer tests are kept;
"Borrar medidas" starts again (useful before and after changing a printer
setting).

Each row gives three figures in seconds: **Normal** (half the time it takes
that or less), **Lento** (one time in ten takes longer) and **La peor**.

- **Cobro**, from the payment being complete to the receipt handed to the
  browser's print call, in three parts: saving the sale on the computer
  (building it, validating it and waiting for it to be on disk, which the
  register does before printing), building the receipt, and the print call
  itself (`window.print()` keeps the page waiting while Chrome hands the
  receipt over). A reprint, an X or a Z is not a charge.
- **Códigos que entran directo**, from the Enter (scanner or keyboard) to the
  article painted on screen, counted only when the line goes in within the
  same turn as its Enter. A product that asks for a weight or a price, or
  opens a window, is not the register's time and is left out. **So is every
  code the register itself made wait**: a product that had to be looked up on
  the server because the catalogue was still loading, or a code queued behind
  an action still running. The rows therefore say how fast the register is
  when it answers at once, not how often it keeps someone waiting; a slow
  first few minutes after opening does not show here. When the code arrived
  as one run of 8 or more characters less than a tenth of a second apart it
  was the scanner, and the time it took to type it is kept too (a scanner set
  to type slowly shows up here). Key times come from the system, so they
  include the wait in the queue when the computer was busy (up to a minute;
  beyond that nothing is a measure).
- **Prueba del cajón**: what happens after the print call (Windows, the
  driver, the printer, the drawer kick) cannot be seen from a page. "Probar el
  cajón" prints a copy of the last ticket of the shift and the person presses
  the space bar the moment the drawer opens; the register reports the total
  and how much of it was the print call. It includes the person's reaction
  (about two tenths of a second). The copy opens the drawer, so it is recorded
  as a drawer opening with the reason "Prueba del cajón (copia del ticket …)".
  A key still held down from "Empezar" is not the signal, and a signal that
  comes more than a minute late is not a measure.

The register loads the file apart, with `import()`, and every call into it is
guarded: if the file does not arrive (a half-applied update, a cold start
without network on a computer that never had it) the register opens and sells
as always and the menu entry says the stopwatch did not load (closing the
register window and opening it again with internet brings it; F5 is not a
reload in the register, it is "Cantidad").

### Outages: minutes or hours without internet

There are two kinds of outage and the register handles both the same way: *no
wifi* (the browser knows, requests fail at once) and *wifi without internet*
(the computer still shows a connection, requests just never answer).

- **Selling does not wait for the network**: scanning, weighing, cash, the
  receipt, cash movements, tickets on hold, X and Z reports and closing the
  shift work as usual. Unlocking checks the PIN against the local hash first
  and only asks Firebase when that does not match.
- **The status pill tells the truth** even when Windows still shows wifi: it
  turns to "Sin conexión · N por enviar" when the shift's tickets have come
  only from the local copy for 3 s, or when a sale has been waiting 8 s
  without being sent and the server does not answer either (`servidorVivo`,
  a read that has to come from the server).
- **Reloading, or turning the computer off and on, with no internet**: the
  register opens locked, with its shift, in seconds. The service worker keeps
  the app and `js/config.js`; while the session is being recovered the
  requests to Firebase Auth are cut at 3 s (`js/firebase.js`, only during
  start-up), and the three reads that resume the shift fall back to the local
  copy after 2.5 s (`leerPronto`).
- **When the internet returns** everything queued is sent by itself. If it
  came back without the browser noticing (the old connections stay mute), the
  register opens new ones every 30 s while something is waiting and the
  server does not answer (`reconectarServidor`), so nobody has to reload it.
  While the server does answer, the connections are left alone, however long
  the queue is: cutting one with writes on their way makes Firestore send
  them again, and a stock movement sent twice would be counted twice. (After
  5 minutes of answers with nothing leaving, new connections are opened
  anyway.)
- **Stock**: what each sale takes out of the store's stock goes to the server
  only after the sale is there (the rules require it). Until then it is noted
  on the computer (`aguila.pos.salidas.<caja>`), so it survives a reload or a
  restart, and the register sends it once. After hours without internet that
  is one line per product sold: signing out waits on "Enviando…" until those
  have left too (they belong to that cashier's session). Sending it once is
  not the same as the server counting it once: see *Known gaps in stock after
  an outage* below.
- **Turning the computer off at the worst moment**: a sale or a cash movement
  is written to the browser's database on that computer *before* its receipt
  prints (`enDisco` in `js/caja.js`; it normally takes a few hundredths of a
  second). The print dialog freezes the page, so without this a browser closed
  with the dialog open lost the sale it was printing. A sale's document id is
  the id of its ticket: one ticket can only ever become one sale. If the
  computer dies after the sale was saved but before the ticket left the screen
  (or before the browser stored that it had), on the next start the register
  finds the sale, drops the ticket, says so and shows the sale so the receipt
  can be reprinted; a ticket on hold that was already charged is not charged
  again. If the sale was not saved yet, the ticket is simply back on screen.
  A saved ticket with no lines always comes back as a new ticket (new id): the
  saved copy can be older than the last sale, and with the old id the next
  customer's ticket would have looked already charged.
  The day's sequence never falls behind the tickets already in the shift, so
  receipt numbers are not repeated; a number can be skipped (it belonged to a
  ticket whose sale was never saved).

- **The customer display on the second screen** is another window of the same
  computer and does not go through the server: it opens from the saved copy
  and follows the ticket with no internet. (A display on a *tablet* does go
  through the server: it stops updating until the internet is back.)

Still needs the internet: signing in with the PIN and opening (or resuming
from the start screen) a shift, approvals unless the cashier is an admin
(discounts and returns, by a colleague or an admin; price changes and free
sales over the limit, by an admin), an
admin closing someone else's shift, assigning a computer to a register, and
the customer display on a tablet. So during an outage **keep the open shift
open**: a shift change or opening the store needs a connection for a minute
(a phone hotspot is enough; after that it can drop again). None of these is
left waiting on a dead connection: with wifi but no internet, signing in used
to sit on "Entrando…" for 40 s per attempt and an approval froze its dialog
for over a minute; now the register first asks whether the server answers
(`servidorContesta`, on fresh connections the second time) and says "Sin
conexión: para entrar se necesita internet" within 9 s, and an approval says
so at once when the pill already shows "Sin conexión" (within 12 s
otherwise).

Two things staff should know: the unsent tickets live in that browser, so
**do not clear the browsing data of a register that still says "por
enviar"**; and a power cut can still take what Windows had not written to
disk in the last few seconds, so a battery backup (UPS) for the register
computers and the router is worth having.

#### Known gaps in stock after an outage

Parked until after the December rush. None of them touches sales, money,
receipts or shift totals: only a product's stock (`vendidoTienda`), and
counting the product again (`contadoEn`) puts it right.

- **A stock movement is the one write that is not safe to repeat.** It is an
  `increment`, and Firestore sends again whatever it has not seen confirmed. If
  the connection dies between the server applying a movement and the register
  hearing about it, that movement is counted twice.
- **A refused write ahead of it in the queue** (found on 23 December 2026,
  rehearsing an update; the version that was live that day does the same). If
  the connection goes mute with writes on their way, the server has them but
  the register never hears so. When the internet returns Firestore sends them
  again and the rules refuse them, because sales and `eventos/` cannot be
  modified. Each refusal closes the write stream, and Firestore sends again
  everything that was queued behind the refused write. The **emulator** applies
  what was queued behind a refused write before it closes the stream, so the
  stock movement of a sale made during the outage is applied once more for
  every refusal ahead of it: in the test one Tajín sold took three out of stock
  (`vendidoTienda` 1 → 4). Whether the real service also applies them is not
  known, and it cannot be tried without writing to production. Cutting the
  network at a quiet moment, with nothing on its way, never shows it (that is
  what `sinred` does), so the suite is green.
  To see it: sell with internet, hang the network the instant that sale is on
  the server, reload the register, sell a product that has stock, and bring
  the network back leaving the mute connections open.
- **The fix for both** is to make the movement safe to repeat: a transaction
  that reads the product's stock and skips a movement already recorded in
  `ultimoMovimiento` (a transaction does not go through the write queue), or a
  marker per sale that the rules check. Waiting for the queue to be empty
  before sending a movement (`esperarEnvios`) would cover the second case only.
- Also parked: a restart after closing a shift without internet can take a
  sale out of stock on top of a count made in between, and a damaged browser
  database keeps the sales made without internet only in memory, with no
  warning.

### New product (unknown barcode)

When a barcode that is not in the catalog is scanned in a sale, the register
asks **Producto nuevo**:

- **Name** (required), **brand**, **size** (e.g. `454g`), the **price sold
  today** (required; `349` = $3.49) and the **department** (required: it
  decides the tax). Nothing is chosen in advance.
- **Agregar producto** sells it right away, as a department line at that
  price, and sends it to **Solicitudes** for the manager: code, name, brand,
  size and the register's store, **without a price**. What was charged, the
  department, its tax class and the register go along only as a reference
  (`vendidoHoy`): the manager sees "Vendido en caja a $3.49 · Abarrotes (sin
  impuesto) · Caja 1" and types the real price and tax class. Any cashier can
  send it, with or without the Catálogo permission.
- Enter moves to the next field and never adds: if someone scans with the
  window open, the code lands in a field and nothing is sold or sent.
  **Cancelar** (or Esc) adds nothing.
- Each register remembers for 30 days what it sent (in the browser,
  `aguila.caja.altasPedidas`): scanning the same code again brings everything
  filled in, with the cursor on the price, and does not send it again. After
  30 days with the code still unknown, the next sale sends it again.
- Several registers may send the same code: the manager sees those cards
  together, and adding one resolves them all (the product is created once).
- Price-embedded scale labels (UPC starting with 2) and returns keep the
  plain flow: sold by department, nothing sent.
- Without internet the request waits on the computer and goes out when the
  connection comes back. If the server rejects it, the register says so; the
  sale is not affected.

### The scale

Weighed items sell **by the pound**: the product has a price per lb
(Productos, "Precio por libra"), and the line is pounds × price per lb,
rounded to the cent and computed in integers (thousandths of a pound × cents
÷ 1000). Products saved before had a price per kilo: they still sell,
converted to the pound ($5.49/kg = $2.49/lb), and Productos offers admins a
**Pasar a precio por libra** button that converts them all at once.

**Setting up the Kilotech KRS-SWP** (once per register):

1. The scale has to be in **pounds (lb)** and on communication **TYPE 5**
   (NCI General). It leaves the factory in kilos and TYPE 0, which the
   register does not read. On the KRS-SWP both settings exist only in its
   calibration mode (the calibration key under the scale, then the test
   weights, then "U" for the unit and "TypE" for the protocol), so ask the
   dealer or the technician who inspects the scale to set them, **before**
   the inspection seal goes on: changing them later means breaking the seal.
   (A scale with the red "NOT FOR USE IN TRADE UNTIL INSPECTED" sticker can't
   be used to sell by weight until that inspection.) TYPE 4 (NCI) and TYPE 6
   (CAS) work too.
2. In kilos or ounces the register does not take the weight and says so.
3. Plug the 9-pin serial cable into the PC's COM port, or into a USB-serial
   adapter (install the adapter's driver if Windows asks). Some scales need a
   crossed (null-modem) cable: if it does not answer, try one.
4. In the register (Chrome or Edge): **Más (F9) → Báscula → Conectar báscula**
   and pick the scale's port from Chrome's list. An empty list means the PC
   does not see the cable or adapter (check the adapter's driver); no list at
   all means serial ports are blocked for the site in Chrome's settings. If
   the list closes without a port, the register says so. The register tries NCI
   (9600 baud, 7 data bits, even parity) and CAS (9600, 8N1) and keeps the
   one that answers. From then on it connects by itself when the register
   opens and when the cable is plugged back in. "Olvidar báscula" removes it
   from that PC.

The top bar shows the live weight (red when the scale is disconnected, in
kilos, or overloaded).

**Selling with the scale**

- Find the product (PLU, name or scan): the register says **"Esperando
  peso"** with the price per lb. Put the item on the scale: once the weight is
  steady (two equal readings) the line is added by itself, e.g.
  `2.346 lb × $0.69/lb = $1.62`. The item can also go on the scale first.
- For the next item, the previous one has to come off the scale (it waits for
  zero), so a weight is never charged twice by accident. **Usar este peso**
  takes the weight on the scale anyway (two bags of the same weight, or a
  scale that does not quite return to zero). The scanner's Enter never takes
  a weight.
- **Pesar** (first key above the departments): something weighed that is not
  in the catalog. Weigh it, choose the department (it decides the tax), type
  the price per lb. Typing the price first (`199` = $1.99) and then touching
  Pesar skips that question.
- **Escribir peso** types the pounds by hand (scale off, or in kilos): the line
  says "Peso tecleado" and the receipt **PESO MANUAL**.
- F5 on a weighed line weighs it again; the cashier confirms with "Usar este
  peso".

### Customer display (`/caja/cliente.html`)

A second screen facing the customer: welcome with the store name; while
selling, the last item scanned in large print (name, quantity × price or
pounds × price per lb, amount), every item of the ticket with its amount, and
the total (with the cash total when the 5 ¢ rounding changes it), items, HST
and discounts ("Usted ahorra"); while paying, what has been paid and what is
still owed; when the sale is done, "¡Gracias por su compra!" (the receipt
message from Configuración), what was paid and **the change** in large green
print, then back to the welcome. Returns are marked DEVOLUCIÓN. A register
with no open shift shows "Caja cerrada". It shows the cashier's first name only.

**It opens by itself.** Every time the register opens on a computer with two
screens (an assigned register, on its PIN or sale screen), it opens the
customer display in its own window on the other screen, sized to it. The
cashier's first key press (the PIN or the first scan), or a tap on the
on-screen keypad, puts it in full screen: browsers only let a page go full
screen after a key press or a tap, so the register lends it the cashier's.
Its cursor hides and the screen is kept awake. Reloading the register does
not open a second one: the register asks first and keeps using the open one.

Setup, once per register PC (Chrome or Edge, up to date):

1. Plug the customer screen into the register PC as an **extended** display
   (Windows: Win+P → Extend), any size from 7" (800 × 480) up.
2. Allow **pop-ups** for the site, because the register opens the window
   without anyone touching it. Edge: `edge://settings/content/popups` →
   Allow → Add `https://<your site>`. Chrome: `chrome://settings/content/popups`
   → Allowed to send pop-ups and use redirects → Add. (Or click the
   "pop-up blocked" icon in the address bar → Always allow.)
3. Open the register. The browser asks once whether the site may **manage
   windows on all your displays**: choose **Allow** (that is what lets it put
   the window on the other screen). If it was blocked by mistake, allow it at
   `edge://settings/content/windowManagement` (Chrome:
   `chrome://settings/content/windowManagement`).

Both settings belong to the browser profile, so they also apply when the
register runs as an installed app.

If something is missing, the register says what (a message when it opens),
and **Más funciones (F9) → Pantalla del cliente** shows what this computer
still needs. Until then a **Pantalla del cliente** button in the register's
top bar opens it with a tap (a tap is allowed even when pop-ups are blocked).
That dialog also has the switch to stop opening it by itself on this
computer; its **Abrir en esta computadora** button opens it by hand.

The keyboard and the scanner type into whichever window has the keyboard, and
the register keeps it. If someone taps the customer display, the display
passes on what is typed or scanned to the register and gives the keyboard
back; if another window takes it, the register shows "La caja no tiene el
teclado: toca la pantalla de la caja antes de escanear." until it is touched.

Keys that the browser would keep for itself no longer take the keyboard away
(`js/teclado-caja.js`, on the register and on the customer display): **F12**
(it opened Chrome's developer tools in another window, right next to F10 =
Cobrar), F1 (browser help), F3, F6, F7 and F10 are cancelled before the
browser sees them; the register's own F1–F10 keep working. F5 (reload) and
F11 (full screen) are left alone, and so is anything with Ctrl, Alt or the
Windows key (Ctrl+Shift+I still opens the developer tools on purpose). The
right-click menu (on a touch screen it appears on a long press) does not open
on the register or the display, except while setting up the computer or
pairing a tablet, where it is needed to paste the code. What a page cannot
stop: the Windows key, a tap on the taskbar or on another program, and
pop-ups from Windows or other programs. For those the banner above stays.

**Number pad.** The number pad on the right of the keyboard works with Num
Lock on or off. With Num Lock off Windows sends its keys as End, arrows,
Page Down, Delete…: before, the digits did nothing, 2 and 8 moved the
selected line and the decimal point (Delete) voided a line. The register now
reads which physical key it was and types its digit. The real arrow keys and
the real Delete key work as always.

On computers managed by IT, the Chrome or Edge policy
`AutomaticFullscreenAllowedForUrls` with the site's address lets the display
go full screen as soon as it opens, without waiting for a key press.

It can also be opened by its address, `https://<your site>/caja/cliente.html`,
**in the same browser on the same computer** as the register, for example to
start it with Windows next to the register:
`chrome --app=https://<your site>/caja/cliente.html --window-position=1920,0 --start-fullscreen`
(the position is where the second screen starts). It needs no sign-in and no
internet: the register talks to it inside the browser (`BroadcastChannel`),
nothing goes through Firestore, and nobody outside that computer can write to
it. If the register is closed or reloading, it goes back to the welcome.

#### On a tablet

A tablet (Android or iPad, on the store's Wi-Fi) facing the customer shows the
same screens, through the internet:

1. On the tablet, open `https://<your site>/caja/cliente.html` and touch
   **Usar en una tableta**.
2. An **admin** signs in there (email or number + PIN or password) and touches
   **Mostrar esta caja** next to the register. The admin's session is closed
   right away: the tablet keeps only the id of that register's screen, never
   the register key, and reads it without signing in.
3. Add the page to the tablet's home screen (it opens full screen) and leave
   it on: it stays awake. On the register, **Más funciones → Pantalla del
   cliente** says whether it has a tablet (a register notices a new tablet
   when it opens a shift, within a minute while selling, or right away from
   that dialog).

To move a tablet to another register, or to disconnect one (also a lost one),
touch **Configurar** on any tablet or browser at that address, sign in as an
admin and choose **Mostrar esta caja** or **Desconectar tableta**.

How it works: the register writes what the customer sees to one small
document, `pantallas/{id}`, where the id is an HMAC of the register with the
register key, so only a configured register or an admin can work it out. The
writes are grouped (at most one every 0.35 s, and only when something
changed): about one write per item scanned plus a few per sale, and none at
all for registers without a tablet. Without internet the register keeps
selling and the tablet catches up when the connection comes back; a ticket
that has not changed in 20 minutes is replaced by the welcome. When the shift
closes, the tablet shows "Caja cerrada".

## Price check (`/caja/consulta.html`)

For every staff member, on a phone or at a PC. Sign in with email and PIN;
search by name, type a code or PLU, scan with the USB scanner, or tap
**Escanear** to use the phone camera (native `BarcodeDetector` or the vendored
ZXing). Shows the price, per lb for weighed items, the tax mark and the codes.
Read-only. Installable on the phone's home screen.

## Catálogo (`/catalogo/`)

For staff an admin allowed. Sign in with email and PIN. Same screens as the
back office catalog, in staff mode:

- **Productos**: search, scan, open a product and edit its data. Price, unit
  and tax class are locked. **Pedir que se quite** sends a removal request.
  An unknown barcode offers **Pedir alta con este UPC**: the form has no price;
  the product enters the catalog when an admin sets its price.
- **Captura rápida**: scan, name, brand, size, Enter: the request is sent.
- **Recibir mercancía**: the back office Inventario screen: register what
  came in (it adds to the warehouse of their store), see what came in, and
  **Ajuste rápido** to count the store and the warehouse from the phone.
  Voiding a delivery is for admins only.
- **Etiquetas**: print pending shelf tags (the printed price is recorded).
- **Hoja de códigos**: the barcode sheet for the register, as in the back
  office (see [Barcode sheet](#barcode-sheet-for-the-register-hoja-de-códigos)).
- **Empacados en tienda**: what the store packs itself (wheat chicharrón,
  dried chiles…). **Nuevo producto empacado** asks for the name (in Spanish,
  no brand), the price, whether it is taxed (basic groceries such as dried
  chiles: no; snacks, candy: +HST; nothing is assumed), the **net weight**
  (in g or kg, stored in whole grams), whether it is spicy, the origin
  ("Hecho en" / "Producto de" + country) and the stores. Saving
  creates the product with a **new barcode**: a UPC-A starting with 4, which
  GS1 reserves for in-store use, so it never matches a manufacturer's code and
  the register does not take it for a scale label (those start with 2). The
  register sells it by scanning it like any other product. Then **Imprimir
  etiquetas**: packing date (today by default) and how many labels (type a
  number or tap 5, 10, 20 or 30, up to 200); they all go out in **one print
  job**, one label each, on the same Brother and tape as the shelf tags. On
  the label only the name is in Spanish; the rest is in English: "Made in
  Canada" / "Product of Mexico", **SPICY** (white on black) or NOT SPICY,
  "Packed on Nov 18, 2026", "Net wt 454 g", the barcode and the price. The
  product's presentation is set from the weight (`454g`), so the register,
  receipt and shelf tag show it too. Confirming that they
  came out records the printed price, as in Etiquetas. Tap a product in the
  list to print it again or **Editar producto** (name, price, net weight,
  tax, spicy, origin, stores; the barcode never changes). A product saved
  before the net weight existed shows **Sin peso** and cannot print until its
  weight is entered. Spicy, origin and net weight are stored in `empacados/`,
  next to the product: the product schema does not change.
- **Mis solicitudes**: each request with its status and the admin's note.

In the back office, **Solicitudes** (with a badge in the sidebar) lists the
pending requests: for a new product the admin types the price (and price per
lb for weighed items), picks the tax class and **Agregar al catálogo**; for a
removal, **Quitar del catálogo** (the product becomes inactive: it disappears
from the register, the price check, searches and tags; it can be reactivated in
Productos) or **Rechazar** with a note. A request from a register also shows
**Vendido en caja a** (what was charged, the department and the register),
only as a reference: the price and tax class start empty. Requests for the
same barcode are listed together, and adding one resolves them all, linked to
the one new product. Right before adding, the barcode is checked again: if it
entered the catalog in the meantime, nothing is created and the card says so.

## Languages (Español / English)

Every app (back office, register, customer display, price check, Catálogo, the
admin phone app and the sign-in pages) works in Spanish, the default, or in
Canadian English. The globe button switches: in the sidebar, in the register's
top bar, in the price check header, on the sign-in pages, and on a customer
display that is not showing a register yet. In the phone app it is **Más →
Idioma**.

- The choice is kept **per device** (`localStorage`, key `aguila.idioma`) and
  applies to every page of the site on that device until someone switches
  again. Switching reloads the page.
- **Printing follows it**: receipts, the shift-opening slip, cash slips, X and
  Z reports, reports and their CSVs come out in the language of the device. A
  page keeps the language it was opened with until it reloads, so what prints
  always matches what is on screen, even if another tab switched meanwhile.
- **Register**: switching in the middle of a sale keeps the ticket and the held
  tickets and does not lock the register (a normal reload still asks for the
  PIN). The customer display follows the register's language by itself: right
  away on the same computer, with the next update on a tablet.
- **Data is never translated**: product, store, person and register names,
  notes and a receipt message typed by the store stay as written. Department
  keys show their English name when they have one (Configuración), on screen,
  on receipts and in the reports; sales still store the Spanish name. In a
  stock count, a country from the suggested list is stored in Spanish and
  shown in each reader's language. Only
  the default receipt message, «¡Gracias por su compra!», prints as "Thank you
  for your purchase!". Shelf labels carry product data only.
- **Live activity** (`eventos/`) is stored in Spanish whatever language the
  register is in, and each reader sees it in their own language
  (`js/eventos.js` recognizes the stored templates). The catalog CSV
  (import/export) is a file format and keeps its columns in both languages.
- For developers: the Spanish text is the key, `t('Se guardó {nombre}.', { nombre })`
  in `js/idioma.js`; the English lives in `js/i18n/en-*.js` by area; static
  HTML is translated on load by exact text (`js/traducir-pagina.js`, with
  `data-sin-traducir` for data). Text that is stored uses `tEs()` (always
  Spanish). `node herramientas/revisar-idioma.mjs` lists anything missing, and
  `pruebas/unitarias/idioma.test.mjs` fails when a user-facing text has no
  English, its `{values}` differ, or two areas translate the same text
  differently.
- The English dictionary is a plain static import of `js/idioma.js`, loaded in
  Spanish too, and the phone app adds its own (`js/i18n/en-telefono.js`) through
  `js/tel-idioma.js`, the first module of its page. **No module that another
  module imports may use `await` at module level.** Safari (WebKit, so every
  iPhone) does not make a second `<script type="module">` of the page wait for
  a shared module that is still inside its `await`; it runs it early. The
  dictionary used to be loaded that way, only in English, and on 23 December
  2026 the phone app stayed on «Loading…» after switching to English (the
  register and the catalog in English failed in Safari too; Chrome waits
  correctly, so the store's registers never showed it). The same unit test
  now fails if a module-level `await` appears in a shared module; an entry
  module that nothing imports (`bo-*.js`, `gestion-*.js`…) may keep its own.

## Deploy (Netlify)

Auto-deploys on push; publish directory `.`. The only build command writes
`js/config.js` from the environment variable **`FIREBASE_WEB_CONFIG`**, so no
key lives in git. Set it once in Netlify → Site configuration → Environment
variables, with the value being the config object exactly as the console shows
it, e.g. `{ apiKey: "…", authDomain: "…", projectId: "aguilapos", … }`.
`NPM_FLAGS = "--version"` in `netlify.toml` stops Netlify from installing the
dev dependencies on every deploy.

**When to push.** A push is a deploy to a store that is selling. The owner's
rule (23 December 2026): never during store hours unless they say so for that
push; only in the off hours, **between 10:00 pm and 7:00 am, store time**
(`America/Toronto`). Work finished during store hours is committed and waits
for 10 pm. Before it goes out the whole suite has to pass, and the owner is told
what the staff will see differently and whether `firestore.rules` changed
(they publish the rules by hand). To go back: Netlify → Deploys → the previous
deploy → *Publish deploy*.

## Product screen (step 3)

`productos.html` keeps the search box focused: the USB scanner types the UPC
and sends Enter. A known UPC opens the product; an unknown one offers to
create it with the UPC prefilled; a bad check digit is reported. Text search
matches prefixes of any word of nombre or marca (accents ignored) and UPC or
PLU prefixes. The whole catalog is synced once into Firestore's persistent
cache and kept live, so search is instant, works without signal, and reflects
other stations' edits. Saves send only the fields that changed; a price change
is written in one batch with its `priceHistory` entry. Without signal the write
is queued locally and the screen says so; a later server rejection (for
example a price changed first on another station) shows up as an alert.

Results come in pages of 50 (25 or 100 selectable; the choice is remembered
on the device). The pager under the table shows the range, the page count and
the page numbers; changing the search or the "Ver inactivos" filter goes back
to page 1, and a catalog update keeps the current page.

Keyboard: `Enter` opens, `↓`/`↑` move through results and cross page edges,
`Av Pág`/`Re Pág` change page, `/` returns to the search box, `Alt+N` new
product, `Esc` closes. In the editor `Enter` saves and `Enter` inside the UPC
field just moves on, so a scan there does not save.

## Barcodes

The `upc` field holds a GTIN in canonical form: 12 digits for UPC-A, 13 digits
for EAN-13 (Mexican and Central American products start with 750, 740–745…)
and 8 digits for EAN-8, the short symbol on small packages (gum, candy,
spices). A 13-digit code starting with 0 is the EAN-13 form of a UPC-A and is
stored as its 12 digits. Check digits are verified everywhere a code enters:
the USB scanner, the phone camera, the editor and the CSV import. Tags render
UPC-A and EAN-13 with the same 95-module width and EAN-8 with its 67 modules
(same bar width, so the symbol is simply narrower); the encoder lives in
`js/upca.js` and its output is verified against an independent decoder in the
phone scenario.

Eight digits can be two things, and a USB scanner only types the digits, so
the first one decides: starting with 0 or 1 it is a UPC-E, the compressed form
of a UPC-A, and is expanded to its 12 digits; starting with 2–9 it is an EAN-8
and is stored as its 8 digits. (A GTIN-8 that starts with 0 or 1 cannot be
told apart from a UPC-E and is not supported.) The database rules accept the
same three shapes, so `firestore.rules` has to be published for 8-digit codes
to be saved.

Products packed in the store get their own UPC-A starting with **4** (GS1's
range for in-store use): 4 + ten random digits + the check digit, checked
against every code in the catalog (`js/empaque.js`). Codes starting with 2
stay reserved for scale labels with the price inside.

## CSV import and export (step 6)

`gestion/datos.html` (back office → Importar / exportar) exports the whole catalog and imports a CSV back.

**Export**: UTF-8 with BOM, comma separated, CRLF, one row per product, the
columns in this order: `id, upc, plu, nombre, marca, descriptor, presentacion,
precioCentavos, unidadVenta, precioPorLbCentavos, precioPorKgCentavos, claseFiscal, tiendas,
existencias, costoCentavos, proveedor, activo, ultimoPrecioImpresoCentavos,
fechaUltimaImpresion, creadoEn, actualizadoEn, actualizadoPor`. Money is
integer cents, `tiendas` are joined with `|`, timestamps are ISO 8601,
`tokensBusqueda` is derived and not exported. Excel turns UPCs into numbers
and drops leading zeros: import the file there as text, or accept that the
importer pads 11-digit UPCs back to 12 and refuses scientific notation.

**Import**: delimiter auto-detected (`,` `;` tab). With an `id` column the
row updates that product; without it, a row whose `upc` exists updates that
product and any other row creates one (columns `nombre`, `precioCentavos`
and `claseFiscal` required for creating). A column that is absent leaves the
field untouched; an empty cell means null (`presentacion`: empty string),
except `activo` and `upc`, which are left as they are: a UPC is never
cleared from a CSV. `existencias`, `costoCentavos`,
`tokensBusqueda` and the timestamps are never imported. Every row is
validated with the same rules as the app; the page shows what would be
created, updated, left unchanged or rejected, and nothing is written until
you confirm. Writes go in batches of 12 products (a price change costs one
rule read and Firestore allows 20 per batch, see
`pruebas/reglas/limites.test.mjs`); price changes carry their history entry.

## Migrating a BestPOS catalog

`herramientas/convertir-bestpos.mjs` turns the BestPOS "Inventory List"
report (open it in Excel, save as CSV: fields separated by `;`) into the CSV
that Back office → Importar / exportar accepts, plus a review file with every
decision. No dependencies: it reuses `js/upca.js` and `js/csv.js`.

```
node herramientas/convertir-bestpos.mjs Rapport.csv --tienda=<store id> --salida=migracion
```

`--tienda` is the store identifier as shown in Back office → Tiendas (without it
the products are imported with no store). The output folder `migracion/` is
gitignored because it holds real store data. It writes:

- `importar-bestpos-<store>.csv`: columns `upc, plu, nombre, marca,
  presentacion, precioCentavos, unidadVenta, claseFiscal, tiendas`. It is
  validated with `planificarImportacion` before being written, so the app
  imports it with zero errors. Do not open and re-save it in Excel (leading
  zeros of UPCs are lost); import it as it is.
- `revision-bestpos-<store>.csv`: one row per report line with the original
  code and description, what was made of them, the proposed tax class with
  its reason, and a `revisar` flag for anything worth a human look.
- `resumen-bestpos-<store>.txt`: counts.

What it does with each row:

- **Codes**: UPC-A (12), EAN-13 (13) and EAN-8 (8, starting with 2–9) with a
  verified check digit; UPC-E (8, starting with 0 or 1) expanded; 4–5 digits
  become the `plu` (3 digits
  are padded, e.g. `100` → `0100`); a GS1 read `(01)` + GTIN-14 (16 digits
  starting with `01`, produce stickers) yields the EAN-13 inside. Invalid
  codes do not block the product: it is imported without a code and flagged.
  A 15–16 digit code is a scanner double read: when the same product exists
  with its full code the row is dropped as a duplicate; when the description
  belongs to another product, that product is imported without a code and
  flagged to be scanned in the app.
- **Description**: the trailing size becomes `presentacion` (`591ml`,
  `2 Lbs (907g)`, `6packs 406g`…), a known or frequent leading brand becomes
  `marca`, the rest is `nombre`; when the whole name is the brand
  (`Coca Cola 2l`) it stays as the name. A second code glued to a description
  is removed.
- **Price**: `#1 Price` in cents. Rows without a price or at $0.00 are
  excluded and listed. Prices at or above $100 are flagged.
- **Tax class**: the report has no tax data, so it is proposed from keywords
  (non-food, carbonated/energy/sports drinks, candy and snacks, single-serve
  drinks under 600 mL → `gravado`; the rest → `tasaCero`) and every proposal
  shows its reason in the review file. Check the flagged ones before
  importing, or fix them in the app afterwards.
- Everything is imported active, sold by piece, in the given store.

Suggested flow: import a handful of rows first (cut the import file after
the header), print a tag, scan it, then import the rest. The importer
updates a product whose `upc` already exists, so re-running an import is
safe.

### Loading a newer report on top of an existing catalog

A second export from BestPOS (new products, changed prices) should not be
imported as is: rows without a UPC would be created again, and every
imported column would overwrite what the staff already corrected by hand
(brand, name, tax class, stores). `herramientas/actualizar-desde-bestpos.mjs`
splits the new conversion into what is safe to import:

```
node herramientas/actualizar-desde-bestpos.mjs --anterior=<catalog csv> --nuevo=migracion/importar-bestpos-<store>.csv --salida=migracion --nombre=<store>
```

`--anterior` is what the catalog holds today: the export from Back office →
Importar / exportar (it carries `id`, so products are recognised by UPC, by
PLU and by name, and updated by id), or, failing that, the CSV that was
imported last time (no ids: only UPC matches count). It writes
`crear-<store>.csv` (products missing from the catalog, all columns),
`precios-<store>.csv` (`id` or `upc` plus `precioCentavos` for the products
whose price changed; the import records each change in `priceHistory`) and
`pendientes-<store>.txt` (price changes on products it could only recognise
by PLU or name without an id, and catalog products that no longer appear in
the report). Both CSVs are validated with `planificarImportacion` before
being written.

## Scan-and-add (step 5)

`captura.html` is the shelf-walking loop, keyboard only. The UPC field is
focused: scan, Enter. A new code moves the cursor to nombre, then marca,
presentación and precio, Enter between fields (marca and presentación
autocomplete from the catalog). In precio, `4.99+` means gravado and `5.00c`
tasa cero, and Enter saves at once; without a suffix Enter lands on the class
radio, which keeps the last value, so Enter again saves (`G`/`C` switch it).
The save does not wait for the server: the item enters the session log with
a pending mark that turns into a check when Firestore confirms, or red with
an alert if the server rejects it.

"Tienda donde estás" is remembered per laptop; new products get that store
(or all active stores with the checkbox). Scanning a product that already
exists offers, with one Enter, to add it to the current store, to reactivate
it, or simply to move on. Enter on an empty UPC starts a product without
barcode. `F4` reloads the last product touched for correction (a price change
goes to the history), `Esc` clears the form.

## Batch printing (step 4)

`imprimir.html` lists every active product whose `precioCentavos` differs from
`ultimoPrecioImpresoCentavos` (or that was never printed), grouped by store,
with a "Todas" box per store and "Seleccionar todo" (`Alt+A`). A product in two
stores appears under both and prints one tag per store. "Añadir otro producto"
accepts a scan or a name to reprint a tag that is not pending. "Vista previa e
imprimir" (`Alt+P`, also `Ctrl+P`) renders the selected tags in a flow: on the
Brother each tag is one label; on a sheet printer many tags fill each page.
`Imprimir` opens the browser dialog once. Because the browser cannot tell
Print from Cancel, the page then asks whether the tags came out; only on "Sí"
does it write `ultimoPrecioImpresoCentavos` (the price that was actually
printed, taken from the preview snapshot) and `fechaUltimaImpresion` (local
date) for exactly those products, in batches of 400. A price changed on
another station during printing leaves that product pending, as it should.
The print marker is per product, not per store, which is what the schema
allows.

## Barcode sheet for the register (Hoja de códigos)

`codigos.html` (back office → Catálogo → **Hoja de códigos**; also in the
Catálogo app) prints letter-size sheets of barcodes to keep at the register,
for products that don't carry a barcode of their own: fruit and vegetables,
bread. The cashier scans the product's code on the sheet and the register adds
it like any scan; a product sold by weight then shows **Esperando peso** and is
added as soon as the scale's weight is stable.

- **Adding products**: scan a package barcode, type a PLU (4 or 5 digits) or a
  name and press Enter, or tap a suggestion. **Añadir todos los productos con
  PLU** adds every active product with a PLU that is not on the sheet yet, in
  alphabetical order, and names the weighed products that have no PLU (they
  can't go on the sheet until they get one in Productos).
- **What each code holds**: exactly what the register looks up. The product's
  PLU if it has one, as Code 128 (start C, pairs of digits; a fifth digit goes
  in subset B, per ISO/IEC 15417 Annex E), with "PLU 4011 · Se pesa" printed
  under it; otherwise the UPC-A, EAN-13 or EAN-8 of its package, the same symbol
  as on the package. A product with neither, an inactive one, or one no longer in the
  catalog stays on the list with the reason, but is left off the sheet. The
  same code can't be on the sheet twice, and if another active product in the
  same store has the same code, its row warns (the register could pick that
  one).
- **Sizes**: Grande 12 per sheet (2 × 6), Normal 24 (3 × 8), Chica 40 (4 × 10).
  An optional title goes at the top of each sheet, with "Hoja 1 de 2". ↑/↓,
  Quitar, Ordenar A–Z, Vaciar la hoja.
- **Printing**: Imprimir (`Alt+P`, or `Ctrl+P`) prints only the sheets: letter
  paper, scale 100 %, default margins (the page sets 10 mm), no headers or
  footers. Each sheet is one page, with dashed lines to cut codes out.
- The list (products, order, size, title) is kept **on that computer**
  (`localStorage`, key `aguila.hojaCodigos`). Nothing is written to Firestore,
  so the page needs no rules change.
- The register needs no change: it already looks up 4–5 digits as a PLU and
  longer codes as UPC/EAN. Like the receipt's barcode, the PLU codes are Code
  128, which USB scanners read out of the box; if one doesn't, turn Code 128 on
  in its settings.

Tests: `pruebas/unitarias/hoja-codigos.test.mjs` and `code128.test.mjs` (every
encoded PLU is read back by ZXing), and the `codigos` e2e scenario: it builds a
sheet, reads every printed code back from its rendered image, checks that the
PDF has one letter page per sheet, and scans the banana's code at the register
with a simulated scale.

## Phones: installable apps and camera scanning

Staff use **Consulta de precios** (`caja/consulta.html`) on their phones: it
installs on the home screen and scans with the camera. Admins have their own
phone app at `/telefono/` (see
[Teléfono](#teléfono-the-back-office-as-a-phone-app-telefono)); the computer
pages of the back office also open on a phone or tablet: the sidebar folds behind a menu button,
product results render as cards, dialogs take the whole screen, and tapping a
product opens a **ficha de consulta** (big price, tax indicator, UPC, stores,
the tag as it prints, pending-tag status, price history) with an **Editar**
button. **Escanear** opens the camera: detection uses the browser's native
`BarcodeDetector` when it supports UPC/EAN (Chrome on Android) and otherwise
the vendored ZXing decoder (`vendor/zxing/`), loaded only when the scanner
opens, which is the path iPhones use. The camera needs HTTPS (Netlify) or
localhost, and the person must allow it once. USB scanners always work: they
type into whatever field has the focus.

## Offline and the service worker

`sw.js` precaches the app shell (pages, CSS, JS, vendored SDK, font, icons)
with a cache name stamped from the commit on every Netlify deploy
(`herramientas/sellar-sw.mjs`), so old caches are dropped on activation.
Pages, CSS and JS are network-first with cache fallback; `vendor/` and
`fonts/` are cache-first. `js/config.js` (generated on deploy, not in the
repo) is cached too, apart from the shell: without it no app starts.
Cross-origin traffic (Firestore, Auth) is never intercepted.

Network-first never waits for a network that does not answer: with a saved
copy at hand the network gets 3 s (`ESPERA_RED_MS`); if it fails, answers with
a server error (5xx) or is late, the saved copy is served and for the next
30 s (`SIN_RED_MS`) everything comes straight from the cache, so the page
opens whole and from one version instead of waiting file by file. With no
wifi (`navigator.onLine` false) the copy is served without asking. Whatever
was requested keeps going in the background and refreshes the copy if it
arrives. Consequence: an open tab keeps working when the signal drops and
Firestore queues writes, and a *cold* start with no network also works for an
app that was opened on that computer before (and, for the register and the
back office, already has a session). `pruebas/unitarias/sw.test.mjs` runs
`sw.js` against a fake cache, network and clock and checks each of these
cases.

When you add a file to the app, add it to `CASCARA` in `sw.js`; the same unit
test checks the list against the repo.

Right after a deploy a device can run a mix of versions for one load: the
network gets 3 s per file, so a slow connection gives it some new files and
some from its previous copy (the next load fixes it; the copy is refreshed in
the background). A change must not turn that into an app that does not open:
a new file must not be required by a page that can still be served old, and a
new export must not be imported *by name* by a file that may arrive first
(`js/tel-idioma.js` imports `js/idioma.js` whole for that reason,
`js/caja.js` loads `js/cronometro.js` with `import()` so the register never
depends on it, and `js/bo-reportes.js` loads `js/reporte-impreso.js` the same
way: without that file or its stylesheet the report prints the way it looks
on screen).

## Updating the vendored barcode decoder

`npm install -D @zxing/browser@<version> @zxing/library@<version>` then
`npm run vendorizar:zxing`; commit `vendor/zxing/<version>/` and update the
path in `js/escaner.js` and `sw.js`.

## Updating the vendored Firebase SDK

Bump `firebase` in `package.json`, run `npm install && npm run vendorizar`, then
point the three imports in `js/firebase.js` at the new `vendor/firebase/<version>/`,
and update the four vendor entries in `sw.js`. The old version directory can be
deleted once nothing references it.

## Printing

**Shelf tags**: Brother QL-820NWB on 62 mm continuous tape, driver length
32 mm. The tag is designed for the printable area (59 × 29 mm). In Chrome:
paper `62mm`, layout Landscape (set by the page), margins None, scale 100 %.
The labels of products packed in the store use the same size and printer (one
per label, all in one job); their sizes are the `--empaque-*` variables at the
top of `css/etiquetas.css`.

**Receipts**: thermal roll printer, 80 mm by default (72 mm printable) or
58 mm (Configuración → Recibo). Physical sizes are CSS variables at the top of
`css/recibo.css`. Print once from Chrome's dialog with the receipt printer,
paper = the roll, margins None, headers and footers off; with
`--kiosk-printing` every later receipt goes straight to it. In the printer
driver choose the roll paper size (e.g. 80 × 3276 mm) and turn on cutting at the
end of the document / skipping blank space, so the paper is cut right after
the receipt; and turn on "open cash drawer" so the drawer opens with each
receipt.

To check a printer, **Configuración → Recibo → Imprimir recibo de prueba**
prints the sample sale of the preview (nothing is saved) with the roll width
chosen on the page, even before saving, and a millimetre ruler exactly as wide
as the printable area: 48 mm on a 58 mm roll, 72 mm on an 80 mm roll. Measure
it with a real ruler:

- **Correct**: the ruler measures 48 (or 72) mm, both ends print, the prices on
  the right are whole.
- **Printed only on the left part of the paper, wide blank band on the
  right** (the Windows test page too): the Windows driver is for a narrower
  roll than the printer, e.g. the 58 mm driver (POS-58) on an 80 mm printer,
  which sends only 48 mm. Measure the paper (80 mm ≈ 8 cm, 58 mm ≈ 5.7 cm),
  pick the driver for that width (Printer properties → Advanced → Driver, e.g.
  POS-80C), set its paper size to that roll in Printing preferences → Advanced
  and in Advanced → Printing defaults (e.g. 80(72) × 3276 mm), and choose the
  same width in Configuración.
- **Everything at about half size**: the driver's print quality is not
  203 × 203 dpi, or the driver is not this printer's; install the maker's
  driver for the exact model.
- **Right end missing** (cut prices): the paper chosen is wider than the roll
  (an 80 mm size or driver on a 58 mm printer) or Chrome's margins are not
  None.
- **Small and centred, or scaled**: Chrome's Scale is not Default (100 %).
- First rule out the printer itself: switched off, hold FEED and switch it
  on; it prints its own self-test across the full width. If that page is also
  cut, it is the paper (reload the roll, close the cover firmly) or the printer.

The Windows test page is laid out for office paper: on a 58 mm roll its long
lines (computer name, file paths) are always cut, even when everything is
right, so judge by the test receipt.

**Reports** (Reportes → Imprimir): office printer or "Save as PDF", letter
paper. The page sets portrait itself (Chrome's Layout option is not offered).
In Chrome leave Margins and Scale on Default: the sheet sets its own margins
(`@page` in `css/reporte-impreso.css`, 12 mm top, 15 mm sides, 11 mm bottom)
and is measured for them; with other margins or another scale the front page
can spill onto a second sheet. The orange tile, the bars and
the tinted boxes print without ticking "Background graphics". The sheet has no
web font: it prints with the computer's system font (Segoe UI on Windows).

### Direct printing, no dialog

Page code cannot skip Chrome's print dialog; Chrome's `--kiosk-printing`
launch flag does. With it, `window.print()` sends the job straight to the last
used printer with the last used settings, `afterprint` still fires, and the
print screen goes directly to the "did they come out well?" confirmation. The
app's print path is unchanged (still the browser's `@media print` pipeline).
Per laptop:

1. Print once from the dialog with the right settings (Brother, `62mm`,
   margins None, headers and footers off) and make the Brother the Windows
   default printer. Chrome remembers the last destination and settings and
   reuses them silently.
2. Close Chrome completely. In `chrome://settings/system` turn off "Continue
   running background apps when Google Chrome is closed", otherwise the flag
   never takes effect.
3. Edit every Chrome shortcut staff use (desktop, taskbar): Properties →
   Target → append ` --kiosk-printing` after the closing quote:
   `"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing`
4. Relaunch and check `chrome://version`: "Command Line" must include the flag.

Caveats: with the flag, any website that calls print goes straight to the
default printer, so use it only on the cart laptops and the registers. To change printer or
settings later, launch Chrome once without the flag, print from the dialog,
then relaunch with it. To leave normal browsing untouched, a separate user
data directory runs as its own Chrome process with its own flags:
`chrome.exe --user-data-dir="C:\AguilaChrome" --kiosk-printing --app=https://<site>/`
(that profile needs its own login and builds its own offline cache).
The same steps are shown on the print screen under "Imprimir directo".
