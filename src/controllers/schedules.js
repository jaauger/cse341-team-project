import {
    getSchedulesByTripId,
    getAllSchedules as findAllSchedules,
    getScheduleById as findScheduleById
} from '../models/schedules.js';

export async function getSchedulesForTrip(req, res) {
    try {
        const schedules = await getSchedulesByTripId(req.params.id);

        return res.status(200).json(schedules);
    } catch (error) {
        return res.status(500).json({
            error: 'Unable to retrieve schedules'
        });
    }
}

export async function getSchedulesForTripAndMonth(req, res) {
    const tripId = req.params.id;
    const month = Number(req.query.month);

    if (!Number.isInteger(month) || month < 1 || month > 12) {
        return res.status(400).json({
            error: 'Invalid month. Enter a number between 1 and 12.'
        });
    }

    try {
        const schedules = await getSchedulesByTripId(tripId, month);

        return res.status(200).json(schedules);
    } catch (error) {
        return res.status(500).json({
            error: 'Unable to retrieve schedules'
        });
    }
}

export const getAllSchedules = async (req, res) => {
    try {
        const schedules = await findAllSchedules();
        return res.status(200).json(schedules);
    } catch (error) {
        console.error('Error fetching all schedules:', error);
        return res.status(500).json({ message: 'Failed to fetch schedules.' });
    }
};

export const getScheduleById = async (req, res) => {
    try {
        const scheduleId = Number(req.params.id);

        if (!Number.isInteger(scheduleId)) {
            return res.status(404).json({ message: 'Schedule not found' });
        }

        const schedule = await findScheduleById(scheduleId);

        if (!schedule) {
            return res.status(404).json({ message: 'Schedule not found' });
        }

        return res.status(200).json(schedule);
    } catch (error) {
        console.error('Error fetching schedule by ID:', error);
        return res.status(500).json({ message: 'Failed to fetch schedule.' });
    }
};