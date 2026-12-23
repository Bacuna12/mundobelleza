# Mundobelleza
Tienda de cosméticos: HTML y JavaScript sin paso de compilación, Supabase y Cloudflare Workers.

- `public/` sitio (tienda en `/`, panel en `/admin`)
- `public/config.js` número de WhatsApp
- `supabase/migrations/` esquema de la base de datos

Publicar: en Cloudflare, Workers & Pages → Create → importar este repositorio (sin comando de build).

## Carga de productos (admin)
- Excel/CSV: plantilla en `public/plantilla-productos.xlsx` (lector: `public/vendor/read-excel-file.min.js`, licencia MIT).
- Código de barras: nombre y foto desde Open Beauty Facts / Open Food Facts; escáner con la cámara (Chrome en Android).
