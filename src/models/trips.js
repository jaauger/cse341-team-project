import trip from './schemas/trips.js';

export async function getTripById(id) {
    return trip.findOne({ id }).lean();
}

export async function getAllTrips() {
    return trip.find({}).lean();
}

export async function getPaginatedTrips({
    page,
    limit,
    filters = {},
    search = '',
    sortBy = 'name',
    sortOrder = 'asc'
}) {
    const criteria = {};
    if (search) {
        const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

        criteria.$or = [
            { name: { $regex: escapedSearch, $options: 'i' } },
            { description: { $regex: escapedSearch, $options: 'i' } }
        ];
    }

    if (filters.region) {
        criteria.region = filters.region;
    }

    if (filters.season) {
        criteria.bestSeason = filters.season;
    }
    const skip = (page - 1) * limit;

    const trips = await trip.find(criteria)
        .sort({
            [sortBy]: sortOrder === 'desc' ? -1 : 1,
            _id: 1
        })
        .skip(skip)
        .limit(limit)
        .lean();

    const totalItems = await trip.countDocuments(criteria);

    const regions = await trip.distinct('region');
    const seasons = await trip.distinct('bestSeason');

    const availableFilters = {
        regions: regions.filter(Boolean).sort(),
        seasons: seasons.filter(Boolean).sort()
    };

    return { trips, totalItems, availableFilters };
}

export const updateTrip = async (id, tripData) => {
    const allowedUpdates = {};

    if (tripData.name !== undefined) allowedUpdates.name = tripData.name;
    if (tripData.startStation !== undefined) allowedUpdates.startStation = tripData.startStation;
    if (tripData.endStation !== undefined) allowedUpdates.endStation = tripData.endStation;
    if (tripData.region !== undefined) allowedUpdates.region = tripData.region;
    if (tripData.duration !== undefined) allowedUpdates.duration = tripData.duration;
    if (tripData.distance !== undefined) allowedUpdates.distance = tripData.distance;
    if (tripData.operatingMonths !== undefined) allowedUpdates.operatingMonths = tripData.operatingMonths;
    if (tripData.imageUrl !== undefined) allowedUpdates.imageUrl = tripData.imageUrl;
    if (tripData.highlights !== undefined) allowedUpdates.highlights = tripData.highlights;
    if (tripData.bestSeason !== undefined) allowedUpdates.bestSeason = tripData.bestSeason;
    if (tripData.description !== undefined) allowedUpdates.description = tripData.description;

    return trip.findOneAndUpdate(
        { id },
        { $set: allowedUpdates },
        { new: true, runValidators: true }
    ).lean();
};

export const deleteTrip = async (id) => {
    return trip.findOneAndDelete({ id }).lean();
};

export const createTrip = async (tripData) => {
    return await trip.create(tripData);
};
