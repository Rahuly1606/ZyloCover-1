# Using external weather data (simulated prototype)

Provider `source: live` means the observation was acquired externally, not that it came from a station or that any real money moves. Open-Meteo rain and heat are gridded model output; its air-quality fallback is CAMS global model particulate matter. OpenAQ aggregates station PM measurements. The 72-hour forecast is advisory, uses model data and has no code path to observation ingestion or payouts. Free Open-Meteo service is for non-commercial use; attribute Open-Meteo and CAMS. Check provider terms before wider use.

## Geography

See [work area coverage](work-areas.md) for directory sources, actual scheduled locations and calibration. Forecasts can query a listed location even before its first scheduled observation.

## Running with the hosted database

Run `npm ci --prefix backend` after updating the project. Set `WEATHER_INGEST_ENABLED=true` and `WEATHER_INGEST_LEADER=true` in the ignored root `.env` **only on a dedicated demo database and its sole writer**. `OPENAQ_API_KEY` is optional and belongs in that same private file; without a key, CAMS is used for eligible AQI windows. The forecast route is available to authenticated users independently of the polling toggle.

From the project root, run `npm --prefix backend run ingest:once` with the scheduled writer stopped if you want a controlled trial. The command uses the MongoDB target in the root `.env` (or explicit shell settings); it does write events and can produce simulated payouts on enrolled demo policies. For hourly operation use `node tools/hosted.mjs backend`. The cron defaults to `10 * * * *` using `Asia/Kolkata`, with a startup run, two windows of backfill and a 30-minute lag. If multiple backend replicas run, set exactly one leader. The scheduled writer uses a renewable 90-second MongoDB lease and an in-process overlap guard. Keep one designated leader. Local Compose enables ingestion unless explicitly disabled. Hosted Compose and native servers require explicit opt-in. HTTP shutdown aborts fetches and stops scheduling before the database closes.

`created` and `duplicate` are distinct from `rejected`, `conflict` and `error`; missing inputs are `skipped`. A retry using revised model data or a different provider may return a conflict for a canonical window. It does not overwrite evidence or authorize a second payout. Credentials, raw request bodies and provider URLs are not printed by the job.

## Windows and provenance

Mongo windows align to IST civil time with UTC storage. Daily rain and PM records use midnight-to-midnight IST; heat uses non-overlapping 3-hour blocks. The stored observation timestamp is the window end. The scheduler waits at least 30 minutes after it. Rain uses 24 complete UTC-labeled model bins without filling gaps. Because Open-Meteo hourly precipitation is the *preceding* hour's accumulation and the grid is on UTC hours, these 24 physical intervals start and end 30 minutes before the nominal IST boundaries. This is an IST-bucketed model proxy, not a minute-exact local gauge total. Heat uses the minimum of three instant hourly samples, not proof of continuous conditions; heat straddling a block boundary can fail to trigger. Sample choices are identical in archive calibration. Missing values are never interpolated or treated as zeros by the app.

OpenAQ v3 uses radius discovery via `/v3/locations`, stationary sensor IDs cached for 24 hours, and `/v3/sensors/{id}/hours` with `datetime_from`, `datetime_to`, `limit`, and `page`. PM10 parameter ID is 1; PM2.5 is 2. Per hour we take the median of station values (one vote per station), then average the available hours. Each pollutant needs at least 16 of 24 good hours. If neither qualifies, the complete window can fall back to CAMS; station and model hours are not combined. OpenAQ requests are serial and honor server cooldowns.

The prototype uses PM-only CPCB sub-indices, not the official multi-pollutant index. One valid pollutant is enough for this prototype; the max of available sub-indices is used. The government table has open-ended severe concentrations (above PM2.5 250, PM10 430 µg/m³); it does not publish upper concentrations at AQI 500 there. For reproducibility we round averaged concentrations to integer µg/m³, extend the previous band's concentration width to 380/510 and cap at 500. Non-PM pollution can make official AQI higher. This is not a health advisory or actuarially certified coverage.

## References

[Open-Meteo Weather API](https://open-meteo.com/en/docs), [Open-Meteo Air Quality and CAMS attribution](https://open-meteo.com/en/docs/air-quality-api), [OpenAQ location reference](https://docs.openaq.org/api/operations/locations_get_v3_locations_get), [OpenAQ sensor hours](https://docs.openaq.org/api/operations/sensor_hourly_measurements_get_v3_sensors__sensors_id__hours_get), [OpenAQ pagination](https://docs.openaq.org/using-the-api/pagination), [Government of India National AQI breakpoint table](https://www.pib.gov.in/newsite/PrintRelease.aspx?relid=110654).
