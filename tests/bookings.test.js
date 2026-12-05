import { beforeAll, describe, expect, test } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../app.js';
import { getDb } from '../src/db/connect.js';
import { createUser, hashPassword } from '../src/models/users.js';
import Role from '../src/models/schemas/roles.js';

const TEST_PASSWORD = 'TestPassword123!';
const CUSTOMER_EMAIL = 'customer.test@example.com';
const OTHER_EMAIL = 'other@example.com';

let passwordHash;

beforeAll(async () => {
  passwordHash = await hashPassword(TEST_PASSWORD);
});

// Create a temporary user and establish an authenticated session.
async function loginAs(roleName, email = `${roleName}@example.com`) {
  const role = await Role.findOne({ name: roleName });

  expect(role).not.toBeNull();

  await createUser({
    displayName: `Test ${roleName}`,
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

// Insert controlled booking records into the temporary database.
async function seedBookings(count = 12) {
  const bookings = Array.from({ length: count }, (_, index) => ({
    id: `TEST-${String(index + 1).padStart(3, '0')}`,
    scheduleId: 1,
    tripId: 'test-trip',
    ticketClass: 'standard',
    selectedDay: 'monday',
    passengers: [
      {
        firstName: 'Test',
        lastName: 'Passenger',
        email: index % 2 === 0 ? CUSTOMER_EMAIL : OTHER_EMAIL,
        phone: ''
      }
    ],
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)),
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, index))
  }));

  await getDb().collection('bookings').insertMany(bookings);

  return bookings;
}

// Insert bookings with controlled ticket classes, dates, and ownership
// to verify filtering, UTC boundaries, pagination, and access control.
async function seedFilteredBookings() {
  const records = [
    ['FILTER-001', 'standard', '2026-11-09T23:59:59.999Z', CUSTOMER_EMAIL],
    ['FILTER-002', 'standard', '2026-11-10T00:00:00.000Z', CUSTOMER_EMAIL],
    ['FILTER-003', 'premium', '2026-11-10T08:00:00.000Z', OTHER_EMAIL],
    ['FILTER-004', 'standard', '2026-11-10T12:00:00.000Z', OTHER_EMAIL],
    ['FILTER-005', 'premium', '2026-11-10T23:59:59.999Z', CUSTOMER_EMAIL],
    ['FILTER-006', 'standard', '2026-11-11T00:00:00.000Z', CUSTOMER_EMAIL],
    ['FILTER-007', 'premium', '2026-11-11T12:00:00.000Z', OTHER_EMAIL],
    ['FILTER-008', 'standard', '2026-11-12T12:00:00.000Z', OTHER_EMAIL],
    ['FILTER-009', 'premium', '2026-11-12T18:00:00.000Z', CUSTOMER_EMAIL],
    ['FILTER-010', 'standard', '2026-11-13T00:00:00.000Z', CUSTOMER_EMAIL]
  ];

  const bookings = records.map(([id, ticketClass, date, email]) => ({
    id,
    scheduleId: 1,
    tripId: 'test-trip',
    ticketClass,
    selectedDay: 'monday',
    passengers: [
      {
        firstName: 'Test',
        lastName: 'Passenger',
        email,
        phone: ''
      }
    ],
    createdAt: new Date(date),
    updatedAt: new Date(date)
  }));

  await getDb().collection('bookings').insertMany(bookings);

  return bookings;
}

describe('GET /api/bookings', () => {
  test('uses the isolated test database for Mongoose', () => {
    expect(mongoose.connection.readyState).toBe(1);
    expect(mongoose.connection.name).toBe('kizuna-rail-test');
    expect(getDb().databaseName).toBe('kizuna-rail-test');
    expect(mongoose.connection.host).toBe('127.0.0.1');
  });

  test('rejects unauthenticated requests', async () => {
    const response = await request(app).get('/api/bookings');

    expect(response.status).toBe(401);
    expect(response.body.message).toBe('Authentication required.');
  });

  test('returns default pagination metadata for an administrator', async () => {
    const agent = await loginAs('admin');

    await seedBookings();

    const response = await agent.get('/api/bookings');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.body.bookings).toHaveLength(10);

    expect(response.body.pagination).toEqual({
      totalItems: 12,
      totalPages: 2,
      currentPage: 1,
      itemsPerPage: 10,
      hasNextPage: true,
      hasPreviousPage: false
    });
  });

  test('returns the remaining bookings on the second page', async () => {
    const agent = await loginAs('admin');

    await seedBookings();

    const response = await agent.get('/api/bookings?page=2');

    expect(response.status).toBe(200);
    expect(response.body.bookings).toHaveLength(2);

    expect(response.body.pagination).toEqual({
      totalItems: 12,
      totalPages: 2,
      currentPage: 2,
      itemsPerPage: 10,
      hasNextPage: false,
      hasPreviousPage: true
    });
  });

  test('supports custom page sizes', async () => {
    const agent = await loginAs('admin');

    await seedBookings();

    const response = await agent.get('/api/bookings?page=2&limit=5');

    expect(response.status).toBe(200);
    expect(response.body.bookings).toHaveLength(5);

    expect(response.body.pagination).toEqual({
      totalItems: 12,
      totalPages: 3,
      currentPage: 2,
      itemsPerPage: 5,
      hasNextPage: true,
      hasPreviousPage: true
    });
  });

  test('sorts bookings newest first', async () => {
    const agent = await loginAs('admin');

    await seedBookings(4);

    const response = await agent.get('/api/bookings');

    expect(response.status).toBe(200);

    expect(response.body.bookings.map(booking => booking.id)).toEqual([
      'TEST-004',
      'TEST-003',
      'TEST-002',
      'TEST-001'
    ]);
  });

  test('uses deterministic ordering when booking dates match', async () => {
    const agent = await loginAs('admin');

    await seedBookings(4);

    const collection = getDb().collection('bookings');

    await collection.updateMany({}, {
      $set: {
        createdAt: new Date('2026-01-01T00:00:00Z')
      }
    });

    const expected = await collection
      .find({})
      .sort({ _id: -1 })
      .toArray();

    const firstPage = await agent.get('/api/bookings?page=1&limit=2');
    const secondPage = await agent.get('/api/bookings?page=2&limit=2');

    expect(firstPage.status).toBe(200);
    expect(secondPage.status).toBe(200);

    const returnedIds = [
      ...firstPage.body.bookings,
      ...secondPage.body.bookings
    ].map(booking => booking.id);

    expect(returnedIds).toEqual(expected.map(booking => booking.id));
    expect(new Set(returnedIds).size).toBe(4);
  });

  test.each([49, 50])(
    'accepts a valid pagination limit of %i',
    async (limit) => {
      const agent = await loginAs('admin');

      await seedBookings(55);

      const response = await agent.get(`/api/bookings?limit=${limit}`);

      expect(response.status).toBe(200);
      expect(response.body.bookings).toHaveLength(limit);
      expect(response.body.pagination.itemsPerPage).toBe(limit);
      expect(response.body.pagination.totalItems).toBe(55);
    }
  );

  test('returns the correct error when the limit exceeds 50', async () => {
    const agent = await loginAs('admin');

    const response = await agent.get('/api/bookings?limit=51');

    expect(response.status).toBe(400);
    expect(response.body.error).toBe(
      'Page must be a positive integer and limit must be between 1 and 50.'
    );
  });

  test.each([
    'page=0',
    'page=-1',
    'page=1.5',
    'page=abc',
    'page=',
    'page=1e2',
    'page=0x10',
    'page=2.0',
    'page=1&page=2',
    'page=9007199254740992',
    'page=9007199254740991&limit=50',
    'limit=0',
    'limit=-1',
    'limit=1.5',
    'limit=abc',
    'limit=51',
    'limit=100',
    'limit=',
    'limit=1e1',
    'limit=0xA',
    'limit=2.0',
    'limit=1&limit=2'
  ])('rejects invalid pagination parameter: %s', async (query) => {
    const agent = await loginAs('admin');

    const response = await agent.get(`/api/bookings?${query}`);

    expect(response.status).toBe(400);
    expect(response.body).toHaveProperty('error');
  });

  test('returns correct metadata when no bookings exist', async () => {
    const agent = await loginAs('admin');

    const response = await agent.get('/api/bookings');

    expect(response.status).toBe(200);
    expect(response.body.bookings).toEqual([]);

    expect(response.body.pagination).toEqual({
      totalItems: 0,
      totalPages: 0,
      currentPage: 1,
      itemsPerPage: 10,
      hasNextPage: false,
      hasPreviousPage: false
    });
  });

  test('returns an empty array for an out-of-range page', async () => {
    const agent = await loginAs('admin');

    await seedBookings(12);

    const response = await agent.get('/api/bookings?page=3');

    expect(response.status).toBe(200);
    expect(response.body.bookings).toEqual([]);

    expect(response.body.pagination).toEqual({
      totalItems: 12,
      totalPages: 2,
      currentPage: 3,
      itemsPerPage: 10,
      hasNextPage: false,
      hasPreviousPage: true
    });
  });

  test('returns only bookings belonging to the authenticated customer', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedBookings();

    const response = await agent.get('/api/bookings');

    expect(response.status).toBe(200);
    expect(response.body.bookings).toHaveLength(6);
    expect(response.body.pagination.totalItems).toBe(6);

    expect(response.body.bookings.every(booking =>
      booking.passengers.some(passenger =>
        passenger.email === CUSTOMER_EMAIL
      )
    )).toBe(true);
  });

  test('restricts customer pagination counts to matching bookings', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedBookings();

    const firstPage = await agent.get('/api/bookings?page=1&limit=4');
    const secondPage = await agent.get('/api/bookings?page=2&limit=4');

    expect(firstPage.status).toBe(200);
    expect(secondPage.status).toBe(200);

    expect(firstPage.body.bookings).toHaveLength(4);
    expect(secondPage.body.bookings).toHaveLength(2);

    expect(firstPage.body.pagination).toEqual({
      totalItems: 6,
      totalPages: 2,
      currentPage: 1,
      itemsPerPage: 4,
      hasNextPage: true,
      hasPreviousPage: false
    });

    expect(secondPage.body.pagination).toEqual({
      totalItems: 6,
      totalPages: 2,
      currentPage: 2,
      itemsPerPage: 4,
      hasNextPage: false,
      hasPreviousPage: true
    });

    expect([
      ...firstPage.body.bookings,
      ...secondPage.body.bookings
    ].map(booking => booking.id)).toEqual([
      'TEST-011',
      'TEST-009',
      'TEST-007',
      'TEST-005',
      'TEST-003',
      'TEST-001'
    ]);
  });

  test('matches customer email addresses case-insensitively', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedBookings(2);

    await getDb().collection('bookings').updateOne(
      { id: 'TEST-001' },
      { $set: { 'passengers.0.email': CUSTOMER_EMAIL.toUpperCase() } }
    );

    const response = await agent.get('/api/bookings');

    expect(response.status).toBe(200);
    expect(response.body.bookings).toHaveLength(1);
    expect(response.body.bookings[0].id).toBe('TEST-001');
    expect(response.body.pagination.totalItems).toBe(1);
  });

  test('matches email addresses exactly and treats regex characters literally', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedBookings(4);

    const collection = getDb().collection('bookings');

    await collection.updateOne(
      { id: 'TEST-002' },
      { $set: { 'passengers.0.email': 'customerXtest@example.com' } }
    );

    await collection.updateOne(
      { id: 'TEST-004' },
      { $set: { 'passengers.0.email': `other-${CUSTOMER_EMAIL}` } }
    );

    const response = await agent.get('/api/bookings');

    expect(response.status).toBe(200);
    expect(response.body.pagination.totalItems).toBe(2);

    expect(response.body.bookings.map(booking => booking.id)).toEqual([
      'TEST-003',
      'TEST-001'
    ]);
  });

  test('returns bookings when the customer is an additional passenger', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedBookings(2);

    await getDb().collection('bookings').updateOne(
      { id: 'TEST-002' },
      {
        $push: {
          passengers: {
            firstName: 'Additional',
            lastName: 'Passenger',
            email: CUSTOMER_EMAIL
          }
        }
      }
    );

    const response = await agent.get('/api/bookings');

    expect(response.status).toBe(200);
    expect(response.body.bookings).toHaveLength(2);
    expect(response.body.pagination.totalItems).toBe(2);
  });

  test('returns empty results for a customer with no matching bookings', async () => {
    const agent = await loginAs('customer', 'no-bookings@example.com');

    await seedBookings();

    const response = await agent.get('/api/bookings');

    expect(response.status).toBe(200);
    expect(response.body.bookings).toEqual([]);

    expect(response.body.pagination).toEqual({
      totalItems: 0,
      totalPages: 0,
      currentPage: 1,
      itemsPerPage: 10,
      hasNextPage: false,
      hasPreviousPage: false
    });
  });
});

describe('GET /api/bookings filtering', () => {
  test('returns default query metadata when no filters are supplied', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const response = await agent.get('/api/bookings');

    expect(response.status).toBe(200);
    expect(response.body.pagination.totalItems).toBe(10);

    expect(response.body.query).toEqual({
      search: null,
      filters: {
        ticketClass: null,
        startDate: null,
        endDate: null
      },
      sortBy: 'createdAt',
      sortOrder: 'desc'
    });
  });

  test('filters bookings by standard ticket class', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?ticketClass=standard'
    );

    expect(response.status).toBe(200);
    expect(response.body.pagination.totalItems).toBe(6);

    expect(response.body.bookings.map(booking => booking.id)).toEqual([
      'FILTER-010',
      'FILTER-008',
      'FILTER-006',
      'FILTER-004',
      'FILTER-002',
      'FILTER-001'
    ]);

    expect(response.body.query.filters).toEqual({
      ticketClass: 'standard',
      startDate: null,
      endDate: null
    });
  });

  test('filters bookings by premium ticket class', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?ticketClass=premium'
    );

    expect(response.status).toBe(200);
    expect(response.body.pagination.totalItems).toBe(4);

    expect(response.body.bookings.map(booking => booking.id)).toEqual([
      'FILTER-009',
      'FILTER-007',
      'FILTER-005',
      'FILTER-003'
    ]);
  });

  test('normalizes ticket class capitalization and whitespace', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?ticketClass=%20PrEmIuM%20'
    );

    expect(response.status).toBe(200);
    expect(response.body.pagination.totalItems).toBe(4);
    expect(response.body.query.filters.ticketClass).toBe('premium');

    expect(response.body.bookings.every(booking =>
      booking.ticketClass === 'premium'
    )).toBe(true);
  });

  test('rejects an unknown ticket class', async () => {
    const agent = await loginAs('admin');

    const response = await agent.get(
      '/api/bookings?ticketClass=invalid-class'
    );

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('ticketClass must be one of:');
  });

  test('treats empty and whitespace-only filters as unused', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?ticketClass=%20%20&startDate=&endDate=%20'
    );

    expect(response.status).toBe(200);
    expect(response.body.pagination.totalItems).toBe(10);

    expect(response.body.query.filters).toEqual({
      ticketClass: null,
      startDate: null,
      endDate: null
    });
  });

    test('filters bookings using an inclusive start date', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?startDate=2026-11-11'
    );

    expect(response.status).toBe(200);
    expect(response.body.pagination.totalItems).toBe(5);

    expect(response.body.bookings.map(booking => booking.id)).toEqual([
      'FILTER-010',
      'FILTER-009',
      'FILTER-008',
      'FILTER-007',
      'FILTER-006'
    ]);

    expect(response.body.query.filters).toEqual({
      ticketClass: null,
      startDate: '2026-11-11',
      endDate: null
    });
  });

  test('filters bookings using an inclusive end date', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?endDate=2026-11-10'
    );

    expect(response.status).toBe(200);
    expect(response.body.pagination.totalItems).toBe(5);

    expect(response.body.bookings.map(booking => booking.id)).toEqual([
      'FILTER-005',
      'FILTER-004',
      'FILTER-003',
      'FILTER-002',
      'FILTER-001'
    ]);

    expect(response.body.query.filters).toEqual({
      ticketClass: null,
      startDate: null,
      endDate: '2026-11-10'
    });
  });

  test('filters bookings within an inclusive date range', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?startDate=2026-11-10&endDate=2026-11-12'
    );

    expect(response.status).toBe(200);
    expect(response.body.pagination.totalItems).toBe(8);

    expect(response.body.bookings.map(booking => booking.id)).toEqual([
      'FILTER-009',
      'FILTER-008',
      'FILTER-007',
      'FILTER-006',
      'FILTER-005',
      'FILTER-004',
      'FILTER-003',
      'FILTER-002'
    ]);

    expect(response.body.query.filters).toEqual({
      ticketClass: null,
      startDate: '2026-11-10',
      endDate: '2026-11-12'
    });
  });

  test('includes the entire UTC day when start and end dates match', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?startDate=2026-11-10&endDate=2026-11-10'
    );

    expect(response.status).toBe(200);
    expect(response.body.pagination.totalItems).toBe(4);

    expect(response.body.bookings.map(booking => booking.id)).toEqual([
      'FILTER-005',
      'FILTER-004',
      'FILTER-003',
      'FILTER-002'
    ]);

    expect(response.body.bookings.map(booking => booking.createdAt))
      .toContain('2026-11-10T00:00:00.000Z');

    expect(response.body.bookings.map(booking => booking.createdAt))
      .toContain('2026-11-10T23:59:59.999Z');
  });

  test('normalizes whitespace around date filters', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?startDate=%202026-11-10%20&endDate=%202026-11-10%20'
    );

    expect(response.status).toBe(200);
    expect(response.body.pagination.totalItems).toBe(4);

    expect(response.body.query.filters).toEqual({
      ticketClass: null,
      startDate: '2026-11-10',
      endDate: '2026-11-10'
    });
  });

  test('accepts a valid leap-year date', async () => {
    const agent = await loginAs('admin');

    const response = await agent.get(
      '/api/bookings?startDate=2024-02-29&endDate=2024-02-29'
    );

    expect(response.status).toBe(200);
    expect(response.body.bookings).toEqual([]);
    expect(response.body.pagination.totalItems).toBe(0);

    expect(response.body.query.filters).toEqual({
      ticketClass: null,
      startDate: '2024-02-29',
      endDate: '2024-02-29'
    });
  });

    test('combines ticket class and date range filters', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?ticketClass=standard&startDate=2026-11-10&endDate=2026-11-10'
    );

    expect(response.status).toBe(200);
    expect(response.body.pagination.totalItems).toBe(2);

    expect(response.body.bookings.map(booking => booking.id)).toEqual([
      'FILTER-004',
      'FILTER-002'
    ]);

    expect(response.body.query).toEqual({
      search: null,
      filters: {
        ticketClass: 'standard',
        startDate: '2026-11-10',
        endDate: '2026-11-10'
      },
      sortBy: 'createdAt',
      sortOrder: 'desc'
    });
  });

  test('calculates pagination totals using filtered bookings', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?ticketClass=standard&page=1&limit=4'
    );

    expect(response.status).toBe(200);
    expect(response.body.bookings).toHaveLength(4);

    expect(response.body.pagination).toEqual({
      totalItems: 6,
      totalPages: 2,
      currentPage: 1,
      itemsPerPage: 4,
      hasNextPage: true,
      hasPreviousPage: false
    });

    expect(response.body.bookings.map(booking => booking.id)).toEqual([
      'FILTER-010',
      'FILTER-008',
      'FILTER-006',
      'FILTER-004'
    ]);
  });

  test('preserves combined filters across multiple pages', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const query =
      'ticketClass=premium&startDate=2026-11-10&endDate=2026-11-12&limit=2';

    const firstPage = await agent.get(
      `/api/bookings?${query}&page=1`
    );

    const secondPage = await agent.get(
      `/api/bookings?${query}&page=2`
    );

    expect(firstPage.status).toBe(200);
    expect(secondPage.status).toBe(200);

    expect(firstPage.body.pagination).toEqual({
      totalItems: 4,
      totalPages: 2,
      currentPage: 1,
      itemsPerPage: 2,
      hasNextPage: true,
      hasPreviousPage: false
    });

    expect(secondPage.body.pagination).toEqual({
      totalItems: 4,
      totalPages: 2,
      currentPage: 2,
      itemsPerPage: 2,
      hasNextPage: false,
      hasPreviousPage: true
    });

    const returnedIds = [
      ...firstPage.body.bookings,
      ...secondPage.body.bookings
    ].map(booking => booking.id);

    expect(returnedIds).toEqual([
      'FILTER-009',
      'FILTER-007',
      'FILTER-005',
      'FILTER-003'
    ]);

    expect(new Set(returnedIds).size).toBe(4);
    expect(firstPage.body.query).toEqual(secondPage.body.query);
  });

  test('returns correct metadata for an out-of-range filtered page', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?ticketClass=premium&page=3&limit=2'
    );

    expect(response.status).toBe(200);
    expect(response.body.bookings).toEqual([]);

    expect(response.body.pagination).toEqual({
      totalItems: 4,
      totalPages: 2,
      currentPage: 3,
      itemsPerPage: 2,
      hasNextPage: false,
      hasPreviousPage: true
    });

    expect(response.body.query.filters.ticketClass).toBe('premium');
  });

  test('returns correct metadata when combined filters match no bookings', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?ticketClass=premium&startDate=2026-11-13&endDate=2026-11-13'
    );

    expect(response.status).toBe(200);
    expect(response.body.bookings).toEqual([]);

    expect(response.body.pagination).toEqual({
      totalItems: 0,
      totalPages: 0,
      currentPage: 1,
      itemsPerPage: 10,
      hasNextPage: false,
      hasPreviousPage: false
    });

    expect(response.body.query.filters).toEqual({
      ticketClass: 'premium',
      startDate: '2026-11-13',
      endDate: '2026-11-13'
    });
  });

  test('preserves deterministic ordering when filtered booking dates match', async () => {
    const agent = await loginAs('admin');

    await seedFilteredBookings();

    const collection = getDb().collection('bookings');

    await collection.updateMany(
      { ticketClass: 'premium' },
      {
        $set: {
          createdAt: new Date('2026-11-10T12:00:00.000Z')
        }
      }
    );

    const expected = await collection
      .find({ ticketClass: 'premium' })
      .sort({ _id: -1 })
      .toArray();

    const firstPage = await agent.get(
      '/api/bookings?ticketClass=premium&page=1&limit=2'
    );

    const secondPage = await agent.get(
      '/api/bookings?ticketClass=premium&page=2&limit=2'
    );

    expect(firstPage.status).toBe(200);
    expect(secondPage.status).toBe(200);

    const returnedIds = [
      ...firstPage.body.bookings,
      ...secondPage.body.bookings
    ].map(booking => booking.id);

    expect(returnedIds).toEqual(
      expected.map(booking => booking.id)
    );

    expect(new Set(returnedIds).size).toBe(4);
  });

    test.each([
    'startDate=invalid',
    'startDate=2026-11-1',
    'startDate=11-10-2026',
    'startDate=2026-02-30',
    'startDate=2026-02-29',
    'startDate=2026-13-01',
    'startDate=2026-00-10',
    'startDate=2026-11-00',
    'startDate=2026-11-31',
    'startDate=2026-11-10T12:00:00Z',
    'endDate=invalid',
    'endDate=2026-11-1',
    'endDate=2026-02-30',
    'endDate=2026-13-01'
  ])('rejects an invalid date filter: %s', async (query) => {
    const agent = await loginAs('admin');

    const response = await agent.get(`/api/bookings?${query}`);

    expect(response.status).toBe(400);

    expect(response.body.error).toBe(
      'startDate and endDate must be real dates in YYYY-MM-DD format, like 2026-11-01.'
    );
  });

  test('rejects a start date that occurs after the end date', async () => {
    const agent = await loginAs('admin');

    const response = await agent.get(
      '/api/bookings?startDate=2026-11-12&endDate=2026-11-10'
    );

    expect(response.status).toBe(400);

    expect(response.body.error).toBe(
      'startDate must be on or before endDate.'
    );
  });

  test.each([
    'ticketClass=standard&ticketClass=premium',
    'startDate=2026-11-10&startDate=2026-11-11',
    'endDate=2026-11-10&endDate=2026-11-12',
    'ticketClass=standard&ticketClass=standard'
  ])('rejects repeated filter parameters: %s', async (query) => {
    const agent = await loginAs('admin');

    const response = await agent.get(`/api/bookings?${query}`);

    expect(response.status).toBe(400);

    expect(response.body.error).toBe(
      'ticketClass, startDate, and endDate can each be sent only once.'
    );
  });

  test('rejects invalid pagination when valid filters are supplied', async () => {
    const agent = await loginAs('admin');

    const response = await agent.get(
      '/api/bookings?ticketClass=standard&startDate=2026-11-10&limit=51'
    );

    expect(response.status).toBe(400);

    expect(response.body.error).toBe(
      'Page must be a positive integer and limit must be between 1 and 50.'
    );
  });

    test('rejects unauthenticated requests containing filters', async () => {
    const response = await request(app).get(
      '/api/bookings?ticketClass=standard&startDate=2026-11-10'
    );

    expect(response.status).toBe(401);
    expect(response.body.message).toBe('Authentication required.');
  });

  test('restricts ticket class filtering to the customers own bookings', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?ticketClass=standard'
    );

    expect(response.status).toBe(200);
    expect(response.body.pagination.totalItems).toBe(4);

    expect(response.body.bookings.map(booking => booking.id)).toEqual([
      'FILTER-010',
      'FILTER-006',
      'FILTER-002',
      'FILTER-001'
    ]);

    expect(response.body.bookings.every(booking =>
      booking.passengers.some(passenger =>
        passenger.email === CUSTOMER_EMAIL
      )
    )).toBe(true);
  });

  test('restricts date filtering to the customers own bookings', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?startDate=2026-11-10&endDate=2026-11-12'
    );

    expect(response.status).toBe(200);
    expect(response.body.pagination.totalItems).toBe(4);

    expect(response.body.bookings.map(booking => booking.id)).toEqual([
      'FILTER-009',
      'FILTER-006',
      'FILTER-005',
      'FILTER-002'
    ]);
  });

  test('preserves customer authorization when all filters are combined', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?ticketClass=premium&startDate=2026-11-10&endDate=2026-11-12'
    );

    expect(response.status).toBe(200);
    expect(response.body.pagination.totalItems).toBe(2);

    expect(response.body.bookings.map(booking => booking.id)).toEqual([
      'FILTER-009',
      'FILTER-005'
    ]);

    expect(response.body.query.filters).toEqual({
      ticketClass: 'premium',
      startDate: '2026-11-10',
      endDate: '2026-11-12'
    });
  });

  test('restricts filtered pagination counts to the customers own bookings', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedFilteredBookings();

    const query =
      'ticketClass=standard&startDate=2026-11-10&endDate=2026-11-13&limit=2';

    const firstPage = await agent.get(
      `/api/bookings?${query}&page=1`
    );

    const secondPage = await agent.get(
      `/api/bookings?${query}&page=2`
    );

    expect(firstPage.status).toBe(200);
    expect(secondPage.status).toBe(200);

    expect(firstPage.body.pagination).toEqual({
      totalItems: 3,
      totalPages: 2,
      currentPage: 1,
      itemsPerPage: 2,
      hasNextPage: true,
      hasPreviousPage: false
    });

    expect(secondPage.body.pagination).toEqual({
      totalItems: 3,
      totalPages: 2,
      currentPage: 2,
      itemsPerPage: 2,
      hasNextPage: false,
      hasPreviousPage: true
    });

    expect([
      ...firstPage.body.bookings,
      ...secondPage.body.bookings
    ].map(booking => booking.id)).toEqual([
      'FILTER-010',
      'FILTER-006',
      'FILTER-002'
    ]);

    expect(firstPage.body.query).toEqual(secondPage.body.query);
  });

  test('returns empty results when filters match only another customers bookings', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedFilteredBookings();

    const response = await agent.get(
      '/api/bookings?ticketClass=premium&startDate=2026-11-11&endDate=2026-11-11'
    );

    expect(response.status).toBe(200);
    expect(response.body.bookings).toEqual([]);

    expect(response.body.pagination).toEqual({
      totalItems: 0,
      totalPages: 0,
      currentPage: 1,
      itemsPerPage: 10,
      hasNextPage: false,
      hasPreviousPage: false
    });

    expect(response.body.query.filters).toEqual({
      ticketClass: 'premium',
      startDate: '2026-11-11',
      endDate: '2026-11-11'
    });
  });

});
/*
 * PLAIN ENGLISH: A good booking to use in the update tests. It keeps the
 *   customer's email as the passenger, so the customer still "owns" it.
 * LOGIC: Every field passes the update rules: a real ticket class, a real
 *   weekday, and one passenger with a first name, last name, and email.
 * WHY WE NEED IT: Several update tests send the same good data. Writing it
 *   once keeps the tests short and makes sure they all send the same thing.
 * LEARNING GAP: Seeded bookings start as "standard" on "monday". We change
 *   them to "premium" on "friday" so it is easy to see the change happened.
 * DATA COMES FROM: The update rules in buildBookingUpdate
 *   (src/controllers/bookings.js) and the ticket classes starter data.
 */
const UPDATE_PAYLOAD = {
  ticketClass: 'premium',
  selectedDay: 'friday',
  passengers: [
    {
      firstName: 'Updated',
      lastName: 'Passenger',
      email: CUSTOMER_EMAIL,
      phone: '808-555-0100'
    }
  ]
};

/*
 * PLAIN ENGLISH: Look up one booking straight from the practice database.
 * LOGIC: Find the booking whose id matches the code we pass in.
 * WHY WE NEED IT: The lesson says write tests must check the database too,
 *   not just the response, to prove the change really happened.
 * LEARNING GAP: This reads the practice database (MongoDB Memory Server),
 *   never the real one. It returns null when the booking is not there.
 * DATA COMES FROM: The "bookings" collection in the test database.
 */
async function findSavedBooking(id) {
  return getDb().collection('bookings').findOne({ id });
}

/*
 * PLAIN ENGLISH: Tests for creating a booking with the booking form.
 * LOGIC: Send the same fields the form sends to POST /trips/book. Check that
 *   it sends the user to the thank-you page, then check the database.
 * WHY WE NEED IT: Task 2 asks us to test creating bookings with real starter
 *   data and prove the booking was saved.
 * LEARNING GAP: This route is a page route, not an API route, so a good
 *   answer is 302 (a redirect to the thank-you page), not 201 with JSON.
 *   The confirmation code is inside the redirect address.
 * DATA COMES FROM: Starter data schedule 1, trip alpine-panorama (runs
 *   Monday to Friday), and ticket class standard.
 */
describe('POST /trips/book creating bookings', () => {
  const formBooking = {
    scheduleId: '1',
    tripId: 'alpine-panorama',
    ticketClass: 'standard',
    selectedDay: 'monday',
    passengers: [
      {
        firstName: 'New',
        lastName: 'Traveler',
        email: 'new.traveler@example.com',
        phone: ''
      }
    ]
  };

  test('saves a valid booking and redirects to the thank-you page', async () => {
    const response = await request(app)
      .post('/trips/book')
      .send(formBooking);

    expect(response.status).toBe(302);
    expect(response.headers.location).toMatch(/^\/trips\/confirmation\/.+$/);

    const code = response.headers.location.split('/').pop();
    const saved = await findSavedBooking(code);

    expect(saved).not.toBeNull();
    expect(saved.scheduleId).toBe(1);
    expect(saved.tripId).toBe('alpine-panorama');
    expect(saved.ticketClass).toBe('standard');
    expect(saved.selectedDay).toBe('monday');
    expect(saved.passengers[0].email).toBe('new.traveler@example.com');
    expect(saved.createdAt).toBeInstanceOf(Date);
  });

  test('ignores a confirmation code sent by the user', async () => {
    const response = await request(app)
      .post('/trips/book')
      .send({ ...formBooking, id: 'HACKED-001' });

    expect(response.status).toBe(302);

    const code = response.headers.location.split('/').pop();

    expect(code).not.toBe('HACKED-001');
    expect(await findSavedBooking('HACKED-001')).toBeNull();
    expect(await findSavedBooking(code)).not.toBeNull();
  });
});

/*
 * PLAIN ENGLISH: Tests for changing a booking (PUT /api/bookings/:id).
 * LOGIC: Seed 2 bookings. TEST-001 belongs to the customer and TEST-002
 *   belongs to someone else. Then try updates as the owner, an admin,
 *   a different customer, someone signed out, and with bad data.
 * WHY WE NEED IT: Task 2 asks us to test updates with the login and
 *   ownership rules, and to check the database after each one.
 * LEARNING GAP: The controller checks in this order: 404 (not found),
 *   then 403 (not allowed), then 400 (bad data). That is why the bad data
 *   tests sign in as admin, so the 403 check does not stop them first.
 * DATA COMES FROM: seedBookings and loginAs at the top of this file.
 */
describe('PUT /api/bookings/:id updating bookings', () => {
  test('lets a passenger update their own booking', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedBookings(2);

    const response = await agent
      .put('/api/bookings/TEST-001')
      .send(UPDATE_PAYLOAD);

    expect(response.status).toBe(200);
    expect(response.body.ticketClass).toBe('premium');
    expect(response.body.selectedDay).toBe('friday');

    const saved = await findSavedBooking('TEST-001');

    expect(saved.ticketClass).toBe('premium');
    expect(saved.selectedDay).toBe('friday');
    expect(saved.passengers[0].firstName).toBe('Updated');
  });

  test('lets an admin update any booking', async () => {
    const agent = await loginAs('admin');

    await seedBookings(2);

    const response = await agent
      .put('/api/bookings/TEST-002')
      .send(UPDATE_PAYLOAD);

    expect(response.status).toBe(200);

    const saved = await findSavedBooking('TEST-002');

    expect(saved.ticketClass).toBe('premium');
    expect(saved.selectedDay).toBe('friday');
  });

  test('blocks a customer from updating someone else\'s booking', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedBookings(2);

    const response = await agent
      .put('/api/bookings/TEST-002')
      .send(UPDATE_PAYLOAD);

    expect(response.status).toBe(403);
    expect(response.body).toHaveProperty('error');

    const saved = await findSavedBooking('TEST-002');

    expect(saved.ticketClass).toBe('standard');
    expect(saved.selectedDay).toBe('monday');
  });

  test('blocks updates when signed out', async () => {
    await seedBookings(2);

    const response = await request(app)
      .put('/api/bookings/TEST-001')
      .send(UPDATE_PAYLOAD);

    expect(response.status).toBe(401);
    expect(response.body.message).toBe('Authentication required.');

    const saved = await findSavedBooking('TEST-001');

    expect(saved.ticketClass).toBe('standard');
  });

  test('returns 404 for a booking code that does not exist', async () => {
    const agent = await loginAs('admin');

    const response = await agent
      .put('/api/bookings/NOPE-999')
      .send(UPDATE_PAYLOAD);

    expect(response.status).toBe(404);
    expect(response.body.error).toContain('No booking found');
  });

  test.each([
    [
      'a ticket class that does not exist',
      { ...UPDATE_PAYLOAD, ticketClass: 'economy' },
      'ticketClass must be one of'
    ],
    [
      'a day that is not a weekday',
      { ...UPDATE_PAYLOAD, selectedDay: 'funday' },
      'selectedDay must be a day of the week'
    ],
    [
      'no passengers',
      { ...UPDATE_PAYLOAD, passengers: [] },
      'At least one passenger is required.'
    ]
  ])('rejects an update with %s', async (_label, payload, message) => {
    const agent = await loginAs('admin');

    await seedBookings(2);

    const response = await agent
      .put('/api/bookings/TEST-001')
      .send(payload);

    expect(response.status).toBe(400);
    expect(response.body.error).toContain(message);

    const saved = await findSavedBooking('TEST-001');

    expect(saved.ticketClass).toBe('standard');
    expect(saved.selectedDay).toBe('monday');
  });
});

/*
 * PLAIN ENGLISH: Tests for deleting a booking (DELETE /api/bookings/:id).
 * LOGIC: Seed 2 bookings, then try deleting as the owner, an admin, a
 *   different customer, someone signed out, and with a fake code. After
 *   each one, check if the booking is gone or still there.
 * WHY WE NEED IT: Task 2 asks us to test deletes with the login and
 *   ownership rules, and to prove the booking was really removed.
 * LEARNING GAP: 204 means "it worked, and there is nothing to send back,"
 *   so we check the database instead of the response body.
 * DATA COMES FROM: seedBookings and loginAs at the top of this file.
 */
describe('DELETE /api/bookings/:id deleting bookings', () => {
  test('lets a passenger delete their own booking', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedBookings(2);

    const response = await agent.delete('/api/bookings/TEST-001');

    expect(response.status).toBe(204);
    expect(await findSavedBooking('TEST-001')).toBeNull();
  });

  test('lets an admin delete any booking', async () => {
    const agent = await loginAs('admin');

    await seedBookings(2);

    const response = await agent.delete('/api/bookings/TEST-002');

    expect(response.status).toBe(204);
    expect(await findSavedBooking('TEST-002')).toBeNull();
  });

  test('blocks a customer from deleting someone else\'s booking', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedBookings(2);

    const response = await agent.delete('/api/bookings/TEST-002');

    expect(response.status).toBe(403);
    expect(await findSavedBooking('TEST-002')).not.toBeNull();
  });

  test('blocks deletes when signed out', async () => {
    await seedBookings(2);

    const response = await request(app).delete('/api/bookings/TEST-001');

    expect(response.status).toBe(401);
    expect(await findSavedBooking('TEST-001')).not.toBeNull();
  });

  test('returns 404 for a booking code that does not exist', async () => {
    const agent = await loginAs('admin');

    const response = await agent.delete('/api/bookings/NOPE-999');

    expect(response.status).toBe(404);
    expect(response.body.error).toContain('No booking found');
  });
});

// W06 Task 1: Bookings read tests (the list and one booking).
// PLAIN ENGLISH: Checks who can read bookings: admins see everything,
//   customers see only bookings where they are a passenger.
// WHY: The assignment asks us to prove the difference between
//   administrator access and standard-user access.
// SAFE SETUP: These tests only read data. Each test adds its own bookings
//   with seedBookings() (TEST-001 to TEST-012) in the temporary database,
//   so no test depends on another test.
describe('GET /api/bookings read access by role', () => {
  test('an administrator sees every booking while a customer sees only their own', async () => {
    await seedBookings();

    const adminAgent = await loginAs('admin');
    const customerAgent = await loginAs('customer', CUSTOMER_EMAIL);

    const adminResponse = await adminAgent.get('/api/bookings?limit=50');
    const customerResponse = await customerAgent.get('/api/bookings?limit=50');

    expect(adminResponse.status).toBe(200);
    expect(adminResponse.body.bookings).toHaveLength(12);
    expect(adminResponse.body.pagination.totalItems).toBe(12);

    expect(customerResponse.status).toBe(200);
    expect(customerResponse.body.bookings).toHaveLength(6);
    expect(customerResponse.body.pagination.totalItems).toBe(6);
    expect(customerResponse.body.bookings.every(booking =>
      booking.passengers.some(passenger => passenger.email === CUSTOMER_EMAIL)
    )).toBe(true);
  });
});

// In seedBookings(), TEST-001 belongs to the customer and TEST-002
// belongs to someone else (other@example.com).
describe('GET /api/bookings/:id reading one booking', () => {
  test('rejects unauthenticated requests', async () => {
    await seedBookings();

    const response = await request(app).get('/api/bookings/TEST-001');

    expect(response.status).toBe(401);
  });

  test('lets an administrator read any booking with its important fields', async () => {
    const agent = await loginAs('admin');

    await seedBookings();

    const response = await agent.get('/api/bookings/TEST-002');

    expect(response.status).toBe(200);
    expect(response.body.id).toBe('TEST-002');
    expect(response.body.ticketClass).toBe('standard');
    expect(response.body.selectedDay).toBe('monday');
    expect(response.body.passengers[0].email).toBe(OTHER_EMAIL);
  });

  test('lets a customer read a booking where they are a passenger', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedBookings();

    const response = await agent.get('/api/bookings/TEST-001');

    expect(response.status).toBe(200);
    expect(response.body.id).toBe('TEST-001');
    expect(response.body.passengers[0].email).toBe(CUSTOMER_EMAIL);
  });

  test('returns 403 when a customer asks for someone else\'s booking', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    await seedBookings();

    const response = await agent.get('/api/bookings/TEST-002');

    expect(response.status).toBe(403);
    expect(response.body.error).toContain('only view bookings');
    expect(response.body.passengers).toBeUndefined();
  });

  test('returns 404 for a booking code that does not exist', async () => {
    const agent = await loginAs('admin');

    const response = await agent.get('/api/bookings/NOPE-999');

    expect(response.status).toBe(404);
    expect(response.body.error).toContain('No booking found');
  });

  test('returns 404 before checking ownership when a customer asks for a missing booking', async () => {
    const agent = await loginAs('customer', CUSTOMER_EMAIL);

    const response = await agent.get('/api/bookings/NOPE-999');

    expect(response.status).toBe(404);
  });
});
