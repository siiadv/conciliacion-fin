-- =====================================================================
-- Gastos con tarjeta · esquema propuesto para Supabase (Postgres)
-- FASE 2 (modelo relacional, aún no usado por la app). Para empezar, ejecuta supabase_fase1.sql.
-- Convenciones: periodo = 'AAAA-MM' · montos en numeric · moneda 'CLP' | 'USD'
-- Cada fila importada guarda la carga (archivo) de la que vino: reemplazar un archivo = borrar sus filas y volver a insertar.
-- =====================================================================

-- ---------- 1. Catálogos ----------
create table plan_cuentas (
  codigo        text primary key,                 -- 5-1-01-48
  nombre        text not null
);

create table centros_costo (
  codigo        text primary key check (codigo ~ '^\d\d-\d{3}$'),   -- XX-YYY
  nombre        text not null,
  area          text generated always as (left(codigo, 2)) stored,  -- XX: área (su nombre está en XX-000)
  es_area       boolean generated always as (right(codigo, 3) = '000') stored
);

create table tarjetas (                            -- TCs esperadas cada mes
  id            text primary key,                  -- BCHILE-4728-INT
  banco         text not null,                     -- BCHILE | SCOTIA
  titular       text not null,
  tipo          text not null check (tipo in ('NACIONAL','INTERNACIONAL')),
  last4         text not null,
  moneda        text not null default 'CLP',
  cuenta        text references plan_cuentas(codigo),   -- cuenta de pasivo de la tarjeta (2-1-01-14)
  alias         text,
  desde_periodo text,                              -- desde qué mes se espera su EC
  activa        boolean not null default true
);

create table cuentas_bancarias (                   -- origen de las cartolas
  id            text primary key,                  -- SCOTIA | SCOTIA_DEB | BCHILE | SANTANDER
  nombre        text not null,                     -- Cartola Scotia, Cartola Scotia Débito
  cuenta        text references plan_cuentas(codigo)   -- 1-1-01-09
);

-- ---------- 2. Meses y cargas de archivos ----------
create table periodos (
  periodo       text primary key check (periodo ~ '^\d{4}-\d\d$'),
  estado        text not null default 'abierto' check (estado in ('abierto','cerrado')),
  cerrado_en    timestamptz,
  cerrado_por   uuid references auth.users(id)
);

create type fuente_carga as enum ('ec_tc','clasificacion_tc','cartola','libro_compra','rendiciones','movilidad','mayor');

create table cargas (                              -- "Archivos del mes"
  id            bigint generated always as identity primary key,
  periodo       text not null references periodos(periodo),
  fuente        fuente_carga not null,
  cuenta_bancaria_id text references cuentas_bancarias(id),   -- solo cartolas
  tarjeta_id    text references tarjetas(id),                 -- solo EC
  archivo       text not null,
  storage_path  text,                              -- archivo original en Supabase Storage
  n_registros   int not null default 0,
  observacion   text,                              -- p. ej. "no cuadra con el facturado"
  cargado_por   uuid references auth.users(id) default auth.uid(),
  cargado_en    timestamptz not null default now()
);

-- ---------- 3. Fuentes (datos tal como vienen) ----------
create table estados_cuenta (                      -- un EC por tarjeta y mes
  id            bigint generated always as identity primary key,
  periodo       text not null references periodos(periodo),
  carga_id      bigint not null references cargas(id) on delete cascade,
  tarjeta_id    text not null references tarjetas(id),
  fecha_ec      date not null, desde date, hasta date,
  facturado_anterior numeric, pagado_anterior numeric, facturado numeric,
  cuadra        boolean,
  unique (periodo, tarjeta_id)
);

create table ec_movimientos (
  id            text primary key,                  -- BCHILE-4728-INT-001
  estado_cuenta_id bigint not null references estados_cuenta(id) on delete cascade,
  tarjeta_id    text not null references tarjetas(id),
  periodo       text not null references periodos(periodo),
  fecha         date not null,
  ref           text,
  descripcion   text not null,
  monto         numeric not null,
  monto_origen  numeric,
  moneda        text not null,
  tipo          text not null check (tipo in ('compra','comision','interes','impuesto','traspaso','pago'))
);

create table clasificacion_tc (                    -- Excel "Clasificación TC" del banco
  id            bigint generated always as identity primary key,
  periodo       text not null references periodos(periodo),
  carga_id      bigint not null references cargas(id) on delete cascade,
  tarjeta_id    text references tarjetas(id),      -- null si no se reconoció la tarjeta
  fecha date, descripcion text, monto numeric, moneda text, origen text, usuario text,
  bu text, glosa text,
  cuenta        text,                              -- texto libre: puede decir "Ver clasificación Cabify", "Libro de compra", "Rendición 1455"
  cuenta_desc text, cc text
);

create table cartola_movimientos (                 -- Cartola Scotia, Cartola Scotia Débito, etc.
  id            text primary key,                  -- CART-SCOTIA_DEB-001
  periodo       text not null references periodos(periodo),
  carga_id      bigint not null references cargas(id) on delete cascade,
  cuenta_bancaria_id text not null references cuentas_bancarias(id),
  fecha date not null, doc text, descripcion text not null, monto numeric not null,
  tipo          text not null check (tipo in ('cargo','pago_tc')),   -- cargo directo (se clasifica) o pago de tarjeta (se concilia)
  -- clasificación que trae la propia cartola (si la tiene)
  id_rend int, bu text, glosa text, cuenta text, cc text
);

create table libro_compra (
  id            bigint generated always as identity primary key,
  periodo       text not null references periodos(periodo),
  carga_id      bigint not null references cargas(id) on delete cascade,
  rut text not null, razon_social text, tipo_doc int not null, folio bigint not null,
  fecha date, total numeric not null,
  cuenta text, cc text, descripcion text,
  unique (rut, tipo_doc, folio)                    -- una factura existe una sola vez aunque se use en otro mes
);

create table rendiciones (
  id            bigint generated always as identity primary key,
  periodo       text not null references periodos(periodo),
  carga_id      bigint not null references cargas(id) on delete cascade,
  rendicion_id  int not null unique,               -- ID de la rendición (1455)
  persona text, fecha date, descripcion text, monto numeric, divisa text default 'CLP',
  medio text, estado text, status_pago text, cuenta text, cc text
);

create table movilidad (                           -- Cabify / Uber
  id            bigint generated always as identity primary key,
  periodo       text not null references periodos(periodo),
  carga_id      bigint not null references cargas(id) on delete cascade,
  fuente        text not null check (fuente in ('CABIFY','UBER')),
  codigo text not null, persona text, monto numeric not null, moneda text not null,
  cuenta text, cc text, en_tc boolean,
  unique (fuente, codigo)
);

create table mayor_lineas (                        -- mayor de las cuentas de tarjeta
  id            bigint generated always as identity primary key,
  carga_id      bigint not null references cargas(id) on delete cascade,
  cuenta        text not null references plan_cuentas(codigo),
  fecha date not null, comprobante text, tipo text, aux text, tipo_doc text, num_doc text,
  debe numeric not null default 0, haber numeric not null default 0, saldo numeric, glosa text
);
create table mayor_saldos (
  cuenta text references plan_cuentas(codigo), anio int, saldo_inicial numeric not null,
  primary key (cuenta, anio)
);

-- ---------- 4. Cargos (lo que hay que resolver) ----------
-- Un cargo viene de un EC de tarjeta o de una cartola. Se materializa al cargar para que todo lo demás apunte a una sola tabla.
create table cargos (
  id            text primary key,                  -- mismo id del movimiento de origen
  periodo       text not null references periodos(periodo),
  origen        text not null check (origen in ('tc','cartola')),
  ec_movimiento_id   text unique references ec_movimientos(id) on delete cascade,
  cartola_mov_id     text unique references cartola_movimientos(id) on delete cascade,
  tarjeta_id    text references tarjetas(id),
  cuenta_bancaria_id text references cuentas_bancarias(id),
  fecha date not null, descripcion text not null,
  monto numeric not null, moneda text not null, monto_clp numeric not null,
  check ((origen = 'tc') = (ec_movimiento_id is not null) and (origen = 'cartola') = (cartola_mov_id is not null))
);

create type estado_cargo as enum ('pendiente','resuelto','parcialmente_resuelto','resuelto_sobrecargo');

create table resoluciones (                        -- una por cargo: cómo quedó resuelto
  cargo_id      text primary key references cargos(id) on delete cascade,
  modo          text not null check (modo in ('automatico','clasificar','libro','rendicion','movilidad')),
  manual        boolean not null default false,
  fuente        text,                              -- Libro de compra, Rendición, Clasificado, Cabify, Cargo bancario...
  via           text,                              -- Clasificación TC, Regla: comercio, Manual...
  estado        estado_cargo not null default 'pendiente',
  monto_cargo   numeric not null,
  monto_contrapartida numeric,
  diferencia    numeric generated always as (monto_cargo - monto_contrapartida) stored,
  nota          text,
  actualizado_por uuid references auth.users(id) default auth.uid(),
  actualizado_en  timestamptz not null default now()
);

create table resolucion_vinculos (                 -- contrapartidas del cargo (puede ser más de una factura o viaje)
  id            bigint generated always as identity primary key,
  cargo_id      text not null references resoluciones(cargo_id) on delete cascade,
  libro_compra_id bigint references libro_compra(id),
  rendicion_id    bigint references rendiciones(id),
  movilidad_id    bigint references movilidad(id),
  check (num_nonnulls(libro_compra_id, rendicion_id, movilidad_id) = 1)
);

create table asiento_lineas (                      -- líneas al Debe del asiento de cada cargo
  id            bigint generated always as identity primary key,
  cargo_id      text not null references resoluciones(cargo_id) on delete cascade,
  orden int not null default 1,
  cuenta        text not null references plan_cuentas(codigo),
  cc            text references centros_costo(codigo),
  glosa text, monto numeric not null,
  aux text, tipo_doc text, num_doc text, fecha_doc date, total_doc numeric
);

create table reglas_comercio (                     -- "Recordar para este comercio"
  clave         text primary key,                  -- comercio normalizado
  cuenta        text not null references plan_cuentas(codigo),
  cc            text references centros_costo(codigo),
  glosa text,
  creada_por uuid references auth.users(id) default auth.uid(), creada_en timestamptz default now()
);

-- ---------- 5. Pagos de tarjeta (conciliación, sin clasificación) ----------
create table conciliacion_pagos (
  cartola_mov_id  text primary key references cartola_movimientos(id) on delete cascade,  -- tipo = 'pago_tc'
  periodo         text not null references periodos(periodo),
  ec_movimiento_id text unique references ec_movimientos(id),   -- pago en el EC
  mayor_linea_id   bigint unique references mayor_lineas(id),    -- Debe en el mayor
  manual          boolean not null default false,
  estado          text not null check (estado in ('pendiente','conciliado','parcialmente_resuelto','resuelto_sobrecargo')),
  dif_ec numeric, dif_mayor numeric,
  actualizado_por uuid references auth.users(id) default auth.uid(),
  actualizado_en  timestamptz not null default now()
);

-- ---------- 6. Configuración ----------
create table configuracion (                       -- ctaProveedores, ctaBanco, ccBanco, tipoDocProv, tipoDocTC, ctaAjuste, fechaComp...
  clave text primary key, valor jsonb not null
);

-- ---------- 7. Vistas útiles ----------
-- Submenús de la app: Cargos = libro / rend · Pagos = tc / cartola por cuenta bancaria
create view v_cargos as
select c.*, r.estado, r.fuente, r.via, r.monto_contrapartida, r.diferencia,
  case when c.origen = 'cartola' then 'cartola:' || c.cuenta_bancaria_id
       when r.fuente = 'Libro de compra' then 'libro'
       when r.fuente = 'Rendición' then 'rend'
       else 'tc' end as grupo
from cargos c left join resoluciones r on r.cargo_id = c.id;

-- ---------- 8. Índices y seguridad ----------
create index on ec_movimientos (periodo);
create index on cartola_movimientos (periodo, cuenta_bancaria_id);
create index on libro_compra (periodo);
create index on rendiciones (periodo);
create index on movilidad (periodo);
create index on mayor_lineas (cuenta, fecha);
create index on cargos (periodo);

-- Row Level Security: solo usuarios autenticados de SII (ajustar al dominio o a una tabla de usuarios autorizados)
-- alter table <cada tabla> enable row level security;
-- create policy "equipo finanzas" on <tabla> for all to authenticated using (true) with check (true);
-- Mes cerrado: bloquear escrituras cuando periodos.estado = 'cerrado' (política o trigger).
