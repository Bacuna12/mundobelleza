# Mundobelleza
Tienda de cosméticos: HTML y JavaScript sin paso de compilación, Supabase y Cloudflare Workers.

- `public/` sitio (tienda en `/`, panel en `/admin`)
- `public/config.js` número de WhatsApp
- `supabase/migrations/` esquema de la base de datos

Publicar: en Cloudflare, Workers & Pages → Create → importar este repositorio (sin comando de build).

## Carga de productos (admin)
- Excel/CSV: plantilla en `public/plantilla-productos.xlsx` (lector: `public/vendor/read-excel-file.min.js`, licencia MIT).
- Código de barras: nombre y foto desde Open Beauty Facts / Open Food Facts; escáner con la cámara (Chrome en Android).

## Búsqueda de fotos en internet (admin)
`src/worker.js` sirve la tienda y una API solo para administradores (`/api/estado`, `/api/fotos`, `/api/imagen`).
Necesita el secreto `SERPER_API_KEY` (Cloudflare → Workers & Pages → mundobelleza → Settings → Variables and Secrets).
Sin la clave, el panel usa solo Open Beauty Facts. Para probar en local: `.dev.vars` con `SERPER_API_KEY=...` y `npx wrangler dev`.
