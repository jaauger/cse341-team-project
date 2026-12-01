const hookRegionSorter = () => {
    const regionSelect = document.getElementById('region-filter');
    if (regionSelect) {
        regionSelect.addEventListener('change', () => {
            const selectedRegion = regionSelect.value;
            const url = new URL(window.location.href);

            if (selectedRegion && selectedRegion !== 'all') {
                url.searchParams.set('region', selectedRegion);
            } else {
                url.searchParams.delete('region');
            }

            window.location.href = url.toString();
        });
    }
};

const hookSeasonSorter = () => {
    const seasonSelect = document.getElementById('season-filter');

    if (seasonSelect) {
        seasonSelect.addEventListener('change', () => {
            const selectedSeason = seasonSelect.value;
            const url = new URL(window.location.href);

            if (selectedSeason && selectedSeason !== 'all') {
                url.searchParams.set('season', selectedSeason);
            } else {
                url.searchParams.delete('season');
            }

            window.location.href = url.toString();
        });
    }
};

const hookTripsCatalog = async () => {
    const listEl = document.querySelector('.routes-grid');
    const templateEl = document.getElementById('route-card-template');
    const regionSelect = document.getElementById('region-filter');
    const seasonSelect = document.getElementById('season-filter');

    const filtersForm = document.getElementById('filters');
    const searchInput = document.getElementById('trip-search');
    const searchButton = document.getElementById('trip-search-btn');
    const sortBySelect = document.getElementById('trip-sort-by');
    const sortOrderSelect = document.getElementById('trip-sort-order');
    const resetButton = document.getElementById('trip-reset-btn');

    const loadingEl = document.getElementById('trips-loading');
    const errorEl = document.getElementById('trips-error');
    const emptyEl = document.getElementById('trips-empty');
    const paginationEl = document.getElementById('trips-pagination');
    const prevButton = document.getElementById('trips-prev');
    const nextButton = document.getElementById('trips-next');
    const pageInfoEl = document.getElementById('trips-page-info');
    const paginationSummaryEl = document.getElementById('trips-pagination-summary');

    if (
        !listEl || !templateEl || !regionSelect || !seasonSelect ||
        !loadingEl || !errorEl || !emptyEl ||
        !paginationEl || !prevButton || !nextButton ||
        !pageInfoEl || !paginationSummaryEl ||
        !filtersForm || !searchInput || !searchButton ||
        !sortBySelect || !sortOrderSelect || !resetButton
    ) {
        return;
    }

    let currentPage = 1;
    const itemsPerPage = 10;
    let isLoading = false;

    const updatePagination = (pagination, tripCount) => {
        currentPage = pagination.currentPage;

        pageInfoEl.textContent = pagination.totalPages === 0
            ? 'Page 0 of 0'
            : `Page ${currentPage} of ${pagination.totalPages}`;

        prevButton.disabled = !pagination.hasPreviousPage;
        nextButton.disabled = !pagination.hasNextPage;

        const firstItem = (currentPage - 1) * pagination.itemsPerPage + 1;
        const lastItem = firstItem + tripCount - 1;

        paginationSummaryEl.textContent = tripCount === 0
            ? `Showing 0 of ${pagination.totalItems} trips`
            : `Showing ${firstItem}–${lastItem} of ${pagination.totalItems} trips`;

        paginationEl.hidden = false;
    };

    const loadTrips = async (page) => {

        if (isLoading) {
            return;
        }

        isLoading = true;
        loadingEl.hidden = false;
        errorEl.hidden = true;
        emptyEl.hidden = true;
        regionSelect.disabled = true;
        seasonSelect.disabled = true;
        searchInput.disabled = true;
        searchButton.disabled = true;
        sortBySelect.disabled = true;
        sortOrderSelect.disabled = true;
        resetButton.disabled = true;
        prevButton.disabled = true;
        nextButton.disabled = true;

        try {
            const pageUrl = new URL(window.location.href);

            const initialRegion = pageUrl.searchParams.get('region')?.trim() || 'all';
            const initialSeason = pageUrl.searchParams.get('season')?.trim() || 'all';
            const initialSearch = pageUrl.searchParams.get('search')?.trim() || '';

            const sortByParam = pageUrl.searchParams.get('sortBy');
            const sortOrderParam = pageUrl.searchParams.get('sortOrder');

            const initialSortBy = ['name', 'region', 'distance'].includes(sortByParam)
                ? sortByParam : 'name';

            const initialSortOrder = ['asc', 'desc'].includes(sortOrderParam)
                ? sortOrderParam : 'asc';

            searchInput.value = initialSearch;
            sortBySelect.value = initialSortBy;
            sortOrderSelect.value = initialSortOrder;

            const params = new URLSearchParams({
                page: String(page),
                limit: String(itemsPerPage),
                sortBy: initialSortBy,
                sortOrder: initialSortOrder
            });

            if (initialSearch) {
                params.set('search', initialSearch);
            }

            if (initialRegion !== 'all') {
                params.set('region', initialRegion);
            }

            if (initialSeason !== 'all') {
                params.set('season', initialSeason);
            }

            const response = await fetch(`/api/trips?${params.toString()}`);
            if (!response.ok) {
                throw new Error(`Failed to load trips (${response.status})`);
            }

            const data = await response.json();
            const trips = data.trips;
            const pagination = data.pagination;
            if (!Array.isArray(trips) || !pagination ||
                typeof pagination !== 'object' || Array.isArray(pagination)) {
                throw new Error('Invalid paginated trip API response');
            }

            const { availableFilters } = data;

            if (!Array.isArray(availableFilters?.regions) ||
                !Array.isArray(availableFilters?.seasons)) {
                throw new Error('Invalid available filters');
            }

            const addOptions = (select, defaultLabel, values, selectedValue) => {
                const options = [new Option(defaultLabel, 'all')];

                values.forEach((value) => {
                    options.push(new Option(
                        `${value.charAt(0).toUpperCase()}${value.slice(1)}`,
                        value
                    ));
                });

                if (selectedValue !== 'all' && !values.includes(selectedValue)) {
                    options.push(new Option(selectedValue, selectedValue));
                }

                select.replaceChildren(...options);
                select.value = selectedValue;
            };

            addOptions(regionSelect, 'All Regions', availableFilters.regions, initialRegion);
            addOptions(seasonSelect, 'Any Season', availableFilters.seasons, initialSeason);

            const fragment = document.createDocumentFragment();

            trips.forEach((trip) => {
                const card = templateEl.content.cloneNode(true);
                const cardEl = card.querySelector('.route-card');
                const setText = (field, value) => {
                    card.querySelector(`[data-field="${field}"]`).textContent = value ?? '';
                };

                if (trip.region) {
                    cardEl.classList.add(trip.region);
                }
                setText('name', trip.name);
                setText('region', trip.region);
                setText('startStation', trip.startStation);
                setText('endStation', trip.endStation);
                setText('duration', trip.duration);
                setText('distance', trip.distance);
                setText('description', trip.description);

                const seasonBadge = card.querySelector('[data-field="bestSeason"]');
                if (trip.bestSeason) {
                    seasonBadge.textContent = `Best in ${trip.bestSeason}`;
                    seasonBadge.classList.add(`season-${trip.bestSeason}`);
                } else {
                    seasonBadge.hidden = true;
                }

                const highlights = card.querySelector('[data-field="highlights"]');
                (trip.highlights || []).forEach((highlight) => {
                    const tag = document.createElement('span');
                    tag.className = 'highlight-tag';
                    tag.textContent = highlight;
                    highlights.appendChild(tag);
                });
                if (!highlights.childElementCount) {
                    highlights.closest('.highlights').hidden = true;
                }

                card.querySelector('[data-field="details-link"]').href =
                    `/trips/${encodeURIComponent(trip.id)}`;
                fragment.appendChild(card);
            });

            listEl.replaceChildren(templateEl, fragment);


            emptyEl.hidden = trips.length > 0;
            updatePagination(pagination, trips.length);

        } catch (error) {
            console.error('Error loading trips:', error);
            errorEl.hidden = false;
            errorEl.textContent = 'Unable to load trips right now. Please try again in a moment.';
            listEl.replaceChildren(templateEl);
            paginationEl.hidden = true;
            emptyEl.hidden = true;
        } finally {
            isLoading = false;
            loadingEl.hidden = true;
            regionSelect.disabled = false;
            seasonSelect.disabled = false;
            searchInput.disabled = false;
            searchButton.disabled = false;
            sortBySelect.disabled = false;
            sortOrderSelect.disabled = false;
            resetButton.disabled = false;
        }
    };

    const applyFilters = () => {
        if (isLoading) {
            return;
        }

        const url = new URL(window.location.href);

        if (regionSelect.value === 'all') {
            url.searchParams.delete('region');
        } else {
            url.searchParams.set('region', regionSelect.value);
        }

        if (seasonSelect.value === 'all') {
            url.searchParams.delete('season');
        } else {
            url.searchParams.set('season', seasonSelect.value);
        }

        const search = searchInput.value.trim();

        if (search) {
            url.searchParams.set('search', search);
        } else {
            url.searchParams.delete('search');
        }

        if (sortBySelect.value === 'name') {
            url.searchParams.delete('sortBy');
        } else {
            url.searchParams.set('sortBy', sortBySelect.value);
        }

        if (sortOrderSelect.value === 'asc') {
            url.searchParams.delete('sortOrder');
        } else {
            url.searchParams.set('sortOrder', sortOrderSelect.value);
        }

        window.history.replaceState(null, '', url);

        loadTrips(1);
    };

    regionSelect.addEventListener('change', applyFilters);
    seasonSelect.addEventListener('change', applyFilters);
    sortBySelect.addEventListener('change', applyFilters);
    sortOrderSelect.addEventListener('change', applyFilters);

    filtersForm.addEventListener('submit', (event) => {
        event.preventDefault();
        applyFilters();
    });

    resetButton.addEventListener('click', () => {
        searchInput.value = '';
        regionSelect.value = 'all';
        seasonSelect.value = 'all';
        sortBySelect.value = 'name';
        sortOrderSelect.value = 'asc';

        applyFilters();
    });

    prevButton.addEventListener('click', () => {
        if (!prevButton.disabled && !isLoading) {
            loadTrips(currentPage - 1);
        }
    });

    nextButton.addEventListener('click', () => {
        if (!nextButton.disabled && !isLoading) {
            loadTrips(currentPage + 1);
        }
    });

    await loadTrips(1);

};

/*
 * PLAIN ENGLISH: On the booking page, gray out the ticket classes that are
 *   not offered on the day the customer picks.
 * LOGIC: Find the day buttons and ticket options. When the page loads, and
 *   each time a day is clicked, ask the API which ticket classes are offered
 *   that day. Keep those active and disable the others.
 * WHY WE NEED IT: The assignment asks the booking page to use client-side
 *   JavaScript and the ticket class API to update the options for the
 *   selected day.
 * LEARNING GAP: This file loads on every page. The check near the top makes
 *   the function stop quietly on pages that have no day buttons or ticket
 *   options, the same way the trains hook does. The data comes from
 *   GET /api/ticket-classes?day=..., which reads the ticketClasses
 *   collection in the database.
 */
const hookTicketAvailability = () => {
    const dayInputs = document.querySelectorAll('input[name="selectedDay"]');
    const ticketInputs = document.querySelectorAll('input[name="ticketClass"]');
    const messageEl = document.getElementById('ticket-availability-message');

    if (!dayInputs.length || !ticketInputs.length) {
        return;
    }

    let latestRequest = 0;

    /*
     * PLAIN ENGLISH: Show a short message above the tickets, or hide it.
     * LOGIC: Put the text in the message line. If the text is empty, hide
     *   the line.
     * WHY WE NEED IT: The customer should be told when availability could
     *   not be checked.
     * LEARNING GAP: textContent treats the text as plain words, never as
     *   code, which is the safe way to put text on a page.
     */
    const showMessage = (text) => {
        if (!messageEl) {
            return;
        }

        messageEl.textContent = text;
        messageEl.hidden = text === '';
    };

    /*
     * PLAIN ENGLISH: Turn each ticket option on or off.
     * LOGIC: availableClasses is a list such as ['standard', 'premium']. A
     *   ticket whose value is in the list stays active. Any other ticket is
     *   disabled and its card gets the gray style. If availableClasses is
     *   null, every ticket stays active. If the selected ticket was turned
     *   off, select the first active one and announce the change so the
     *   booking summary updates.
     * WHY WE NEED IT: This is the visible result of the feature.
     * LEARNING GAP: Disabling the radio button is what blocks the click. The
     *   CSS class only changes the look. The 'change' event is sent by hand
     *   because setting checked in code does not send it automatically, and
     *   the existing page code listens for that event to update the summary.
     */
    const setAvailability = (availableClasses) => {
        ticketInputs.forEach((input) => {
            const isAvailable = availableClasses === null || availableClasses.includes(input.value);
            const card = input.closest('.ticket-card');

            input.disabled = !isAvailable;
            if (card) {
                card.classList.toggle('ticket-card-unavailable', !isAvailable);
            }
        });

        const selected = document.querySelector('input[name="ticketClass"]:checked');
        if (!selected || selected.disabled) {
            const firstAvailable = Array.from(ticketInputs).find((input) => !input.disabled);

            if (firstAvailable) {
                firstAvailable.checked = true;
                firstAvailable.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }
    };

    /*
     * PLAIN ENGLISH: Ask the server which ticket classes are offered on a
     *   day, then update the page.
     * LOGIC: Call the API with the day. Check response.ok. Read the JSON,
     *   pull out each class name, and pass the list to setAvailability. If
     *   anything fails, keep every ticket active and show a message.
     * WHY WE NEED IT: The page does not know the availability rules. The
     *   server and database do, so the page has to ask.
     * LEARNING GAP: fetch does not treat a 400 or 500 answer as a failure,
     *   so response.ok must be checked. latestRequest guards against slow
     *   answers: if the customer clicks two days quickly, only the answer
     *   for the last click is used.
     */
    const loadAvailability = async (day) => {
        latestRequest += 1;
        const requestNumber = latestRequest;

        try {
            const response = await fetch(`/api/ticket-classes?day=${encodeURIComponent(day)}`);
            if (!response.ok) {
                throw new Error(`Failed to load ticket classes (${response.status})`);
            }

            const ticketClasses = await response.json();
            if (requestNumber !== latestRequest) {
                return;
            }

            setAvailability(ticketClasses.map((ticketClass) => ticketClass.class));
            showMessage('');
        } catch (error) {
            if (requestNumber !== latestRequest) {
                return;
            }

            setAvailability(null);
            showMessage('Ticket availability could not be checked right now. All ticket classes are shown.');
        }
    };

    dayInputs.forEach((input) => {
        const label = input.closest('label');
        if (label) {
            label.addEventListener('click', () => loadAvailability(input.value));
        }
    });

    const checkedDay = document.querySelector('input[name="selectedDay"]:checked');
    if (checkedDay) {
        loadAvailability(checkedDay.value);
    }
};

document.addEventListener('DOMContentLoaded', () => {
    // hookRegionSorter();
    // hookSeasonSorter();
    hookTripsCatalog();
    hookTicketAvailability();
});
