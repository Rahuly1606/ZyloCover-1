import { createHash } from 'node:crypto';
import { Event, eventDTO } from '../models/Event.js';
import { inspectObservation, observationInput } from '../validation/events.js';
import { ApiError } from '../utils/api.js';
import { transaction } from '../utils/transaction.js';
import { allow, missing, needProfile, page } from './plans.js';
import { advanceEvent, afterVerified, recordReceipt } from './eventPipeline.js';

function conflict() {
  return new ApiError(
    409,
    'EVENT_CONFLICT',
    'This source already supplied a different reading for this type, city and window start.',
  );
}
function sameReading(row, reading, origin, end) {
  return (
    row.value === reading.value &&
    row.unit === reading.unit &&
    row.durationHours === reading.durationHours &&
    row.aggregation === reading.aggregation &&
    row.windowEnd.getTime() === end.getTime() &&
    (row.providerId ?? null) === origin.providerId
  );
}
async function ingest(raw, origin) {
  // Structural parsing also applies to internal adapters. The caller cannot
  // slip source, verification state, severity or payment instructions into this object.
  const reading = observationInput.parse(raw);
  const issues = inspectObservation(reading, new Date());
  const windowEnd = new Date(reading.timestamp),
    windowStart = new Date(windowEnd.getTime() - reading.durationHours * 3_600_000);
  const key = { type: reading.type, city: reading.city, windowStart, source: origin.source };
  const canonical = !issues.length;
  const rejectionFingerprint = canonical
    ? undefined
    : createHash('sha256')
        .update(
          JSON.stringify([
            reading.type,
            reading.city,
            windowEnd.getTime(),
            reading.value,
            reading.unit,
            reading.durationHours,
            reading.aggregation,
            origin.source,
            origin.providerId,
            issues.map((x) => x.code),
          ]),
        )
        .digest('hex');
  const match = canonical ? { ...key, canonical: true } : { rejectionFingerprint };
  function existing(row) {
    if (!sameReading(row, reading, origin, windowEnd)) throw conflict();
    return { id: row._id, duplicate: true };
  }
  let result;
  try {
    result = await transaction(async (session) => {
      const prior = await Event.findOne(match).session(session).lean();
      if (prior) return existing(prior);
      const event = new Event({
        ...key,
        windowEnd,
        value: reading.value,
        unit: reading.unit,
        durationHours: reading.durationHours,
        aggregation: reading.aggregation,
        providerId: origin.providerId,
        canonical,
        rejectionFingerprint,
        rejectionReasons: issues,
        status: 'RECEIVED',
      });
      await recordReceipt(event, origin.actorId, session);
      if (issues.length) {
        await advanceEvent(event, 'REJECTED', issues[0].message, origin.actorId, session);
      } else {
        await advanceEvent(
          event,
          'VALIDATED',
          'Checked units, measurement range, time and observation window.',
          origin.actorId,
          session,
        );
        await advanceEvent(
          event,
          'VERIFIED',
          origin.source === 'simulated'
            ? 'Verified as an authenticated operator simulation.'
            : 'Verified against the configured provider and plausibility checks.',
          origin.actorId,
          session,
        );
      }
      return { id: event._id, duplicate: false };
    });
  } catch (err) {
    // The losing unique-index insert may be reported as E11000 rather than a
    // retryable write conflict. Compare the committed winner; never overwrite it.
    if (err.code !== 11000) throw err;
    const winner = await Event.findOne(match).lean();
    if (!winner) throw err;
    result = existing(winner);
  }
  if (issues.length)
    throw new ApiError(
      400,
      'OBSERVATION_REJECTED',
      issues[0].message,
      issues.map(({ field, code }) => ({ field, code, eventId: String(result.id) })),
    );
  const event = await afterVerified(result.id, origin.actorId);
  return { event: eventDTO(event), duplicate: result.duplicate };
}
export async function simulateEvent(actor, payload) {
  allow(actor, 'admin');
  return ingest(payload, { source: 'simulated', providerId: null, actorId: actor._id });
}
// Internal adapter factory, not a route: take the provider id from server
// configuration, and call the returned function ONLY with readings fetched by
// that adapter. A browser request never supplies its own provider or source.
export function createProviderIngest(configuredProviderId) {
  if (
    typeof configuredProviderId !== 'string' ||
    !/^[a-z][a-z0-9-]{0,63}$/.test(configuredProviderId)
  )
    throw new Error('A configured provider identifier is required');
  return (payload) =>
    ingest(payload, { source: 'live', providerId: configuredProviderId, actorId: null });
}
const orderFor = (sort) => ({
  windowEnd: sort === 'oldest' ? 1 : -1,
  _id: sort === 'oldest' ? 1 : -1,
});
export function listEvents(actor, query) {
  allow(actor, 'admin');
  const { page: pageNumber, limit, sort, ...filters } = query;
  return page(Event, filters, orderFor(sort), { page: pageNumber, limit }, (e) => eventDTO(e));
}
export async function getEvent(actor, id) {
  allow(actor, 'admin');
  const event = await Event.findById(id).lean();
  if (!event) throw missing('Observation');
  return eventDTO(event);
}
export function listConditions(actor, query) {
  const profile = needProfile(actor);
  const { page: pageNumber, limit, sort, type, source } = query;
  const filter = {
    city: profile.city,
    canonical: true,
    verifiedAt: { $ne: null },
    ...(type ? { type } : {}),
    ...(source ? { source } : {}),
  };
  return page(Event, filter, orderFor(sort), { page: pageNumber, limit }, (e) =>
    eventDTO(e, { worker: true }),
  );
}

// Reprocessing is no broader than simulator authorization. The writer only
// resumes persisted work; no client-supplied outcome, role or money is accepted.
export async function processEvent(actor, id) {
  allow(actor, 'admin');
  if (!(await Event.exists({ _id: id }))) throw missing('Observation');
  return eventDTO(await afterVerified(id, actor._id));
}
