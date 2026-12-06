import { Router } from 'express';

import { trainsApi, trainsFiltersApi } from './trains.js';
import {
    getAllTicketClasses,
    getTicketClassesForDay,
    getTicketClassesComparison
} from '../controllers/ticket-classes.js';

import {
    getAllSchedules,
    getSchedulesForTrip,
    getSchedulesForTripAndMonth
} from '../controllers/schedules.js';

import {
    getAllTrips,
    getTripById,
    updateTrip,
    deleteTrip,
    createTrip
} from '../controllers/trips.js';

import { getAllStations, getStationById } from '../controllers/stations.js';

import {
    getAllBookings,
    updateBooking,
    deleteBooking
} from '../controllers/bookings.js';

import {
    getUsers,
    updateUserRole,
    deleteUser
} from '../controllers/users.js';

import {
    requireApiLogin,
    requireApiRole
} from '../middleware/auth.js';

const router = Router();

/**
 * @openapi
 * /trains:
 *   get:
 *     summary: Search, filter, sort, and paginate trains
 *     description: >
 *       Returns available trains in the Kizuna Rail database.
 *       Supports case-insensitive keyword searching, exact-match filters,
 *       sorting, and pagination. Search and filter criteria can be combined.
 *       Results are sorted alphabetically by name unless otherwise specified.
 *     tags:
 *       - Trains
 *     parameters:
 *       - in: query
 *         name: page
 *         required: false
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *         description: The page number to retrieve.
 *       - in: query
 *         name: limit
 *         required: false
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 50
 *           default: 10
 *         description: The maximum number of trains returned per page.
 *       - in: query
 *         name: search
 *         required: false
 *         schema:
 *           type: string
 *         description: >
 *           Case-insensitive literal keyword search across train name,
 *           operator, type, and description.
 *         example: express
 *       - in: query
 *         name: type
 *         required: false
 *         schema:
 *           type: string
 *         description: >
 *           Case-insensitive exact match for train type.
 *           Available values can be retrieved from the trains filters endpoint.
 *         example: Limited Express
 *       - in: query
 *         name: powerSource
 *         required: false
 *         schema:
 *           type: string
 *         description: >
 *           Case-insensitive exact match for power source.
 *           Available values can be retrieved from the trains filters endpoint.
 *         example: Electric
 *       - in: query
 *         name: sortBy
 *         required: false
 *         schema:
 *           type: string
 *           enum:
 *             - name
 *             - operator
 *             - maxSpeedKmh
 *             - capacity
 *           default: name
 *         description: The train property used to sort the results.
 *       - in: query
 *         name: sortOrder
 *         required: false
 *         schema:
 *           type: string
 *           enum:
 *             - asc
 *             - desc
 *           default: asc
 *         description: The direction in which results are sorted.
 *     responses:
 *       '200':
 *         description: >
 *           Successfully retrieved train data, pagination metadata,
 *           and applied query criteria. Searches with no matching records
 *           or pages beyond the available records return an empty trains array.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 trains:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       _id:
 *                         type: string
 *                       id:
 *                         type: string
 *                       name:
 *                         type: string
 *                       operator:
 *                         type: string
 *                       imageUrl:
 *                         type: string
 *                       imageAlt:
 *                         type: string
 *                       type:
 *                         type: string
 *                       maxSpeedKmh:
 *                         type: integer
 *                       capacity:
 *                         type: integer
 *                       powerSource:
 *                         type: string
 *                       bestFor:
 *                         type: string
 *                       description:
 *                         type: string
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     totalItems:
 *                       type: integer
 *                       description: Total number of trains matching the applied criteria.
 *                       example: 14
 *                     totalPages:
 *                       type: integer
 *                       example: 2
 *                     currentPage:
 *                       type: integer
 *                       example: 1
 *                     itemsPerPage:
 *                       type: integer
 *                       example: 10
 *                     hasNextPage:
 *                       type: boolean
 *                       example: true
 *                     hasPreviousPage:
 *                       type: boolean
 *                       example: false
 *                 query:
 *                   type: object
 *                   properties:
 *                     search:
 *                       type: string
 *                       description: The applied search keyword, or an empty string.
 *                       example: ''
 *                     filters:
 *                       type: object
 *                       properties:
 *                         type:
 *                           type: string
 *                           nullable: true
 *                           description: The applied train type filter, or null.
 *                           example: null
 *                         powerSource:
 *                           type: string
 *                           nullable: true
 *                           description: The applied power source filter, or null.
 *                           example: null
 *                     sortBy:
 *                       type: string
 *                       enum:
 *                         - name
 *                         - operator
 *                         - maxSpeedKmh
 *                         - capacity
 *                       example: name
 *                     sortOrder:
 *                       type: string
 *                       enum:
 *                         - asc
 *                         - desc
 *                       example: asc
 *       '400':
 *         description: Invalid pagination, search, filter, or sorting parameters.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error:
 *                   type: string
 *                 allowedFields:
 *                   type: array
 *                   description: Returned when an invalid sorting field is requested.
 *                   items:
 *                     type: string
 *             examples:
 *               invalidPagination:
 *                 summary: Invalid pagination parameters
 *                 value:
 *                   error: Page and limit must be positive integers.
 *               invalidSortField:
 *                 summary: Unsupported sorting field
 *                 value:
 *                   error: Invalid sort field.
 *                   allowedFields:
 *                     - name
 *                     - operator
 *                     - maxSpeedKmh
 *                     - capacity
 *               invalidSortOrder:
 *                 summary: Unsupported sorting direction
 *                 value:
 *                   error: Sort order must be asc or desc.
 *               invalidFilter:
 *                 summary: Invalid search or filter parameter
 *                 value:
 *                   error: Search and filter parameters must be strings.
 *       '500':
 *         description: Internal server error.
 */
// Trains API
router.get('/trains', trainsApi);

/**
 * @openapi
 * /trains/filters:
 *   get:
 *     summary: Get available train filter options
 *     description: >
 *       Returns distinct train types and power sources from the database.
 *       Values are returned alphabetically, excluding missing, empty,
 *       and non-string values. Used to dynamically populate the train
 *       catalog filter controls.
 *     tags:
 *       - Trains
 *     responses:
 *       '200':
 *         description: Successfully retrieved available filter options.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 types:
 *                   type: array
 *                   items:
 *                     type: string
 *                   example:
 *                     - Limited Express
 *                     - Mountain Railway
 *                     - Steam Excursion
 *                 powerSources:
 *                   type: array
 *                   items:
 *                     type: string
 *                   example:
 *                     - Diesel
 *                     - Electric
 *                     - Hybrid
 *                     - Steam
 *       '500':
 *         description: Internal server error.
 */
router.get('/trains/filters', trainsFiltersApi);

/**
 * @openapi
 * /ticket-classes:
 *   get:
 *     summary: Get ticket classes
 *     description: Returns all ticket classes. When the optional day query parameter is included, returns only the ticket classes offered on that day.
 *     tags:
 *       - Ticket Classes
 *     parameters:
 *       - in: query
 *         name: day
 *         required: false
 *         schema:
 *           type: string
 *         description: A day name from monday to sunday. Upper or lower case is accepted. Leave empty to get all ticket classes.
 *     responses:
 *       '200':
 *         description: Successfully retrieved ticket classes. The list can be empty.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   class:
 *                     type: string
 *                   name:
 *                     type: string
 *                   pricePerKm:
 *                     type: number
 *                   amenities:
 *                     type: array
 *                     items:
 *                       type: string
 *                   description:
 *                     type: string
 *                   daysOfWeek:
 *                     type: array
 *                     items:
 *                       type: string
 *       '400':
 *         description: The day is not a valid day name.
 *       '500':
 *         description: Internal server error.
 */
// Ticket Classes API
router.get('/ticket-classes', (req, res) => {
    if (req.query.day !== undefined) {
        return getTicketClassesForDay(req, res);
    }

    return getAllTicketClasses(req, res);
});

/**
 * @openapi
 * /ticket-classes/compare:
 *   get:
 *     summary: Compare ticket classes for two travel days
 *     tags:
 *       - Ticket Classes
 *     parameters:
 *       - in: query
 *         name: day1
 *         required: true
 *         schema:
 *           type: string
 *       - in: query
 *         name: day2
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       '200':
 *         description: Ticket classes for both days.
 *       '400':
 *         description: Invalid or missing day.
 *       '500':
 *         description: Internal server error.
 */
router.get('/ticket-classes/compare', getTicketClassesComparison);

/**
 * @openapi
 * /trips/{id}/schedules:
 *   get:
 *     summary: Get schedules for a trip
 *     description: Returns schedules for a trip, optionally filtered by month.
 *     tags:
 *       - Schedules
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The unique trip ID.
 *       - in: query
 *         name: month
 *         required: false
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 12
 *         description: Optional month number used to filter schedules.
 *     responses:
 *       '200':
 *         description: Successfully retrieved schedules. The array may be empty.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *       '400':
 *         description: Invalid month parameter.
 *       '500':
 *         description: Internal server error.
 */
router.get('/trips/:id/schedules', (req, res) => {
    if (req.query.month !== undefined) {
        return getSchedulesForTripAndMonth(req, res);
    }

    return getSchedulesForTrip(req, res);
});

/**
 * @openapi
 * /schedules:
 *   get:
 *     summary: Get all schedules
 *     description: Returns all schedules in the Kizuna Rail database.
 *     tags:
 *       - Schedules
 *     responses:
 *       '200':
 *         description: Successfully retrieved schedules.
 *       '500':
 *         description: Internal server error.
 */
router.get('/schedules', getAllSchedules);

/**
 * @openapi
 * /trips:
 *   get:
 *     summary: Search, filter, sort and paginate trips
 *     description: Returns a paginated list of trips with case-insensitive keyword searching, region and season filtering, configurable sorting, pagination metadata, and available filter values.
 *     tags:
 *       - Trips
 *     parameters:
 *       - name: page
 *         in: query
 *         required: false
 *         description: Page number to retrieve.
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *       - name: limit
 *         in: query
 *         required: false
 *         description: Number of trips per page.
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 50
 *           default: 10
 *       - name: region
 *         in: query
 *         required: false
 *         description: Filter trips by exact region. Omit or use all for any region.
 *         schema:
 *           type: string
 *           example: hokkaido
 *       - name: season
 *         in: query
 *         required: false
 *         description: Filter trips by exact best season. Omit or use all for any season.
 *         schema:
 *           type: string
 *           example: winter
 *       - name: search
 *         in: query
 *         required: false
 *         description: Case-insensitive keyword search by trip name or description.
 *         schema:
 *           type: string
 *           maxLength: 50
 *           example: steam
 *       - name: sortBy
 *         in: query
 *         required: false
 *         description: Field used to sort matching trips before pagination.
 *         schema:
 *           type: string
 *           enum: [name, region, distance]
 *           default: name
 *       - name: sortOrder
 *         in: query
 *         required: false
 *         description: Sorting direction.
 *         schema:
 *           type: string
 *           enum: [asc, desc]
 *           default: asc
 *     responses:
 *       '200':
 *         description: Successfully retrieved trip data.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 trips:
 *                   type: array
 *                   items:
 *                     type: object
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     totalItems:
 *                       type: integer
 *                       minimum: 0
 *                     totalPages:
 *                       type: integer
 *                       minimum: 0
 *                     currentPage:
 *                       type: integer
 *                       minimum: 1
 *                     itemsPerPage:
 *                       type: integer
 *                       minimum: 1
 *                       maximum: 50
 *                     hasNextPage:
 *                       type: boolean
 *                     hasPreviousPage:
 *                       type: boolean
 *                 query:
 *                   type: object
 *                   properties:
 *                     search:
 *                       type: string
 *                       maxLength: 50
 *                       description: Applied keyword search.
 *                       example: steam
 *                     filters:
 *                       type: object
 *                       description: Applied filters. Unused filters are omitted.
 *                       properties:
 *                         region:
 *                           type: string
 *                           example: kansai
 *                         season:
 *                           type: string
 *                           example: autumn
 *                     sortBy:
 *                       type: string
 *                       enum: [name, region, distance]
 *                       example: distance
 *                     sortOrder:
 *                       type: string
 *                       enum: [asc, desc]
 *                       example: desc
 *                 availableFilters:
 *                   type: object
 *                   description: Available filter values across the entire trip collection.
 *                   properties:
 *                     regions:
 *                       type: array
 *                       items:
 *                         type: string
 *                       example: [central, hokkaido, kansai]
 *                     seasons:
 *                       type: array
 *                       items:
 *                         type: string
 *                       example: [autumn, spring, winter]
 *       '400':
 *         description: Invalid pagination, search, filter, or sorting parameters.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error:
 *                   type: string
 *       '500':
 *         description: Internal server error.
 */
router.get('/trips', getAllTrips);


/**
 * @openapi
 * /trips:
 *   post:
 *     summary: Create a trip (Admin only)
 *     description: Creates a trip with a server-generated ID. Requires an authenticated administrator session. Both stations must exist.
 *     tags:
 *       - Trips
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - name
 *               - startStation
 *               - endStation
 *               - region
 *               - duration
 *               - distance
 *               - operatingMonths
 *               - imageUrl
 *             properties:
 *               name:
 *                 type: string
 *                 example: Automated Test Express
 *               startStation:
 *                 type: string
 *                 example: nagoya
 *               endStation:
 *                 type: string
 *                 example: toyama
 *               region:
 *                 type: string
 *                 example: central
 *               duration:
 *                 type: string
 *                 example: 3 hours
 *               distance:
 *                 type: number
 *                 minimum: 0
 *                 exclusiveMinimum: true
 *                 example: 150
 *               operatingMonths:
 *                 type: array
 *                 minItems: 1
 *                 items:
 *                   type: integer
 *                   minimum: 1
 *                   maximum: 12
 *                 example: [4, 5, 6]
 *               imageUrl:
 *                 type: string
 *                 example: /images/routes/alpine-panorama.png
 *               bestSeason:
 *                 type: string
 *                 example: spring
 *               description:
 *                 type: string
 *               highlights:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       '201':
 *         description: Trip created successfully with a server-generated ID.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id:
 *                   type: string
 *                   format: uuid
 *                 name:
 *                   type: string
 *                 distance:
 *                   type: number
 *       '400':
 *         description: Missing or invalid trip fields.
 *       '401':
 *         description: Authentication required.
 *       '403':
 *         description: Forbidden - admin role required.
 *       '500':
 *         description: Internal server error.
 */
router.post('/trips', requireApiRole('admin'), createTrip);

/**
 * @openapi
 * /trips/{id}:
 *   get:
 *     summary: Get a trip by ID
 *     description: Returns a specific trip from the Kizuna Rail database.
 *     tags:
 *       - Trips
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       '200':
 *         description: Successfully retrieved trip data.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *       '404':
 *         description: Trip not found.
 *       '500':
 *         description: Internal server error.
 *   put:
 *     summary: Update a trip (Admin only)
 *     description: Requires admin role. Updates trip details and optionally reassigns existing schedules to this trip.
 *     tags:
 *       - Trips
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The unique trip ID.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - name
 *               - startStation
 *               - endStation
 *               - region
 *               - duration
 *               - distance
 *             properties:
 *               name:
 *                 type: string
 *               startStation:
 *                 type: string
 *               endStation:
 *                 type: string
 *               region:
 *                 type: string
 *               duration:
 *                 type: string
 *               distance:
 *                 type: number
 *               operatingMonths:
 *                 type: array
 *                 items:
 *                   type: integer
 *               bestSeason:
 *                 type: string
 *               description:
 *                 type: string
 *               scheduleIds:
 *                 type: array
 *                 items:
 *                   type: integer
 *     responses:
 *       '200':
 *         description: Trip updated successfully.
 *       '400':
 *         description: Missing or invalid trip fields.
 *       '401':
 *         description: Authentication required.
 *       '403':
 *         description: Forbidden - admin role required.
 *       '404':
 *         description: Trip not found.
 *       '500':
 *         description: Internal server error.
 *   delete:
 *     summary: Delete a trip (Admin only)
 *     description: Requires admin role. Deletes a trip from the database.
 *     tags:
 *       - Trips
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The unique trip ID.
 *     responses:
 *       '204':
 *         description: Trip deleted successfully.
 *       '401':
 *         description: Authentication required.
 *       '403':
 *         description: Forbidden - admin role required.
 *       '404':
 *         description: Trip not found.
 *       '500':
 *         description: Internal server error.
 */
router.get('/trips/:id', getTripById);

router.put('/trips/:id', requireApiRole('admin'), updateTrip);

router.delete('/trips/:id', requireApiRole('admin'), deleteTrip);

/**
 * @openapi
 * /stations:
 *   get:
 *     summary: Get all stations
 *     tags:
 *       - Stations
 *     responses:
 *       '200':
 *         description: A list of stations
 *       '500':
 *         description: Internal server error
 */
router.get('/stations', getAllStations);

/**
 * @openapi
 * /stations/{id}:
 *   get:
 *     summary: Get one station by ID
 *     tags:
 *       - Stations
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The station ID
 *     responses:
 *       '200':
 *         description: Station returned successfully
 *       '404':
 *         description: Station not found
 *       '500':
 *         description: Internal server error
 */
router.get('/stations/:id', getStationById);

/**
 * @openapi
 * /bookings:
 *   get:
 *     summary: Get one page of bookings for the logged-in user, with optional filters
 *     description: Requires login. Admins get every booking. Other users get only the bookings where their email matches one of the passengers (capital letters do not matter). Sorted by booking date, newest first. Returns one page at a time, plus page info and a query info card. Can be narrowed by ticket class and by booking date range. Filters can be used alone or together, and they never let a normal user see someone else's bookings. The Bookings Admin page uses this to fill in its list.
 *     tags:
 *       - Bookings
 *     parameters:
 *       - in: query
 *         name: page
 *         required: false
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *         description: The page number to get.
 *       - in: query
 *         name: limit
 *         required: false
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 50
 *           default: 10
 *         description: The most bookings to return on one page.
 *       - in: query
 *         name: ticketClass
 *         required: false
 *         schema:
 *           type: string
 *           example: premium
 *         description: Show only bookings with this ticket class. Must be a real ticket class from the ticket classes collection (standard, premium, or first). Capital letters do not matter.
 *       - in: query
 *         name: startDate
 *         required: false
 *         schema:
 *           type: string
 *           format: date
 *           example: '2026-11-01'
 *         description: Show only bookings made on or after the start of this day (UTC). Format YYYY-MM-DD.
 *       - in: query
 *         name: endDate
 *         required: false
 *         schema:
 *           type: string
 *           format: date
 *           example: '2026-11-30'
 *         description: Show only bookings made on or before the END of this day (UTC). Format YYYY-MM-DD. Must not be before startDate.
 *     responses:
 *       '200':
 *         description: Successfully retrieved one page of bookings. A page past the end, or filters that match nothing, return an empty bookings list.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 bookings:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id:
 *                         type: string
 *                         description: The confirmation code.
 *                       scheduleId:
 *                         type: number
 *                       tripId:
 *                         type: string
 *                       ticketClass:
 *                         type: string
 *                       selectedDay:
 *                         type: string
 *                       passengers:
 *                         type: array
 *                         items:
 *                           type: object
 *                           properties:
 *                             firstName:
 *                               type: string
 *                             lastName:
 *                               type: string
 *                             email:
 *                               type: string
 *                             phone:
 *                               type: string
 *                       createdAt:
 *                         type: string
 *                         format: date-time
 *                       updatedAt:
 *                         type: string
 *                         format: date-time
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     totalItems:
 *                       type: integer
 *                       example: 13
 *                     totalPages:
 *                       type: integer
 *                       example: 2
 *                     currentPage:
 *                       type: integer
 *                       example: 1
 *                     itemsPerPage:
 *                       type: integer
 *                       example: 10
 *                     hasNextPage:
 *                       type: boolean
 *                       example: true
 *                     hasPreviousPage:
 *                       type: boolean
 *                       example: false
 *                 query:
 *                   type: object
 *                   description: Which filters and sorting were used. Same shape as the Trains search. Filters that were not used are null.
 *                   properties:
 *                     search:
 *                       type: string
 *                       nullable: true
 *                       description: Always null. Booking Admin has no keyword search.
 *                       example: null
 *                     filters:
 *                       type: object
 *                       properties:
 *                         ticketClass:
 *                           type: string
 *                           nullable: true
 *                           example: premium
 *                         startDate:
 *                           type: string
 *                           nullable: true
 *                           example: '2026-11-01'
 *                         endDate:
 *                           type: string
 *                           nullable: true
 *                           example: '2026-11-30'
 *                     sortBy:
 *                       type: string
 *                       example: createdAt
 *                     sortOrder:
 *                       type: string
 *                       example: desc
 *       '400':
 *         description: Invalid page or limit, a ticket class that does not exist, a date that is not a real YYYY-MM-DD date, a startDate after the endDate, or a filter sent more than once.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error:
 *                   type: string
 *                   example: startDate must be on or before endDate.
 *       '401':
 *         description: Not logged in.
 *       '500':
 *         description: Internal server error.
 */
/*
 * PLAIN ENGLISH: The address the Booking Admin page calls to get ONE PAGE
 *   of bookings for whoever is logged in, narrowed by any filters.
 * LOGIC: requireApiLogin runs first and sends 401 if nobody is logged in.
 *   Then getAllBookings checks page, limit, ticketClass, startDate, and
 *   endDate, sends 400 if any are bad, and sends back
 *   { bookings, pagination, query }.
 * WHY WE NEED IT: Bookings (issue #16) created /api/bookings. Feature Set 4
 *   (issue #19) made each person see the right list. Week 5 adds paging,
 *   10 at a time, sorted by booking date (issue #35), and filtering by
 *   ticket class and booking date range (issue #43).
 * LEARNING GAP: The @openapi notes above are only comments. They do not
 *   change how the code runs. npm run swagger reads them and rebuilds
 *   swagger.json, which is what the /api-docs page shows.
 *   The route line itself did not change for filtering. The filters arrive
 *   in the same web address (after the "?"), so the same route handles
 *   them. Only the controller learned to read them.
 *   This file only writes '/bookings'. The '/api' in front is added by
 *   src/routes/router.js.
 * DATA COMES FROM: getAllBookings in src/controllers/bookings.js, which
 *   gets one page from getPaginatedBookings in src/models/bookings.js.
 */
// Bookings API
router.get('/bookings', requireApiLogin, getAllBookings);

/**
 * @openapi
 * /bookings/{id}:
 *   put:
 *     summary: Update a booking
 *     description: Requires login. Admins can update any booking. Other users can update only bookings where they are a passenger. Only ticketClass, selectedDay, and passengers can be changed.
 *     tags:
 *       - Bookings
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The booking confirmation code, like KR-AB12CD.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - ticketClass
 *               - selectedDay
 *               - passengers
 *             properties:
 *               ticketClass:
 *                 type: string
 *                 description: Must match an existing ticket class code.
 *                 example: standard
 *               selectedDay:
 *                 type: string
 *                 description: A day name from monday to sunday.
 *                 example: tuesday
 *               passengers:
 *                 type: array
 *                 minItems: 1
 *                 items:
 *                   type: object
 *                   required:
 *                     - firstName
 *                     - lastName
 *                     - email
 *                   properties:
 *                     firstName:
 *                       type: string
 *                       example: Sina
 *                     lastName:
 *                       type: string
 *                       example: McBraun
 *                     email:
 *                       type: string
 *                       example: sina@example.com
 *                     phone:
 *                       type: string
 *                       example: 808-555-0100
 *     responses:
 *       '200':
 *         description: Booking updated. Returns the updated booking.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *       '400':
 *         description: Missing or invalid fields.
 *       '401':
 *         description: Not logged in.
 *       '403':
 *         description: Logged in, but not a passenger on this booking and not an admin.
 *       '404':
 *         description: No booking with that id.
 *       '500':
 *         description: Internal server error.
 *   delete:
 *     summary: Delete a booking
 *     description: Requires login. Admins can delete any booking. Other users can delete only bookings where they are a passenger.
 *     tags:
 *       - Bookings
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The booking confirmation code, like KR-AB12CD.
 *     responses:
 *       '204':
 *         description: Booking deleted. No content is returned.
 *       '401':
 *         description: Not logged in.
 *       '403':
 *         description: Logged in, but not a passenger on this booking and not an admin.
 *       '404':
 *         description: No booking with that id.
 *       '500':
 *         description: Internal server error.
 */
/*
 * PLAIN ENGLISH: The addresses for editing and deleting one booking.
 * LOGIC: Both use the booking's confirmation code in the URL (:id).
 *   requireApiLogin runs first and sends 401 if nobody is logged in.
 *   Then updateBooking or deleteBooking checks that the booking exists
 *   (404) and that the user is an admin or a passenger (403).
 * WHY WE NEED IT: Feature Set 4 (issue #19) asks for the ability to update
 *   and delete bookings through the API, secured for passengers and admins.
 * LEARNING GAP: PUT means "replace these fields with new values" and DELETE
 *   means "remove this one." The same address (/bookings/:id) does two
 *   different jobs depending on the method.
 * DATA COMES FROM: req.params.id (the code in the URL), req.body (the edit
 *   form, for PUT), and req.user (the login session).
 */
router.put('/bookings/:id', requireApiLogin, updateBooking);

router.delete('/bookings/:id', requireApiLogin, deleteBooking);

/**
 * @openapi
 * /users:
 *   get:
 *     summary: Get a paginated user list
 *     description: >
 *       Returns a paginated user list sorted by username. Administrators
 *       can filter users by role and search display names, usernames, and
 *       email addresses. Other authenticated users receive only their own
 *       account, with the same filters applied. Valid requests with no
 *       matching users return an empty users array and pagination metadata.
 *     tags:
 *       - Users
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: search
 *         required: false
 *         schema:
 *           type: string
 *           maxLength: 50
 *         description: >
 *           Keyword search across display names, usernames, and email
 *           addresses. Values longer than 50 characters are rejected.
 *       - in: query
 *         name: role
 *         required: false
 *         schema:
 *           type: string
 *           enum:
 *             - customer
 *             - admin
 *         description: Filter users by role.
 *       - in: query
 *         name: page
 *         required: false
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *         description: Page number to return; must be a positive integer.
 *       - in: query
 *         name: limit
 *         required: false
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 50
 *           default: 10
 *         description: Number of users per page; must be between 1 and 50.
 *       - in: query
 *         name: sortBy
 *         required: false
 *         schema:
 *           type: string
 *           enum:
 *             - username
 *           default: username
 *         description: User field used for sorting.
 *       - in: query
 *         name: sortOrder
 *         required: false
 *         schema:
 *           type: string
 *           enum:
 *             - asc
 *             - desc
 *           default: asc
 *         description: Sort direction; username sorting is case-insensitive.
 *     responses:
 *       '200':
 *         description: Successfully retrieved user data and pagination metadata.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 users:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id:
 *                         type: string
 *                       displayName:
 *                         type: string
 *                       username:
 *                         type: string
 *                       email:
 *                         type: string
 *                       role:
 *                         type: string
 *                         nullable: true
 *                         enum:
 *                           - customer
 *                           - admin
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     totalItems:
 *                       type: integer
 *                     totalPages:
 *                       type: integer
 *                     currentPage:
 *                       type: integer
 *                     itemsPerPage:
 *                       type: integer
 *                     hasNextPage:
 *                       type: boolean
 *                     hasPreviousPage:
 *                       type: boolean
 *                 query:
 *                   type: object
 *                   properties:
 *                     search:
 *                       type: string
 *                     filters:
 *                       type: object
 *                       properties:
 *                         role:
 *                           type: string
 *                           nullable: true
 *                           enum:
 *                             - customer
 *                             - admin
 *                     sortBy:
 *                       type: string
 *                       enum:
 *                         - username
 *                     sortOrder:
 *                       type: string
 *                       enum:
 *                         - asc
 *                         - desc
 *             example:
 *               users: []
 *               pagination:
 *                 totalItems: 0
 *                 totalPages: 0
 *                 currentPage: 1
 *                 itemsPerPage: 10
 *                 hasNextPage: false
 *                 hasPreviousPage: false
 *               query:
 *                 search: ""
 *                 filters:
 *                   role: null
 *                 sortBy: username
 *                 sortOrder: asc
 *       '400':
 *         description: Invalid pagination or sorting parameters.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error:
 *                   type: string
 *                 allowedFields:
 *                   type: array
 *                   items:
 *                     type: string
 *                     enum:
 *                       - username
 *                 allowedRoles:
 *                   type: array
 *                   items:
 *                     type: string
 *                     enum:
 *                       - customer
 *                       - admin
 *             examples:
 *               invalidPagination:
 *                 summary: Invalid page or limit
 *                 value:
 *                   error: Page and limit must be positive integers.
 *               invalidSortField:
 *                 summary: Unsupported sort field
 *                 value:
 *                   error: Invalid sort field.
 *                   allowedFields:
 *                     - username
 *               invalidSortOrder:
 *                 summary: Unsupported sort direction
 *                 value:
 *                   error: Sort order must be asc or desc.
 *               invalidSearch:
 *                 summary: Search text exceeds the maximum length
 *                 value:
 *                   error: Search must not exceed 50 characters.
 *               invalidRole:
 *                 summary: Unsupported role
 *                 value:
 *                   error: Invalid role.
 *                   allowedRoles:
 *                     - customer
 *                     - admin
 *               invalidSearchType:
 *                 summary: Search or role is not a string
 *                 value:
 *                   error: Search and role parameters must be strings.
 *       '401':
 *         description: Authentication is required.
 *       '500':
 *         description: Internal server error.
 */
// Users API
router.get('/users', requireApiLogin, getUsers);

/**
 * @openapi
 * /users/{id}:
 *   put:
 *     summary: Update a user's role
 *     description: Allows an authenticated administrator to change only a user's role.
 *     tags:
 *       - Users
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The unique user ID.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - role
 *             properties:
 *               role:
 *                 type: string
 *                 enum:
 *                   - customer
 *                   - admin
 *     responses:
 *       '200':
 *         description: User role updated successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id:
 *                   type: string
 *                 displayName:
 *                   type: string
 *                 username:
 *                   type: string
 *                 email:
 *                   type: string
 *                 role:
 *                   type: string
 *                   enum:
 *                     - customer
 *                     - admin
 *       '400':
 *         description: The role is missing or invalid.
 *       '401':
 *         description: Authentication is required.
 *       '403':
 *         description: Administrator authorization is required.
 *       '404':
 *         description: The user was not found.
 *       '500':
 *         description: Internal server error.
 */
router.put('/users/:id', requireApiRole('admin'), updateUserRole);

/**
 * @openapi
 * /users/{id}:
 *   delete:
 *     summary: Delete a user
 *     description: Allows an authenticated administrator to delete a user.
 *     tags:
 *       - Users
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: The unique user ID.
 *     responses:
 *       '204':
 *         description: User deleted successfully.
 *       '401':
 *         description: Authentication is required.
 *       '403':
 *         description: Administrator authorization is required.
 *       '404':
 *         description: The user was not found.
 *       '500':
 *         description: Internal server error.
 */
router.delete('/users/:id', requireApiRole('admin'), deleteUser);

export default router;
