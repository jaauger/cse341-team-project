import { describe, expect, test } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import seededSchedules from '../src/db/seeds/schedules.json' with { type: 'json' };

describe('Schedules API read operations', () => {
    test('returns all known seeded schedules', async () => {
        const response = await request(app).get('/api/schedules');

        expect(response.status).toBe(200);
        expect(Array.isArray(response.body)).toBe(true);
        expect(response.body).toHaveLength(seededSchedules.length);

        const knownSeed = seededSchedules[0];
        const returnedSchedule = response.body.find(
            (schedule) => schedule.id === knownSeed.id
        );

        expect(returnedSchedule).toMatchObject({
            id: knownSeed.id,
            tripId: knownSeed.tripId,
            departureTime: knownSeed.departureTime,
            arrivalTime: knownSeed.arrivalTime,
            daysOfWeek: knownSeed.daysOfWeek,
            status: knownSeed.status
        });
    });

    test('returns one known schedule by its numeric ID', async () => {
        const knownSeed = seededSchedules[0];
        const response = await request(app).get(`/api/schedules/${knownSeed.id}`);

        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({
            id: knownSeed.id,
            tripId: knownSeed.tripId,
            departureTime: knownSeed.departureTime,
            arrivalTime: knownSeed.arrivalTime,
            daysOfWeek: knownSeed.daysOfWeek,
            status: knownSeed.status
        });
    });

    test('returns 404 when the requested schedule ID does not exist', async () => {
        const response = await request(app).get('/api/schedules/999999');

        expect(response.status).toBe(404);
        expect(response.headers['content-type']).toContain('application/json');
        expect(response.body.message).toBe('Schedule not found');
    });
});