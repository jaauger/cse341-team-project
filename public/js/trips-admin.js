// Cache DOM references for the admin list, status banner, templates, and pagination
const tripList = document.querySelector('#trip-list');
const statusMessage = document.querySelector('#trip-status-message');
const cardTemplate = document.querySelector('#trip-card-template');
const editTemplate = document.querySelector('#trip-edit-template');

const prevPageBtn = document.querySelector('#prev-page-btn');
const nextPageBtn = document.querySelector('#next-page-btn');
const pageInfoEl = document.querySelector('#trip-page-info');

// Tracks active page and page size (10 trips per page for PR 1)
const state = {
    page: 1,
    limit: 10
};

// Lookup caches for trips on the current page, stations, and schedules
let tripsById = new Map();
let stationsById = new Map();
let allStations = [];
let allSchedules = [];

// Extract a readable error message from a failed API response
const getErrorMessage = async (response, fallback) => {
    try {
        const data = await response.json();
        return data.message || fallback;
    } catch {
        return fallback;
    }
};

// Format a schedule object into a compact label for display and selection
const formatScheduleLabel = (schedule) => {
    const days = Array.isArray(schedule.daysOfWeek)
        ? schedule.daysOfWeek.map((day) => day.slice(0, 3)).join(', ')
        : '';
    return `#${schedule.id}: ${schedule.departureTime} -> ${schedule.arrivalTime}${days ? ` (${days})` : ''}`;
};

// Resolve a station ID to its display name when available
const getStationName = (stationId) => {
    const station = stationsById.get(stationId);
    return station ? station.name : stationId;
};

// Return all schedules currently assigned to a given trip ID
const getSchedulesForTrip = (tripId) => {
    return allSchedules.filter((schedule) => schedule.tripId === tripId);
};

// Fetch a single page of trips from /api/trips using page and limit query params
const fetchTripsPage = async ({ page, limit }) => {
    const params = new URLSearchParams({
        page: String(page),
        limit: String(limit)
    });

    const response = await fetch(`/api/trips?${params.toString()}`);
    if (!response.ok) {
        throw new Error(await getErrorMessage(response, 'Unable to load trips from the API.'));
    }

    const payload = await response.json();

    return {
        trips: Array.isArray(payload.trips) ? payload.trips : [],
        pagination: payload.pagination || null
    };
};

// Update the page counter text and enable/disable Previous and Next buttons
const updatePaginationUI = (pagination) => {
    if (!pagination || !pageInfoEl || !prevPageBtn || !nextPageBtn) return;

    const { currentPage: page, totalItems, totalPages, hasPreviousPage, hasNextPage } = pagination;
    state.page = page;

    pageInfoEl.textContent = totalPages === 0
        ? 'Page 0 of 0 (0 trips)'
        : `Page ${page} of ${totalPages} (${totalItems} trips)`;

    prevPageBtn.disabled = !hasPreviousPage;
    nextPageBtn.disabled = !hasNextPage;
};

// Render cards for the trips currently stored in tripsById
const renderTrips = () => {
    if (tripsById.size === 0) {
        const emptyMsg = document.createElement('p');
        emptyMsg.textContent = 'No trips found.';
        tripList.replaceChildren(emptyMsg);
        return;
    }

    const fragment = document.createDocumentFragment();

    for (const trip of tripsById.values()) {
        const clone = cardTemplate.content.cloneNode(true);
        const card = clone.querySelector('.trip-card');
        const assignedSchedules = getSchedulesForTrip(trip.id);

        card.dataset.tripId = trip.id;
        card.querySelector('.trip-name').textContent = trip.name;
        card.querySelector('.trip-description').textContent = trip.description || '';
        card.querySelector('.trip-start').textContent = getStationName(trip.startStation);
        card.querySelector('.trip-end').textContent = getStationName(trip.endStation);
        card.querySelector('.trip-meta').textContent =
            `${trip.region} | ${trip.duration} | ${trip.distance} km` +
            (trip.bestSeason ? ` | Best Season: ${trip.bestSeason}` : '');
        card.querySelector('.trip-months').textContent = Array.isArray(trip.operatingMonths)
            ? trip.operatingMonths.join(', ')
            : 'None';
        card.querySelector('.trip-schedules').textContent = assignedSchedules.length > 0
            ? assignedSchedules.map(formatScheduleLabel).join(' | ')
            : 'None';

        fragment.append(clone);
    }

    tripList.replaceChildren(fragment);
};

// Fetch the current page of trips, re-render the list, and refresh pagination UI
const loadTrips = async () => {
    statusMessage.textContent = 'Loading trips...';
    try {
        const { trips, pagination } = await fetchTripsPage(state);
        tripsById = new Map(trips.map((trip) => [trip.id, trip]));
        renderTrips();
        updatePaginationUI(pagination);
        statusMessage.textContent = '';
    } catch (error) {
        console.error('Error loading trips:', error);
        statusMessage.textContent = error.message || 'Failed to load trip data.';
    }
};

// Populate start/end station dropdowns inside the inline edit form
const populateStationSelect = (selectEl, selectedStationId) => {
    for (const station of allStations) {
        const option = document.createElement('option');
        option.value = station.id;
        option.textContent = station.name;
        option.selected = station.id === selectedStationId;
        selectEl.append(option);
    }
};

// Populate the multi-select schedule picker inside the inline edit form
const populateScheduleSelect = (selectEl, tripId) => {
    for (const schedule of allSchedules) {
        const option = document.createElement('option');
        option.value = String(schedule.id);
        const currentOwner = schedule.tripId && schedule.tripId !== tripId && schedule.tripId !== 'unassigned'
            ? ` [currently: ${schedule.tripId}]`
            : '';
        option.textContent = `${formatScheduleLabel(schedule)}${currentOwner}`;
        option.selected = schedule.tripId === tripId;
        selectEl.append(option);
    }
};

// Submit inline trip edits via PUT /api/trips/:id and refresh schedules and list
const saveTrip = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const tripId = form.dataset.tripId;

    const operatingMonths = form.elements.operatingMonths.value
        .split(',')
        .map((val) => Number(val.trim()))
        .filter((num) => Number.isInteger(num) && num >= 1 && num <= 12);

    const scheduleIds = Array.from(form.elements.schedules.selectedOptions).map(
        (option) => Number(option.value)
    );

    const payload = {
        name: form.elements.name.value.trim(),
        description: form.elements.description.value.trim(),
        startStation: form.elements.startStation.value,
        endStation: form.elements.endStation.value,
        region: form.elements.region.value.trim(),
        duration: form.elements.duration.value.trim(),
        distance: Number(form.elements.distance.value),
        bestSeason: form.elements.bestSeason.value.trim(),
        operatingMonths,
        scheduleIds
    };

    try {
        const response = await fetch(`/api/trips/${encodeURIComponent(tripId)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            statusMessage.textContent = await getErrorMessage(response, 'Unable to update trip.');
            return;
        }

        const updatedTrip = await response.json();

        // Refresh schedules list from API so reassigned schedules display accurately
        const schedulesRes = await fetch('/api/schedules');
        if (schedulesRes.ok) {
            allSchedules = await schedulesRes.json();
        }

        await loadTrips();
        statusMessage.textContent = `Updated "${updatedTrip.name}".`;
    } catch (error) {
        console.error('Update trip request failed:', error);
        statusMessage.textContent = 'Network error while updating trip.';
    }
};

// Replace a trip card with its pre-filled inline edit form
const showEditor = (card, trip) => {
    const editor = editTemplate.content.cloneNode(true);
    const form = editor.querySelector('.trip-edit-form');

    form.dataset.tripId = trip.id;
    form.elements.name.value = trip.name || '';
    form.elements.description.value = trip.description || '';
    form.elements.region.value = trip.region || '';
    form.elements.duration.value = trip.duration || '';
    form.elements.distance.value = trip.distance ?? '';
    form.elements.bestSeason.value = trip.bestSeason || '';
    form.elements.operatingMonths.value = Array.isArray(trip.operatingMonths)
        ? trip.operatingMonths.join(', ')
        : '';

    populateStationSelect(form.elements.startStation, trip.startStation);
    populateStationSelect(form.elements.endStation, trip.endStation);
    populateScheduleSelect(form.elements.schedules, trip.id);

    form.addEventListener('submit', saveTrip);
    card.replaceWith(editor);
    form.elements.name.focus();
};

// Delete a trip via DELETE /api/trips/:id and refresh schedules and list
const deleteTrip = async (trip) => {
    const confirmed = window.confirm(`Are you sure you want to delete "${trip.name}"?`);
    if (!confirmed) return;

    try {
        const response = await fetch(`/api/trips/${encodeURIComponent(trip.id)}`, {
            method: 'DELETE'
        });

        if (!response.ok) {
            statusMessage.textContent = await getErrorMessage(response, 'Unable to delete trip.');
            return;
        }

        const schedulesRes = await fetch('/api/schedules');
        if (schedulesRes.ok) {
            allSchedules = await schedulesRes.json();
        }

        await loadTrips();
        statusMessage.textContent = `Deleted "${trip.name}".`;
    } catch (error) {
        console.error('Delete trip request failed:', error);
        statusMessage.textContent = 'Network error while deleting trip.';
    }
};

// Delegate Edit, Cancel, and Delete actions on trip cards
tripList.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;

    const container = button.closest('[data-trip-id]');
    if (!container) return;

    const trip = tripsById.get(container.dataset.tripId);
    const { action } = button.dataset;

    if (action === 'edit' && trip) {
        showEditor(container, trip);
    } else if (action === 'cancel') {
        renderTrips();
    } else if (action === 'delete' && trip) {
        await deleteTrip(trip);
    }
});

// Step backward one page when Previous is clicked
if (prevPageBtn) {
    prevPageBtn.addEventListener('click', () => {
        if (state.page > 1) {
            state.page -= 1;
            loadTrips();
        }
    });
}

// Step forward one page when Next is clicked
if (nextPageBtn) {
    nextPageBtn.addEventListener('click', () => {
        state.page += 1;
        loadTrips();
    });
}

// Load supporting station and schedule data first, then load the first page of trips
const initTripAdmin = async () => {
    try {
        const [stationsRes, schedulesRes] = await Promise.all([
            fetch('/api/stations'),
            fetch('/api/schedules')
        ]);

        allStations = stationsRes.ok ? await stationsRes.json() : [];
        allSchedules = schedulesRes.ok ? await schedulesRes.json() : [];
        stationsById = new Map(allStations.map((station) => [station.id, station]));

        await loadTrips();
    } catch (error) {
        console.error('Failed to initialize trip admin page:', error);
        statusMessage.textContent = error.message || 'Failed to load trip data.';
    }
};

initTripAdmin();