import { beforeEach, describe, expect, test } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { getDb } from '../src/db/connect.js';
import { createUser, hashPassword } from '../src/models/users.js';
import Role from '../src/models/schemas/roles.js';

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

const TEST_PASSWORD = 'TripTestPassword123!';

async function loginAs(roleName) {
    const db = getDb();

    if (db.databaseName !== 'kizuna-rail-test') {
        throw new Error('Test database required.');
    }

    const role = await Role.findOne({ name: roleName });

    expect(role).not.toBeNull();

    const email = `trip.${roleName}@example.com`;
    const passwordHash = await hashPassword(TEST_PASSWORD);

    await createUser({
        displayName: `Trip Test ${roleName}`,
        username: email,
        email,
        passwordHash,
        role: role._id
    });

    const agent = request.agent(app);

    const response = await agent
        .post('/api/auth/login')
        .send({
            email,
            password: TEST_PASSWORD
        });

    expect(response.status).toBe(200);
    expect(response.body.user.role).toBe(roleName);

    return agent;
}

const UPDATE_TRIP_PAYLOAD = {
    name: 'Alpine Panorama Express',
    startStation: 'nagoya',
    endStation: 'toyama',
    region: 'central',
    duration: '4.5 hours',
    distance: 200
};

async function findSavedTrip(id) {
    return getDb().collection('trips').findOne({ id });
}

describe('PUT /api/trips/:id', () => {
    test('allows an administrator to update a trip', async () => {
        const agent = await loginAs('admin');

        const original = await findSavedTrip('alpine-panorama');
        expect(original.distance).toBe(180);

        const response = await agent
            .put('/api/trips/alpine-panorama')
            .send(UPDATE_TRIP_PAYLOAD);

        expect(response.status).toBe(200);
        expect(response.body.distance).toBe(200);

        const saved = await findSavedTrip('alpine-panorama');

        expect(saved.distance).toBe(200);
    });

    test.each([
        ['missing name', { name: '' }, 'Missing required trip fields.'],
        ['negative distance', { distance: -1 }, 'Distance must be a positive number.']
    ])('rejects an update with %s', async (_label, changes, message) => {
        const agent = await loginAs('admin');
        const original = await findSavedTrip('alpine-panorama');

        const response = await agent
            .put('/api/trips/alpine-panorama')
            .send({ ...UPDATE_TRIP_PAYLOAD, ...changes });

        expect(response.status).toBe(400);
        expect(response.body.message).toBe(message);

        const saved = await findSavedTrip('alpine-panorama');

        expect(saved).toEqual(original);
    });

    test('returns 404 when updating a nonexistent trip', async () => {
        const agent = await loginAs('admin');

        const response = await agent
            .put('/api/trips/nonexistent-trip')
            .send(UPDATE_TRIP_PAYLOAD);

        expect(response.status).toBe(404);
        expect(response.body.message).toBe('Trip not found.');

        expect(await findSavedTrip('nonexistent-trip')).toBeNull();
    });

    test.each([
        ['signed-out visitor', null, 401],
        ['customer', 'customer', 403]
    ])('blocks updates by a %s', async (_label, role, status) => {
        const client = role
            ? await loginAs(role)
            : request(app);

        const original = await findSavedTrip('alpine-panorama');

        const response = await client
            .put('/api/trips/alpine-panorama')
            .send(UPDATE_TRIP_PAYLOAD);

        expect(response.status).toBe(status);

        const saved = await findSavedTrip('alpine-panorama');

        expect(saved).toEqual(original);
    });
});

describe('DELETE /api/trips/:id', () => {
    beforeEach(() => {
        expect(getDb().databaseName).toBe('kizuna-rail-test');
    });

    test('allows an administrator to delete a trip', async () => {
        const agent = await loginAs('admin');
        const tripId = 'alpine-panorama';

        const original = await findSavedTrip(tripId);
        expect(original).not.toBeNull();

        const schedules = await getDb()
            .collection('schedules')
            .find({ tripId })
            .toArray();

        expect(schedules.length).toBeGreaterThan(0);

        const scheduleIds = schedules.map(schedule => schedule.id);

        const response = await agent
            .delete(`/api/trips/${tripId}`);

        expect(response.status).toBe(204);
        expect(response.text).toBe('');

        expect(await findSavedTrip(tripId)).toBeNull();

        const unassignedCount = await getDb()
            .collection('schedules')
            .countDocuments({
                id: { $in: scheduleIds },
                tripId: 'unassigned'
            });

        expect(unassignedCount).toBe(scheduleIds.length);
    });

    test('returns 404 when deleting a nonexistent trip', async () => {
        const agent = await loginAs('admin');

        const response = await agent
            .delete('/api/trips/nonexistent-trip');

        expect(response.status).toBe(404);
        expect(response.body.message).toBe('Trip not found.');

        expect(await findSavedTrip('nonexistent-trip')).toBeNull();
    });

    test.each([
        ['signed-out visitor', null, 401],
        ['customer', 'customer', 403]
    ])('blocks deletion by a %s', async (_label, role, status) => {
        const client = role
            ? await loginAs(role)
            : request(app);

        const original = await findSavedTrip('alpine-panorama');
        expect(original).not.toBeNull();

        const response = await client
            .delete('/api/trips/alpine-panorama');

        expect(response.status).toBe(status);

        const saved = await findSavedTrip('alpine-panorama');

        expect(saved).toEqual(original);
    });
});

const CREATE_TRIP_PAYLOAD = {
    name: 'Automated Test Express',
    startStation: 'nagoya',
    endStation: 'toyama',
    region: 'central',
    duration: '3 hours',
    distance: 150,
    operatingMonths: [4, 5, 6],
    imageUrl: '/images/routes/alpine-panorama.png',
    bestSeason: 'spring',
    description: 'A trip created during automated testing.',
    highlights: ['Mountain views']
};

describe('POST /api/trips', () => {
    beforeEach(() => {
        expect(getDb().databaseName).toBe('kizuna-rail-test');
    });

    test('allows an administrator to create a trip', async () => {
        const agent = await loginAs('admin');

        const collection = getDb().collection('trips');
        const originalCount = await collection.countDocuments();

        const response = await agent
            .post('/api/trips')
            .send({
                ...CREATE_TRIP_PAYLOAD,
                id: 'client-provided-id'
            });

        expect(response.status).toBe(201);
        expect(response.body).toMatchObject(CREATE_TRIP_PAYLOAD);
        expect(typeof response.body.id).toBe('string');
        expect(response.body.id).toBeTruthy();
        expect(response.body.id).not.toBe('client-provided-id');

        expect(await findSavedTrip('client-provided-id')).toBeNull();

        const saved = await findSavedTrip(response.body.id);

        expect(saved).not.toBeNull();
        expect(saved).toMatchObject(CREATE_TRIP_PAYLOAD);

        expect(await collection.countDocuments())
            .toBe(originalCount + 1);
    });

    test.each([
        ['missing name', { name: undefined },
            'Missing or invalid required trip fields.'],

        ['negative distance', { distance: -1 },
            'Distance must be a positive number.'],

        ['distance as a string', { distance: '150' },
            'Distance must be a positive number.'],

        ['empty operating months', { operatingMonths: [] },
            'Operating months must contain valid months (1-12).'],

        ['invalid operating month', { operatingMonths: [4, 13] },
            'Operating months must contain valid months (1-12).'],

        ['nonexistent station', { startStation: 'nonexistent-station' },
            'Start and end stations must exist.'],

        ['invalid highlights', { highlights: 'Mountain views' },
            'Invalid optional trip fields.']
    ])('rejects creation with %s', async (_label, changes, message) => {
        const agent = await loginAs('admin');
        const collection = getDb().collection('trips');
        const originalCount = await collection.countDocuments();

        const response = await agent
            .post('/api/trips')
            .send({ ...CREATE_TRIP_PAYLOAD, ...changes });

        expect(response.status).toBe(400);
        expect(response.body.message).toBe(message);

        expect(await collection.countDocuments())
            .toBe(originalCount);

        expect(await collection.findOne({
            name: CREATE_TRIP_PAYLOAD.name
        })).toBeNull();
    });

    test.each([
        ['signed-out visitor', null, 401,
            'Authentication required.'],

        ['customer', 'customer', 403,
            'Access denied. Insufficient permissions.']
    ])('blocks creation by a %s', async (_label, role, status, message) => {
        const client = role
            ? await loginAs(role)
            : request(app);

        const collection = getDb().collection('trips');
        const originalCount = await collection.countDocuments();

        const response = await client
            .post('/api/trips')
            .send(CREATE_TRIP_PAYLOAD);

        expect(response.status).toBe(status);
        expect(response.body.message).toBe(message);

        expect(await collection.countDocuments())
            .toBe(originalCount);

        expect(await collection.findOne({
            name: CREATE_TRIP_PAYLOAD.name
        })).toBeNull();
    });
});
