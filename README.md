# Whether

A zero-cost web app that finds nearby towns with nice weather right now or later in the forecast.

## Included Files
- `index.html` — App layout and Leaflet map container
- `style.css` — Responsive styling
- `app.js` — Geocoding, Overpass nearby town lookup, Open-Meteo batch weather fetch, scoring, list & map rendering

## Free APIs Used (No Keys Required)
- **Open-Meteo Geocoding API** — Converts typed city/address to coordinates
- **OpenStreetMap Overpass API** — Finds nearby cities and towns within your radius
- **Open-Meteo Weather API** — Fetches current conditions and hourly forecast in a single batch call
- **Leaflet + OpenStreetMap** — Interactive map view

## How to Run Locally
Just double-click `index.html` to open it in your browser.

## Free Hosting Options
1. **GitHub Pages:** Push these files to a public repo, go to *Settings → Pages*, and deploy from `main`.
2. **Cloudflare Pages:** Drag-and-drop the folder or connect the repo for instant global HTTPS hosting.
3. **Netlify Drop:** Drag the `whether` folder onto app.netlify.com/drop.
