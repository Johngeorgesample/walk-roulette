# Walk Roulette

Pick 20, 40 or 60 minutes, spin, and get a random walking loop from where you're standing.

It's a static Vite + React app plus one Netlify function that hides the routing key. There's no framework server or database.

## Setup

You need Node 22.18+, the Netlify CLI (`npm i -g netlify-cli`) and a free [openrouteservice key](https://account.heigit.org).

```
npm install
cp .env.example .env
npm run dev
```

| Variable | Needed for |
|---|---|
| `ORS_API_KEY` | The app, locally and on Netlify |
| `LOC_SUBURB`, `LOC_CITY`, `LOC_PARK` | `npm run loops` only |

## Checks

- `npm test`: scoring, the re-roll rule, history storage and the proxy
- `npm run e2e`: the full flow at iPhone size with fake location and routes. Run `npx playwright install webkit chromium` first if it asks.
- `npm run loops`: draws 45 real loops to `out/loops.html`. Uses 45 of the 2,000 free daily requests.

## Deploy

```
netlify init
netlify env:set ORS_API_KEY your-key --secret --context production
netlify deploy --prod
```

Location only works over HTTPS, so test on a phone with the deployed site, not your computer's local address.

On the iPhone, open the site in Safari and choose Share > Add to Home Screen. Do this before saving walks: the home-screen app and Safari keep separate data. Safari can also clear data for sites you haven't opened in a while, so export a backup now and then.

## How loops are picked

Each spin asks for six loops of different lengths, because openrouteservice often overshoots. The app scores them on time, repeated path, busy roads, streets you've already walked and paths with no map details (`src/scoring.ts`), then shows the best one.

Limits worth knowing:

- Six requests per spin against a 40-per-minute limit means about six spins a minute for everyone using the key. The function also allows each IP address six spins a minute.
- Roads with a mapped sidewalk are reported as footways, so busy-road distance can be too low.
- Some paths in OpenStreetMap don't exist. Use "Block a street" on the map to avoid them.
- A block covers a small circle around each tap. Tap each stretch of a long street.

## Privacy

History, blocked places and settings stay on the device. Each spin sends the start point and nearby blocked places through the function to openrouteservice. The function doesn't store or log them. Map tiles come from OpenFreeMap, which sees which map areas you view.
