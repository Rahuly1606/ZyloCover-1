# Work locations in India

Use **Find your city** on the landing page to browse locations. In **Work profile**, choose a featured city or open **Search all cities and towns**, select the actual work area and save. Search also works in the forecast, weekly calculator and operator simulator. The location preview on the landing page does not change the account. Changing the forecast location does not change coverage.

## Directory

The checked-in directory contains 7,330 Indian entries from the [GeoNames cities500 dataset](https://download.geonames.org/export/dump/) and state names from admin1CodesASCII. It includes city, town and other populated-place records. The list describes geography, not a platform's operating areas or verified worker presence. Verify the state when names repeat. A location label can include a state and numeric GeoNames identifier to disambiguate duplicates.

GeoNames supplies the source data under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The import filters to India, adds common alternate spellings and retains available Indic-script aliases. The original four pilot coordinates remain unchanged for existing policy and weather records. To regenerate from downloaded files run `python tools/import-india.py cities500.zip admin1CodesASCII.txt` at the repository root. Review coordinate and key changes against persisted policies before publishing a refresh.

`GET /api/v1/environment/areas?q=Gurgaon&page=1` returns up to 40 matches and the full count. The API validates exact selected labels against its own registry. User input cannot set arbitrary coordinates or provider URLs.

## Data and availability

- Forecasts fetch the selected location on demand. Requests for the same location share a fetch. The 30-minute cache is bounded. The default API requires both weather and air-quality data. The worker screen requests `partial=1` so it can show the available feed if the other fails. Missing hourly points remain unavailable. Partial data is retried after one minute on the next server request.
- Scheduled observation requests group up to eight locations at a time. The original four cities, enabled worker profiles and unexpired active policies determine the list. The history shown on Local conditions starts after the next successful collection.
- Local Compose enables ingestion by default. Hosted or native operation requires `WEATHER_INGEST_ENABLED=true` and one designated leader. When enabled, the archive worker checks for new work areas every five minutes and processes up to four per pass. It retries failed areas after an hour and refreshes successful archives after 30 days. Quotas and missing data can delay results.
- Weekly comparisons without local calibration use the highest pilot frequency for each missing peril and its highest saved multiplier. They are provisional. New cities need adequate local history for covered rain and heat before activation. AQI can still use an explicitly labeled assumption. The existing loss-ratio and replay checks also apply. Legacy Shift rates remain limited to their saved city tables.
- The operator risk watch groups monitored locations into pages of eight. Administering a city in the simulator cannot create an approved premium or measured weather record.

## Verification

Run `node --test backend/test/work-areas.test.js` with a local disposable MongoDB test binary available. Run `node tools/browser/areas.mjs` after installing browser dependencies. Set `LIVE_FORECAST=1` to require actual provider data on the forecast page. Live checks can fail if the provider or internet connection is unavailable.

The directory test covers every coordinate and search page. Live verification sampled Warangal and Guwahati. A disposable replica set recorded 30 observations for five cities including Warangal, with no errors or rejected readings. Warangal had 1,826 valid rain and heat days and 1,592 valid AQI days. The Lite quote passed the local-history check. Guwahati returned a live 72-hour forecast in Chromium. These checks do not establish live service quality in every listed location.

The expanded release passed 141 backend tests, 61 frontend tests, both ESLint runs, the frontend production build and the local Docker smoke test. The build reported bundle size and dependency annotation warnings. The isolated verification containers were stopped afterward.

[Desktop directory](screenshots/work-areas/desktop.png) | [Mobile landing](screenshots/work-areas/mobile.png) | [Worker dashboard](screenshots/work-areas/worker.png) | [Guwahati forecast](screenshots/work-areas/forecast.png)
