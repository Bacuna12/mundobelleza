alter table public.products
  add column barcode text check (barcode ~ '^[0-9]{6,14}$');
create unique index products_barcode_key on public.products (barcode);
