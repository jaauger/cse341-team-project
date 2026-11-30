import { beforeEach, describe, expect, test } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { getDb } from '../src/db/connect.js';

async function seedTrips() {
    const db = getDb();

    if (db.databaseName !== 'kizuna-rail-test') {
        throw new Error('Test database required.');
    }

    const trips = Array.from({ length: 12 }, (_, index) => ({
        id: `TEST-${String(index + 1).padStart(2, '0')}`,
        name: `Trip ${String(index + 1).padStart(2, '0')}`,
        region: index < 4 ? 'central' : index < 8 ? 'hokkaido' : 'kansai',
        bestSeason: index < 4 ? 'autumn' : index < 8 ? 'winter' :
            index % 2 === 0 ? 'spring' : 'autumn',
        startStation: 'unazuki',
        endStation: 'keyakidaira',
        duration: '2 hours',
        distance: 20,
        description: 'Automated test trip',
        highlights: [],
        operatingMonths: [1, 2, 3]
    }));

    await db.collection('trips').deleteMany({});
    await db.collection('trips').insertMany(trips.reverse());
}

describe('GET /api/trips', () => {
    beforeEach(async () => {
        await seedTrips();
    });

    test('returns default pagination metadata', async () => {
        const response = await request(app).get('/api/trips');

        expect(response.status).toBe(200);
        expect(Array.isArray(response.body.trips)).toBe(true);
        expect(response.body.pagination.currentPage).toBe(1);
        expect(response.body.pagination.itemsPerPage).toBe(10);
        expect(response.body.trips).toHaveLength(10);
        expect(response.body.pagination.totalItems).toBe(12);
        expect(response.body.pagination.totalPages).toBe(2);
        expect(response.body.pagination.hasNextPage).toBe(true);
        expect(response.body.pagination.hasPreviousPage).toBe(false);
    });

    test('supports a custom page size', async () => {
        const response = await request(app)
            .get('/api/trips?page=1&limit=2');

        expect(response.status).toBe(200);
        expect(response.body.pagination.currentPage).toBe(1);
        expect(response.body.pagination.itemsPerPage).toBe(2);
        expect(response.body.trips).toHaveLength(2);
        expect(response.body.pagination.totalPages).toBe(6);
    });

    test.each([
        'page=0',
        'page=-1',
        'page=abc',
        'page=1.5',
        'limit=0',
        'limit=51',
        'limit=abc',
        'page=1&page=2',
        'region=kansai&region=central',
        'limit=1&limit=2',
        'season=spring&season=winter'
    ])('rejects invalid parameter: %s', async (query) => {
        const response = await request(app)
            .get(`/api/trips?${query}`);

        expect(response.status).toBe(400);
        expect(typeof response.body.error).toBe('string');
    });

    test.each([
        ['region=hokkaido', ['TEST-05', 'TEST-06', 'TEST-07', 'TEST-08']],
        ['season=spring', ['TEST-09', 'TEST-11']],
        ['region=kansai&season=autumn', ['TEST-10', 'TEST-12']]
    ])('returns matching trips for %s', async (query, expectedIds) => {
        const response = await request(app).get(`/api/trips?${query}`);

        expect(response.status).toBe(200);
        expect(response.body.trips.map(trip => trip.id)).toEqual(expectedIds);
        expect(response.body.pagination.totalItems).toBe(expectedIds.length);
    });

    test('returns ordered trips without duplicates across pages', async () => {
        const first = await request(app).get('/api/trips?page=1');
        const second = await request(app).get('/api/trips?page=2');

        expect(first.status).toBe(200);
        expect(second.status).toBe(200);

        const ids = [
            ...first.body.trips.map(trip => trip.id),
            ...second.body.trips.map(trip => trip.id)
        ];

        expect(ids).toEqual(
            Array.from({ length: 12 }, (_, index) =>
                `TEST-${String(index + 1).padStart(2, '0')}`)
        );

        expect(second.body.trips).toHaveLength(2);
        expect(second.body.pagination.currentPage).toBe(2);
        expect(second.body.pagination.hasNextPage).toBe(false);
        expect(second.body.pagination.hasPreviousPage).toBe(true);
    });

    test('calculates pagination using filtered trips', async () => {
        const response = await request(app)
            .get('/api/trips?region=kansai&page=2&limit=2');

        expect(response.status).toBe(200);
        expect(response.body.trips.map(trip => trip.id))
            .toEqual(['TEST-11', 'TEST-12']);

        expect(response.body.pagination).toEqual({
            totalItems: 4,
            totalPages: 2,
            currentPage: 2,
            itemsPerPage: 2,
            hasNextPage: false,
            hasPreviousPage: true
        });
    });

    test('returns correct metadata when filters match no trips', async () => {
        const response = await request(app)
            .get('/api/trips?region=hokkaido&season=spring');

        expect(response.status).toBe(200);
        expect(response.body.trips).toEqual([]);
        expect(response.body.pagination.totalItems).toBe(0);
        expect(response.body.pagination.totalPages).toBe(0);
        expect(response.body.pagination.hasNextPage).toBe(false);
        expect(response.body.pagination.hasPreviousPage).toBe(false);
    });

    test('returns available filters from the entire collection', async () => {
        const response = await request(app)
            .get('/api/trips?region=hokkaido&limit=1');

        expect(response.status).toBe(200);
        expect(response.body.trips).toHaveLength(1);

        expect(response.body.availableFilters).toEqual({
            regions: ['central', 'hokkaido', 'kansai'],
            seasons: ['autumn', 'spring', 'winter']
        });

        expect(response.body.query.filters).toEqual({
            region: 'hokkaido'
        });
    });

    test('returns an empty array for an out-of-range page', async () => {
        const response = await request(app)
            .get('/api/trips?page=3&limit=10');

        expect(response.status).toBe(200);
        expect(response.body.trips).toEqual([]);
        expect(response.body.pagination.totalItems).toBe(12);
        expect(response.body.pagination.totalPages).toBe(2);
        expect(response.body.pagination.currentPage).toBe(3);
        expect(response.body.pagination.hasNextPage).toBe(false);
    });


});
