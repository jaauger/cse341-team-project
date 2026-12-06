import { describe, expect, test } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import seededSchedules from '../src/db/seeds/schedules.json' with { type: 'json' };
import seededTrips from '../src/db/seeds/trips.json' with { type: 'json' };

describe('Schedules and Trips relationship operations', () => {
    test('known schedule references a real seeded trip', async () => {
        const knownSchedule = seededSchedules[0];
        const expectedTrip = seededTrips.find(
            (trip) => trip.id === knownSchedule.tripId
        );

        expect(expectedTrip).toBeDefined();

        const tripResponse = await request(app)
            .get(`/api/trips/${knownSchedule.tripId}`);

        expect(tripResponse.status).toBe(200);
        expect(tripResponse.body.id).toBe(knownSchedule.tripId);
        expect(tripResponse.body.name).toBe(expectedTrip.name);
    });

    test('returns only schedules connected to the selected trip', async () => {
        const selectedTripId = seededSchedules[0].tripId;
        const expectedScheduleIds = seededSchedules
            .filter((schedule) => schedule.tripId === selectedTripId)
            .map((schedule) => schedule.id);

        const response = await request(app)
            .get(`/api/trips/${selectedTripId}/schedules`);

        expect(response.status).toBe(200);
        expect(Array.isArray(response.body)).toBe(true);
        expect(response.body).toHaveLength(expectedScheduleIds.length);
        expect(
            response.body.every((schedule) => schedule.tripId === selectedTripId)
        ).toBe(true);
        expect(response.body.map((schedule) => schedule.id)).toEqual(
            expect.arrayContaining(expectedScheduleIds)
        );
    });

    test('returns an empty array for a trip with no matching schedules', async () => {
        const response = await request(app)
            .get('/api/trips/nonexistent-trip/schedules');

        expect(response.status).toBe(200);
        expect(response.body).toEqual([]);
    });

    test('rejects an invalid month query parameter with status 400', async () => {
        const selectedTripId = seededSchedules[0].tripId;
        const response = await request(app)
            .get(`/api/trips/${selectedTripId}/schedules?month=13`);

        expect(response.status).toBe(400);
        expect(typeof response.body.error).toBe('string');
    });
});