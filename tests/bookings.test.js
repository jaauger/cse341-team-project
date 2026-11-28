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