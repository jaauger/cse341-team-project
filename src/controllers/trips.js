import {
    getPaginatedTrips as findPaginatedTrips,
    getTripById as findTripById,
    updateTrip as updateTripInDb,
    deleteTrip as deleteTripFromDb,
    createTrip as createTripInDb
} from '../models/trips.js';

import { randomUUID } from 'node:crypto';
import { getStationById } from '../models/stations.js';

import {
    updateSchedulesForTrip,
    unassignSchedulesForTrip
} from '../models/schedules.js';

const MAX_LIMIT = 50;
const MAX_SEARCH_LENGTH = 50;
const ALLOWED_SORT_FIELDS = ['name', 'region', 'distance'];
const ALLOWED_SORT_ORDERS = ['asc', 'desc'];

export async function getTripById(req, res) {
    try {
        const { id } = req.params;
        const trip = await findTripById(id);
        if (!trip) {
            return res.status(404).json({ message: 'Trip not found' });
        }
        return res.status(200).json(trip);
    } catch (error) {
        console.error('Error fetching trip:', error);
        return res.status(500).json({ message: 'Failed to fetch trip' });
    }
}

export async function getAllTrips(req, res) {
    try {
        const pageParam = req.query.page ?? '1';
        const limitParam = req.query.limit ?? '10';

        const isPositiveInteger = (value) =>
            typeof value === 'string' && /^[1-9]\d*$/.test(value);

        if (!isPositiveInteger(pageParam) || !isPositiveInteger(limitParam)) {
            return res.status(400).json({
                error: 'Page and limit must be positive integers.'
            });
        }

        const page = Number(pageParam);
        const limit = Number(limitParam);

        if (
            !Number.isSafeInteger(page) ||
            page < 1 ||
            !Number.isSafeInteger(limit) ||
            limit < 1 ||
            limit > MAX_LIMIT
        ) {
            return res.status(400).json({
                error: `Page must be a positive integer and limit must be between 1 and ${MAX_LIMIT}.`
            });
        }

        if (!Number.isSafeInteger((page - 1) * limit)) {
            return res.status(400).json({
                error: 'Requested page is too large.'
            });
        }

        const regionParam = req.query.region ?? '';
        const seasonParam = req.query.season ?? '';

        const searchParam = req.query.search ?? '';
        const sortBy = req.query.sortBy ?? 'name';
        const sortOrder = req.query.sortOrder ?? 'asc';

        if (typeof searchParam !== 'string') {
            return res.status(400).json({
                error: 'Search must be a string.'
            });
        }

        const search = searchParam.trim();

        if (search.length > MAX_SEARCH_LENGTH) {
            return res.status(400).json({
                error: `Search must not exceed ${MAX_SEARCH_LENGTH} characters.`
            });
        }

        if (!ALLOWED_SORT_FIELDS.includes(sortBy)) {
            return res.status(400).json({
                error: 'Sort field must be name, region, or distance.'
            });
        }

        if (!ALLOWED_SORT_ORDERS.includes(sortOrder)) {
            return res.status(400).json({
                error: 'Sort order must be asc or desc.'
            });
        }

        if (typeof regionParam !== 'string' ||
            typeof seasonParam !== 'string') {
            return res.status(400).json({
                error: 'Region and season must be strings.'
            });
        }

        const filters = {};

        const region = regionParam.trim();
        const season = seasonParam.trim();

        if (region && region !== 'all') {
            filters.region = region;
        }

        if (season && season !== 'all') {
            filters.season = season;
        }

        const { trips, totalItems, availableFilters } =
            await findPaginatedTrips({
                page,
                limit,
                filters,
                search,
                sortBy,
                sortOrder
            });

        const totalPages = Math.ceil(totalItems / limit);

        const pagination = {
            totalItems,
            totalPages,
            currentPage: page,
            itemsPerPage: limit,
            hasNextPage: page < totalPages,
            hasPreviousPage: page > 1 && totalPages > 0
        };

        const query = {
            search,
            filters,
            sortBy,
            sortOrder
        };

        return res.status(200).json({
            trips,
            pagination,
            query,
            availableFilters
        });

    } catch (error) {
        console.error('Error fetching trips:', error);
        return res.status(500).json({ error: 'Failed to fetch trips' });
    }
}

export async function getTripDetailsPage(req, res) {
    const { tripId } = req.params;
    const details = await findTripById(tripId);

    if (!details) {
        return res.status(404).render('errors/404');
    }

    return res.render('trips/details', {
        title: 'Trip Details',
        details
    });
}

export async function getTripsListPage(req, res) {
    return res.render('trips/list', { title: 'Scenic Train Trips' });
}

export const tripsAdminPage = (req, res) => {
    return res.render('trips/admin', { title: 'Trip Admin | Kizuna Rail' });
};

export const updateTrip = async (req, res) => {
    try {
        const { id } = req.params;
        const {
            name,
            startStation,
            endStation,
            region,
            duration,
            distance,
            operatingMonths,
            bestSeason,
            description,
            scheduleIds
        } = req.body;

        if (!name || !startStation || !endStation || !region || !duration || distance === undefined) {
            return res.status(400).json({ message: 'Missing required trip fields.' });
        }

        const parsedDistance = Number(distance);
        if (Number.isNaN(parsedDistance) || parsedDistance <= 0) {
            return res.status(400).json({ message: 'Distance must be a positive number.' });
        }

        const parsedMonths = Array.isArray(operatingMonths)
            ? operatingMonths
                .map((month) => Number(month))
                .filter((month) => Number.isInteger(month) && month >= 1 && month <= 12)
            : undefined;

        if (parsedMonths !== undefined && parsedMonths.length === 0) {
            return res.status(400).json({ message: 'Operating months must include at least one valid month (1-12).' });
        }

        const updatedTrip = await updateTripInDb(id, {
            name: String(name).trim(),
            startStation: String(startStation).trim(),
            endStation: String(endStation).trim(),
            region: String(region).trim(),
            duration: String(duration).trim(),
            distance: parsedDistance,
            operatingMonths: parsedMonths,
            bestSeason: bestSeason !== undefined ? String(bestSeason).trim() : undefined,
            description: description !== undefined ? String(description).trim() : undefined
        });

        if (!updatedTrip) {
            return res.status(404).json({ message: 'Trip not found.' });
        }

        if (Array.isArray(scheduleIds)) {
            await updateSchedulesForTrip(id, scheduleIds);
        }

        return res.status(200).json(updatedTrip);
    } catch (error) {
        console.error('Error updating trip:', error);
        if (error.name === 'ValidationError' || error.name === 'CastError') {
            return res.status(400).json({ message: 'Invalid trip data.' });
        }
        return res.status(500).json({ message: 'Failed to update trip.' });
    }
};

export const deleteTrip = async (req, res) => {
    try {
        const { id } = req.params;
        const deletedTrip = await deleteTripFromDb(id);

        if (!deletedTrip) {
            return res.status(404).json({ message: 'Trip not found.' });
        }

        await unassignSchedulesForTrip(id);
        return res.status(204).send();
    } catch (error) {
        console.error('Error deleting trip:', error);
        return res.status(500).json({ message: 'Failed to delete trip.' });
    }
};

export const createTrip = async (req, res) => {
    try {
        const {
            name,
            startStation,
            endStation,
            region,
            duration,
            distance,
            operatingMonths,
            imageUrl,
            bestSeason,
            description,
            highlights
        } = req.body ?? {};

        const requiredStrings = [
            name, startStation, endStation,
            region, duration, imageUrl
        ];

        if (requiredStrings.some(
            value => typeof value !== 'string' || !value.trim()
        )) {
            return res.status(400).json({
                message: 'Missing or invalid required trip fields.'
            });
        }

        if (!Number.isFinite(distance) || distance <= 0) {
            return res.status(400).json({
                message: 'Distance must be a positive number.'
            });
        }

        if (!Array.isArray(operatingMonths) ||
            operatingMonths.length === 0 ||
            operatingMonths.some(month =>
                !Number.isInteger(month) || month < 1 || month > 12
            )) {
            return res.status(400).json({
                message: 'Operating months must contain valid months (1-12).'
            });
        }

        const origin = await getStationById(startStation.trim());
        const destination = await getStationById(endStation.trim());

        if (!origin || !destination) {
            return res.status(400).json({
                message: 'Start and end stations must exist.'
            });
        }

        if ((bestSeason !== undefined && typeof bestSeason !== 'string') ||
            (description !== undefined && typeof description !== 'string') ||
            (highlights !== undefined &&
                (!Array.isArray(highlights) ||
                    highlights.some(item => typeof item !== 'string')))) {
            return res.status(400).json({
                message: 'Invalid optional trip fields.'
            });
        }

        const createdTrip = await createTripInDb({
            id: randomUUID(),
            name: name.trim(),
            startStation: startStation.trim(),
            endStation: endStation.trim(),
            region: region.trim(),
            duration: duration.trim(),
            distance,
            operatingMonths,
            imageUrl: imageUrl.trim(),
            bestSeason: bestSeason?.trim(),
            description: description?.trim(),
            highlights
        });

        return res.status(201).json(createdTrip);

    } catch (error) {
        if (error.name === 'ValidationError' ||
            error.name === 'CastError') {
            return res.status(400).json({
                message: 'Invalid trip data.'
            });
        }

        console.error('Error creating trip:', error);

        return res.status(500).json({
            message: 'Failed to create trip.'
        });
    }
};
