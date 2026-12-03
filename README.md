# Stockroom – Inventory Management (Cloudflare Pages + D1)

Structure:
- public/index.html          the app (frontend)
- functions/api/[[path]].js  the backend API (login, register, items CRUD)
- schema.sql                 database tables (also auto-created on first request)

## Deploy
1. Upload this whole folder to a GitHub repository (keep the folder structure).
2. Cloudflare dashboard > Storage & Databases > D1 > Create database (name: stockroom).
3. Workers & Pages > Create > Pages > Connect to Git > pick your repo.
   - Framework preset: None
   - Build command: (leave empty)
   - Build output directory: public
4. After the first deploy: your Pages project > Settings > Bindings > Add > D1 database
   - Variable name: DB   (must be exactly DB)
   - Database: stockroom
   Add it for both Production and Preview.
5. Deployments > Retry/redeploy the latest deployment. Open your .pages.dev link on any phone.
