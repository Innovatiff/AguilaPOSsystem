# Águila POS · Data model

Firestore, project `aguilapos`. Everything below is enforced by `firestore.rules`
and mirrored in `js/esquema.js`. Field names are exact: a document with an extra
field is rejected. Money is always **integer cents** (`499` = $4.99), never a float.

## Collections

### `stores/{storeId}`
`storeId` is a slug (`^[a-z0-9-]{2,40}$`), chosen once, referenced from `products.tiendas`.

| field | type | notes |
|---|---|---|
| nombre | string, 1–80 | |
| direccion | string, ≤160 | may be empty |
| activo | boolean | |
| telefono | string, ≤30 | optional; printed on receipts |
| correo | string, ≤80 | optional; printed on receipts |
| numeroImpuesto | string, ≤30 | optional; HST registration number printed on receipts |

Written by admins only. Never deleted. Stores created before the POS have no
`telefono` / `correo` / `numeroImpuesto` and keep working.

### `staff/{usuario}`
Document ID is the person's stable **usuario**: their internal number (exactly 6
digits, assigned by Empleados; nobody types it) or, for email + password accounts,
the email in lowercase. **Required for access**: a
Firebase Authentication account with no active record cannot read or write
anything. Records are created in Back office → Empleados, which also creates
the Authentication account behind them.

Staff are registered with their **email** and a **6-digit NIP that nobody else
has**. Number accounts are backed by a synthetic email
`<number>@codigo.aguilapos.firebaseapp.com` (constant `DOMINIO_CODIGOS` in
`js/identidad.js`, mirrored in the rules) whose password is the NIP. Changing a
NIP creates a new account `<number>.<n>@…` and points `correoAuth` at it; the
old account loses access. `correos/` and `nips/` (below) let people sign in with
email + NIP, or with only the NIP at a register.

| field | type | notes |
|---|---|---|
| usuario | string | equals the document ID |
| tipo | `"codigo"` \| `"correo"` | |
| correoAuth | string | the Authentication email currently allowed for this record; for `correo` it equals `usuario` |
| nombre | string, 1–80 | |
| rol | `"admin"` \| `"empleado"` | admin: back office, register, price check and Catálogo; empleado: register, price check and, with `catalogo`, the Catálogo app |
| activo | boolean | access is denied the moment this is false |
| tienda | storeId \| null | informational |
| creadoEn | timestamp | immutable |
| actualizadoEn | timestamp | |
| actualizadoPor | string | usuario of the admin who wrote it |
| cuentaVersion | integer ≥ 1 | 1 for `correo`; increments on each NIP change for `codigo` |
| correo | string \| null | the person's real email, lowercase; for `correo` it equals `usuario`. Optional for records from before email + NIP |
| catalogo | boolean | may use the Catálogo app (admins always may). Optional; missing = false |

Written by admins only. An admin cannot deactivate or demote their own record,
nor change their own `correoAuth`. Each signed-in account may read its own
record even when inactive (so the app can explain why access was refused).
Records created before Gestión (only `nombre`, `rol`, `activo`) keep working
and are completed on their next update.

**Identity in writes.** `products.actualizadoPor` and `priceHistory.usuario`
must equal the writer's `usuario`, derived in the rules from the token email:
the code for a synthetic email, the lowercase email otherwise.

### `correos/{correo}`
`{ codigo }`: which number account an email belongs to, so staff sign in with
email + NIP. Public `get` of one document (no listing). Written by an admin in
the same batch as the `staff` record whose `correo` it is (the rules check it
with `getAfter`); never rewritten to point elsewhere, deleted when the email
changes.

### `nips/{huella}`
`{ codigo, version }`: whose NIP this is, for NIP-only sign-in at a register.
`huella = HMAC-SHA-256(register key, "nip:" + NIP)` in hex (`js/nip.js`).
Public `get` (without the key nobody can compute a `huella`), listing only for
admins. Create-only: an existing `huella` cannot be overwritten, so a NIP never
repeats. Written by an admin with `version` equal to the record's
`cuentaVersion`; old entries are deleted when the NIP changes.

### `secretos/caja`
`{ clave, creadaEn, creadaPor }`: the register key (base64 of 32 random bytes).
Only admins read it; it is created once (the first time an admin registers a
NIP or sets up a register) and never changes. Each register computer stores it
when an admin sets it up.

### `solicitudes/{id}`
Requests to the admins, from the Catálogo app and from the register (a barcode
that is not in the catalog, see the README's *New product*).

| field | type | notes |
|---|---|---|
| tipo | `"alta"` \| `"baja"` | add a new product, or remove an active one |
| estado | `"pendiente"` \| `"aprobada"` \| `"rechazada"` | |
| producto | map \| null | `alta`: the proposal, exactly `upc, plu, nombre, marca, descriptor, presentacion, unidadVenta, tiendas, proveedor` (same formats as `products`), **no price and no tax class**; `baja`: null |
| productoId | string \| null | `baja`: the product; `alta`: set on approval to the product created (a same-code request: the one created with it) |
| productoNombre | string 1–120 | for display |
| motivo | string ≤300 | reason or note from the requester |
| creadaPor / creadaPorNombre | usuario / string | must be the writer |
| creadaEn | timestamp | server time |
| resueltaPor / resueltaEn / nota | usuario / server time / string ≤300 \| null | set once, by an admin |
| vendidoHoy | map, optional | only on an `alta` from the register: exactly `{ precioCentavos, departamento, claseFiscal, caja }` — what was charged (int 1–9,999,999 ¢), the department's name (1–60), its tax class (`"gravado"` \| `"tasaCero"`) and the register's name (≤60). **Reference only**: the admin sets the product's real price and tax class; it never changes |

Created by admins and staff with `catalogo`; an `alta` that carries
`vendidoHoy` may be created by any active staff member (the cashier at the
register). Read by admins and staff with `catalogo`; resolved only by an
admin, once. Approving an `alta` must leave its `productoId` product existing
after the same batch (`existsAfter`): the product the admin creates with its
price, or one created just before. The back office approves the other pending
`alta`s with the same `upc` together with it, linked to the same product
(up to 7 in the batch that creates the product — the rules read 2 documents
per request and a batch allows 20 — and the rest right after). Approving a
`baja` must leave the product inactive in the same batch. Never deleted.

### `accesos/{codigo}`
Tiny public lookup written together with `staff/{codigo}`: `{ version: <int> }`,
the account version currently valid for that employee code. The login screen
reads it (a single `get`, allowed without authentication; listing is not) to
build the synthetic email before signing in. The rules require the value to
equal `staff/{codigo}.cuentaVersion` after the same batch. Never deleted.

### `products/{productId}`
`productId` is an auto ID, **never** the UPC.

| field | type | rule |
|---|---|---|
| upc | string \| null | 12 digits (UPC-A), 13 digits not starting with 0 (EAN-13) or 8 digits starting with 2–9 (EAN-8); a 13-digit code starting with 0 is stored as its 12-digit UPC-A form, and a UPC-E (8 digits starting with 0 or 1) as its expanded 12 digits |
| plu | string \| null | 4–5 digits |
| nombre | string, 1–80 | main tag line (reversed bar) |
| marca | string \| null, ≤60 | tag line 1 |
| descriptor | string \| null, ≤80 | optional small line, not uppercased |
| presentacion | string, ≤30 | "142g", "240mL" |
| precioCentavos | integer, 0–9 999 999 | > 0 when unidadVenta is `pieza` |
| unidadVenta | `"pieza"` \| `"peso"` | |
| precioPorLbCentavos | integer \| null, 1–9 999 999 (key optional) | price per lb of a `peso` product; null or absent for `pieza`. Products saved before it lack the key |
| precioPorKgCentavos | integer \| null | older `peso` products only. A `peso` product has exactly one of the two prices (lb, or kg on the older ones); both null for `pieza` |
| claseFiscal | `"gravado"` \| `"tasaCero"` | tag indicator derives from this: `+Tx` / `c` |
| tiendas | array of storeId, ≤20 | |
| existencias | integer \| null | POS-owned; catalog leaves null and cannot change it |
| costoCentavos | integer \| null | POS-owned; same |
| proveedor | string \| null, ≤80 | |
| activo | boolean | products are deactivated, never deleted |
| ultimoPrecioImpresoCentavos | integer \| null | set by batch print |
| fechaUltimaImpresion | `"YYYY-MM-DD"` \| null | local date of the station |
| tokensBusqueda | array of string, ≤400 | see Search |
| creadoEn | timestamp | equal to actualizadoEn on create, immutable afterwards |
| actualizadoEn | timestamp | client `Timestamp.fromMillis(Date.now())` |
| actualizadoPor | string | must equal the writer's usuario (employee code or email) |

### `empacados/{productId}`
A product **packed in the store** (Catálogo → Empacados en tienda): what does
not fit in the product schema, for its bag label. The product itself is a
normal `products/{productId}` (sold by its code like any other), created in
the **same batch**: the rules only allow this document to be created together
with its product, so a product that was not born packed can never become one.
Written by an admin or staff with the Catálogo permission; read by all staff;
nobody deletes it.

| field | type | notes |
|---|---|---|
| picante | bool | printed as **SPICY** / NOT SPICY |
| procedencia | `{ frase: 'hecho' \| 'producto', pais }` | "Made in …" / "Product of …"; `pais` ≤ 40, a country from the suggested list stored with its Spanish name (`México`) and printed in English (`Mexico`) |
| pesoNetoGramos | integer | net weight in whole grams, 1–99 999 (never a float: 1.5 kg is `1500`); printed as "Net wt 454 g" / "Net wt 1.5 kg". Required; one saved before it existed shows "Sin peso" and cannot print until it is edited |
| creadoEn, creadoPor | server time, usuario | when it is created; never change |
| actualizadoEn, actualizadoPor | server time, usuario | the signed-in user |

Its product: `upc` a new UPC-A starting with 4 (GS1 in-store range), `marca`
null, `unidadVenta` `pieza`, `activo` true, `presentacion` the net weight
written short (`454g`, `1.5kg`), as on any product. Staff with the Catálogo
permission may create such a product with its price and tax class (only with
its `empacados/` document in the same batch) and later change its
`precioCentavos` (with its `priceHistory` entry) and `claseFiscal`; on any
other product they still cannot.

### `priceHistory/{entradaId}`
Immutable. `entradaId` = `${productId}_${fecha.toMillis()}`.

| field | type |
|---|---|
| productId | string |
| precioAnteriorCentavos | integer |
| precioNuevoCentavos | integer |
| fecha | timestamp |
| usuario | string (employee code or email) |

## Invariants the rules enforce

**Only admins set prices.** Creating a product, writing `priceHistory`, and
changing `precioCentavos`, `precioPorLbCentavos`, `precioPorKgCentavos`, `unidadVenta`, `claseFiscal`
or `activo` require the writer's `staff` record to have `rol = admin`. Staff with
`catalogo = true` may update an **active** product's `upc`, `plu`, `nombre`,
`marca`, `descriptor`, `presentacion`, `tiendas`, `proveedor`, `tokensBusqueda`,
and mark its tag printed (`ultimoPrecioImpresoCentavos` only to the current
price, `fechaUltimaImpresion`), signed as themselves; new products and removals
go through `solicitudes`. The exception is products packed in the store (see
`empacados/`): staff with `catalogo = true` create them (code starting with 4,
by piece, no brand, active, with their `empacados/` document in the same
batch) and may change their price, with its `priceHistory` entry, and their tax
class. Every active staff member can read products (the register and the price
check need them).

**Every price change carries its history entry, atomically.** A product update
that changes `precioCentavos` is accepted only if a `priceHistory` document with
ID `${productId}_${actualizadoEn.toMillis()}` exists after the write. The history
entry is accepted only if:

- `precioAnteriorCentavos` equals the price stored **before** the batch (`get()`),
- `precioNuevoCentavos` equals the price stored **after** it (`getAfter()`),
- `fecha` equals the product's new `actualizadoEn`, and `usuario` is the writer.

So the client must write both in one `writeBatch` (a transaction would also
work, but transactions need connectivity and batches queue offline). If another
station changed the price first, the batch is rejected server-side and the app
must reload the product and retry. History can never be written on its own,
edited, or deleted.

**Timestamps are client-side, whole milliseconds.** `Timestamp.fromMillis(Date.now())`
gives `toMillis()` an exact integer on both client and rules, and works while offline.

## Point of sale

All POS collections are written by the register (`js/pos-datos.js`) or the
back office and checked by the rules in `firestore.rules` (section "POS ·
caja registradora"). Money is integer cents; dates are Firestore timestamps.
Reading: an admin reads everything; a staff member reads only their own
shifts, sales, cash movements and approvals (`cajero` = their usuario).

### `config/pos`
One document, written by admins (Back office → Configuración). Missing fields
fall back to the defaults in `js/config-pos.js`.

| field | type | notes |
|---|---|---|
| impuestoNombre | string, 1–20 | `"HST"` |
| tasaImpuestoBP | integer 0–3000 | basis points: `1300` = 13 % |
| fondoSugeridoCentavos | integer ≥ 0 | proposed opening float |
| limiteVentaLibreCentavos | integer ≥ 0 | above it an open-price (department) sale needs approval; 0 = no limit |
| conteoCiego | boolean | the cashier counts without seeing the expected cash |
| papelRecibo | `58` \| `80` | receipt roll width in mm |
| reciboPie | string ≤300 | receipt footer |
| departamentos | array ≤24 of `{ id, nombre, nombreEn, claseFiscal, color }` | department keys; `id` slug, never changes (sales store it). `nombre` (Spanish, ≤30) is what sales store; `nombreEn` (≤30 or null) is only for display when the screen is in English: register keys, receipts, Z/X reports, customer display and back office reports look it up by `id` (falls back to `nombre`). The factory departments come with their English names |
| actualizadoEn / actualizadoPor | timestamp / usuario | |

### `cajas/{cajaId}`
A register. `cajaId` is `<storeId>-<numero>` when created from the back office.

| field | type | notes |
|---|---|---|
| nombre | string 1–40 | "Caja 1" |
| numero | integer 1–99 | in every receipt number |
| tienda | storeId | |
| activo | boolean | an inactive register cannot open shifts |
| turnoActual | turnoId \| null | the open shift; at most one per register |
| turnoCajero / turnoCajeroNombre | usuario / string \| null | who has it open |
| turnoDesde | timestamp \| null | equals the shift's `abiertoEn` |
| actualizadoEn / actualizadoPor | timestamp / usuario | last admin edit |

Admins edit `nombre`, `numero`, `tienda`, `activo`. The `turno*` fields only
change in the same batch that opens or closes a shift (the rules check the
shift with `getAfter`).

### `turnos/{turnoId}`
A cashier's shift on a register.

| field | type | notes |
|---|---|---|
| caja, cajaNombre, numeroCaja, tienda, tiendaNombre | | copied from the register |
| cajero, cajeroNombre | usuario, string | the person; must be the writer when opening |
| estado | `"abierto"` \| `"cerrado"` | |
| abiertoEn | timestamp | **server time** (`request.time`): hours do not depend on the PC clock |
| fondoInicialCentavos | integer ≥ 0 | opening float |
| cerradoEn | timestamp \| null | register clock at close (can be queued offline; never in the future) |
| cierreRegistradoEn | timestamp \| null | server time when the close reached the server |
| cerradoPor | usuario \| null | the cashier, or the admin who closed it |
| cierreForzado | boolean | true when an admin closed someone else's shift |
| efectivoContadoCentavos | integer \| null | cash counted at close |
| conteo | map denomination → count \| null | e.g. `{ "2000": 3, "25": 4 }`; only counted denominations. null when only the total was typed (or an admin closed it from the back office). The Z report prints it as a table of every bill and coin (`filasConteo` in `js/turnos.js`) |
| diferenciaCentavos | integer \| null | counted − expected (negative = short) |
| resumen | map \| null | the Z summary (`resumirTurno` in `js/turnos.js`): counts, totals, tax bases, payment methods, cash section, voids, cancellations, by hour, by department, by product; reports add these up |
| notaCierre | string \| null | |

Opening and closing are batches together with `cajas/{cajaId}`. Opening
requires the register to be active and free. Closing is allowed to the
cashier or an admin, changes only the closing fields and frees the register.

### `ventas/{ventaId}`
A ticket: a sale or a return (`tipo`), immutable. Fields (exact list in
`CAMPOS_VENTA`, `js/ticket.js`): `folio` (`AAMMDD-CC-NNNN`), `numero`, `dia`
(`AAAA-MM-DD`, local), `tipo`, `turno`, `caja`, `cajaNombre`, `numeroCaja`,
`tienda`, `tiendaNombre`, `cajero`, `cajeroNombre`, `fecha` (register clock),
`registradoEn` (server time), `lineas` (array of `{ productoId, upc, plu,
nombre, presentacion, departamento, claseFiscal, unidad, cantidad, pesoGramos,
precioUnitarioCentavos, precioOriginalCentavos, descuentoCentavos,
descuentoTicketCentavos, importeCentavos, netoCentavos }`), `articulos`,
`brutoCentavos`, `descuentoLineasCentavos`, `subtotalCentavos`,
`descuentoTicketCentavos`, `baseGravadaCentavos`, `baseTasaCeroCentavos`,
`tasaImpuestoBP`, `impuestoCentavos`, `totalCentavos`, `redondeoCentavos`,
`cambioCentavos`, `pagos` (array of `{ metodo, importeCentavos,
recibidoCentavos, cambioCentavos }`), `porMetodo` (`efectivo`, `debito`,
`credito`, `otro`), `lineasAnuladas`, `lineasAnuladasCentavos`,
`cambiosPrecio`, `autorizacion`, `autorizadoPor`, `ventaOriginal`.

The rules check: exact fields; the writer is the `cajero` and owns the
`turno` of that register and store; `registradoEn` is the server time and
`fecha` is not in the future nor before the shift opened; integer cents;
`subtotal = bruto − descuentos de línea`, `total = subtotal − descuento al
ticket + impuesto`, `base gravada + tasa cero = subtotal − descuento al
ticket`, payments by method add up to `total + redondeo`, `|redondeo| ≤ 2`;
a sale is ≥ 0 and a return < 0; discounts, price changes and returns carry an
approval (`autorizaciones`) for that shift and cashier, unless the cashier is
an admin: an admin's approval for anything, a colleague's (cross-team
verification) only for a sale with discounts or a return, and never when
`cambiosPrecio` > 0. The rules cannot loop over lines: the register validates every line
(`validarVenta`) before saving. A ticket synced after its shift was closed is
still accepted (offline registers).

### `movimientosCaja/{movimientoId}`
Immutable cash movements of a shift: `tipo` = `retiro` (drop to the safe),
`entrada` (cash in), `pago` (payout from the drawer), `apertura` (no sale,
amount 0) or `cancelacion` (a cancelled ticket and its amount). Fields:
`turno`, `caja`, `tienda`, `cajero`, `cajeroNombre`, `tipo`,
`importeCentavos`, `motivo`, `fecha`, `registradoEn` (server time). A
`motivo` typed by the cashier is stored as typed; for `cancelacion` the
register writes it in Spanish («3 artículo(s)», «Ticket en espera cancelado al
cerrar el turno») and the back office shows it in the reader's language.

### `autorizaciones/{autorizacionId}`
Written from the register by the person who approves, with their own PIN, in
a separate session: `tipo`, `turno`, `caja`, `cajero`, `admin`, `fecha`
(server time), `detalle`. `admin` is the code of whoever approved, admin or
not (the field keeps its name). Only for an open shift of that cashier on
that register. Immutable.

| `tipo` | written by | covers |
|---|---|---|
| `modificacion` | an admin | a sale: discounts, price changes and large open-price amounts |
| `devolucion` | an admin | a return, with whatever it carries |
| `descuento-cruzado` | any other active staff member, never the shift's cashier | a sale with discounts and no price change |
| `devolucion-cruzada` | any other active staff member, never the shift's cashier | a return with no price change |

The last two are the cross-team verification: nobody approves their own. The
register asks for a colleague's PIN again for each discount (an admin's
approval covers the whole ticket), and asks for an admin when a ticket a
colleague approved gets a price change or an open-price amount over the
limit; the admin's approval then replaces the colleague's on that ticket.

### `eventos/{eventoId}`
Live register activity for **Movimientos en vivo** and the audit history of
each transaction. One document per action, written by the cashier's session
(fire and forget: a failed write never blocks a sale) and immutable. Admins
read; nobody updates or deletes. Fields, exactly:

| field | type | notes |
|---|---|---|
| tipo | string | `venta_iniciada`, `articulo`, `cantidad`, `precio`, `descuento`, `articulo_anulado`, `autorizacion`, `espera`, `recuperada`, `venta_cancelada`, `pago`, `venta_completada`, `devolucion_iniciada`, `devolucion_completada`, `efectivo`, `turno_abierto`, `turno_cerrado` |
| turno, caja, cajaNombre, numeroCaja, tienda | | the shift and register |
| cajero, cajeroNombre | string | must be the signed-in user |
| ticket | string \| null | local id of the ticket in progress (links every movement of one sale) |
| folio | string \| null | receipt number, on `pago` and `venta_completada` / `devolucion_completada` |
| texto | string ≤ 200 | what the feed shows: "Venta 261104-01-0001 completada — $17.51 (4 artículos, efectivo), cambio $0.49". Always stored in Spanish, from one of the templates in `PLANTILLAS_EVENTO` (`js/eventos.js`), whatever language the register is in; readers see it in their language (`textoEvento()`) |
| importeCentavos | integer \| null | |
| fecha | timestamp | register clock, strictly increasing per register (order within a ticket); not in the future |
| registradoEn | timestamp | server time (`== request.time`); the feed orders by it |

The history of a sale is found by its `folio` (→ `ticket` → every movement of
that ticket); the history of a cancelled ticket (`movimientosCaja` tipo
`cancelacion`) by the `venta_cancelada` movement of the same shift and amount.

### `pantallas/{huella}`
The customer display of one register on a **tablet** (the second-screen
version on the register computer needs nothing in Firestore). The id is
`HMAC-SHA-256(register key, "pantalla:" + cajaId)` in hex (`js/nip.js`,
`huellaPantalla`): only a configured register or an admin can work it out.
Anyone can `get` it by its id (the paired tablet reads without signing in);
nobody can list the collection. An admin **creates** it when pairing a tablet
and **deletes** it to disconnect; while it exists, the cashier updates it.
Fields, exactly:

| field | type | notes |
|---|---|---|
| caja | string | the register id |
| cajero | string | who wrote it last: must be the signed-in user |
| estado | map | what the customer sees, built by `js/pantalla-cliente.js` (`estadoCliente`): `v` (1), `fase` (`cerrada`, `libre`, `venta`, `cobro`, `cobrado`), store, register, first name of the cashier, lines with formatted prices, totals, payment and change. Display text only: no ids of people, no codes |
| actualizadoEn | timestamp | server time (`== request.time`) |

## Inventory

### `recepciones/{recepcionId}`
A delivery that came in (**Inventario → Recibir mercancía**, also in the
Catálogo app). Created by an admin or staff with the Catálogo permission;
read by both; only an admin can void it (once); nobody deletes it. It does
not change the `existencias` field of `products`: once the server confirms it,
each catalog line with a store adds to that store's warehouse in
`existencias/` (and voiding it subtracts it again; see below). Fields, exactly:

| field | type | notes |
|---|---|---|
| tienda | string \| null | store id |
| proveedor | string \| null, ≤ 80 | supplier |
| referencia | string \| null, ≤ 60 | invoice or delivery note |
| nota | string \| null, ≤ 200 | |
| lineas | list, 1–300 | `{ producto, nombre, upc, plu, cantidad, pesoGramos }`: `producto` is the product id or null for something not in the catalog yet (received with its barcode and a typed name); pieces in `cantidad` (integer 1–99 999, `pesoGramos` null) or weight in `pesoGramos` (integer grams, `cantidad` null). The app validates and merges the lines (`js/inventario.js`); the rules cannot loop over lists |
| productos | integer | `== lineas.size()` |
| piezas, gramos | integer ≥ 0 | totals of the lines |
| recibidoPor, recibidoPorNombre | string | must be the signed-in user |
| fecha | timestamp | server time (`== request.time`) |
| anulada, anuladaPor, anuladaEn | bool, string \| null, timestamp \| null | `false, null, null` on create; an admin sets `true`, themself and server time |

### `existencias/{tienda}__{producto}`
How many of a product there are **in the store** and **in the warehouse
(bodega)** of one store: the last count of each place (**Inventario → Ajuste
rápido**, also in the Catálogo app) and what moved since. One document per
store and product; the warehouse belongs to the store. Nobody deletes it. It
does **not** change `products` (the product schema is unchanged).

- **Now in the store** = `enTienda.total − vendidoTienda`; **now in the
  warehouse** = `enBodega.total + recibidoBodega`. A place that was never
  counted has no number (the table shows what moved: "Sold: 12 pieces").
- **Counts** (admin or staff with the Catálogo permission) are written with
  `setDoc(…, { merge: true })`: counting the store and counting the warehouse
  do not overwrite each other, and counting a place resets its counter to 0.
- **Sales**: when the server confirms a ticket, the register adds what it sold
  (pieces, or grams for weighed products: pounds are converted to grams, and
  a scale label with the price per lb or kg) to `vendidoTienda`, and a return subtracts it
  (`increment`). It only does so for products that already have a document in
  that store and if the ticket is later than the store's last count (anything
  earlier is already in the count). Department (open-price) sales do not move
  stock.
- **Deliveries**: when the server confirms one with a store, each catalog line
  adds to `recibidoBodega` (and creates the document if the product had none);
  an admin voiding it subtracts it again, unless the warehouse was counted
  after the delivery.
- Each movement is sent only when the server will accept it: a rejected write
  makes the SDK resend the writes queued behind it, and a resent `increment`
  would count twice. A sale made offline that syncs after a recount of that
  product is subtracted again; the next count corrects it.
- Read by all active staff (the register needs to know which products have
  stock in its store and when they were counted).

| field | type | notes |
|---|---|---|
| tienda | string | store id; the document id is `{tienda}__{producto}` |
| producto | string | product id (the product must exist) |
| nombre, upc, plu | string ≤120, string \| null ≤20, string \| null ≤10 | copied from the product when counted, for the table and the CSV |
| porPeso | bool | sold by weight: quantities are grams instead of pieces |
| enTienda, enBodega | map, optional | `{ cajas, porCaja, sueltas, total, contadoEn, contadoPor, contadoPorNombre }`: boxes (integer ≤ 99 999 or null), pieces or grams per box (null when no boxes), loose pieces or grams, `total == cajas × porCaja + sueltas`; `contadoEn` server time, `contadoPor`/`contadoPorNombre` the signed-in user. A count only writes the place that was counted; the rules accept each place unchanged, absent or as a new count by the writer at `request.time` |
| caducidad | `"YYYY-MM-DD"` \| null, optional | expiry date; written only when someone changed it |
| origen | string \| null ≤ 60, optional | country of origin; written only when someone changed it. A country from the suggested list is stored with its Spanish name (`México`, `Estados Unidos`) whatever the screen language and shown in the reader's language; anything else as typed |
| vendidoTienda | integer, optional | sold from the store since its last count (sales minus returns; pieces or grams). Written by the cashier with `increment`; only that field and `ultimoMovimiento` change, and the rules check the ticket is the cashier's, in that store, of that type (`venta` adds, `devolucion` subtracts) and that its line `linea` is this product. A count of the store sets it to 0 |
| recibidoBodega | integer, optional | received in the warehouse since its last count (deliveries minus the voided ones). Written by whoever registered the delivery, or by the admin who voided it, with `increment`: the quantity must be exactly that of the delivery line, for this store and product, and the delivery must be later than the warehouse's last count. A count of the warehouse sets it to 0 |
| ultimoMovimiento | map, optional | the last sale, return, delivery or void applied: `{ tipo: 'venta' \| 'devolucion' \| 'entrega' \| 'anulacion', ref (ticket or delivery id), linea, cantidad, por, registradoEn }` with server time. A count leaves it unchanged |
| actualizadoEn, actualizadoPor, actualizadoPorNombre | timestamp, string, string ≤ 80 | server time and the signed-in user (of the last count or delivery) |

### What stays on the register computer (localStorage)
Which register the computer is, the ticket in progress and held tickets (they
survive a reload or a power cut), the day's receipt counter of that register,
and a PBKDF2-SHA-256 hash of the cashier's PIN to unlock without internet
(never the PIN; deleted when the shift closes).

## Search

Firestore has no substring search. On every write the client computes
`tokensBusqueda` = every prefix of length ≥ 3 of every word of `nombre` and
`marca`, after lowercasing and stripping accents (`ñ` → `n`). Queries run
`where('tokensBusqueda', 'array-contains', term)` with the longest normalized
term of what was typed, ordered by `nombre`, and filter the remaining terms on
the client. UPC lookup is a separate exact match on `upc`.

## Indexes

`firestore.indexes.json` declares the composite indexes the screens need:
`tokensBusqueda` + `nombre`, `tokensBusqueda` + `activo` + `nombre`, `activo` +
`nombre`, `tiendas` + `activo` + `nombre`, and `priceHistory` by `productId` +
`fecha` desc. Deploy with `npm run reglas:desplegar`.

The POS queries need no composite index: they use equality filters only
(`ventas` by `dia`, by `folio`, or by `turno` + `cajero`; `turnos` by
`estado`, or `cajero` + `estado`; `movimientosCaja` by `turno` + `cajero`;
`eventos` by `ticket`, by `folio`, or by `turno` + `tipo`), which Firestore
serves by merging single-field indexes, or a range on a single field
(`turnos` by `abiertoEn`; `ventas` by `dia`; `movimientosCaja` by
`registradoEn`; `eventos` by `registradoEn`, ordered by it; `recepciones` by
`fecha`, ordered by it).
