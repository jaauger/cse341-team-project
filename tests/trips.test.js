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
        distance: (12 - index) * 10,
        description: index === 10 ? 'Scenic bridges (express)' :
            index === 8 ? 'Scenic bridges' : 'Automated test trip',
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

    test.each([
        [1, 1, 12, true],
        [50, 12, 1, false]
    ])('accepts a page size of %i', async (
        limit, expectedLength, totalPages, hasNextPage
    ) => {
        const response = await request(app)
            .get('/api/trips')
            .query({ limit });

        expect(response.status).toBe(200);
        expect(response.body.trips).toHaveLength(expectedLength);

        expect(response.body.pagination).toEqual({
            totalItems: 12,
            totalPages,
            currentPage: 1,
            itemsPerPage: limit,
            hasNextPage,
            hasPreviousPage: false
        });
    });

    test('normalizes whitespace in keyword searches', async () => {
        const response = await request(app)
            .get('/api/trips')
            .query({ search: '  bridges  ' });

        expect(response.status).toBe(200);

        expect(response.body.trips.map(trip => trip.id))
            .toEqual(['TEST-09', 'TEST-11']);

        expect(response.body.query.search).toBe('bridges');
        expect(response.body.pagination.totalItems).toBe(2);
    });

    test('treats empty search and all filters as unfiltered', async () => {
        const response = await request(app)
            .get('/api/trips')
            .query({
                search: '   ',
                region: 'all',
                season: 'all'
            });

        expect(response.status).toBe(200);
        expect(response.body.trips).toHaveLength(10);
        expect(response.body.pagination.totalItems).toBe(12);

        expect(response.body.query).toEqual({
            search: '',
            filters: {},
            sortBy: 'name',
            sortOrder: 'asc'
        });
    });

    test('returns a partial final page with combined filters', async () => {
        const response = await request(app)
            .get('/api/trips')
            .query({
                search: 'Trip',
                region: 'central',
                season: 'autumn',
                page: 2,
                limit: 3
            });

        expect(response.status).toBe(200);

        expect(response.body.trips.map(trip => trip.id))
            .toEqual(['TEST-04']);

        expect(response.body.pagination).toEqual({
            totalItems: 4,
            totalPages: 2,
            currentPage: 2,
            itemsPerPage: 3,
            hasNextPage: false,
            hasPreviousPage: true
        });
    });

    test('returns complete metadata when a keyword matches no trips', async () => {
        const response = await request(app)
            .get('/api/trips')
            .query({ search: 'nonexistent-keyword', limit: 3 });

        expect(response.status).toBe(200);
        expect(response.body.trips).toEqual([]);

        expect(response.body.pagination).toEqual({
            totalItems: 0,
            totalPages: 0,
            currentPage: 1,
            itemsPerPage: 3,
            hasNextPage: false,
            hasPreviousPage: false
        });
    });

    test('preserves secondary ID ordering across pages', async () => {
        const expected = await getDb()
            .collection('trips')
            .find({ region: 'central' })
            .sort({ _id: 1 })
            .toArray();

        expect(expected).toHaveLength(4);

        const first = await request(app)
            .get('/api/trips')
            .query({ region: 'central', sortBy: 'region', page: 1, limit: 2 });

        const second = await request(app)
            .get('/api/trips')
            .query({ region: 'central', sortBy: 'region', page: 2, limit: 2 });

        expect(first.status).toBe(200);
        expect(second.status).toBe(200);

        const ids = [
            ...first.body.trips.map(trip => trip.id),
            ...second.body.trips.map(trip => trip.id)
        ];

        expect(ids).toEqual(expected.map(trip => trip.id));
        expect(new Set(ids).size).toBe(4);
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
        'season=spring&season=winter',
        'search=steam&search=train',
        `search=${'a'.repeat(51)}`,
        'sortBy=password',
        'sortOrder=random',
        'sortBy=name&sortBy=distance'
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

    test.each([
        ['TRIP 11', ['TEST-11']],
        ['bridges', ['TEST-09', 'TEST-11']],
        ['(express)', ['TEST-11']],
        ['.*', []]
    ])('supports literal keyword searching: %s', async (search, expectedIds) => {
        const response = await request(app)
            .get('/api/trips')
            .query({ search });

        expect(response.status).toBe(200);
        expect(response.body.trips.map(trip => trip.id)).toEqual(expectedIds);
        expect(response.body.pagination.totalItems).toBe(expectedIds.length);
    });

    test.each([
        ['distance', 'asc', [10, 20, 30]],
        ['distance', 'desc', [120, 110, 100]]
    ])('sorts by %s in %s order', async (sortBy, sortOrder, expected) => {
        const response = await request(app)
            .get('/api/trips')
            .query({ sortBy, sortOrder, limit: 3 });

        expect(response.status).toBe(200);
        expect(response.body.trips.map(trip => trip.distance)).toEqual(expected);
        expect(response.body.query.sortBy).toBe(sortBy);
        expect(response.body.query.sortOrder).toBe(sortOrder);
    });

    test('combines search, filters, sorting and pagination', async () => {
        const response = await request(app)
            .get('/api/trips')
            .query({
                search: 'bridges',
                region: 'kansai',
                season: 'spring',
                sortBy: 'distance',
                sortOrder: 'asc',
                page: 2,
                limit: 1
            });

        expect(response.status).toBe(200);
        expect(response.body.trips.map(trip => trip.id))
            .toEqual(['TEST-09']);

        expect(response.body.pagination.totalItems).toBe(2);
        expect(response.body.pagination.totalPages).toBe(2);
        expect(response.body.pagination.currentPage).toBe(2);
    });

    test.each([
        ['asc', ['TEST-01', 'TEST-02', 'TEST-03']],
        ['desc', ['TEST-12', 'TEST-11', 'TEST-10']]
    ])('sorts by name in %s order', async (sortOrder, expectedIds) => {
        const response = await request(app)
            .get('/api/trips')
            .query({ sortBy: 'name', sortOrder, limit: 3 });

        expect(response.status).toBe(200);
        expect(response.body.trips.map(trip => trip.id)).toEqual(expectedIds);
    });

    test.each([
        ['asc', ['central', 'hokkaido', 'kansai']],
        ['desc', ['kansai', 'hokkaido', 'central']]
    ])('sorts by region in %s order', async (sortOrder, expectedRegions) => {
        const response = await request(app)
            .get('/api/trips')
            .query({ sortBy: 'region', sortOrder, limit: 12 });

        expect(response.status).toBe(200);
        expect(response.body.trips.map(trip => trip.region))
            .toEqual(expectedRegions.flatMap(region => Array(4).fill(region)));
    });
});

describe('Trips API read operations', () => {
    test('returns all known seeded trips', async () => {
        const response = await request(app)
            .get('/api/trips');
        expect(response.status).toBe(200);
        expect(response.body.trips).toHaveLength(6);
        expect(response.body.pagination.totalItems).toBe(6);

        const tripIds = response.body.trips.map(trip => trip.id);

        expect(tripIds).toEqual(expect.arrayContaining([
            'alpine-panorama',
            'coastal-breeze',
            'sakura-valley',
            'gorge-explorer',
            'winter-wetlands',
            'romantic-gorge'
        ]));

        const alpineTrip = response.body.trips.find(
            trip => trip.id === 'alpine-panorama'
        );

        expect(alpineTrip).toMatchObject({
            name: 'Alpine Panorama Express',
            region: 'central',
            distance: 180
        });
    });

    test('returns a known trip by its application ID', async () => {
        const response = await request(app)
            .get('/api/trips/alpine-panorama');

        expect(response.status).toBe(200);

        expect(response.body).toMatchObject({
            id: 'alpine-panorama',
            name: 'Alpine Panorama Express',
            region: 'central',
            startStation: 'nagoya',
            endStation: 'toyama',
            distance: 180
        });
    });
    test('returns 404 when the trip does not exist', async () => {
        const response = await request(app)
            .get('/api/trips/nonexistent-trip');

        expect(response.status).toBe(404);

        expect(response.headers['content-type'])
            .toContain('application/json');

        expect(response.body.message).toBe('Trip not found');
    });
});
