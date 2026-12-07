-- =====================================================================
-- Gastos con tarjeta · Supabase, fase 1: guardar el avance en la nube
-- Ejecutar una vez en Supabase → SQL Editor. Se puede volver a ejecutar sin problema.
-- La app guarda cada mes como un documento (avance, archivos importados, tarjetas esperadas).
-- El modelo relacional completo está en supabase_schema.sql (fase 2).
-- =====================================================================

-- Quiénes pueden entrar (además de tener usuario en Authentication)
create table if not exists public.usuarios_autorizados (
  email      text primary key,
  nombre     text,
  creado_en  timestamptz not null default now()
);

-- Estado de la app: una fila por clave del navegador
--   gastosTCprod:AAAA-MM            avance del mes (clasificaciones, vínculos, conciliaciones, configuración)
--   gastosTCprod:imports:AAAA-MM    archivos importados del mes
--   gastosTCprod:tarjetas           tarjetas esperadas
create table if not exists public.estado_app (
  clave           text primary key,
  valor           text not null,
  actualizado_por text,
  actualizado_en  timestamptz not null default now()
);

-- quién y cuándo, en cada guardado
create or replace function public.estado_app_auditoria() returns trigger
language plpgsql as $$
begin
  new.actualizado_por := auth.jwt() ->> 'email';
  new.actualizado_en  := now();
  return new;
end $$;
drop trigger if exists estado_app_auditoria on public.estado_app;
create trigger estado_app_auditoria before insert or update on public.estado_app
  for each row execute function public.estado_app_auditoria();

-- ¿el usuario conectado está autorizado?
create or replace function public.es_autorizado() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.usuarios_autorizados where lower(email) = lower(auth.jwt() ->> 'email'));
$$;

-- Acceso por API (la opción de dar acceso automático está desactivada, así que se da tabla por tabla)
revoke all on public.estado_app, public.usuarios_autorizados from anon;
grant select, insert, update, delete on public.estado_app to authenticated;
grant select on public.usuarios_autorizados to authenticated;
grant execute on function public.es_autorizado() to authenticated;

-- Reglas de acceso (RLS)
alter table public.estado_app enable row level security;
alter table public.usuarios_autorizados enable row level security;

drop policy if exists "equipo autorizado" on public.estado_app;
create policy "equipo autorizado" on public.estado_app
  for all to authenticated using (public.es_autorizado()) with check (public.es_autorizado());

drop policy if exists "ver mi autorización" on public.usuarios_autorizados;
create policy "ver mi autorización" on public.usuarios_autorizados
  for select to authenticated using (lower(email) = lower(auth.jwt() ->> 'email'));

-- Agrega aquí los correos que pueden entrar (cambia el ejemplo):
-- insert into public.usuarios_autorizados (email, nombre) values ('nombre@siigroup.cl', 'Nombre Apellido') on conflict do nothing;
