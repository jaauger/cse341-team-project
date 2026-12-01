// Cache DOM references for the list container, status banner, and HTML templates
const tripList = document.querySelector('#trip-list');
const statusMessage = document.querySelector('#trip-status-message');
const cardTemplate = document.querySelector('#trip-card-template');
const editTemplate = document.querySelector('#trip-edit-template');

// Cache DOM references for PR 2 filter/search controls and PR 1 pagination controls
const filterForm = document.querySelector('#trip-filter-form');
const resetFiltersBtn = document.querySelector('#trip-reset-filters-btn');
const prevPageBtn = document.querySelector('#prev-page-btn');
const nextPageBtn = document.querySelector('#next-page-btn');
const pageInfoEl = document.querySelector('#trip-page-info');

// Single source of truth for current pagination (10 per page) and active filters/search
const state = {
    page: 1,
    limit: 10,
    search: '',
    region: '',
    season: ''
};

// In-memory lookup maps for the current page of trips, stations, and schedules
let tripsById = new Map();
let stationsById = new Map();
let allStations = [];
let allSchedules = [];
let filtersPopulated = false;

// Safely extract a JSON error message from a failed fetch response
const getErrorMessage = async (response, fallback) => {
    try {
        const data = await response.json();
        return data.message || fallback;
    } catch {
        return fallback;
    }
};

// Format a schedule object into a readable string for trip cards and edit dropdowns
const formatScheduleLabel = (schedule) => {
    const days = Array.isArray(schedule.daysOfWeek)
        ? schedule.daysOfWeek.map((day) => day.slice(0, 3)).join(', ')
        : '';
    return `#${schedule.id}: ${schedule.departureTime} -> ${schedule.arrivalTime}${days ? ` (${days})` : ''}`;
};

// Convert a station ID into its human-readable name if loaded
const getStationName = (stationId) => {
    const station = stationsById.get(stationId);
    return station ? station.name : stationId;
};

// Return all schedules assigned to a specific trip ID
const getSchedulesForTrip = (tripId) => {
    return allSchedules.filter((schedule) => schedule.tripId === tripId);
};

// Call the shared GET /api/trips endpoint using the team's agreed query parameters
// (page, limit, search, region, season) and read trips, pagination, and availableFilters
const fetchTripsPage = async ({ page, limit, search, region, season }) => {
    const params = new URLSearchParams({
        page: String(page),
        limit: String(limit)
    });

    // Only append optional filter/search parameters when the user has entered a value
    if (search) params.set('search', search);
    if (region) params.set('region', region);
    if (season) params.set('season', season);

    const response = await fetch(`/api/trips?${params.toString()}`);
    if (!response.ok) {
        throw new Error(await getErrorMessage(response, 'Unable to load trips from the API.'));
    }

    const payload = await response.json();

    return {
        trips: Array.isArray(payload.trips) ? payload.trips : [],
        pagination: payload.pagination || null,
        availableFilters: payload.availableFilters || null
    };
};

// Populate the Region and Season dropdowns once using database values from the API
const populateFilterDropdowns = (availableFilters) => {
    if (filtersPopulated || !availableFilters || !filterForm) return;

    const fillSelect = (selectEl, values, defaultLabel) => {
        if (!selectEl || !Array.isArray(values)) return;

        const currentValue = selectEl.value;
        selectEl.replaceChildren();

        const defaultOption = document.createElement('option');
        defaultOption.value = '';
        defaultOption.textContent = defaultLabel;
        selectEl.append(defaultOption);

        for (const value of values) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = value.charAt(0).toUpperCase() + value.slice(1);
            selectEl.append(option);
        }

        selectEl.value = currentValue;
    };

    fillSelect(filterForm.elements.region, availableFilters.regions, 'All Regions');
    fillSelect(filterForm.elements.season, availableFilters.seasons, 'All Seasons');
    filtersPopulated = true;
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

// Render cards for the trips currently stored in tripsById using textContent (XSS-safe)
const renderTrips = () => {
    if (tripsById.size === 0) {
        const emptyMsg = document.createElement('p');
        emptyMsg.textContent = 'No matching trips found.';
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

// Fetch the active page/filter set from /api/trips and refresh filters, list, and pagination UI
const loadTrips = async () => {
    statusMessage.textContent = 'Loading trips...';
    try {
        const { trips, pagination, availableFilters } = await fetchTripsPage(state);
        tripsById = new Map(trips.map((trip) => [trip.id, trip]));
        populateFilterDropdowns(availableFilters);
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

// Save inline edits via PUT /api/trips/:id, then reload schedules and the current page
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

        // Refresh schedules so reassigned schedules show accurately on cards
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

// Swap a trip card with its pre-filled inline edit form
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

// Delete a trip via DELETE /api/trips/:id and refresh schedules and current page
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

// Use event delegation on #trip-list so Edit, Cancel, and Delete work across page re-renders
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

// PR 2: Apply keyword search, Region, and Season filters and reset pagination to page 1
if (filterForm) {
    filterForm.addEventListener('submit', (event) => {
        event.preventDefault();
        state.search = filterForm.elements.search.value.trim();
        state.region = filterForm.elements.region.value.trim();
        state.season = filterForm.elements.season.value.trim();
        state.page = 1;
        loadTrips();
    });
}

// PR 2: Clear filter inputs and reload unfiltered results from page 1
if (resetFiltersBtn && filterForm) {
    resetFiltersBtn.addEventListener('click', () => {
        filterForm.reset();
        state.search = '';
        state.region = '';
        state.season = '';
        state.page = 1;
        loadTrips();
    });
}

// Load supporting station and schedule data first, then fetch the first page of trips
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