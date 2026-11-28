# ROYALTY — Handoff Técnico Completo v12
## Fecha: 12 de octubre de 2026

Sos el nuevo Claude (o Claude Code) que continúa el desarrollo de ROYALTY, el sistema de gestión de Royalty Burgers (Rosario, Argentina). Este documento es la fuente de verdad del proyecto y **reemplaza a ROYALTY_Handoff_v11.md** (renombrado). No tenés acceso al chat anterior — toda la información que necesitás está acá.

---

## 0. RESUMEN SESIÓN 11–12 OCT 2026 (LEER PRIMERO)

**Qué se hizo:** el Analista del Laboratorio pasó a ser **"Tu socio"**, un asesor con quien Lucas debate decisiones con todo el contexto del negocio. Detalle técnico completo en la sección 0.2. Commits `9c0d35f`, `1ead8b4`, `ea5fe77` (todos deployados y verificados en `www.royaltyburgers.club`).

**Estado al cierre de la sesión:**
- ✅ Migración **041** APLICADA (11-oct, vía Supabase CLI — ver sección 18 "Aplicar migraciones") y verificada.
- ✅ Backfill de `tipo_entrega` / `medio_pago` / `cupon` / `descuento` / `origen_venta`: **1723/1723 pedidos**, 0 errores.
- ✅ Probado con dos charlas reales (mismo código del route, datos de producción, Opus 5.5): una sobre mover la campaña de Meta (usó `antes_y_despues`, ~88 s, ~USD 0,33) y otra sobre margen por hamburguesa y suba de la carne (usó `simular_escenario` dos veces, ~69 s, ~USD 0,49). No inventó números y no escribió en la memoria cuando no había decisión.
- ⚠️ **No probado aún con la sesión real de Lucas en el navegador** (la UI nueva compila y se deployó, pero nadie la clickeó). Primer paso sugerido de la próxima sesión si hay acceso al Chrome de Lucas.

**Pendientes de Lucas (datos, no código) — el socio está instruido para preguntarlos:**
1. Revisar/corregir la **ficha del negocio** (Laboratorio → Analista → "Lo que tu socio sabe de Royalty"). Se sembró con lo que contó en la sesión.
2. **Gastos no cargados:** en `gastos_operativos` solo hay publicidad + sueldos (+1 "otros"). Sin alquiler, servicios ni impuestos → si existen, el beneficio neto del sistema está sobreestimado.
3. **Lata de coca:** precio de carta $3.000 en `productos_precios`, pero en Pedix se cobra $3.500.
4. **Semana del 28-ago:** publicidad importada parcial de Meta ($17.978, USD 11,25) + carga manual ($346.191) el 30-ago. Reimportar el CSV de esa semana (procedimiento 15.5). La del 21-ago no tiene detalle en `meta_ads_detalle`.
5. **¿Había anuncios en mayo?** El sistema marca $0 de publicidad en mayo, que fueron las semanas con más clientes nuevos. Si había y no se cargaron, cargarlo como evento.
6. Cuando decida el experimento de campaña / Royal Family, contárselo al socio en una charla (lo anota con `recordar` y después lo mide con `antes_y_despues`). Sugerencia del socio: cupón propio de la Royal Family en Pedix (nunca se usó un cupón → señal limpia).

**Gotchas nuevos de esta sesión (no reincidir):**
- **`configuracion` es legible por empleados** (policy `empleado_read`, migración 002). Nada estratégico, de presupuesto ni de memoria del asesor va ahí → `analista_conocimiento` (admin-only).
- **"Viaje" de cadete = unidad de distancia, NO un pedido** (simple = 1, doble = 2…). Hay ~1,4 viajes por pedido con envío y está bien.
- **Supabase: nunca `supabase db push`** — la tabla de historial de migraciones remota está vacía (todo se aplicó por SQL editor), así que intentaría re-ejecutar 001–041. Usar `supabase db query -f` dentro de `BEGIN/COMMIT` (sección 18).
- **El Analista usa dos ventanas distintas:** la serie financiera (`historia.semanas`) solo con semanas CERRADAS; los bloques de clientes/operación (`recompra`, `horario`, `delivery`, `entregaPago`) llegan hasta el último finde importado. No mezclarlas.

---

## 0.Y CAMBIOS 27-NOV-2026 — TIENDA PROPIA (reemplazo de Pedix) + AL DÍA

**Estado:** en producción (main). Migraciones 043–047 aplicadas. Pedix sigue activo en paralelo hasta que se comparta el link nuevo (`/pedir`).

- **Rutas públicas** (sin sesión, whitelist en `src/middleware.ts` → `RUTAS_PUBLICAS`): `/pedir` (tienda), `/seguimiento/[codigo]` (código de 10 caracteres), `/cadete/[token]` (equipo.acceso_token ≥16), `/api/mp/webhook`.
- **Panel** `/tienda/*` (admin): pedidos (kanban con polling 4 s, sonido, imprimir 80 mm, editar, etiquetas, Excel, auto-impresión), caja (turnos, movimientos, arqueo; inmutables al cerrar), métricas (embudo `tienda_eventos`, fuentes, dispositivos, heatmap, productos, clientes, tiempos), carta (productos, presentaciones, opciones compartidas, categorías, promociones, inventario, edición masiva + Excel), cadetes en vivo (links, mapa, rendición), zonas, cupones, ajustes.
- **Núcleo:** `src/lib/tienda/` — `calculo.ts` (precios, promos, zonas, horarios AR, totales; puro, lo usa cliente y servidor), `pedidos-core.ts` (crear pedido recalculando todo en el servidor, stock atómico vía `tienda_descontar_stock`, transiciones de estado, **volcado**), `datos.ts`, `caja.ts`.
- **Volcado al sistema:** al pasar a `entregado`, `volcarAlSistema` arma un `PedidoParsed` (id `RB-<numero>`) y llama a `importarPedidosCore` → pedidos/pedidos_lineas/costos/insumos/clientes igual que el Excel de Pedix. Extras con precio = líneas separadas (como Pedix). Personalización × cantidad; complemento una vez por línea. Descuentos (cupón + promos) prorrateados. Deshacer entregado o cancelar → se BORRA la importación (`hash tienda-…`, ocultas en el historial de Importar).
- **Viaje de cadete = unidades de la zona** (`tienda_zonas.viajes`, congelado en el pedido). `/cadetes` → "Traer viajes de la tienda" precarga la grilla semanal.
- **Caja:** delivery en efectivo entra por la rendición del cadete, no al entregar.
- **Mapas:** Leaflet + teselas OSM; geocoding Nominatim (búsqueda estructurada calle+altura; sin altura exacta no se pone el pin solo). Uso moderado; si crece el volumen, pasar a un proveedor con clave.
- **Pendiente / no incluido:** factura ARCA, impresión térmica directa (ESC/POS; hoy es por diálogo del navegador), MercadoPago requiere `MP_ACCESS_TOKEN` en Vercel + activar en Ajustes, alias de transferencia sin cargar, editar un pedido no ajusta stock.
- **Viajes y rutas (28-nov):** `src/lib/tienda/rutas.ts` (OSRM público: ruta por calles, orden óptimo `trip`, fallback línea recta/vecino más cercano), `viajes.ts` (`armarViaje`, `reordenarPendientes`, `paradasDelCadete`; migración 048 `ruta_lote`, `orden_ruta`). Al salir un pedido de `en_camino` se reordena lo pendiente. Mapa con moto animada (rumbo), rutas y paradas numeradas en panel, app del cadete y seguimiento del cliente (ETA por ruta real + 150 s por entrega previa; otras paradas solo como coordenadas redondeadas). Impresión ESC/POS directa en `src/lib/impresion/` (USB / serie / Bluetooth; fallback al navegador). `/tienda/simulador` mueve un cadete por su ruta para probar (escribe posiciones reales).
- **Envío por distancia de ruta (28-nov, migración 049):** `src/lib/tienda/envio.ts` → `cotizarEnvio` mide la ruta más rápida local→cliente (Google Routes TWO_WHEELER si hay `GOOGLE_MAPS_API_KEY`; si no OSRM con alternativas, se elige la más rápida; fallback recta×1,35; cache por coordenada). `tienda_zonas` = tramos (radio_km = "hasta X km", 999 = sin límite). Tarifas: 3,5/5/6,5/8/+8 km → $2.500/4.500/6.500/8.500/10.000 y 1–5 viajes. `tienda_config.envio_modo` (ruta|radio), `envio_max_km`; `tienda_pedidos.envio_fuente`, `envio_minutos`. Panel Envíos: editor de tramos + valor del viaje (configuracion.cadete_valor_viaje) + probador + mapa de tarifas por ruta (OSRM table). Carta: "Traer novedades de Pedix" lee el JSON público de pedix.app/royalty-burgers.
- **Al día** (`/al-dia`): tablero de semanas pendientes, gastos fijos en lote, Meta Ads CSV con desglose diario repartido por semana, cierre en lote.

## 0.Z CAMBIOS 22-NOV-2026 — REDISEÑO PREMIUM + CADETES SEMANAL + ROYAL DE PREMIO (rama `rediseno-premium`)

**Cadetes (regla confirmada por Lucas el 22-nov):**
- Carga **semanal** en grilla Vie/Sáb/Dom (`/cadetes`): una sola pantalla y un solo guardado. El modelo NO cambia: sigue siendo 1 fila de `cadetes_jornadas` por cadete × noche, con la base mínima por noche (fórmula 7.2 intacta). `guardarSemanaCadetes()` hace diff (insert/update/delete). Las correcciones usan los valores ya congelados de la jornada.
- **Premio Royal, POR NOCHE:** `royals_ganadas = floor(viajes / viajes_por_royal_usado)` (10–19 = 1, 20–29 = 2…). Umbral en `configuracion.cadete_viajes_por_royal` (default 10), congelado en `cadetes_jornadas.viajes_por_royal_usado`. Jornadas previas al premio tienen el umbral NULL y 0 Royals (no se recalcula hacia atrás).
- Las Royals de cada noche se registran como **un consumo interno con `origen = 'cadetes'`** (producto = `producto_consumo_cadete`, costo e ingredientes congelados vía `src/lib/consumo/registrar-core.ts`). El stock las descuenta solo. No se pueden borrar desde Consumo interno (se corrigen desde Cadetes).
- **P&L:** el consumo `origen='cadetes'` NO suma a "Consumo interno": se reclasifica dentro de `resultadoDelivery` como renglón propio "Royals cadetes" (`costoRoyalsCadetes`). Beneficio neto idéntico; cambia el renglón. Aplicado en `calcularKpis`, `analisis-negocio.ts` y `construirDelivery` (descomposición: resultado = margenEnvios − complemento − empresa − royals).
- Semana cerrada (snapshot en `periodos`) → la carga de cadetes se bloquea; se reabre desde el dashboard.
- **Migración 042** (`042_cadetes_royals.sql`): ⚠️ aplicar ANTES de deployar el código de esta rama (el código lee `consumo_interno.origen`).

**Rediseño premium:** paleta tinta/marfil/oro (tokens en `globals.css`, mismos nombres de siempre; `brand` = oro profundo), Instrument Serif para títulos + Inter (next/font), radios más amplios, animaciones (`animate-fade-up`, `stagger`, skeletons). Sidebar agrupado (`components/layout/nav.ts` es la fuente única), menú móvil, buscador ⌘K (`CommandPalette.tsx`), header con la semana operativa real (antes leía `periodos_operativos`, tabla Fase 0 → siempre "Sin período activo"). UI kit nuevo: `Card`, `PageHeader`, `StatCard`, `Skeleton`, `Modal`, `Kbd`; `Button` acepta `variant="gold"` y `loading`; `Badge` acepta `color="gold"`. Las keyframes terminan en `transform: none` a propósito (un transform residual rompe los paneles `fixed`).

## 0.0 CAMBIO 15-OCT-2026: MES / TRIMESTRE / AÑO VUELVEN A SER POR FECHA (CALENDARIO)

Decisión de Lucas, **revierte** el "Mes = span de sus semanas operativas" de la sección 0.A. Motivo: con el criterio operativo, agosto perdía el sábado 1 y el domingo 2 (semana del viernes 31-jul, la mejor del año) y pasaba de +$288.882 a +$77.583. Lucas quiere que cada día facture en el mes de su fecha.
- `src/lib/dashboard/rangos.ts`: `rangoOperativo()` reemplazado por `rangoCalendario()` (1 al último día del mes/trimestre/año). La **semana** sigue siendo operativa Vie→Jue y los cierres no cambian.
- Ventas, gastos, cadetes y consumo interno ya filtraban por `fecha`, así que el mes es el P&L de esos días. Un gasto cae en el mes de SU fecha (ej. la publicidad de la semana del 31-jul está fechada el viernes → julio).
- Header del dashboard: el contador "N fines de semana operativos" pasó a "N días de venta (vie-sáb-dom)" (`contarDiasVenta`), porque un finde puede quedar partido.
- Consecuencia: el mes ya **no** es la suma exacta de sus semanas cerradas, ni coincide con el total del "Informe para IA" (que sigue desglosando por semanas cuyo viernes cae en el mes). Es esperado.

---

## 0.A CAMBIOS SESIÓN 6–7 OCT 2026

**Fix mayor de confiabilidad de ventas: captura de "extras con precio" de Pedix.**

Lucas notó que el número de ventas del dashboard no le cuadraba. Causa raíz (probada contra 1723 pedidos reales): **Pedix guarda los modificadores CON precio** (Nuggets x6/x10, Lata de Coca-Cola, Salsa Royalty, Carne con cheddar extra, Bacon extra, Papas fritas) **dentro de la columna "Detalles" de cada línea** de la hoja "Detalle de productos", NO como filas propias. El parser solo leía `Producto` + `Total` e **ignoraba "Detalles"**, así que esos extras se perdían de las ventas. Impacto: ~2,2% histórico (hasta 6% en algunas semanas; $71.500 solo en la semana Vie 2–4 oct). La venta neta real de un pedido = `Total − Cargos Envío`, y reconcilia 100% sumando líneas principales + extras.

Qué se cambió (deployado a `main`, commit `869dd20`):
- **`src/lib/utils/pedix-parser.ts`**: `parseAddons()` extrae los extras con precio de "Detalles"/"Observaciones" y los emite como líneas adicionales (`cantidad = Nx`, `precioUnitario = total/cantidad`; el `$X` de Pedix es el total de la línea, verificado). Los de precio $0 (Ketchup/Mayonesa gratis) se ignoran.
- **`findColumn()` ahora matchea EXACTO antes que por substring** — arregla un bug latente donde el candidato `'total'` tomaba la columna "Subtotal" (`"subtotal".includes("total")`). Afectaba el "Venta estimada" del preview, no las ventas guardadas.
- **Auto-auditoría por pedido en el parser**: si `Σ líneas ≠ Total − Envío`, agrega una advertencia a `errores` (se ve en el preview) en vez de dejar pasar venta mal contada. Con los datos reales da 0 advertencias; saltaría si Pedix introduce algo nuevo no modelado (ej. recargo por medio de pago).
- **`src/lib/import/importar-core.ts` (NUEVO)**: núcleo de importación extraído, **compartido** por el server action (`importar/actions.ts`) y por el backfill de histórico — una sola fuente de verdad para la inserción/congelación de costos. Además reporta `venta_no_mapeada` (venta de líneas sin mapear) en vez de descartarla en silencio. `importar/actions.ts` quedó slim: auth + rol + hash → delega en `importarPedidosCore`.
- **`PreviewStep.tsx`**: "Venta estimada" ahora suma totales de línea (= ventas reales del dashboard), no `p.total` (que incluía envío).

**Productos/mapeo creados** (vía backfill): 3 productos nuevos categoría `acompanamiento` con receta — **Carne con cheddar extra** (Carne x1 + Cheddar x2, ~$1.505), **Bacon extra** (Panceta x1, ~$500), **Salsa Royalty** (Mayonesa x1 + Ketchup x1, ~$150) — y 6 alias en `mapeo_pedix`: "Lata de Coca-Cola"→Lata de coca 350ml, "Nuggets x6"→Nuggets x6, "Nuggets x10"→Nuggets x10, y los 3 nuevos.

**Backfill del histórico (hecho, verificado):** Lucas eligió re-import COMPLETO (no "solo agregar extras"). Se re-importaron los 17 archivos activos (de `Lista de pedidos (N).xlsx` en ~/Downloads) con el parser corregido y se **reabrieron+recerraron las 17 semanas**. Resultado: Σ ventas cerradas **$26,46M → $26,93M**; beneficio neto total **−$135.472 → +$102.077** (Jul 17-19 y Jul 24-26 pasaron de pérdida a ganancia). Las 17 semanas reconcilian al peso con el Excel (snapshot.ventas == Σ(Total−Envío)). Hay backup JSON del estado previo (ver scratchpad de la sesión).
- Nota: el re-import completo recomputa los costos históricos con la tabla `ingredientes_costos` ACTUAL resuelta por fecha (no con la que había al importar originalmente), lo que movió ~1-2% el costo de 7 semanas viejas. Se verificó que resuelve a costos SANOS (Carne $12.500/kg). La alternativa "solo agregar extras" (preservar costos congelados, solo insertar las líneas de extra) se ofreció y Lucas prefirió el re-import completo.

**⚠️ DEUDA/HALLAZGO ABIERTO — filas basura en `ingredientes_costos`:** la tabla tiene costos claramente erróneos: Carne con ~13 filas de vigencia 2026-06-01 ($50.000, $1.137, $23.000, varios $12.500…), Caja Royalty ($300 vs $300.000), Queso Danbo ($400 vs $3.200). Hoy la resolución (`fecha_vigencia DESC, created_at DESC`) elige valores sanos por el desempate de timestamp, pero es frágil — una fila basura mal ubicada podría corromper márgenes. Limpiarlas choca con el principio append-only → decisión pendiente con Lucas. No tocar sin consultar.

**Relevamiento amplio + correcciones (misma sesión):** se auditó toda la app y se aplicaron fixes de 3 tipos (deployados a `main`, salvo la migración que requiere acción manual):

🔴 **Seguridad — fuga de pesos a empleados por RLS.** El principio 2.10 se cumplía en la UI/server-actions pero NO en la capa RLS: varias tablas con pesos tenían SELECT para empleado/`USING(true)`, y la RPC `obtener_salud_clientes` era `SECURITY DEFINER` + GRANT a todos los autenticados. Un empleado (hay 1 real) podía leerlos directo por la API REST. Fixes:
  - **`supabase/migrations/039_rls_fuga_pesos_empleado.sql` — ✅ APLICADA (7-oct).** Pone admin-only el SELECT de `pedidos`, `pedidos_lineas`, `periodos_productos`, `periodos_gastos`, `cadetes_jornadas`, `clientes`, y revoca la RPC de salud a empleados (la deja para `service_role`).
  - Código (ya deployado): `exigirAdmin()`/chequeo de rol en `registrarConsumo`/`obtenerConsumosPeriodo`/`eliminarConsumo` (consumo-interno), `obtenerSaludClientes` (dashboard — ahora llama la RPC con admin client), `cerrarPeriodo` (evolucion), `generarInformeMensual` (informe). Middleware: se agregaron `/consumo-interno`, `/auditoria`, `/evolucion` a `adminRoutes`.

🟠 **Correctness:** parser de Meta Ads con match EXACTO primero (evita enganchar columnas derivadas tipo "Coste por resultados") + **guard de moneda** (si la columna de gasto no es USD, ej. "(ARS)", tira error en vez de multiplicar por el tipo de cambio y cargar ~1000× de más). Categoría "Cadetería" sacada del selector de gastos y excluida de `calcularKpis` (evita doble conteo con `resultadoDelivery`). Guard `factor_conversion > 0` en `importar-core` y consumo (evita costo Infinity). Fechas server-side de `gastos/actions.ts` (`obtenerPeriodoActual`/`buildPeriodoInfo`) e `generarInformeMensual` ahora usan hora Argentina (`Intl`), no UTC.

⚡ **Eficiencia:** `construirContextoSemana` corre sus 6 lecturas en paralelo (antes en serie) y acepta `saludPrecomputada`; el Informe mensual calcula la salud UNA vez y la reusa en todas las semanas (antes repetía la RPC más cara por semana).

**Decisiones de DISEÑO — RESUELTAS e implementadas (commit `ac2be45`):**
- **Semana operativa de 7 días (Vie→Jue).** `rangos.ts`: `buildRangoSemana` ahora `hasta = viernes+6` (jueves), no domingo. Las ventas solo ocurren Vie-Dom (no cambian), pero la AGREGACIÓN de costos captura los gastos de Lun-Jue que pertenecen a esa semana (periodo_de) y antes se perdían. El label sigue "Vie X — Dom Y" y "Cerrar semana" sigue apareciendo el lunes (basado en el domingo de venta = `desde+2`, calculado en `page.tsx:semanaTerminada`). `obtenerGastosPeriodo` y `obtenerConsumosPeriodo` extienden su ventana a 7 días.
- **Mes/Trimestre/Año = span de sus semanas operativas** (viernes dentro del período calendario), vía `rangoOperativo()`. El mes es ahora la suma EXACTA de sus semanas y coincide con el "Informe para IA" (verificado al peso en los 6 meses con datos). Esto resuelve de una el "mes calendario vs semanas" y el "gastos Lun-Jue invisibles".
- **"Repetidor" se define contra el PRIMER pedido histórico del cliente** (no contra el inicio del rango) — `calcularKpis` arma `primerPedidoCliente`. Deja de subestimar la fidelidad en rangos largos (Año 2026: 0% → 24,2%). La vista semanal no cambia.
- **Cantidad de findes en el header** (`page.tsx`, client-side): en Mes/Trim/Año muestra "N fines de semana operativos" y avisa si el período anterior tuvo otra cantidad (comparar totales no es directo cuando es 4 vs 5).
- **Merma:** la ventana de compras depende de la fuente del conteo de inicio (si es el conteo del viernes, no re-suma las compras Lun-Jue ya contadas) y el conteo de fin se busca por el domingo (`desde+2`), no por `rango.hasta` (que ahora es jueves). Módulo dormido — corregido para cuando se carguen conteos.

**Consecuencia en snapshots (aplicado por script, verificado):** las 17 semanas cerradas se recerraron con la definición operativa → su `hasta` pasó de domingo a jueves (así el dashboard las sigue reconociendo como cerradas, que matchea por desde+hasta). Solo Jun 26-28 cambió de valor. **Σ beneficio neto de las 17 semanas: +$68.711.**

**⚠️ Dato limpiado: duplicado de sueldo.** Se detectó y BORRÓ un gasto de sueldo duplicado ($353.750, fechado Lun 29/6, nota idéntica al del Dom 28/6, cargado 7 min después). Venía inflando el costo de junio en $353.750 (el mes calendario viejo lo sumaba). Fue el ÚNICO duplicado en todo el histórico (se escaneó). El gasto de $33.366 del mismo lunes es real y se dejó → Jun 26-28 cerró en -$76.640.

**Menores que quedan abiertos (bajo impacto, sin tocar):** la función SQL `obtener_salud_clientes` usa `CURRENT_DATE` (UTC) en vez de hora ARG; el bloque "financiero" del contexto para IA no marca `sin_datos_todavia`; `importarMetaAds` no es atómico; promedio de ROAS de la tabla incluye semanas sin pauta como 0.

---

## 0.1 LABORATORIO → "TU ANALISTA" (NUEVO, sesión 7-oct) + CAMBIO DE DEPLOY

**Feature nueva: el Laboratorio ahora tiene un analista de negocio con chat.** El tab "Decisiones" (el loop viejo de recomendaciones→decisión→resultado) se preservó intacto; se agregó el tab "Analista".
- **Motor determinístico** `src/lib/analisis/` (`analisis-negocio.ts` + `tipos.ts`): `construirAnalisisCompleto(admin, scope, generadoEn)` arma TODO el análisis de un período (financiero, ranking de productos, por día Vie/Sáb/Dom, promos vs no-promo, afinidad repetidores vs nuevos, inversión con Meta Ads por conjunto, clientes, equipo, merma, tendencia). Soporta scope `semana` / `mes` / `comparacion`. La IA NUNCA inventa números: todo sale de acá. Es auto-contenido (recibe el client) → testeable aislado.
- **Migración 040** (APLICADA): `laboratorio_conversaciones` (congela el `contexto` jsonb por conversación) + `laboratorio_mensajes`. Admin-only (`get_my_rol()='admin'`).
- **Server/stream**: `laboratorio/analista-actions.ts` (iniciar/listar/obtener/archivar/eliminar conversación + `guardarComoDecision` que conecta con `decisiones_laboratorio`). Chat por **route handler** `laboratorio/chat/route.ts` (streaming de texto + loop de tool-use). Primer turno = INFORME con **Opus** (`claude-opus-4-8`, closed-book); chat = **Sonnet** (`claude-sonnet-5`) con herramientas *(superado el 11-oct: hoy todo usa `claude-opus-5-5`, ver 0.2)*; el contexto va como bloque con `cache_control` (prompt caching) en `src/lib/laboratorio/prompts.ts`.
- **Herramientas de drill-down (fase 3, HECHA)** — `src/lib/laboratorio/tools.ts`: 4 herramientas de solo-lectura que el chat invoca on-demand (agéntico, tope 5 rondas en el route): `comparar_periodos`, `detalle_dia`, `detalle_producto` (match exacto preferido), `listar_clientes_segmento` (alto_valor_en_riesgo / nuevos_en_riesgo / top_repetidores, con teléfono). Reusan el motor de análisis → números reales, la IA no inventa. En el chat se ve "🔎 Consultando datos (tool)…" mientras ejecuta.
- **UI**: `page.tsx` (tabs), `AnalistaTab.tsx` (selector de alcance + lista de conversaciones + datos duros + chat), `DecisionesTab.tsx` (el loop viejo movido acá), `Markdown.tsx` (renderer propio: encabezados/negrita/listas/**tablas**).
- Probado end-to-end en producción (fases 1, 2 y 3): informe de Opus + repreguntas de Sonnet + invocación de herramientas (ej. `comparar_periodos` armó una tabla 2 Oct vs 11 Sep), citando números reales y respetando la regla caliente/fría. Costo: con caching, cada repregunta sale centavos. Commits: `fa40b7a` (fases 1-2), `8a3cca9` (fase 3).

**⚠️ CAMBIO CRÍTICO DE DEPLOY — el repo pasó a PÚBLICO.** Desde algún momento post-4-ago, Vercel (plan Hobby) empezó a **bloquear TODOS los deploys** del repo privado con "commit author did not have contributing access / Hobby no soporta colaboración en repos privados" (la cuenta radycal3 figura como colaborador, no dueño, del proyecto en Vercel). Ni el push ni el deploy por CLI lo esquivaban. **Solución aplicada:** se hizo **público** el repo `radycal3/royalty` (`gh repo edit --visibility public`) — Hobby despliega repos públicos sin esa restricción. Verificado que NO hay secretos en el repo (`.env*` en `.gitignore`; solo `.env.example` y placeholders). **Desde entonces los `git push` a main vuelven a auto-deployar normalmente.** Si en el futuro se quiere volver privado, hay que upgradear Vercel a Pro primero (si no, se re-bloquean los deploys). El git del repo quedó con `user.email = bsediciones@gmail.com` (como antes).

**Estado del Analista: COMPLETO (fases 1, 2 y 3) y deployado.** Analiza todo el negocio, arma el informe, chat con repreguntas, investiga on-demand con herramientas y guarda decisiones. **Menor pendiente:** el bloque "financiero" del contexto no marca `sin_datos` cuando una semana tiene 0 pedidos (la IA podría interpretar ceros como dato real). Ideas futuras si se retoma: más herramientas (ej. detalle de un conjunto de Meta Ads, o de merma cuando haya conteos), y streamear el informe inicial de Opus (hoy aparece completo cuando termina).

---

## 0.2 EL ANALISTA PASA A SER "TU SOCIO" (sesión 11–12 oct 2026) — DETALLE TÉCNICO

Intención de Lucas: no tiene con quién hablar de los resultados del negocio; quiere un socio que tenga todo el contexto (cómo funciona Royalty, ventas, promos, cadetería, si la gente vuelve, publicidad, la comunidad "Royal Family") para debatir decisiones y pensar optimizaciones de rentabilidad. Pidió implementar todo "y más si lo ves necesario". Cambios:

- **Migración 041 (`041_analista_socio.sql`)** — ✅ APLICADA el 11-oct (vía `supabase db query` en transacción). Si se reconstruye la base desde cero, va ANTES del código (el import inserta columnas nuevas y el chat usa la tabla nueva):
  - `pedidos`: `tipo_entrega`, `medio_pago`, `cupon`, `descuento` (suma positiva de descuentos Pedix, informativa), `origen_venta`. Nullable, descriptivas (no congeladas). El parser (`pedix-parser.ts`) ya las lee ("Forma de entrega", "Método de pago", "Cupón", "Descuento *", "Origen venta") e `importar-core.ts` las guarda.
  - Tabla **`analista_conocimiento`** (admin-only): `tipo` ficha/evento/nota. Reemplaza `configuracion.negocio_eventos` (los migra y borra esa clave) porque **`configuracion` tiene policy `empleado_read`** → estrategia/presupuesto no pueden vivir ahí (principio 2.10). Siembra una ficha inicial con lo que contó Lucas.
  - CHECK de `laboratorio_conversaciones.scope_tipo` admite `negocio` y `charla` (se terminó el hack de guardar 'negocio' como 'semana').
- **Backfill** ✅ HECHO de las columnas nuevas desde los 42 Excel de ~/Downloads (script de la sesión: parser real compilado con `tsc`, solo `UPDATE` de columnas nuevas donde `tipo_entrega IS NULL`, no toca montos). Resultado: 1723/1723 pedidos, 0 errores. 93% delivery (1609) / 7% retiro (114); 61% transferencia / 39% efectivo; nunca se usó un cupón; descuentos totales $2.256.000.
- **Motor** — `src/lib/analisis/clientes-operacion.ts` (nuevo) agrega a `historia`: `recompra` (clientes únicos, % una sola compra, distribución, días 1ra→2da compra, recencia, serie semanal nuevos vs. vuelven con costo de publi por cliente nuevo, **cohortes** a 30/60 días con flags de madurez e "inflada"), `horario` (día×hora con % de primera compra), `delivery` (cadetería por semana y por día: viajes, costo por viaje, jornadas pagadas al mínimo, tramos de envío) y `entregaPago` (delivery/retiro, transferencia/efectivo, descuentos, cupones). Ventana de 26 semanas; en negocio/charla los bloques de clientes llegan al último finde importado aunque no esté cerrado (`ventanaClientesYOperacion`). Una sola lectura liviana de pedidos reemplaza `primerPedidoPorCliente`.
  - ⚠️ Cohortes: las primeras 4 semanas (abr-may) están "infladas" (clientes previos al sistema cuentan como nuevos). Decisión "cohortes fuera de scope" (sección 11) **revertida por pedido de Lucas** el 11-oct.
  - Cadetería (confirmado por Lucas): un "viaje" es una UNIDAD de distancia (simple = 1 = $2.000 al cadete, cobrado $2.500 en Pedix; doble = 2 = $4.000, cobrado $4.500; tarifa vieja sin margen 2.000/4.000/6.000). Por eso hay ~1,4 viajes por pedido. Que el cadete supere la base es bueno (lo pagan los clientes). El motor descompone EXACTO: `resultado = margenEnvios − complementoBaseMinima − costoEmpresa`. Solo cuenta noches con jornadas cargadas (hasta jul hay 17 noches con envíos y sin cadetes → excluidas). Al 4-oct, 18 semanas: −$2.183.500 = margen −$482k (viajes no cobrados + tarifa vieja) − complemento $1.340k (61%) − empresa $361,5k.
- **Modo "Charla"** (scope `charla`): conversación directa sin informe previo, prompt `CHARLA_INSTRUCCION` (qué dicen los datos a favor/en contra, qué no se puede saber, riesgos, cómo probarlo como experimento, opinión honesta). Es la acción principal de la UI.
- **Ficha + memoria**: el route lee ficha y memoria en CADA turno (no se congelan) y las pone después del breakpoint de caché (`bloqueConocimiento`, incluye "HOY" en hora ARG). Herramienta `recordar` = el asesor anota decisiones/experimentos solo. UI "Lo que tu socio sabe de Royalty" (ficha editable, memoria, eventos).
- **Herramientas nuevas** (`tools.ts`): `antes_y_despues` (medir un experimento: N semanas antes vs. desde una fecha, financiero de semanas cerradas + adquisición + cupones), `adquisicion_semana`, `recordar`, y segmento `una_compra_recientes` en `listar_clientes_segmento`.
- **Catálogo + gastos + simulador (misma sesión, 2da tanda)**: `src/lib/analisis/catalogo.ts` agrega `contexto.catalogo` (productos activos o con ventas: precio vigente, receta con costo por ingrediente, costo y margen TEÓRICO de hoy, unidades/semana y precio cobrado de las últimas 4 semanas cerradas; ingredientes con costo vigente y anterior). Resolución de vigencia = regla 2.2 (fecha_vigencia DESC, created_at DESC); costo = fórmula 7.1. `historia.semanas[].gastos` = gastos por categoría del snapshot (`periodos_gastos`) y `historia.gastosNota` avisa qué categorías NO tienen registros (al 11-oct solo hay publicidad + sueldos + 1 "otros": sin alquiler/servicios/impuestos → beneficio neto posiblemente sobreestimado; pendiente preguntarle a Lucas). Tools nuevas: `simular_escenario` (cambios de precio y/o costo de ingredientes con volumen real; devuelve Δ beneficio bruto, caída de volumen que anula una suba, precio que mantiene el margen %) y `detalle_gastos_semana`. Merma excluida a pedido de Lucas. Hallazgos: Lata de coca a $3.000 en catálogo pero se cobra $3.500 (precio de carta desactualizado); semana 28-ago con publicidad importada parcial ($17.978) + carga manual ($346.191).
- **Modelo**: `claude-opus-5-5` para informe y chat (antes Opus 4.8 + Sonnet 5), vía `anthropic.beta.messages.stream` con fallback server-side a `claude-opus-4-8` (`server-side-fallback-2026-06-01`). Effort `high` en informe/charla, `medium` en repreguntas. Las tools van siempre en la request (`tool_choice: none` en el informe) para compartir prefijo de caché. Herramientas en paralelo, `is_error` en fallas, manejo de `refusal`/`max_tokens`. `maxDuration = 300`. El loop viejo de "Generar recomendaciones" (Decisiones) NO se tocó (sigue en Opus 4.8).

---

## 1. CONTEXTO DEL PROYECTO

**Negocio:** Royalty Burgers. Hamburguesería que opera viernes, sábado y domingo. El "período operativo" es Vie-Sáb-Dom.

**Usuario principal:** Lucas (dueño). Técnicamente competente. No acepta código provisional. Espera que cada decisión de arquitectura financiera se consulte antes de implementar. Prefiere entender el "por qué" antes del "cómo". Tiene plan Pro de Claude.

**Stack:** Next.js 15 (App Router), React 19, TypeScript strict, Tailwind v4, Supabase (PostgreSQL + Auth + RLS), Vercel. Sin ORMs ni state managers. Server Actions en `actions.ts` con `'use server'`. `@anthropic-ai/sdk` + `zod` para el módulo de IA (Laboratorio).

**Objetivo del sistema:** Medir ventas, costos, beneficio y margen semana a semana, con datos financieramente auditables e inmutables hacia el pasado. Responde: ¿qué pasó?, ¿por qué pasó?, ¿qué tan saludable está el negocio?, ¿estoy construyendo una base de clientes fieles?, ¿el equipo está alineado con el objetivo de margen?, ¿hay merma de stock?, ¿qué debería hacer distinto la semana que viene, y funcionó lo que decidí la vez pasada?, ¿qué conjunto de anuncios de Meta Ads debería escalar o pausar esta semana según el tipo de audiencia?, y ahora también: ¿a qué clientes le hablo esta semana por WhatsApp según cuánto hace que no compran, y cómo le planteo a una IA externa la realidad completa de un mes para debatir cómo mejorar los resultados?

**Estado del deploy: ✅ COMPLETO.**
- Repo en GitHub: `https://github.com/radycal3/royalty` — **PÚBLICO a propósito** (Vercel Hobby bloquea deploys de repos privados con colaboradores; ver 0.1). No volverlo privado sin pasar Vercel a Pro.
- Vercel conectado al repo, auto-deploy en cada push a `main`.
- Dominio `royaltyburgers.club` (comprado en Porkbun) conectado y con SSL activo. El apex redirige (308) a `www.royaltyburgers.club`, que es el dominio canónico.
- Variables de entorno en Vercel: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`. Las mismas están en `.env.local` (bajadas con Vercel CLI, que está instalado y linkeado: `vercel ls` muestra los deploys).
- **Supabase CLI con sesión (NUEVO 11-oct):** Lucas hizo `npx supabase login` (navegador; Claude nunca vio el token). Con eso Claude Code puede aplicar migraciones con `npx supabase db query --linked --project-ref xdnpfswnxmpnzztjnsme -f archivo.sql`. El proyecto de la app es **Royalty** (`xdnpfswnxmpnzztjnsme`); la misma cuenta tiene otro proyecto ("Vive de Servir") que NO se toca. Ver sección 18.
- Supabase Auth → Site URL y Redirect URLs apuntan a `https://www.royaltyburgers.club` (manteniendo `http://localhost:3000/**` para desarrollo local).
- Identidad de Git de Lucas ya configurada globalmente (`user.name "Lucas Alaniz"`, `user.email "bsediciones@gmail.com"`).
- **Push a GitHub desde Claude Code (NUEVO esta sesión):** `gh` CLI instalado (`brew install gh`) y autenticado como `radycal3` (`gh auth login`, vía navegador, dispositivo — lo hizo Lucas, Claude nunca vio el token). Luego `gh auth setup-git` engancha `gh` como credential helper de git. Con esto, `git push origin main` funciona directo desde Claude Code sin pedirle nada a Lucas — esto persiste entre sesiones (no hace falta repetirlo). Si en el futuro `git push` falla con "could not read Username" o "Invalid username or token", correr `gh auth status` para diagnosticar antes de asumir que hay que rehacer el login.

---

## 2. FILOSOFÍA Y PRINCIPIOS ARQUITECTÓNICOS (INAMOVIBLES)

Estas decisiones fueron aprobadas explícitamente y no se revierten sin consulta.

### 2.1 Congelación histórica
Todo valor monetario se calcula **una sola vez** al momento de registrar y se guarda como número fijo. Los cambios posteriores en recetas, costos, configuración o fórmulas **NO alteran registros pasados**. Aplica a:
- `pedidos_lineas.costo_unitario_calculado` — congelado al importar
- `pedidos_lineas.precio_unitario_vendido` — congelado al importar
- `cadetes_jornadas.*_usado` — los 3 valores de configuración congelados al cargar el cierre
- `periodos.*` — snapshot completo congelado al cerrar la semana manualmente
- `periodos_productos.*` / `periodos_gastos.*` — detalle congelado con el cierre
- `metricas_faltantes_detalle.producto_nombre` y `.precio_unitario_venta` — congelados al guardar la métrica

**Excepción explícita y deliberada:** `eliminarCierre()` (sección 15.3) borra intencionalmente un snapshot de `periodos` para permitir corregirlo y volver a cerrarlo. No es una recalculación automática: es una acción admin explícita de dos pasos con confirmación. **Botón "Reabrir semana" (NUEVO esta sesión):** es la misma función `eliminarCierre()`, ahora expuesta también directamente en el header del dashboard (antes solo vivía como link chiquito dentro de la tabla de Evolución) — mismo texto/confirmación en ambos lugares, mismo componente `AccionEliminarCierre` reutilizado con una prop `compact`.

**Excepción explícita y deliberada #2 (NUEVO esta sesión):** `eliminarProducto()` (sección 8) permite borrar un producto **por completo** (incluyendo su precio, que normalmente es append-only) pero **solo si nunca tuvo actividad real** — cero líneas en `pedidos_lineas`, `consumo_interno_lineas` y `metricas_faltantes_detalle`. Si tiene aunque sea una, el borrado se bloquea con un mensaje explícito y sugiere archivar. La razón de fondo: `productos_precios` append-only existe para auditar precios que se cobraron de verdad — un producto que nunca se vendió no tiene nada que auditar, así que borrarlo del todo no viola el principio. Las FK de la base (`productos_precios.producto_id` y `pedidos_lineas.producto_id` son `ON DELETE RESTRICT`) ya actúan como segunda barrera aunque el chequeo de la función fallara.

### 2.2 Costos y precios append-only
`ingredientes_costos` y `productos_precios` **nunca se editan ni borran**. Solo se agregan filas con nueva `fecha_vigencia`. La resolución del valor vigente usa siempre `.order('fecha_vigencia', DESC).order('created_at', DESC)` — dos criterios, siempre.

### 2.3 Períodos operativos = Vie + Sáb + Dom
La función SQL `periodo_de(fecha)` devuelve el viernes de la semana operativa. El selector de rango del dashboard soporta Semana / Mes / Trimestre / Año / Personalizado, pero la unidad de snapshots es siempre la **Semana operativa**. La misma noción de "una semana pertenece al mes de su viernes" se usa en el Informe mensual (sección 8) para descomponer un mes en sus semanas operativas.

### 2.4 Importaciones anulables
`importaciones.estado` es `'activa'` o `'anulada'`. **Todas las queries filtran por `estado = 'activa'`**. El dedup de `pedido_pedix_id` solo compara contra importaciones activas. La segmentación de clientes para WhatsApp (sección 8) también filtra estrictamente por importaciones activas.

### 2.5 Envíos separados
`pedidos.envio_cobrado` **NO suma a ventas**. Se maneja en el módulo de Delivery como parte del `resultadoDelivery`.

### 2.6 Consumo interno = gasto puro
Suma a costos pero nunca a ventas/ingresos.

### 2.7 Snapshots históricos son sagrados
Los datos de `periodos` (y tablas hijo) **nunca se recalculan** desde tablas operativas. Son inmutables desde el cierre. La única forma de cambiarlos es borrar el snapshot explícitamente (`eliminarCierre`) y volver a cerrar — nunca un UPDATE ni un recálculo silencioso.

### 2.8 Separación estricta histórico / en vivo
- Funciones `*Historico()` → solo `periodos`
- `obtenerSaludClientes()`, `calcularKpis()` → en vivo

### 2.9 No inventar causalidad
El sistema muestra descomposición aditiva matemáticamente exacta. No usa scores numéricos inventados. El semáforo usa reglas explícitas con umbrales configurables. Las métricas de tendencia siempre muestran el tamaño de muestra y advierten cuando es insuficiente.

**Extendido al módulo de stock:** cuando falta el conteo de inicio o fin de semana, la pantalla lo dice explícitamente (`ingredientesIncompletos`) en vez de inventar o estimar el dato faltante.

**Extendido al Laboratorio:** las recomendaciones las genera la IA, pero el `SYSTEM_PROMPT` exige citar el número concreto del contexto que motiva cada una y prohíbe generar recomendaciones sobre áreas marcadas `sin_datos_todavia`. La comparación automática "antes vs. después" de una decisión (`resumenSugerido`) **no la genera la IA** — la genera código determinístico.

**Extendido a Meta Ads:** el `SYSTEM_PROMPT` del Laboratorio prohíbe explícitamente comparar el costo por conversación entre conjuntos de audiencia caliente y fría — son tipos de audiencia fundamentalmente distintos. Solo se compara costo por conversación entre conjuntos del **mismo tipo de audiencia**.

**Extendido al Informe mensual (NUEVO):** la salud de clientes (`obtenerSaludClientes()`) no es un corte histórico por semana — es siempre "estado actual". El informe la muestra **una sola vez** al final, nunca repetida por cada semana del mes, para no disfrazar el mismo número de dato semanal distinto. Las semanas que todavía no arrancaron se excluyen en vez de mostrarse en cero.

**Extendido a Exportar clientes (NUEVO):** los teléfonos que no calzan en ningún formato reconocible (ver sección 8) se **excluyen y se cuentan explícitamente** (`sinFormatoValido`) en vez de forzar un `+54` adivinado que podría estar mal.

### 2.10 Separación admin / empleado
Los empleados solo ven lo que Lucas decide mostrarles. Nunca ven montos en pesos — solo porcentajes y cantidades físicas. El dashboard de empleados es una pantalla separada con su propia ruta (`/panel`).

**Defensa en profundidad:** el dato financiero completo se calcula server-side y se reduce a `{ pedidos, margenNeto }` antes de que la respuesta salga del server action. `decisiones_laboratorio`, `meta_ads_importaciones`, `meta_ads_detalle` y la segmentación de `/clientes/exportar` son admin-only (RLS y/o verificación de rol en el server action + gate de ruta en `middleware.ts`).

**Excepción deliberada — precio de venta en faltantes:** `metricas_faltantes_detalle.precio_unitario_venta` es el precio de venta al cliente (de `productos_precios`), no el costo interno. Tanto admin como empleado lo ven en la tabla de métricas (formato: "Royal Doble x2 ($84.000)"). No viola el principio porque es un precio público que no revela márgenes ni estructura de costos internos. Congelado al momento de registrar, igual que los demás valores del sistema.

**Panel de empleados:** grilla de 2 columnas: Pedidos y Margen neto (sin hamburguesas vendidas). El `margenNeto` es el valor real de `calcularKpis` sin modificación.

### 2.11 Laboratorio: disparo manual, sin generación automática
El botón "Generar recomendaciones" en `/laboratorio` es la única forma de llamar a la API de Anthropic. No hay cron, no hay generación al cerrar la semana. Costo predecible, sin ruido. Cualquier extensión futura requiere **consultar con Lucas** — no asumir que "más automático es mejor". El Informe mensual (sección 8) tampoco llama a la API de Anthropic — solo arma el texto con código determinístico para que Lucas lo pegue manualmente en un chat.

---

## 3. PATRONES DE CÓDIGO OBLIGATORIOS

```typescript
// Imports de Supabase
import { createClient } from '@/lib/supabase/server';     // usuario autenticado, respeta RLS
import { createAdminClient } from '@/lib/supabase/admin'; // bypasea RLS — verificar rol manualmente

// CRÍTICO: createAdminClient() bypasea RLS por completo. Siempre verificar rol del caller
// con el cliente normal ANTES de usar el admin client.

// Verificación de rol admin dentro de un server action (patrón duplicado
// deliberadamente en cada actions.ts que lo necesita — usuarios/actions.ts,
// evolucion/actions.ts, importar/actions.ts, clientes/exportar/actions.ts):
async function exigirAdmin() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
}

// UI Components (src/components/ui)
// Exporta: SidePanel, Field, Input, Select, Button, Badge, EmptyState, Tabs, useToast
// Badge usa prop "color" (green/yellow/red/gray), NO "variant"
// Button usa prop "variant" (primary/secondary/danger/ghost) y "size" (sm/md)
// useToast: const { show, Toast } = useToast(); — Toast debe montarse en JSX

// Formato
import { formatARS, formatDate, formatPercent } from '@/lib/utils/format';

// Design tokens (NUNCA colores hardcodeados tipo text-zinc-* o text-emerald-*)
// Usar: text-text-primary, text-text-secondary, text-text-muted
//       bg-surface, bg-surface-alt, border-border
//       text-positive, text-warning, text-negative
//       bg-positive-bg, bg-warning-bg, bg-negative-bg, bg-brand-light

// Componentes del dashboard admin:
// KpiCardHero: card grande con valor text-3xl, prop colorValor opcional (ej. 'text-negative')
// ZonaDivisor: separador horizontal con label centrado, data-print="hidden"
// SeccionColapsable: useState toggle local, content hidden cuando cerrado
// Estos tres se definen como funciones locales en dashboard/page.tsx — no en components/ui

// Manejo de race conditions en cargas async
const requestIdRef = useRef(0);
// ++requestIdRef.current al iniciar; ignorar respuesta si ya no es la actual

// Fórmula costo de ingredientes (CRÍTICA, nunca cambiar):
// costo_parcial = (costo_por_unidad_compra / factor_conversion) × cantidad_receta

// Dedup en importar/actions.ts:
// El Set de pedidos existentes se construye con join a importaciones WHERE estado='activa'

// Desactivar acceso de un usuario: banear a nivel Supabase Auth + actualizar usuarios.activo
//   await admin.auth.admin.updateUserById(id, { ban_duration: '876000h' }) // desactivar

// Tabs visuales: usar className hidden/block, no renderizado condicional

// Hidratación: NUNCA usar new Date() directamente en JSX

// Fechas con timezone — DOS variantes según dónde corre el código:
//
// 1) Client-side (componentes 'use client'): new Date() ya corre con la hora
//    del navegador de Lucas (Argentina). NUNCA usar
//    new Date().toISOString().split('T')[0] (da UTC — después de las 21:00
//    ARG muestra el día siguiente). Usar fecha LOCAL explícita:
//      const hoy = new Date();
//      const local = `${hoy.getFullYear()}-${String(hoy.getMonth()+1).padStart(2,'0')}-${String(hoy.getDate()).padStart(2,'0')}`;
//
// 2) Server-side (server actions con 'use server'): el patrón de arriba NO
//    sirve — el servidor de Vercel corre en UTC, no en hora argentina. Para
//    obtener "hoy" en Argentina desde el server, usar Intl.DateTimeFormat
//    con timezone explícito (ver clientes/exportar/actions.ts):
//      const hoy = new Intl.DateTimeFormat('en-CA', {
//        timeZone: 'America/Argentina/Buenos_Aires',
//        year: 'numeric', month: '2-digit', day: '2-digit',
//      }).format(new Date()); // → "YYYY-MM-DD"

// Migraciones SQL: nunca usar separadores Unicode (═══). Migraciones ya
// aplicadas NUNCA se editan; si hace falta corregir algo, se agrega una
// migración nueva.

// Anthropic SDK (@anthropic-ai/sdk 0.105) — DOS patrones vigentes:
// 1) Salida estructurada (loop viejo "Generar recomendaciones", laboratorio/actions.ts):
//    client.messages.parse() + output_config: { format: zodOutputFormat(schema) } y leer
//    response.parsed_output — no parsear JSON a mano. Modelo: 'claude-opus-4-8' (no migrado).
// 2) Chat agéntico del Analista (laboratorio/chat/route.ts): anthropic.beta.messages.stream()
//    con model 'claude-opus-5-5' (constantes en src/lib/laboratorio/prompts.ts),
//    output_config: { effort }, tools SIEMPRE presentes (tool_choice 'none' cuando no se usan,
//    para no romper el prefijo de caché), betas ['server-side-fallback-2026-06-01'] +
//    fallbacks [{ model: 'claude-opus-4-8' }]. En el loop de tools se agrega finalMsg.content
//    COMPLETO (con bloques de thinking) sin editarlo, y todos los tool_result juntos en un
//    solo mensaje user. Opus 5.5: el thinking no se puede desactivar (se regula con effort) y
//    tool_choice 'any'/'tool' da 400. Antes de tocar este código, cargar el skill claude-api.

// Parsers de CSV sin dependencias: buscar columnas por nombre con múltiples
// candidatos en minúsculas (idioma/exportación variable), nunca por posición fija.
// Ver meta-ads-parser.ts — mismo patrón que findColumn() de pedix-parser.ts.
// parseNumeroOpcional(raw): devuelve null si el campo está vacío (a diferencia
// de parseNumeroFlexible que devuelve 0) — usar para campos opcionales como CTR,
// costo por resultado, clics, donde vacío ≠ cero.

// Antes de testear contra producción algo que escribe/borra en tablas operativas,
// verificar primero si el período de prueba coincide con una semana real ya cerrada.
// Usar datos sintéticos con fecha obviamente falsa (ej. año 2020) si hay cualquier duda.

// Listas dinámicas en formularios controlados (ej. faltantes/quejas):
// - Tipo local: { _id: string; ...campos } donde _id es para React key, nunca como dato
// - IDs únicos: useRef counter (nextId.current++) — no Date.now() ni Math.random()
// - key={periodo.viernes} en el componente padre para forzar remount al cambiar período

// Admin client para datos no accesibles a empleados (importaciones, pedidos):
// fetchImpIds() usa createAdminClient() porque empleados no tienen RLS sobre importaciones.
// El auth se verifica PRIMERO con createClient() antes de llamar fetchImpIds().
// Este patrón garantiza que el empleado puede ver métricas derivadas de pedidos
// sin tener acceso directo a las tablas de importaciones/pedidos.

// Normalización de teléfono argentino (clientes/exportar/actions.ts):
// ANTES de escribir un normalizador de teléfono, relevar una muestra real de
// `pedidos.cliente_celular` — Pedix exporta el dato en formatos mezclados
// (local de 10 dígitos, con "0" de discado, con "54" sin "9", ya completo,
// con "15" de celular intercalado, con "9" pero sin "54"). No asumir un
// único formato. Lo que no calza en ningún patrón reconocido se excluye y
// se cuenta — nunca se fuerza un número adivinado (principio 2.9).

// Contexto semanal compartido para IA (src/lib/reportes/contexto-semana.ts):
// construirContextoSemana(supabase, desde, hasta) es la única fuente de
// verdad para "todo lo que sabe el sistema sobre una semana" (financiero +
// clientes + equipo + Meta Ads + merma). La usan tanto el Laboratorio como
// el Informe mensual — si hace falta agregar un campo nuevo al contexto que
// recibe la IA, agregarlo ACÁ, no duplicarlo en cada lugar que lo consume.

// NUNCA correr `npx next build` mientras `npm run dev` está corriendo en
// paralelo (NUEVO esta sesión, aprendido de un error real): ambos comparten
// la carpeta .next, y el build de producción la deja en un estado mixto
// que el dev server sigue sirviendo — el navegador tira "Application error:
// a client-side exception has occurred" y en consola aparece "Failed to
// read a RSC payload created by a development version of React on the
// server while using a production version on the client". Fix: `pkill -f
// "next dev"`, `rm -rf .next`, volver a levantar `npm run dev`. Si hace
// falta correr `next build` para chequear TypeScript mientras el dev server
// sigue activo, mejor pararlo primero y levantarlo de nuevo después.

// Botones de navegación de rango en el dashboard (← / → / "Hoy") usan
// startTransition() (dashboard/page.tsx, función navegar()). Si se
// automatizan clicks rápidos y seguidos (ej. con un browser tool para
// testing), varios clicks seguidos pueden colapsar en un solo movimiento
// neto porque cada uno lee `rango` de la última render committeada, no del
// último click — hay que esperar (2-4s aprox.) a que la transición
// resuelva entre click y click, o los clicks se "pierden" en apariencia
// (en realidad no se pierden del todo, se acumulan y a veces se resuelven
// de golpe más tarde — no confiar en el estado visual inmediatamente
// después de una tanda de clicks rápidos, esperar a que se asiente).

// Para testear en el navegador acciones que escriben/borran en tablas
// operativas (cerrar semana, eliminar producto, etc.) sin arriesgar datos
// reales: usar una semana o producto sintético que garantizadamente no
// tenga actividad real. El pedido más antiguo en toda la tabla `pedidos`
// es del 2026-04-26 — cualquier semana operativa anterior a esa fecha
// tiene 0 pedidos y 0 riesgo. Para productos, crear uno de prueba con
// nombre reconocible (ej. prefijo "ZZZ_TEST_"), probar, y borrarlo
// después con un script puntual usando `createAdminClient` (o directo con
// la service role key) — no dejar productos de prueba en la tabla real.
```

## 4. MIGRACIONES SQL — ESTADO COMPLETO

**La última migración aplicada es la 041** (11-oct-2026). Desde esa sesión las migraciones las puede aplicar Claude Code con el Supabase CLI (procedimiento en la sección 18); antes se aplicaban a mano en el SQL editor. Por eso la tabla de historial de migraciones del CLI está vacía — **nunca usar `supabase db push`**.

| # | Archivo | Qué hace | Estado |
|---|---------|----------|--------|
| 001–006 | (Fase 0/1) | Auth, usuarios, configuracion, periodos, ingredientes, productos, ventas | ✅ Aplicado |
| 007 | `007_empleados.sql` | Tablas `empleados`/`asistencia` — abandonadas, reemplazadas por `equipo` (017) | ⚠️ Dropeadas en 028 |
| 008–009 | (Fase 1/2) | Cadetes, gastos | ✅ Aplicado |
| 010 | `010_stock.sql` | Tablas `stock_conteos`/`stock_compras` — abandonadas, reemplazadas por `conteos_stock`/`compras_ingredientes` (029) | ⚠️ Dropeadas en 028 |
| 011–014 | (Fase 0/1) | Laboratorio (placeholder), snapshots, seed, índices | ✅ Aplicado |
| 015 | `015_importacion_extras.sql` | Column `estado` en importaciones + tabla `pedidos_lineas_ingredientes` | ✅ Aplicado |
| 016 | `016_dashboard_gastos.sql` | Función `periodo_de(fecha)`, tabla `gastos_operativos` | ✅ Aplicado |
| 017 | `017_equipo.sql` | Tabla `equipo` (roles: cadete/cocina/caja/general). No confundir con `usuarios` | ✅ Aplicado |
| 018 | `018_consumo_interno.sql` | Tablas `consumo_interno`, `consumo_interno_lineas`, `consumo_interno_ingredientes` | ✅ Aplicado |
| 019 | `019_pedidos_cadetes.sql` | **DESCARTADO** — NO aplicar nunca | ❌ NO aplicar |
| 020 | `020_cadetes_jornadas.sql` | Tabla `cadetes_jornadas` | ✅ Aplicado |
| 021 | `021_drop_pedidos_cadetes.sql` | DROP TABLE pedidos_cadetes | ✅ Aplicado |
| 022 | `022_periodos.sql` | Tabla `periodos` (snapshots semanales congelados) | ✅ Aplicado |
| 023 | `023_periodos_detalle.sql` | Tablas `periodos_productos` y `periodos_gastos` | ✅ Aplicado |
| 024 | `024_alertas_config.sql` | 4 claves de alerta en `configuracion` | ✅ Aplicado |
| 025 | `025_clientes.sql` | Tabla `clientes`, columnas en `pedidos` | ✅ Aplicado |
| 026 | `026_margen_bandas.sql` | 3 claves en `configuracion` | ✅ Aplicado |
| 027 | `027_salud_clientes_fn_v3.sql` | Función SQL `obtener_salud_clientes(p_ventana_dias)` | ✅ Aplicado |
| 028 | `028_empleados.sql` | DROP tablas Fase 0 vacías. Tabla `metas_equipo` + RLS + seed de 4 niveles | ✅ Aplicado |
| 029 | `029_stock.sql` | Tablas `compras_ingredientes` y `conteos_stock` + RLS + `controlado_stock` | ✅ Aplicado |
| 030 | `030_periodos_rls_empleado.sql` | Fix de seguridad: `periodos` pasa a admin-only. Crea vista `periodos_margen_empleado` | ✅ Aplicado |
| 031 | `031_conteo_unidad_receta.sql` | Columna `ingredientes.conteo_en_unidad_receta` (default false). Activada para Carne | ✅ Aplicado |
| 032 | `032_clientes_riesgo_semanal.sql` | `CREATE OR REPLACE FUNCTION obtener_salud_clientes` + `nuevos_en_riesgo_detalle`. Tabla `clientes_contactos` | ✅ Aplicado |
| 033 | `033_metricas_equipo.sql` | Tabla `metricas_equipo_semana` (mensajes/conversión/producción/quejas). Sin campos en pesos | ✅ Aplicado |
| 034 | `034_laboratorio.sql` | Tabla `decisiones_laboratorio` (área, recomendación, decisión, resultado, estado). Admin-only | ✅ Aplicado |
| 035 | `035_meta_ads.sql` | Tabla `meta_ads_importaciones` (una fila por semana, totales de gasto/alcance/clics/resultados). Admin-only | ✅ Aplicado |
| 036 | `036_meta_ads_detalle.sql` | Tabla `meta_ads_detalle` (detalle por anuncio/conjunto, con `tipo_audiencia`). ON DELETE CASCADE desde `meta_ads_importaciones`. Admin-only | ✅ Aplicado |
| 037 | `037_meta_ads_detalle_fix_tipos.sql` | ALTER TABLE `meta_ads_detalle`: cambia `costo_por_resultado_usd` y `ctr_enlace` de `NUMERIC(n,m)` a `NUMERIC` sin restricción — fix de "numeric field overflow" con valores de muchos decimales del CSV real | ✅ Aplicado |
| 038 | `038_metricas_detalle.sql` | Tablas `metricas_faltantes_detalle` (producto + cantidad + precio de venta congelado, ON DELETE CASCADE desde `metricas_equipo_semana`) y `metricas_quejas_detalle` (texto libre). RLS admin-full + empleado-SELECT. | ✅ Aplicado |
| 039 | `039_rls_fuga_pesos_empleado.sql` | SELECT admin-only en `pedidos`, `pedidos_lineas`, `periodos_productos`, `periodos_gastos`, `cadetes_jornadas`, `clientes`; revoca la RPC `obtener_salud_clientes` a empleados (queda para `service_role`) | ✅ Aplicado (7-oct) |
| 040 | `040_laboratorio_analista.sql` | Tablas `laboratorio_conversaciones` (contexto jsonb congelado por conversación) y `laboratorio_mensajes`. Admin-only | ✅ Aplicado (7-oct) |
| 041 | `041_analista_socio.sql` | Columnas `tipo_entrega`, `medio_pago`, `cupon`, `descuento`, `origen_venta` en `pedidos`; tabla admin-only `analista_conocimiento` (ficha/evento/nota) + migra y borra `configuracion.negocio_eventos` + siembra la ficha; CHECK de `scope_tipo` admite `negocio` y `charla` | ✅ Aplicado (11-oct, CLI) |

---

## 5. ESQUEMA DE BASE DE DATOS ACTUAL

Estructura completa. Cambios de las sesiones de octubre: columnas nuevas en `pedidos` (5.3), tablas del Analista (5.16) y el endurecimiento de RLS de la 039 (ver tabla de la sección 4).

### 5.1 Tablas core
- **`usuarios`** — id, email, nombre, rol (admin/empleado), activo. RLS con `public.get_my_rol()` SECURITY DEFINER.
- **`configuracion`** — clave, valor, descripcion. Key-value editable.

### 5.2 Catálogo
- **`ingredientes`** — nombre, unidad_compra, unidad_receta, factor_conversion, controlado_stock, activo, `conteo_en_unidad_receta`. RLS: admin full access + `empleado_read`.
- **`ingredientes_costos`** — append-only.
- **`productos`** — nombre, categoria, activo.
- **`productos_precios`** — append-only.
- **`recetas`** — producto_id → ingrediente_id, cantidad.
- **`mapeo_pedix`** — nombre_pedix → producto_id.

### 5.3 Importación / Ventas
- **`importaciones`** — nombre_archivo, hash_archivo (SHA-256), estado ('activa'/'anulada'), importado_por, fecha_desde, fecha_hasta.
- **`pedidos`** — importacion_id, pedido_pedix_id (UNIQUE), fecha, hora, envio_cobrado, cliente_id (FK nullable), cliente_celular, cliente_nombre, cliente_direccion, y desde la 041: `tipo_entrega` ("Envío a domicilio - Delivery" / "Retiro en persona"), `medio_pago` ("Transferencia" / "Efectivo"), `cupon`, `descuento` (suma positiva de las columnas "Descuento *" de Pedix; informativo, las ventas ya vienen netas), `origen_venta` ("Tienda Pedix"). Las 5 son descriptivas y nullable (NULL = no capturado). `cliente_celular` viene de Pedix en formatos mezclados — ver normalización en sección 8 (Exportar clientes).
- **`pedidos_lineas`** — pedido_id, producto_id, cantidad, precio_unitario_vendido, costo_unitario_calculado.
- **`pedidos_lineas_ingredientes`** — congelación de ingredientes por línea.

### 5.4 Gastos
- **`gastos_operativos`** — fecha, categoria (publicidad/packaging/sueldos/servicios/impuestos/otros), tipo (variable/fijo), monto, nota, registrado_por. Sin guard de período cerrado. Filas de Meta Ads tienen nota `"Importado de Meta Ads (USD X × $Y)"` y FK desde `meta_ads_importaciones.gasto_operativo_id`.

### 5.5 Equipo
- **`equipo`** — nombre, rol (cadete/cocina/caja/general), telefono, activo. **No son cuentas de login.**

### 5.6 Consumo interno
- **`consumo_interno`** — id, fecha, nota + columnas legacy nullable.
- **`consumo_interno_lineas`** — consumo_id, producto_id, cantidad, costo_unitario_calculado.
- **`consumo_interno_ingredientes`** — congelación idéntica a pedidos_lineas_ingredientes.

### 5.7 Cadetes
- **`cadetes_jornadas`** — equipo_id, fecha, viajes_realizados, 3 valores de config congelados, pago_cadete. UNIQUE(equipo_id, fecha).

### 5.8 Snapshots históricos
- **`periodos`** — tipo='semana', desde, hasta, label, pedidos, hamburguesas_vendidas, ticket_promedio, ventas, beneficio_bruto, beneficio_neto, margen_bruto, margen_neto, roas, publicidad_pct, resultado_delivery, cerrado_por, cerrado_en. UNIQUE(tipo, desde, hasta). SELECT admin-only (migración 030). DELETE admin-only. CASCADE a `periodos_productos`/`periodos_gastos`.
- **`periodos_productos`** — periodo_id (FK CASCADE), producto_nombre, unidades, venta, costo, beneficio, margen, participacion.
- **`periodos_gastos`** — periodo_id (FK CASCADE), tipo, categoria, total, legacy.
- **`periodos_margen_empleado`** (VISTA) — solo `desde/hasta/label/margen_neto`. **Nunca agregarle columnas con montos en pesos.**

### 5.9 Clientes
- **`clientes`** — celular TEXT UNIQUE (solo dígitos, mínimo 6), nombre_referencia.
- **`clientes_contactos`** — id, cliente_id (FK CASCADE), fecha, metodo (llamada/whatsapp/otro), nota, registrado_por. Admin-only. `volvioAComprar` se calcula en vivo, no se guarda.

### 5.10 Función SQL
- **`obtener_salud_clientes(p_ventana_dias int)`** — devuelve JSON con categorías, métricas de retención, alto valor en riesgo, `nuevos_en_riesgo_detalle` (clientes que cruzaron el umbral en los últimos 7 días), tendencias, top clientes.

### 5.11 Sistema de empleados
- **`metas_equipo`** — id, nivel (1-5, UNIQUE), margen_minimo, descripcion, color, activo. RLS: admin full access, empleado SELECT.
- **`metricas_equipo_semana`** — id, periodo_desde (UNIQUE), periodo_hasta, mensajes_recibidos, mensajes_convertidos, tiempo_promedio_produccion_min, quejas_faltantes (derivado del COUNT del detalle), quejas_calidad (ídem). Sin ningún campo en pesos.
- **`metricas_faltantes_detalle`** — id, metrica_id (FK CASCADE), periodo_desde (denorm), producto_id (FK), producto_nombre (congelado), cantidad, precio_unitario_venta (congelado — precio de venta público, excepción deliberada 2.10). RLS admin-full + empleado-SELECT.
- **`metricas_quejas_detalle`** — id, metrica_id (FK CASCADE), descripcion TEXT. RLS admin-full + empleado-SELECT.

### 5.12 Stock
- **`compras_ingredientes`** — id, fecha, ingrediente_id, cantidad, unidad, costo_total, proveedor, nota, registrado_por. Siempre en `unidad_compra` real.
- **`conteos_stock`** — id, fecha, ingrediente_id, cantidad, unidad, tipo ('inicio_semana'/'fin_noche'), nota, registrado_por. UNIQUE(fecha, ingrediente_id, tipo).

### 5.13 Laboratorio
- **`decisiones_laboratorio`** — id, periodo_desde, periodo_hasta, area, recomendacion, justificacion, decision_tomada, fecha_decision, resultado, fecha_resultado, estado (sugerida/decidida/evaluada), registrado_por. Admin-only. Una fila = una recomendación individual.

### 5.14 Meta Ads
- **`meta_ads_importaciones`** — id, periodo_desde (UNIQUE), periodo_hasta, gasto_operativo_id (FK nullable a `gastos_operativos`, ON DELETE SET NULL), gasto_usd, tipo_cambio, gasto_ars, alcance, impresiones, clics, resultados, nombre_archivo, registrado_por. Admin-only. Upsert por `periodo_desde`.
- **`meta_ads_detalle`** — id, importacion_id (FK → `meta_ads_importaciones` ON DELETE CASCADE), periodo_desde, nombre_campana, nombre_conjunto, nombre_anuncio, tipo_audiencia (CHECK: 'caliente'/'fría'), gasto_usd, gasto_ars, alcance, impresiones, conversaciones, costo_por_resultado_usd (NUMERIC sin restricción), ctr_enlace (NUMERIC sin restricción), clics_enlace. Admin-only. Índices en importacion_id y periodo_desde. Una fila = un anuncio individual filtrado (solo filas con gasto_usd > 0 OR conversaciones > 0).

### 5.15 Tablas Fase 0 eliminadas (migración 028)
`empleados`, `asistencia`, `stock_conteos`, `stock_compras` — dropeadas.

### 5.16 Analista ("Tu socio") — migraciones 040 y 041
- **`laboratorio_conversaciones`** — id, titulo, scope_tipo (CHECK: semana/mes/comparacion/negocio/charla), scope jsonb, contexto jsonb (el `AnalisisCompleto` CONGELADO al crear), modelo_informe, modelo_chat, archivada, created_by, created_at. Admin-only.
- **`laboratorio_mensajes`** — conversacion_id (FK CASCADE), orden, rol (user/assistant), contenido (solo texto; los bloques de thinking/tool no se guardan), meta jsonb (`{ modelo, herramientas[] }`). Admin-only.
- **`analista_conocimiento`** — id, tipo (CHECK: ficha/evento/nota), fecha, texto, origen (CHECK: lucas/asesor), created_at. Índice único parcial: una sola fila `ficha`. Admin-only (`get_my_rol()='admin'`). Lo leen el route del chat (ficha + memoria en cada turno) y el motor (eventos al congelar el contexto). Helpers en `src/lib/laboratorio/conocimiento.ts`.
- `configuracion.negocio_eventos` **ya no existe** (migrado a esta tabla).

**Nota (sesión 31 jul):** las dos features de esa sesión (Informe mensual, Exportar clientes) **no agregaron tablas** — leen de `pedidos`/`periodos`/etc. existentes y no persisten nada nuevo en base.

**Nota (sesión 4 ago, esta):** las tres features nuevas (Reabrir semana, Duplicar producto, Eliminar producto) tampoco agregaron tablas ni columnas — son solo UI + server actions nuevas sobre `periodos`, `productos`, `productos_precios` y `recetas` ya existentes.

---

## 6. CONFIGURACIÓN — TODAS LAS CLAVES VIGENTES

| Clave | Valor default | Descripción |
|-------|---------------|-------------|
| `cadete_base_minima` | 21000 | Pago mínimo garantizado por jornada (ARS) |
| `cadete_valor_viaje` | 2000 | Pago por viaje adicional (ARS) |
| `costo_empresa_cadete` | 1500 | Costo de la empresa de cadetería por cadete activo (ARS) |
| `alerta_margen_minimo` | 40 | Margen neto mínimo — límite inferior zona Alerta (%) |
| `alerta_publicidad_maxima` | 15 | Publicidad máxima sobre ventas (%) |
| `alerta_roas_minimo` | 3 | ROAS mínimo aceptable |
| `alerta_caida_ventas_pct` | 15 | % de caída de ventas vs anterior que activa alerta |
| `alerta_relevancia_monto_minimo` | 15000 | Monto mínimo ARS para que aparezca en comparación |
| `alerta_relevancia_pct_minimo` | 5 | % mínimo del cambio total para aparecer |
| `margen_objetivo_minimo` | 50 | Límite inferior zona Objetivo en gráfico de margen (%) |
| `margen_excelente_minimo` | 60 | Límite inferior zona Excelente (%) |
| `cliente_ventana_activo_dias` | 21 | Días desde última compra para considerar cliente activo |

**Valores reales en producción (11-oct, difieren de los defaults de arriba):** `alerta_margen_minimo` = 5, `margen_objetivo_minimo` = 15, `margen_excelente_minimo` = 30. También existen `meta_nombre`, `meta_descripcion`, `meta_hamburguesas` (= 350), `producto_consumo_empleado` y `producto_consumo_cadete` (ids de producto). Consultar la tabla antes de asumir un valor.

**⚠️ `configuracion` es legible por empleados** (policy `empleado_read` de la migración 002). No guardar acá nada estratégico, de presupuesto ni de montos que el empleado no deba ver (principio 2.10) — por eso los eventos/ficha/memoria del Analista viven en `analista_conocimiento`.

Notas: las metas de equipo viven en `metas_equipo`, no acá. El tipo de cambio de Meta Ads se ingresa a mano por importación — no es config global porque cambia cada semana. Los umbrales de segmentación de `/clientes/exportar` (14 y 45 días) están **hardcodeados en el código**, no en esta tabla — quedó pendiente evaluar si conviene moverlos acá (ver sección 16).

---

## 7. FÓRMULAS FINANCIERAS VALIDADAS

### 7.1 Costo de ingredientes (CRÍTICA)
```
costo_parcial = (costo_por_unidad_compra / factor_conversion) × cantidad_receta
```

### 7.2 Pago cadete
```
pago_cadete = GREATEST(cadete_base_minima_usada, viajes_realizados × cadete_valor_viaje_usado)
```

### 7.3 Resultado Delivery
```
resultadoDelivery = enviosCobrados - pagosCadetes - costoBaseCadeteria
```

### 7.4 Beneficio neto
```
beneficioNeto = beneficioBruto - costoConsumoInterno - gastosTotal + resultadoDelivery
```

### 7.5 Cascada P&L completa
```
Ventas
− Costo ingredientes
= Beneficio bruto              (margen bruto %)
− Consumo interno
− Gastos variables
− Gastos fijos
+ Resultado delivery
= Beneficio neto               (margen neto %)
```

### 7.6 Retención de cartera
```
retencionCartera = activos / (activos + enRiesgo) × 100
```
Nota: "nuevo_perdido" NO entra en esta fórmula.

### 7.7 Merma de stock
```
Consumo real (unidad_receta) = stockInicio_receta + compras_receta − stockFin_receta
Merma = Consumo real − Consumo teórico (ventas) − Consumo interno registrado
Merma % = (Merma / Consumo real) × 100
```
Semáforo: verde si `|Merma %| < 3`, amarillo si `3 ≤ |Merma %| ≤ 6`, rojo si `|Merma %| > 6`.

### 7.8 Conversión de gasto de Meta Ads
```
gasto_ars = gasto_usd × tipo_cambio
```

### 7.9 Comparación automática post-cierre del Laboratorio (generada por código, no por IA)
```
delta_pp(metrica) = metrica_después − metrica_antes   // en puntos porcentuales
```
El texto `resumenSugerido` compara la semana de la decisión contra la semana más recientemente cerrada. Siempre incluye Margen neto y Ventas; agrega líneas según palabras clave en `area`.

### 7.10 Meta Ads por conjunto
```
costoPorConversacion = gastoArs_conjunto / conversaciones_conjunto  (null si conversaciones = 0)
ctrEnlace_conjunto   = (totalClics / totalImpresiones) × 100        (null si impresiones = 0)
```
Calculado en `obtenerDetalleMetaAds()` agrupando filas de `meta_ads_detalle` por `nombre_conjunto`. **REGLA CRÍTICA:** solo comparar `costoPorConversacion` entre conjuntos del mismo `tipo_audiencia` ('caliente' o 'fría').

### 7.11 Porcentaje de pedidos con error
```
totalErrores = COUNT(faltantesDetalle) + COUNT(quejasDetalle)
pctError = (totalErrores / pedidosEnPeriodo) × 100
```
Se calcula en vivo (no se guarda). `pedidosEnPeriodo` viene de la tabla `pedidos` filtrado por el período, usando admin client (empleados no tienen RLS directo sobre `pedidos`). Formato de display: `"12.5% de pedidos con error (3 de 24)"`. Si no hay datos de pedidos: muestra solo `"N errores"` o `"—"`.

### 7.12 Margen neto de un mes en el Informe mensual (NUEVO)
```
margenNetoMes = (Σ beneficioNeto_semana / Σ ventas_semana) × 100
```
Promedio ponderado por ventas de las semanas operativas del mes (no un promedio simple de los `margenNeto` semanales) — para que una semana grande no pese igual que una chica.

### 7.13 Segmentación de clientes por recencia (NUEVO — para difusiones WhatsApp)
```
diasDesdeUltimaCompra = hoyArgentina − MAX(pedidos.fecha) agrupado por celular normalizado
```
- **Grupo 1 — Activos recientes:** 0–14 días
- **Grupo 2 — Enfriándose:** 15–45 días
- **Grupo 3 — En riesgo:** más de 45 días

`hoyArgentina` se calcula server-side con `Intl.DateTimeFormat(..., { timeZone: 'America/Argentina/Buenos_Aires' })` (ver sección 3). Umbrales (14 y 45) hardcodeados en `clientes/exportar/actions.ts`, no en `configuracion`.

---

## 8. MÓDULOS — ESTADO ACTUAL

### ✅ Laboratorio → "Tu socio" (Analista) (sesiones 7-oct y 11–12 oct)
Ruta `/laboratorio`, tab "Analista" (el tab "Decisiones" es el loop viejo, intacto). Detalle técnico en la sección 0.2. Desde la UI (`AnalistaTab.tsx`):
- **"Charlá con tu socio"** (acción principal): Lucas escribe una idea/duda → se crea una conversación `charla` con el contexto congelado y responde directo (sin informe). Prompt `CHARLA_INSTRUCCION`: datos a favor/en contra, qué no se puede saber, riesgos, cómo probarlo como experimento, opinión honesta.
- **"Lo que tu socio sabe de Royalty"**: ficha del negocio (textarea), memoria (notas; el asesor anota solo con `recordar`) y eventos del mundo real. Todo en `analista_conocimiento`.
- **"Diagnosticar mi negocio"** (scope `negocio`, informe Opus con `DIAGNOSTICO_ESTRATEGICO`) y **análisis de un período** (semana / mes / comparar, `INFORME_INSTRUCCION`).
- Por conversación: "Datos duros" (última semana cerrada + resumen de recompra), chat con streaming, "+ Guardar como decisión" (→ `decisiones_laboratorio`).
- **Qué sabe** (contexto, `construirAnalisisCompleto`): P&L del período, productos, días, promos, repetidores vs nuevos, Meta Ads por conjunto; `historia` (26 semanas: serie financiera de semanas cerradas con gastos por categoría, promos, publicidad fría/cálida, decisiones, recompra y cohortes, horario, delivery/cadetería descompuesto, entrega/pago/cupones); `catalogo` (precios, recetas, costos y márgenes teóricos de hoy); eventos. Ficha + memoria se leen frescas en cada turno.
- **Herramientas** (`tools.ts`): `comparar_periodos`, `detalle_dia`, `detalle_producto`, `listar_clientes_segmento` (incl. `una_compra_recientes`), `antes_y_despues`, `adquisicion_semana`, `simular_escenario`, `detalle_gastos_semana`, `recordar` (única que escribe).
- **Qué NO sabe:** merma (Lucas no usa esa función; excluida a pedido), métricas de equipo (casi sin datos: 1 semana), gastos que no se cargan (alquiler/servicios/impuestos), la semana en curso para los números de plata (solo semanas cerradas), y lo que Lucas no puso en la ficha ni le contó.

### ✅ Reabrir semana cerrada (NUEVO esta sesión — 4 ago)
Objetivo: Lucas se confundía a veces al cerrar una semana y no encontraba forma de corregirla — en realidad ya existía `eliminarCierre()` (sección 15.3) pero vivía escondido como un link chiquito dentro de la tabla de Evolución.

- **`src/app/(admin)/dashboard/page.tsx`**: el componente `AccionEliminarCierre` (ya existente) ahora acepta una prop `compact?: boolean`. En la tabla de Evolución se sigue usando `compact` (link chiquito subrayado). En el **header principal del dashboard**, cuando `periodoCerradoActual` no es null, aparece un botón normal (no-compact) **"Reabrir semana"** al lado del pill "✓ Cerrada el...".
- Textos actualizados de "Eliminar cierre" → **"Reabrir semana"** (mismo componente, misma función `eliminarCierre()` sin cambios) porque describe mejor lo que hace desde el punto de vista de Lucas. Confirmación en dos pasos: "¿Reabrir esta semana para corregirla?" → "Sí, reabrir" / "Cancelar".
- El callback `onEliminado` en el header hace `setPeriodoCerradoActual(null)` + `loadEvolucion()` (mismo patrón que ya usaba `confirmarCierre()` al cerrar).
- **Probado end-to-end** con sesión real de Lucas vía navegador (Claude in Chrome), sobre una semana sintética sin datos (Vie 10 — Dom 12 abr 2026, anterior al primer pedido real del 26 abr 2026): cerrar → aparece pill + botón → reabrir → confirma → vuelve a "Cerrar semana" → verificado en base que no quedó fila residual en `periodos`. No se tocó ningún cierre real.

### ✅ Duplicar producto (NUEVO esta sesión — 4 ago)
Objetivo: dar de alta variantes de productos existentes más rápido, sin tener que cargar la receta ingrediente por ingrediente de nuevo.

- **`duplicarProducto(id, nuevoNombre)`** en `src/app/(admin)/productos/actions-productos.ts`: crea un producto nuevo con la misma `categoria`, copia todas las filas de `recetas` (ingrediente + cantidad) y el precio vigente (si tenía) a una fila nueva en `productos_precios` con fecha de hoy. **No copia** los alias de `mapeo_pedix` (son específicos del nombre que usa Pedix para el producto original, y `nombre_pedix` es único — copiarlos chocaría contra esa restricción).
- **UI** (`ProductosTab.tsx`): ícono de copiar (`Copy` de lucide-react) en cada fila de la tabla, abre un `SidePanel` con el nombre pre-completado (`"<nombre> (copia)"`, editable) y un botón "Duplicar producto". Al confirmar, se abre automáticamente el panel de detalle del producto nuevo para ajustar lo que haga falta.
- **Probado end-to-end** con sesión real de Lucas: producto de prueba con receta (Carne, 1 Medallon, $1.136) y precio ($1.000) → duplicado → la copia salió con la misma receta, mismo precio, sin alias Pedix. Productos de prueba borrados de la base al terminar.

### ✅ Eliminar producto sin historial real (NUEVO esta sesión — 4 ago)
Objetivo: antes solo se podía archivar un producto (`activo=false`), pero seguía apareciendo en la lista como "Inactivo" — Lucas quería poder sacarlo de encima del todo cuando lo cargó por error (ej. una prueba) y nunca se vendió.

- **`eliminarProducto(id)`** en `actions-productos.ts`: cuenta filas en `pedidos_lineas`, `consumo_interno_lineas` y `metricas_faltantes_detalle` para ese `producto_id`. Si el total es > 0, **bloquea el borrado** y devuelve un mensaje explicando cuántas líneas de cada tipo tiene, sugiriendo archivar. Si es 0, borra primero `productos_precios` (que normalmente es append-only, pero acá no hay nada real que auditar) y después la fila de `productos` (```recetas``` y `mapeo_pedix` caen en cascada por FK `ON DELETE CASCADE` ya existente). Ver excepción explícita en sección 2.1.
- Las FK de la base (`productos_precios.producto_id` y `pedidos_lineas.producto_id` son `ON DELETE RESTRICT`) actúan como segunda barrera aunque el chequeo de conteo fallara — defensa en profundidad, sin necesitar un `exigirAdmin()` extra porque la tabla `productos` ya tiene RLS `admin_full_access` (migración 005).
- **UI**: ícono de basurero (`Trash2`) en cada fila, confirmación inline en dos pasos ("¿Eliminar del todo?" → "Sí, eliminar" / "Cancelar"), mismo patrón visual que "Reabrir semana".
- **Probado end-to-end** con sesión real de Lucas: intento de borrar "Bacon Royal" (producto real, 42 líneas de pedidos) → bloqueado con el mensaje correcto, nada se tocó. Producto de prueba sin historial → borrado exitoso, confirmado en base que no quedó residuo.

### ✅ Informe mensual por semana operativa, exportable para IA (sesión 31 jul)
Objetivo: que Lucas pueda bajar, con un solo botón, un informe de un mes completo dividido por semana operativa, autocontenido y objetivo, para pegarlo en un chat externo con Claude y debatir cómo mejorar los resultados.

- **Botón "🤖 Informe para IA"** en `src/app/(admin)/dashboard/page.tsx`, visible **solo cuando el rango seleccionado es "Mes"** (junto al botón "↓ Exportar PDF" existente).
- Al clickear: descarga un archivo `.md` (`informe-royalty-<desde>.md`) y copia el mismo texto al portapapeles.
- **`src/lib/reportes/informe-mensual.ts`** (módulo puro, sin `'use server'`):
  - `decomponerMesEnSemanas(desde, hasta)`: encuentra las semanas Vie-Sáb-Dom cuyo viernes cae dentro del rango — una semana "pertenece" al mes de su viernes (mismo criterio que `periodo_de()`).
  - `formatearInformeMensual(mesLabel, semanas)`: arma el Markdown. Incluye resumen del mes, tabla comparativa semana a semana, detalle completo por semana, y la salud de clientes **una sola vez** al final (no por semana — ver principio 2.9).
- **`src/lib/reportes/contexto-semana.ts`**: `construirContextoSemana(supabase, desde, hasta)` — junta financiero + clientes + equipo + Meta Ads + merma de una semana. **Extraído del Laboratorio** (antes vivía duplicado ahí como función privada) para que ambos módulos usen la misma fuente de verdad.
  - **Fix incluido:** antes buscaba métricas de equipo con `obtenerMetricasHistorico(8).find(...)`, que fallaba silenciosamente para semanas fuera de las últimas 8. Ahora usa `obtenerMetricasPeriodo(desde)` directo — beneficia también al Laboratorio, que comparte el mismo código.
- **`src/app/(admin)/dashboard/actions-informe.ts`**: `generarInformeMensual(desde, hasta, mesLabel)` — orquesta todo. Excluye semanas que todavía no arrancaron (`s.desde <= hoyLocal`) para no mostrar ceros engañosos; marca la semana en curso como "EN CURSO — datos parciales".
- `src/lib/dashboard/rangos.ts`: `periodoDeJS()` pasó a exportado (antes privado) para reutilizarlo en `informe-mensual.ts`.
- **Probado:** `npx next build` limpio. No se probó en navegador en el momento de escribirlo (sin credenciales); Lucas lo validó manualmente bajando el informe contra datos reales de julio 2026 y confirmó que el contenido y nivel de detalle son correctos. Se evaluó (y Lucas decidió que **no hace falta por ahora**) agregar los umbrales configurados de `configuracion` (bandas de margen, publicidad máxima) al texto del informe — quedó anotado en sección 16 por si se retoma.

### ✅ Exportar clientes para WhatsApp (sesión 31 jul)
Objetivo: exportar teléfonos de clientes segmentados por recencia de última compra, listos para difusiones de WhatsApp Business.

- Ruta **`/clientes/exportar`**, admin-only (agregada a `adminRoutes` en `src/middleware.ts`). Link "Exportar clientes" (ícono `Phone`) al final del nav en `Sidebar.tsx` — no existía una "sección de clientes" separada en el Sidebar (la Salud de Clientes vive como tab dentro de `/dashboard`), así que se agregó como ítem propio.
- **`src/app/(admin)/clientes/exportar/actions.ts`** — `obtenerSegmentacionClientes()`:
  - `exigirAdmin()` (ver sección 3) antes de usar `createAdminClient()`.
  - Lee `pedidos` (celular/nombre/fecha) de importaciones con `estado='activa'`, agrupa por celular normalizado tomando la fecha máxima como última compra.
  - Segmenta en 3 grupos por días desde la última compra (fórmula 7.13).
  - **`normalizarCelularArg()`**: normaliza a formato internacional `+549XXXXXXXXXX`. Se relevó una muestra real de `pedidos.cliente_celular` (~1000 filas) antes de escribir la lógica — Pedix trae 6 formatos mezclados (local 10 dígitos sin prefijo — el más común, ~92% —, con "0" de discado, con "54" sin el "9", ya completo con "549", discado local con "15" de celular intercalado, y con "9" pero sin "54"). Cobertura verificada contra datos reales: **991/1000 (99.1%)**. Lo que no calza en ningún patrón reconocido (número muy corto, muy largo, o con área ambigua) se **excluye y se cuenta** en `sinFormatoValido` — nunca se fuerza un `+54` adivinado.
  - "Hoy" se calcula server-side con `Intl.DateTimeFormat(..., { timeZone: 'America/Argentina/Buenos_Aires' })` (ver sección 3) — no con el patrón client-side de `new Date()`, que en el servidor de Vercel (UTC) daría resultados incorrectos.
- **`src/app/(admin)/clientes/exportar/page.tsx`**: 3 tarjetas (una por grupo), cada una con contador, botón "Copiar teléfonos" (clipboard), botón "Descargar .txt", y el mensaje de difusión sugerido (texto fijo, de referencia, no editable). Solo design tokens.
- **Probado end-to-end** con login real (Playwright instalado con `npm install --no-save`, sin dejar rastro ni como dependencia — se usó porque `chromium-cli` no estaba disponible en este entorno) contra el dev server y datos reales de producción: 70 / 241 / 531 clientes en cada grupo al 18 jul 2026, botones de copiar y descargar funcionando, sin errores de consola, screenshot verificado visualmente.

### ✅ Dashboard financiero
`src/app/(admin)/dashboard/page.tsx` en **3 zonas con jerarquía visual clara**:

**Zona 1 — Resultado rápido:** 6 cards grandes (`KpiCardHero`) en grilla `grid-cols-2 sm:grid-cols-3`:
1. Ventas (con delta vs semana anterior)
2. Beneficio neto (rojo si negativo)
3. Margen neto % (rojo si negativo)
4. ROAS (con lógica especial si no hubo publicidad o si es publicidad nueva)
5. Clientes que volvieron (`pedidosRepetidores`)
6. % facturación repetidores (`pctVentasRepetidores`)

**Zona 2 — Por qué ese resultado:** `ZonaDivisor` + Cascada P&L + Semáforo + ¿Qué cambió?

**Zona 3 — Evolución e inteligencia:** `ZonaDivisor` + `SeccionColapsable("Ranking de productos")` + `SeccionColapsable("Consumo de ingredientes")` + tabs de Evolución.

Botón "Cerrar semana" aparece cuando el período ya terminó (`rango.hasta < hoyLocalStr`) aunque siga siendo `esActual` (fix de sesión anterior, ver sección 12).

### ✅ MÓDULOS ESTABLES (no tocar sin consulta)

**Auditoría Financiera Inteligente** (`/auditoria`), **Exportación PDF** (`window.print()`), **Importación Pedix**, **Gastos operativos**, **Cadetes**, **Consumo interno**, **Productos / Ingredientes**, **Configuración**, **Panel de empleados** (`/panel`), **Métricas de equipo** (`/equipo`), **Sistema de Empleados + Stock** (sección 13), **Salud de Clientes + Recuperación** (sección 14.1), **Laboratorio**, **Importación de Meta Ads** (sección 15) — sin cambios esta sesión.

---

## 9. ARQUITECTURA DE ARCHIVOS

```
src/
  middleware.ts                 ← (sesión 31 jul) '/clientes' agregado a adminRoutes
  app/
    page.tsx, layout.tsx
    login/page.tsx
    globals.css
    (admin)/
      layout.tsx
      dashboard/
        actions.ts
        actions-informe.ts      ← (sesión 31 jul) generarInformeMensual()
        page.tsx                ← ACTUALIZADO esta sesión (4 ago): botón "Reabrir semana" en el header
                                    (además del botón "🤖 Informe para IA" de la sesión 31 jul)
      clientes/
        exportar/
          actions.ts             ← (sesión 31 jul) obtenerSegmentacionClientes(), normalizarCelularArg()
          page.tsx                ← (sesión 31 jul)
      importar/
      productos/
        actions-ingredientes.ts
        actions-productos.ts    ← ACTUALIZADO esta sesión: duplicarProducto(), eliminarProducto()
        IngredientesTab.tsx
        ProductosTab.tsx        ← ACTUALIZADO esta sesión: íconos duplicar/eliminar por fila
        page.tsx
      gastos/
        actions.ts               ← PeriodoInfo, obtenerPeriodoActual/PorOffset/DeFecha
        actions-meta-ads.ts      ← importarMetaAds acepta tipoAudienciaMap + filas
        page.tsx
      stock/
        actions.ts, page.tsx
      usuarios/
        actions.ts, page.tsx
      equipo/
        actions.ts, page.tsx
      consumo-interno/
        actions.ts, page.tsx
      cadetes/
        actions.ts, page.tsx
      configuracion/
        actions.ts, page.tsx
      evolucion/
        actions.ts               ← cerrarPeriodo, validarCierre, obtenerEvolucion, eliminarCierre
      auditoria/
        actions.ts
      laboratorio/
        actions.ts               ← loop viejo "Generar recomendaciones" (Opus 4.8, messages.parse)
        page.tsx                 ← tabs Analista / Decisiones
        AnalistaTab.tsx          ← charla, ficha/memoria/eventos, diagnóstico, período, chat
        DecisionesTab.tsx        ← el loop viejo de decisiones
        Markdown.tsx             ← renderer propio (títulos, negrita, listas, tablas)
        analista-actions.ts      ← iniciar/listar/obtener conversación, guardarComoDecision,
                                    obtenerConocimiento, guardarFicha, notas y eventos
        chat/route.ts            ← streaming + loop de tools (Opus 5.5, fallback, maxDuration 300)
    (empleado)/
      layout.tsx
      panel/
        actions.ts
        page.tsx
        stock/
          page.tsx
  lib/
    analisis/                    ← motor determinístico del Analista
      analisis-negocio.ts         ← construirAnalisisCompleto(), historia (serie, gastos, promos, publi)
      clientes-operacion.ts       ← recompra/cohortes, horario, delivery, entrega/pago, ventanas
      catalogo.ts                 ← catálogo vigente + simularEscenario()
      tipos.ts                    ← todos los tipos del contexto
    laboratorio/
      prompts.ts                  ← modelos + prompts (sistema, informe, diagnóstico, charla, chat)
      tools.ts                    ← definiciones y ejecutores de las herramientas
      conocimiento.ts             ← ficha/memoria/eventos (analista_conocimiento) + hoyArgentina()
    import/
      importar-core.ts            ← núcleo de importación (server action + backfills)
    reportes/                    ← (sesión 31 jul)
      contexto-semana.ts          ← construirContextoSemana() — compartido por Laboratorio e Informe mensual
      informe-mensual.ts          ← decomponerMesEnSemanas(), formatearInformeMensual()
    dashboard/
      rangos.ts                  ← (sesión 31 jul) periodoDeJS() ahora exportado
    supabase/
      server.ts, admin.ts, client.ts
    utils/
      pedix-parser.ts            ← extras de "Detalles", entrega/pago/cupón/descuento/origen
      meta-ads-parser.ts         ← MetaAdsFilaDetalle, conjuntosDetectados, parseNumeroOpcional
      format.ts, export.ts
  components/
    layout/
      Sidebar.tsx                ← (sesión 31 jul) link "Exportar clientes" (ícono Phone)
      AdminHeader.tsx, EmpleadoNav.tsx, LogoutButton.tsx
    stock/
      ConteoForm.tsx
    ui/index.tsx
supabase/
  migrations/
    ... (001–041 aplicadas, ver sección 4)
```

---

## 10. DATOS REALES DE ROYALTY (contexto de negocio)

**Foto al 11-oct-2026 (datos hasta el finde del 2–4 oct; última semana cerrada: 25–27 sep).** Para cifras actuales, consultar el dashboard o preguntarle al socio.
- **Pedidos:** 1.723 desde el 26-abr. 93% delivery / 7% retiro; 61% transferencia / 39% efectivo; 93,7% de los pedidos entra entre 19:00 y 22:30 (la misma franja de la campaña de Meta). Descuentos totales: $2.256.000. Nunca se usó un cupón.
- **Clientes:** 1.295 únicos; **81,7% compró una sola vez**; de los nuevos vuelve ~10–15% a los 30 días (cohortes maduras, sin las infladas de abr-may); mediana de 23 días de la 1ra a la 2da compra. El 55–70% de los pedidos de cada semana es de un cliente nuevo. Desde la caída de WhatsApp (15-sep): clientes que vuelven/semana 23 → 18; nuevos estables ~30.
- **Delivery (18 semanas con cadetes cargados):** −$2.183.500 (~$121k/semana) = margen de envíos −$482k − complemento a la base mínima $1.340k (61%) − empresa $361,5k. ~60% de las jornadas se paga al mínimo; 4,3–4,8 cadetes por noche para 16–20 pedidos con envío.
- **Gastos operativos cargados:** solo publicidad (~$220k–$400k/semana) y sueldos (~$360k–$390k/semana) + 1 "otros". Sin alquiler/servicios/impuestos.
- **Carta:** King es el que más deja por unidad ($11.697, margen 58,5%); Royal simple el de mejor % (68,8%) pero menos pesos; Imperial con margen bajo (53,6%) por la suba del Danbo (+84% el 15-ago); promos Duo ~60% de margen; PROMO 2x1 Royal 41,4% (activa en el sistema, sin ventas en las últimas 4 semanas). Carne $12.500/kg.
- **Diagnóstico del socio (8-oct):** negocio "en serrucho": volumen bajo el piso de costos fijos, promo 2x1 de margen bajo y pérdida del canal gratis de WhatsApp.

**⚠️ Lo que sigue son datos históricos de junio–julio, desactualizados:**

**Historial:** finales de abril a 30 junio 2026. ~900+ pedidos totales (dato de esa fecha).

**Clientes (al 18 jul 2026, verificado durante el testing de `/clientes/exportar`):** de los pedidos con celular registrado, 842 clientes únicos con teléfono normalizable a `+549...` (70 activos recientes 0-14 días, 241 enfriándose 15-45 días, 531 en riesgo +45 días) — 9 quedaron excluidos por formato de teléfono irreconocible.

**Rentabilidad (última cifra verificada, semanas cerradas a fines de junio):**
- Semana 5-7 jun: Margen neto **-15.7%** → Pérdida.
- Semana 12-14 jun: Margen neto **-12.3%** → Pérdida (mejora).
- Semana 19-21 jun: Ventas $1.856.500, Beneficio neto -$140.859, Margen neto **-7.6%**, Publicidad 30.04% de ventas (~$557.710) → Mejora sostenida. Primera semana con Meta Ads importado con detalle por conjunto (caliente/fría).
- Semana 3-5 jul (verificado por testeo del Informe mensual): Ventas $1.586.500, Margen neto 9.3%, Beneficio neto $148.235 → primera semana positiva registrada en el handoff.
- Semana 10-12 jul: Ventas $1.217.000, Margen neto -9.8%, Beneficio neto -$119.097.
- Semanas posteriores: no verificadas en esta sesión — ver dashboard.

**Delivery:** ronda los -$120.000 a -$180.000/semana en las semanas verificadas.

**Merma:** el módulo está construido y deployado, pero **Lucas no lo usa por ahora** (11-oct) — sin conteos de stock cargados. El Analista lo excluye.

**Ingredientes controlados de stock:** Carne (48.9% del costo), Cheddar (11.0%), Papas fritas Buttler (10.6%), Panes de papa (8.3%) — ~79% del costo total (dato de junio, no reverificado).

**Meta Ads:** campaña "Mensajes wsp Royalty" con conjuntos "Seguidores IG" y "Compradores Royalty" (caliente), "Abierto frio Royalty" y variantes/copias (fría). Reimportación semanal en curso.

**Laboratorio:** en uso activo con decisiones registradas en producción y evaluación automática post-cierre activa.

---

## 11. DECISIONES DESCARTADAS Y POR QUÉ

| Decisión descartada | Por qué |
|---------------------|---------|
| `pedidos_cadetes` (pago por pedido) | Reemplazado por `cadetes_jornadas` |
| Score de salud 0-100 | Pesos arbitrarios. Reemplazado por semáforo con reglas explícitas |
| Top N fijo en comparación | Reemplazado por umbral de relevancia |
| SheetJS / import dinámico en React | Causa errores de hidratación. CSV puro sin dependencias |
| `new Date()` en JSX directamente | Mismatch servidor/cliente |
| Cierres de Mes/Trimestre como entidades | Agregaciones de semanas cerradas |
| CRM, CAC, LTV, cohortes avanzadas | Fuera de scope. **Excepción (11-oct):** las cohortes de recompra (a 30/60 días) SÍ se implementaron en el Analista, a pedido explícito de Lucas |
| Dashboard de empleados como vista reducida del admin | Rutas separadas, datos distintos |
| Linkear `equipo` con `usuarios` | Conceptos deliberadamente separados |
| Montos en pesos en `metas_equipo.descripcion` | Viola principio 2.10 |
| Tablas `empleados`/`asistencia`/`stock_conteos`/`stock_compras` (Fase 0) | Vacías, superadas |
| Convertir TODOS los ingredientes controlados a unidad_receta | Solo tiene sentido por ingrediente |
| Generación automática/programada de recomendaciones del Laboratorio | Costo no predecible, ruido |
| Texto de comparación "antes/después" generado por IA | Código determinístico es más rápido, gratis y consistente. Confirmado por Lucas |
| Bloquear cierre hasta evaluar decisiones pendientes | Banner posterior, no bloqueante |
| Recalcular `periodos` automáticamente cuando cambia un gasto | Viola principio 2.7 |
| Borrado quirúrgico de gastos "solo los de Meta Ads" | Se borra todo gasto `categoria='publicidad'` del rango al reimportar |
| `tipo_audiencia` en tabla separada (lookup conjunto→tipo) | Denormalizado por fila — más simple, sobrevive reimports |
| NUMERIC(n,m) para ctr_enlace y costo_por_resultado_usd | Causa overflow con decimales reales del CSV. Reemplazado por NUMERIC sin restricción |
| Extender filtro de gastos a Mon-Thu en `obtenerGastosPeriodo` | Cambiaría qué gastos incluye el cierre. La solución correcta fue cambiar el default de fecha al domingo del período |
| **"Últimos 10 dígitos sin código de país" para exportar teléfonos** | Reemplazado por formato internacional completo `+549...` — necesario para que las herramientas de difusión de WhatsApp Business reconozcan el contacto |
| **Repetir el bloque de salud de clientes por cada semana en el Informe mensual** | `obtenerSaludClientes()` no es un corte histórico por semana — mostrarlo repetido sería el mismo número disfrazado de dato semanal distinto |
| **Agregar umbrales configurados (bandas de margen, publicidad máxima) al texto del Informe mensual** | Evaluado y ofrecido; Lucas decidió que no hace falta por ahora — el informe se queda puramente objetivo/sin interpretación (ver sección 16 si se retoma) |
| **Permitir borrar cualquier producto sin restricción** | Rompería la congelación histórica (principio 2.1/2.2) si el producto tiene ventas o consumo real. Se optó por chequear actividad real antes de borrar y bloquear con mensaje claro si tiene — ver `eliminarProducto()`, sección 8 y 2.1 |
| **Copiar los alias de `mapeo_pedix` al duplicar un producto** | Son específicos del nombre que usa Pedix para el producto ORIGINAL, y `nombre_pedix` tiene restricción de unicidad — copiarlos generaría conflicto o ambigüedad de importación |
| **Guardar ficha/memoria/eventos del Analista en `configuracion`** | `configuracion` tiene `empleado_read`: se filtraría estrategia y presupuesto. Tabla propia admin-only `analista_conocimiento` |
| **Informe obligatorio antes de poder chatear** | Para debatir una idea, Lucas necesita hablar directo. Modo `charla` sin informe previo |
| **Usar el horario de los pedidos para medir el efecto de los anuncios** | El 93,7% de los pedidos entra en la misma franja de la campaña (19–22:30): no hay grupo de control. Se mide con experimentos (cupón propio, semanas o noches sin pauta, `antes_y_despues`) |
| **`supabase db push` para aplicar migraciones** | La tabla de historial del CLI está vacía (todo se aplicó por SQL editor) → re-ejecutaría 001–041. Se usa `supabase db query -f` en transacción |
| **Sonnet para el chat del Analista** | Debatir estrategia necesita el modelo más fuerte; con el contexto cacheado, Opus 5.5 sale ~USD 0,3–0,5 la primera respuesta y menos las repreguntas |
| **Incluir merma en el Analista** | Lucas no usa la función de stock por ahora (11-oct) |

---

## 12. BUGS RESUELTOS (para no reincidir)

| Bug | Causa | Fix |
|-----|-------|-----|
| `envio_cobrado` = $0 | Columna en Excel se llama "Cargos Envío" (plural) | Agregar primero en lista de candidatos de `findColumn` |
| Reimportación omitía pedidos | Dedup sin filtrar por importación activa | `importaciones!inner(estado)='activa'` en query de dedup |
| Gráfico de margen sin valores negativos | Eje Y hardcodeado [0, 100] | Eje Y dinámico con `min(0, ...valores) - 5` |
| `ROAS = undefined` | `actions.ts` y `page.tsx` desincronizados | Reemplazar ambos juntos siempre |
| Error de hidratación con SheetJS | `await import('xlsx')` durante SSR | CSV puro sin dependencias |
| Error de hidratación con `new Date()` en JSX | Servidor en UTC, cliente en UTC-3 | `suppressHydrationWarning` + `typeof window !== 'undefined'` |
| `npx next build` rompía por `src-fase0-backup` | Carpeta de respaldo vieja entraba al type-check | Excluida en `tsconfig.json` |
| `'salud' is possibly 'null'` en `dashboard/page.tsx` | Closure perdía el null-narrowing de TS | `fraseSemaforo` pasó a recibir `salud` como parámetro |
| Fuga de RLS en `periodos` (crítico) | `periodos_select` usaba `USING (true)` | Migración 030: policy admin-only + vista `periodos_margen_empleado` |
| Cálculo de merma con unidades mixtas | Sumar primero y convertir el total es incorrecto | Cada término se convierte individualmente antes de combinarse |
| Identidad de Git incorrecta bloqueaba deploy en Vercel | Nunca se configuró `git config --global user.email/user.name` | Resuelto |
| Force-push no disparó deploy nuevo en Vercel | Webhook de GitHub→Vercel no procesa push no-fast-forward igual que uno normal | Commit vacío (`git commit --allow-empty`) con push normal retriggerea el webhook |
| Test de Playwright sobrescribió datos reales | El período "actual" resultó ser una semana ya cerrada | Usar fechas obviamente falsas para pruebas (o, como esta sesión, testear una ruta de solo-lectura contra producción con cuidado) |
| Numeric field overflow al importar Meta Ads | `ctr_enlace NUMERIC(8,6)` y `costo_por_resultado_usd NUMERIC(10,4)` no admitían los decimales reales | Migración 037: ambos campos pasan a `NUMERIC` sin restricción |
| Regenerar recomendaciones acumulaba encima de las anteriores | `generarRecomendaciones()` insertaba sin borrar las `'sugeridas'` existentes | Borrar todas las `'sugeridas'` del período antes de insertar nuevas |
| `pedidosEnPeriodo` siempre null para empleados | `fetchImpIds()` usaba `createClient()` (con RLS) — empleados no tienen acceso a `importaciones` | `fetchImpIds()` usa `createAdminClient()`. Auth verificado con cliente normal antes de llamarlo |
| Columnas Semana y Mensajes visualmente pegadas en tabla del empleado | Sin padding horizontal en la tabla de métricas del equipo | `pr-4` en columna Semana, `px-3` en Mensajes/Conversión/T. producción |
| Gastos no aparecían tras registrarlos | `new Date().toISOString().split('T')[0]` (UTC) daba fecha futura después de las 21:00 ARG | Fecha default cambiada a `periodoActual.fechaHasta` |
| Botón "Cerrar semana" no aparecía el lunes | `semanaTerminada = !rango.esActual`; el lunes el período sigue siendo "actual" | Agregado `\|\| rango.hasta < hoyLocalStr` a la condición |
| **Métricas de equipo del Laboratorio fallaban silenciosamente para semanas fuera de las últimas 8** | `construirContextoKpis()` (privada, ahora extraída) usaba `obtenerMetricasHistorico(8).find(...)` en vez de pedir el período exacto | Reemplazado por `obtenerMetricasPeriodo(desde)` directo, en el módulo compartido `src/lib/reportes/contexto-semana.ts` — beneficia al Laboratorio y al Informe mensual por igual |
| **Semanas del mes que todavía no arrancaron aparecían en el Informe mensual con todo en cero** | `decomponerMesEnSemanas()` incluía semanas futuras del rango del mes seleccionado | `generarInformeMensual()` filtra `s.desde <= hoyLocal` antes de armar el informe |
| **Teléfonos de clientes exportados sin código de país** | Primera versión de `normalizarCelularArg` solo tomaba los últimos 10 dígitos, descartando `+54` | Reescrito para reconstruir el formato internacional completo `+549...`, validado contra ~1000 números reales de producción (99.1% de cobertura) |
| **"Application error" en el navegador tras correr `npx next build`** | `next build` corrió mientras `npm run dev` seguía activo — ambos comparten la carpeta `.next` y quedó en un estado mixto (chunks de dev y de producción mezclados) | `pkill -f "next dev"`, `rm -rf .next`, relevantar `npm run dev` limpio. No correr build y dev en paralelo sobre el mismo `.next` |
| **Analista: viajes de cadetes leídos como pedidos** | ~1,4 viajes por pedido con envío hacían pensar en datos inconsistentes | Confirmado por Lucas: un viaje es una unidad de distancia (simple = 1, doble = 2). Modelo y descomposición exacta en `construirDelivery` |
| **Analista: resultado de delivery positivo en el total** | Noches con envíos cobrados pero sin jornadas de cadetes cargadas (hasta jul) contaban como ganancia pura | Las series de delivery solo usan noches con cadetes cargados; las otras se informan aparte (`nochesConEnviosSinCadetesCargados`) |
| **Analista: series de clientes arrancaban en junio y sin la última semana** | Usaban la ventana de semanas cerradas | Ventana propia (`ventanaClientes`): 26 semanas hasta el último domingo importado en negocio/charla |
| **Parser Pedix: candidato `'envío'` para tipo de entrega** | Por substring podía enganchar "Cargos Envío" | Candidatos exactos primero ("forma de entrega", "método de pago") y sin `'envío'` |
| **El modelo dudaba del año de una fecha** | Sin "hoy" en el prompt, interpretó "sábado 3-oct" como 2024 | `bloqueConocimiento` incluye `HOY` en hora ARG en cada turno |
| **`git push` fallaba con "could not read Username" / "Invalid username or token"** | No había ningún token de GitHub accesible desde el entorno de Claude Code (ni en el keychain, ni en `~/.git-credentials`, ni `~/.netrc`) | Se instaló `gh` CLI (`brew install gh`) y Lucas hizo `gh auth login` (browser/device flow, Claude nunca vio el token) + `gh auth setup-git`. Desde entonces `git push` funciona directo — ver sección 1 |

---

## 13. SISTEMA DE EMPLEADOS + STOCK — ESPECIFICACIÓN IMPLEMENTADA (referencia)

### 13.1 Autenticación / roles
`usuarios.rol` (admin/empleado) + `usuarios.activo`. UI de gestión en `/usuarios`. Baneo real a nivel Auth al desactivar. Middleware extiende chequeo de `activo` y bloqueo de rutas admin (lista `adminRoutes` en `src/middleware.ts`, incluye `/clientes` desde la sesión del 31 jul).

### 13.2 Dashboard de empleados
- `/panel` en vez de `/dashboard` (colisión de URL).
- `metas_equipo.descripcion` es texto libre sin monto sugerido (principio 2.10).
- `/usuarios` separado de `/equipo` (respeta separación de migración 017).
- Grilla de stats 2 columnas: Pedidos + Margen neto. Sin hamburguesas vendidas.

### 13.3 Módulo de stock
- `conteo_en_unidad_receta` como toggle por ingrediente.
- Las compras siempre en `unidad_compra`; conteo físico puede estar en cualquiera de las dos unidades.
- Respaldo si falta conteo de inicio: cierre de semana anterior, con fuente marcada explícitamente en la UI.

---

## 14. SALUD DE CLIENTES + MÉTRICAS DE EQUIPO + LABORATORIO — ESPECIFICACIÓN IMPLEMENTADA

### 14.1 Salud de Clientes — "entraron en riesgo esta semana" + registro de contacto

- `clientes_contactos` (migración 032): id, cliente_id (FK CASCADE), fecha, metodo (llamada/whatsapp/otro), nota.
- `volvioAComprar` se calcula en vivo: existe algún pedido con `fecha > fecha_contacto`. Sin ventana fija.
- `nuevos_en_riesgo_detalle`: clientes que cruzaron el umbral de riesgo en los últimos 7 días específicamente.
- `PanelContactoCliente` (SidePanel): reutilizado en SeccionNuevosEnRiesgo y ModalAltoValor.
- Nota: esta segmentación (activo/en riesgo/nuevo-perdido con ventana `cliente_ventana_activo_dias=21`) es **distinta** de la segmentación por recencia de `/clientes/exportar` (0-14/15-45/+45 días, sección 8) — sirven propósitos distintos (salud de cartera vs. targeting de difusión) y no comparten código ni umbrales.

### 14.2 Métricas de equipo

5 métricas base por semana (`metricas_equipo_semana`): mensajes recibidos, mensajes convertidos, tiempo de producción, quejas faltantes (conteo legacy), quejas calidad (conteo legacy).

Detalle por período (`metricas_faltantes_detalle` + `metricas_quejas_detalle`): sustituyen los enteros legacy con listas completas de ítems. Texto generado dinámicamente en UI, no guardado.

Métrica derivada: `pedidosEnPeriodo` (calculado en el server action con admin client; no guardado en DB). Permite mostrar `% de pedidos con error` tanto en el formulario admin (tiempo real, reactivo al estado del formulario) como en la tabla del empleado.

### 14.3 Laboratorio — recomendaciones de IA + decisión + resultado + evaluación automática

**Generación (manual):**
1. Lucas elige un período y aprieta "Generar recomendaciones".
2. `construirContextoSemana()` (`src/lib/reportes/contexto-semana.ts` — extraída en la sesión del 31 jul, antes vivía como función privada acá) junta: financiero, clientes, equipo, merma, Meta Ads totales + porConjunto. Cualquier bloque sin datos queda como `"sin_datos_todavia"`.
3. Llamada a Anthropic (`claude-opus-4-8`) con `zodOutputFormat()` + `response.parsed_output`.
4. Borra todas las `'sugeridas'` del período (fix del bug de acumulación).
5. Inserta cada recomendación como fila individual en `decisiones_laboratorio`, estado `'sugerida'`.

**Seguimiento:**
- `registrarDecision()` → estado `'decidida'`, queda `fecha_decision`.
- `registrarResultado()` → estado `'evaluada'`.

**Evaluación automática post-cierre:**
Al cerrar una semana, el dashboard cuenta cuántas decisiones `'decidida'` tienen ya una semana cerrada posterior para comparar, y muestra un banner descartable con link a `/laboratorio`.

`aplicarResumenSugerido()` genera `resumenSugerido` — texto por código determinístico, no por IA.

---

## 15. IMPORTACIÓN DE META ADS + DETALLE POR CONJUNTO — ESPECIFICACIÓN COMPLETA

### 15.1 Flujo de importación original (totales)

1. **Parseo** (`parseMetaAdsCsv`): CSV puro, sin dependencias. Busca columnas por nombre. Suma todas las filas.
2. **Conversión**: `gastoArs = gastoUsd × tipoCambio`. El tipo de cambio lo ingresa Lucas a mano.
3. **Reemplazo**: borra TODO gasto `categoria='publicidad'` en el rango de fechas y si `gastoArs > 0` crea uno nuevo.
4. **Upsert** en `meta_ads_importaciones` por `periodo_desde`.
5. **Deshacer** (`eliminarMetaAdsPeriodo`): borra gasto vinculado + fila de importación + detalle en cascada.

### 15.2 Detalle por conjunto

**Parser** (`src/lib/utils/meta-ads-parser.ts`):
- Nuevo tipo `MetaAdsFilaDetalle`: `{ nombreCampana, nombreConjunto, nombreAnuncio, gastoUsd, alcance, impresiones, conversaciones, costoResultadoUsd, ctrEnlace, clicsEnlace }`.
- `MetaAdsParseResult` incluye `filas: MetaAdsFilaDetalle[]` y `conjuntosDetectados: string[]`.
- Filtro: solo se incluyen en `filas` las rows con `gastoUsd > 0 OR conversaciones > 0`.
- Helper `parseNumeroOpcional(raw)`: devuelve `null` si el campo está vacío.

**Formulario 2 pasos** (`FormImportarMetaAds`):
- **Paso 1:** archivo CSV + tipo de cambio.
- **Paso 2:** radio buttons caliente/fría por conjunto. Botón "Confirmar importación" habilitado cuando todos clasificados.

**Server action** (`importarMetaAds`): acepta `tipoAudienciaMap` y `filas`. Upsert + reemplazo de detalle.

**Consulta para el Laboratorio y el Informe mensual** (`obtenerDetalleMetaAds(periodoDesde)`): agrupa por `nombre_conjunto`. Devuelve `MetaAdsConjuntoResumen[]` — campo del nombre es `nombre`, no `nombreConjunto` (ojo si se reusa este tipo).

### 15.3 Eliminar cierre

Botón "Eliminar cierre" en Tabla Semanal de Evolución, con confirmación de dos pasos. Llama a `eliminarCierre(periodoId)`. Solo borra el snapshot — no toca tablas operativas.

### 15.4 Integración con el Laboratorio y el Informe mensual

Ambos usan `construirContextoSemana()` (sección 8), que agrega `metaAds.porConjunto` al contexto.

### 15.5 Procedimiento para corregir una semana ya cerrada con datos de Meta Ads

1. En `/gastos`, borrar el/los gasto(s) de publicidad manual de esa semana.
2. "Importar Meta Ads" → CSV de esa semana histórica → **tipo de cambio de esa semana** → clasificar conjuntos → confirmar.
3. Dashboard → Evolución → "Eliminar cierre" de esa semana → confirmar.
4. Volver a cerrar la semana.

Hacer los 4 pasos seguidos — mientras tanto la semana aparece como "no cerrada".

---

## 16. PRÓXIMA ETAPA

No hay una etapa grande sin especificar pendiente. Lo que sigue es operar lo ya construido (ver roadmap, sección 17). Ideas que surgieron pero **no se acordaron en detalle** — no avanzar sin conversar con Lucas:
- ¿Simplificar el procedimiento de "Eliminar cierre + reimportar" en un solo botón ("Corregir y recerrar")?
- ¿Agregar comparación de conjuntos de Meta Ads semana a semana en el Laboratorio?
- ¿Extender el filtro de `obtenerGastosPeriodo` para cubrir lunes-jueves además de Vie-Dom?
- ¿Agregar los umbrales configurados (`alerta_margen_minimo`, `alerta_publicidad_maxima`, bandas de margen, récords históricos) al texto del Informe mensual, para que la IA tenga la propia vara de medir de Lucas en vez de tener que inferirla? Ofrecido esta sesión, Lucas dijo que por ahora no hace falta.
- ¿Mover los umbrales de segmentación de `/clientes/exportar` (14 y 45 días, hoy hardcodeados) a `configuracion`, como el resto de los umbrales del sistema?
- ¿Vale la pena registrar en base cada difusión de WhatsApp enviada (grupo, fecha, cantidad), para poder cruzarlo después con si esos clientes volvieron a comprar? Hoy `/clientes/exportar` es de solo lectura/exportación, no deja rastro. (Más relevante ahora con la comunidad Royal Family.)
- **Experimento de campaña (propuesto por el socio, NO decidido):** mover el presupuesto de Meta del viernes (~USD 50) a miércoles-jueves con anuncios a la landing de la Royal Family; viernes sin pauta, sábado y domingo igual; cupón propio de la comunidad en Pedix; 4 findes; medir con `antes_y_despues` y comparando viernes contra sábado/domingo. Si Lucas lo decide, el socio lo anota en memoria.
- **Analista:** probar la UI con la sesión real de Lucas; que el contexto marque `sin_datos` en semanas con 0 pedidos; migrar el loop viejo de "Generar recomendaciones" a Opus 5.5 (subir `max_tokens`: el thinking cuenta).
- **Filas basura en `ingredientes_costos`** (sección 0.A): sigue pendiente decidir con Lucas cómo limpiarlas. El catálogo del Analista resuelve con la misma regla y hoy da valores sanos, pero es frágil.

---

## 17. ROADMAP — ESTADO COMPLETO

| Etapa | Estado |
|-------|--------|
| Deploy en Vercel + dominio + Supabase Auth en producción | ✅ Completo |
| Sistema de roles/permisos para empleados | ✅ Completo |
| Gestión de usuarios (crear/desactivar accesos) | ✅ Completo |
| Dashboard de empleados (`/panel`) | ✅ Completo |
| Sistema de metas/recompensas configurable | ✅ Completo |
| Módulo de stock: compras + conteos + análisis de merma | ✅ Completo (código y RLS) |
| Salud de clientes: "entraron en riesgo esta semana" + registro de contacto | ✅ Completo |
| Métricas de equipo (carga manual + evolución para empleados) | ✅ Completo |
| Laboratorio: recomendaciones de IA + decisión + resultado | ✅ Completo |
| Laboratorio: evaluación automática post-cierre (banner + resumen por código) | ✅ Completo |
| Importación de Meta Ads (CSV → gasto en ARS + métricas totales) | ✅ Completo |
| Detalle de Meta Ads por conjunto con tipo de audiencia caliente/fría | ✅ Completo |
| Dashboard admin: 3 zonas + 6 cards Zona 1 | ✅ Completo |
| Panel empleados: grilla 2 columnas (Pedidos + Margen neto) | ✅ Completo |
| Métricas de equipo: faltantes con producto + precio congelado + quejas con texto libre | ✅ Completo |
| Métricas de equipo: % de pedidos con error (admin + empleado) | ✅ Completo |
| Informe mensual por semana operativa, exportable para IA (dashboard) | ✅ Completo (sesión 31 jul) |
| Exportar clientes segmentados por recencia para WhatsApp Business (`/clientes/exportar`) | ✅ Completo (sesión 31 jul) |
| Extracción de `construirContextoSemana()` compartida (Laboratorio + Informe mensual) | ✅ Completo (sesión 31 jul) |
| **Reabrir semana cerrada desde el header del dashboard** | ✅ **Completo esta sesión** |
| **Duplicar producto con receta e ingredientes** | ✅ **Completo esta sesión** |
| **Eliminar producto sin historial real (con bloqueo si tiene ventas/consumo)** | ✅ **Completo esta sesión** |
| **Push a GitHub configurado (`gh` CLI autenticado) — Claude Code puede pushear solo** | ✅ **Completo esta sesión** |
| Reimportar Meta Ads semanalmente con el CSV semanal | ⏳ En curso (operación regular) |
| Continuar midiendo merma — cargar conteos reales de los 4 ingredientes controlados | ⏸️ Pausado — Lucas no usa la función por ahora (11-oct) |
| Evaluar módulo de stock con datos reales (¿ajustar umbrales del semáforo?) | ⏳ Pendiente, depende de más semanas de medición |
| Reimportar semanas históricas cerradas desde Meta Ads (procedimiento 15.5) | ⏳ Pendiente — acción de Lucas, necesita CSV históricos y tipo de cambio de cada semana |
| Operación semanal (cierres de período, evaluación de decisiones del Laboratorio) | ⏳ En curso — ver `/dashboard` → Evolución para el estado actualizado, no verificado en esta sesión |
| Laboratorio: "Tu Analista" (informe + chat agéntico + herramientas) | ✅ Completo (7-oct) |
| Analista → "Tu socio": modo charla, ficha + memoria + eventos admin-only, recompra/cohortes, horario, cadetería descompuesta, entrega/pago/cupones | ✅ Completo (11-oct, migración 041) |
| Analista: catálogo vigente, gastos por categoría, simulador de precios/costos | ✅ Completo (11-oct) |
| Supabase CLI con sesión — Claude Code puede aplicar migraciones | ✅ Completo (11-oct) |
| Probar la UI del socio con la sesión real de Lucas | ⏳ Pendiente |
| Datos que debe completar Lucas (gastos faltantes, precio Coca, semana 28-ago, anuncios de mayo) | ⏳ Pendiente — ver sección 0 |
| Próxima etapa grande de funcionalidad nueva | ⏳ Sin especificar (sección 16) — conversar con Lucas primero |

---

## 18. INSTRUCCIONES PARA ARRANCAR

### Al iniciar en Claude Code:
1. Leer este handoff completo antes de tocar cualquier archivo.
2. Verificar el estado actual del código con `npx next build` — resolver errores de TypeScript antes de agregar funcionalidades.
3. Revisar `ls -la src/app/` para confirmar que la estructura coincide con la sección 9.
4. Antes de tocar cualquier módulo marcado ✅, consultar con Lucas.
5. Antes de escribir código para la próxima etapa grande (sección 16), conversar con Lucas para definir el alcance.

### Archivos clave a revisar antes de empezar:
- `src/app/(admin)/dashboard/actions.ts` — `KpisPeriodo`, `calcularKpis()`, `obtenerSaludClientes()`
- `src/app/(admin)/dashboard/actions-informe.ts` — `generarInformeMensual()`
- `src/app/(admin)/dashboard/page.tsx` — 3 zonas, `KpiCardHero`, `ZonaDivisor`, `SeccionColapsable`, botón Informe para IA, `AccionEliminarCierre` (botón "Reabrir semana")
- `src/app/(admin)/productos/actions-productos.ts` — `duplicarProducto()`, `eliminarProducto()` (bloquea si tiene historial real)
- `src/app/(admin)/productos/ProductosTab.tsx` — íconos duplicar/archivar/eliminar por fila, confirmación inline
- `src/lib/reportes/contexto-semana.ts` — `construirContextoSemana()`, compartida por Laboratorio e Informe mensual
- `src/lib/reportes/informe-mensual.ts` — `decomponerMesEnSemanas()`, `formatearInformeMensual()`
- `src/app/(admin)/clientes/exportar/actions.ts` — `obtenerSegmentacionClientes()`, `normalizarCelularArg()`
- `src/app/(admin)/equipo/actions.ts` — `FaltanteItem`, `QuejaItem`, `fetchImpIds()`, `guardarMetricasPeriodo`
- `src/app/(admin)/laboratorio/actions.ts` — flujo de IA + evaluación automática + regla caliente/fría
- `src/app/(admin)/gastos/actions-meta-ads.ts` — importación de Meta Ads + detalle por conjunto
- `src/lib/utils/meta-ads-parser.ts` — parser con `MetaAdsFilaDetalle` y `conjuntosDetectados`
- `src/app/(admin)/evolucion/actions.ts` — `cerrarPeriodo`, `validarCierre`, `eliminarCierre`
- `src/app/(admin)/stock/actions.ts` — `obtenerAnalisisMerma()`, fórmula con unidades mixtas
- `src/app/(empleado)/panel/actions.ts` — patrón de "calcular completo, exponer solo lo seguro"
- `src/middleware.ts` — autenticación, roles, chequeo de `activo`, `adminRoutes`
- **Analista:** `src/lib/analisis/analisis-negocio.ts`, `clientes-operacion.ts`, `catalogo.ts`, `tipos.ts`; `src/lib/laboratorio/prompts.ts`, `tools.ts`, `conocimiento.ts`; `src/app/(admin)/laboratorio/chat/route.ts`, `analista-actions.ts`, `AnalistaTab.tsx`

### Aplicar migraciones (desde el 11-oct, con Supabase CLI):
1. Chequeos de solo lectura antes (estado actual, nombres de constraints, que la migración no esté ya aplicada):
   `npx supabase db query --linked --project-ref xdnpfswnxmpnzztjnsme "select …"`
2. Aplicar envuelta en transacción (si algo falla, no queda nada a medias):
   `{ echo "BEGIN;"; cat supabase/migrations/0NN_x.sql; echo; echo "COMMIT;"; } > /tmp/tx.sql`
   `npx supabase db query --linked --project-ref xdnpfswnxmpnzztjnsme -f /tmp/tx.sql`
3. Verificar con queries de solo lectura.
- Correrlo desde fuera del repo (ej. `cd /tmp`) para que el CLI no busque una carpeta `supabase/` de configuración local.
- **Nunca `supabase db push`** (re-ejecutaría todo). Proyecto correcto: **Royalty** `xdnpfswnxmpnzztjnsme`; no tocar "Vive de Servir".
- Si dice `AccessTokenRequiredError`, la sesión venció: Lucas corre `npx supabase login` en su terminal (el CLI no puede hacer login desde la terminal no interactiva de Claude Code).
- Si una migración agrega columnas que el código inserta, aplicarla ANTES de pushear.

### Probar el Analista sin la sesión de Lucas:
Compilar los módulos con `tsc` (module commonjs, outDir en el scratchpad, `paths` `@/*`), resolver `@/` con un hook de `Module._resolveFilename`, y correr con `NODE_PATH=node_modules` y las claves de `.env.local`: `construirAnalisisCompleto(admin, { tipo: 'charla', a: últimaSemanaCerrada }, …)`, `ejecutarTool(...)` y una réplica del loop del route. Cuesta ~USD 0,3–0,5 por charla. Si la prueba hace que el asesor llame `recordar`, borrar después esas notas de `analista_conocimiento`.

### Variables de entorno necesarias:
```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
ANTHROPIC_API_KEY          ← confirmar que está en Vercel, no solo en .env.local
```

### Comandos útiles:
```bash
npm run dev          # desarrollo local
npx next build       # verificar errores de TypeScript antes de entregar
git push origin main # dispara auto-deploy en Vercel (gh configurado, no debería pedir credenciales — ver sección 1)
```

### Cómo entregar código:
- Siempre verificar que compila (`npx next build`) antes de entregar.
- Cuando se toca `dashboard/actions.ts`, siempre revisar `dashboard/page.tsx` al mismo tiempo.
- Si se toca `gastos/actions-meta-ads.ts` o `meta-ads-parser.ts`, revisar si `laboratorio/actions.ts` o `src/lib/reportes/contexto-semana.ts` necesitan actualizarse.
- Si se toca `stock/actions.ts`, revisar si `ConteoForm.tsx` necesita el mismo cambio.
- Si se toca `src/lib/reportes/contexto-semana.ts`, revisar que tanto Laboratorio como el Informe mensual sigan andando — es código compartido.
- Nunca usar `new Date()` directamente en JSX.
- Nunca usar `new Date().toISOString().split('T')[0]` para la fecha local — usar fecha local explícita (client-side: `getFullYear()`/etc.; server-side: `Intl.DateTimeFormat` con timezone explícito — ver sección 3).
- Nunca usar `await import(...)` dentro de componentes React.
- Nunca usar separadores Unicode (═══) en archivos SQL.
- Nunca editar una migración ya aplicada — agregar una nueva.
- Design tokens siempre, nunca colores hardcodeados.
- Cualquier server action que use `createAdminClient()` debe verificar el rol del caller al principio.
- Antes de testear contra producción algo que escribe/borra en tablas operativas, verificar si el período coincide con una semana real ya cerrada.
- Antes de escribir un normalizador/parser de un dato que viene de una fuente externa (Pedix, Meta Ads), relevar una muestra real de los datos en vez de asumir un único formato.
- Para testear en navegador contra producción con login real: Playwright vía `npm install --no-save playwright && npx playwright install chromium` (no dejar el paquete instalado ni scripts de prueba en el repo al terminar). **Alternativa usada esta sesión:** si el skill `claude-in-chrome` está disponible, es más simple — usa la sesión de Chrome ya logueada de Lucas (él hace login una vez en la pestaña), sin instalar nada ni dejar rastro.
- Nunca correr `npx next build` con `npm run dev` corriendo en paralelo — corrompen la misma carpeta `.next` (ver sección 3 y 12).

### Si un push no dispara un deploy nuevo en Vercel:
Confirmar con `git ls-remote origin main` que GitHub tiene el commit. Si lo tiene pero Vercel no muestra deployment nuevo, un commit vacío (`git commit --allow-empty -m "Retrigger deploy"`) con push normal suele resolverlo.

---

## 19. RIESGOS Y CONSIDERACIONES TÉCNICAS

1. **Tablas placeholder:** Si una migración falla con "column not found", verificar con `SELECT column_name FROM information_schema.columns WHERE table_name = 'tabla'`.
2. **`formatDate` con timestamps:** `created_at` viene como ISO. Usar `.split('T')[0]` antes de pasar a `formatDate()`.
3. **Envíos duplicados en JOINs:** `SUM(envio_cobrado)` se multiplica por cantidad de líneas si se hace JOIN con `pedidos_lineas`. Consultar envíos por separado.
4. **`consumo_interno` tiene columnas legacy** nullable, no usadas. No borrar.
5. **El Excel de Pedix** tiene una fila "Totales" al final que el parser descarta automáticamente.
6. **`periodos` sin detalle:** semanas cerradas antes de la migración 023 no tienen filas en `periodos_productos`/`periodos_gastos`. Por diseño.
7. **RLS y empleados:** cualquier tabla nueva que un empleado necesite leer requiere una policy explícita. Ninguna tabla con datos en pesos debe tener policy para `rol = 'empleado'` ni `USING (true)`.
8. **`createAdminClient()` bypasea RLS.** Verificar el rol del caller con el cliente normal ANTES.
9. **Desactivar un usuario** requiere banear a nivel Auth además de actualizar `usuarios.activo`.
10. **Unidades mixtas en stock:** si se agrega cualquier cálculo que combine `conteos_stock` con `compras_ingredientes`, convertir cada término individualmente — nunca sumar primero y convertir al final.
11. **No instalar herramientas de testing como dependencia permanente.** Playwright (o `chromium-cli` si está disponible) se instala/usa de forma efímera cada vez.
12. **`gastos_operativos` no tiene guard de período cerrado.** Un borrado accidental de un gasto real no avisa que esa semana ya está congelada en `periodos`.
13. **`meta_ads_detalle` tipo_audiencia CHECK ('caliente', 'fría'):** si se agregan nuevos tipos de audiencia, hay que agregar una migración que extienda el CHECK.
14. **`conjuntosDetectados` en el parser** solo incluye conjuntos de filas con actividad real (gasto > 0 OR conversaciones > 0).
15. **Regenerar recomendaciones del Laboratorio** borra todas las `'sugeridas'` del período antes de insertar nuevas. Las decididas/evaluadas no se tocan. No hay riesgo.
16. **El force-push a una rama con auto-deploy puede no disparar un build en Vercel.** Ver sección 18.
17. **`obtenerGastosPeriodo` filtra estrictamente Vie-Dom.** Un gasto cargado con fecha de lunes o martes se guarda pero no aparece en la vista del período actual.
18. **`semanaTerminada` usa fecha local del browser.** Caso extremo, poco probable, si el reloj del navegador está mal configurado.
19. **`pedidosEnPeriodo` en métricas** se calcula con admin client en cada carga; histórico usa 1 query cubriendo todo el rango — costo fijo, no debería ser problema en los volúmenes actuales.
20. **`normalizarCelularArg()` asume área de 3 dígitos** para desambiguar el patrón "0-área-15-número" del discado local. Si en el futuro entran muchos clientes de zonas con área de 2 o 4 dígitos, esos números específicos (con "15" intercalado) quedarán excluidos — contados en `sinFormatoValido`, nunca mal armados — en vez de resueltos. No hay tabla de códigos de área en el sistema; agregarla sería la forma de subir la cobertura del 99.1% actual.
21. **`construirContextoSemana()` (Informe mensual) se llama una vez POR SEMANA del mes** — hasta 5 llamadas, cada una disparando ~6 queries (financiero, clientes, equipo, merma, Meta Ads×2). Costo aceptable a la escala actual (~900 pedidos/mes), pero si el volumen de pedidos o la cantidad de meses a exportar crece mucho, conviene revisar.
22. **Los umbrales de segmentación de `/clientes/exportar` (14 y 45 días) están hardcodeados**, a diferencia del resto de los umbrales del sistema que viven en `configuracion`. Ver sección 16.
23. **Reabrir una semana (`eliminarCierre()`) no recalcula nada solo** — borra el snapshot y listo. Si Lucas reabre para corregir algo, tiene que efectivamente corregir el dato (gasto, importación, etc.) y volver a apretar "Cerrar semana" — si no, la semana queda sin snapshot hasta que la vuelva a cerrar.
24. **La navegación por semanas del dashboard (← / →) usa `startTransition`** y puede "lagear" visiblemente si se hacen varios clicks rápidos seguidos (ver sección 3) — es un comportamiento preexistente de React, no algo introducido esta sesión, pero conviene saberlo antes de automatizar clicks o de asumir que la UI está sincronizada de inmediato tras navegar.
25. **`eliminarProducto()` no tiene un `exigirAdmin()` explícito** (como tampoco lo tienen `crearProducto`/`actualizarProducto`/`duplicarProducto` en el mismo archivo) — se apoya en que `productos` y `productos_precios` tienen RLS `admin_full_access` (migración 005) más el gate de ruta `(admin)`. Coherente con el resto del archivo, pero si en algún momento se refactoriza para agregar `exigirAdmin()` en otros módulos, valdría hacerlo acá también por consistencia.
26. **El contexto del Analista pesa ~79.000 caracteres (~22k tokens)** (32k son del catálogo). Va cacheado, pero si crece mucho (más productos, más semanas) revisar costo y latencia. Una charla con herramientas tarda 60–90 s; el límite del route es 300 s.
27. **El catálogo usa la misma resolución de vigencia que el importador** y por lo tanto hereda la fragilidad de las filas basura de `ingredientes_costos` (sección 0.A). Si un costo del catálogo se ve absurdo, revisar esa tabla antes que el código.
28. **El socio puede escribir en la base** (solo `recordar` → notas en `analista_conocimiento`). Lucas las ve y borra desde la UI. No agregar herramientas que escriban en tablas operativas o financieras.
29. **`gastos_operativos` solo tiene publicidad y sueldos:** el beneficio neto del sistema puede estar sobreestimado. El contexto lo advierte (`historia.gastosNota`).
30. **Precios de carta pueden estar desactualizados respecto de Pedix** (ej. Lata de coca $3.000 vs $3.500 cobrado). El margen teórico del catálogo usa el precio cargado; el margen real usa el cobrado.
