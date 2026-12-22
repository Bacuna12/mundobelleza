create table public.products (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) between 1 and 120),
  category text not null check (char_length(category) between 1 and 60),
  description text not null default '' check (char_length(description) <= 600),
  price integer not null check (price >= 0),
  image_url text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.orders (
  id bigint generated always as identity primary key,
  customer_name text not null check (char_length(customer_name) between 2 and 100),
  phone text not null check (char_length(phone) between 7 and 20),
  address text not null check (char_length(address) between 5 and 250),
  items jsonb not null,
  total integer not null default 0,
  status text not null default 'nuevo' check (status in ('nuevo','confirmado','enviado','entregado','cancelado')),
  created_at timestamptz not null default now()
);

-- El precio y el total se calculan en la base de datos, no en el navegador
create function public.price_order() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  line jsonb; p public.products%rowtype; qty int;
  clean jsonb := '[]'::jsonb; suma bigint := 0;
begin
  if jsonb_typeof(new.items) <> 'array' or jsonb_array_length(new.items) not between 1 and 50 then
    raise exception 'El pedido debe tener entre 1 y 50 productos';
  end if;
  for line in select * from jsonb_array_elements(new.items) loop
    qty := (line->>'qty')::int;
    if qty is null or qty not between 1 and 99 then raise exception 'Cantidad no válida'; end if;
    select * into p from public.products where id = (line->>'id')::bigint and active;
    if not found then raise exception 'Producto no disponible'; end if;
    clean := clean || jsonb_build_object('id', p.id, 'name', p.name, 'price', p.price, 'qty', qty);
    suma := suma + p.price::bigint * qty;
  end loop;
  new.items := clean;
  new.total := suma;
  new.status := 'nuevo';
  return new;
end $$;

create trigger price_order before insert on public.orders
for each row execute function public.price_order();

alter table public.products enable row level security;
alter table public.orders enable row level security;

revoke all on public.products, public.orders from anon, authenticated;
grant select on public.products to anon, authenticated;
grant insert, update, delete on public.products to authenticated;
grant insert (customer_name, phone, address, items) on public.orders to anon, authenticated;
grant select, delete on public.orders to authenticated;
grant update (status) on public.orders to authenticated;

create policy "ver productos activos" on public.products for select to anon, authenticated
  using (active or (select auth.jwt()->'app_metadata'->>'role') = 'admin');
create policy "admin crea productos" on public.products for insert to authenticated
  with check ((select auth.jwt()->'app_metadata'->>'role') = 'admin');
create policy "admin edita productos" on public.products for update to authenticated
  using ((select auth.jwt()->'app_metadata'->>'role') = 'admin')
  with check ((select auth.jwt()->'app_metadata'->>'role') = 'admin');
create policy "admin borra productos" on public.products for delete to authenticated
  using ((select auth.jwt()->'app_metadata'->>'role') = 'admin');

create policy "cualquiera hace pedidos" on public.orders for insert to anon, authenticated
  with check (status = 'nuevo');
create policy "admin ve pedidos" on public.orders for select to authenticated
  using ((select auth.jwt()->'app_metadata'->>'role') = 'admin');
create policy "admin actualiza pedidos" on public.orders for update to authenticated
  using ((select auth.jwt()->'app_metadata'->>'role') = 'admin')
  with check ((select auth.jwt()->'app_metadata'->>'role') = 'admin');
create policy "admin borra pedidos" on public.orders for delete to authenticated
  using ((select auth.jwt()->'app_metadata'->>'role') = 'admin');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('productos','productos', true, 5242880, array['image/jpeg','image/png','image/webp']);

create policy "admin ve fotos" on storage.objects for select to authenticated
  using (bucket_id = 'productos' and (select auth.jwt()->'app_metadata'->>'role') = 'admin');
create policy "admin sube fotos" on storage.objects for insert to authenticated
  with check (bucket_id = 'productos' and (select auth.jwt()->'app_metadata'->>'role') = 'admin');
create policy "admin borra fotos" on storage.objects for delete to authenticated
  using (bucket_id = 'productos' and (select auth.jwt()->'app_metadata'->>'role') = 'admin');

insert into public.products (name, category, description, price) values
('Labial mate (ejemplo)','Labios','Color intenso de larga duración.',28000),
('Base líquida (ejemplo)','Rostro','Cobertura media con acabado natural.',52000),
('Pestañina volumen (ejemplo)','Ojos','Define y da volumen sin grumos.',34000),
('Paleta de sombras (ejemplo)','Ojos','Doce tonos para día y noche.',65000),
('Sérum hidratante (ejemplo)','Cuidado de la piel','Hidratación ligera para uso diario.',48000),
('Protector solar FPS 50 (ejemplo)','Cuidado de la piel','Textura ligera, no grasosa.',58000);
