document.addEventListener('DOMContentLoaded', () => {
    const pageEl = document.getElementById('users-page');
    const listEl = document.getElementById('users-list');
    const templateEl = document.getElementById('user-card-template');
    const loadingEl = document.getElementById('users-loading');
    const errorEl = document.getElementById('users-error');
    const successEl = document.getElementById('users-success');
    const emptyEl = document.getElementById('users-empty');
    const summaryEl = document.getElementById('users-results-summary');
    const paginationEl = document.getElementById('users-pagination');
    const previousEl = document.getElementById('users-prev');
    const nextEl = document.getElementById('users-next');
    const pageInfoEl = document.getElementById('users-page-info');
    const controlsEl = document.getElementById('users-controls');
    const searchEl = document.getElementById('users-search');
    const roleEl = document.getElementById('users-role');
    const sortOrderEl = document.getElementById('users-sort-order');

    if (!pageEl || !listEl || !templateEl) {
        return;
    }

    const isAdmin = pageEl.dataset.isAdmin === 'true';
    const itemsPerPage = 10;

    let currentPage = 1;
    let activeRequest = null;
    let isMutating = false;
    let lastPagination = null;

    const defaultCriteria = {
        search: '',
        role: '',
        sortOrder: 'asc'
    };

    let activeCriteria = { ...defaultCriteria };
    let lastCriteria = { ...defaultCriteria };

    const getCriteria = () => ({
        search: searchEl?.value.trim() || '',
        role: roleEl?.value || '',
        sortOrder: sortOrderEl?.value || 'asc'
    });

    const restoreCriteria = (criteria) => {
        if (searchEl) {
            searchEl.value = criteria.search;
        }

        if (roleEl) {
            roleEl.value = criteria.role;
        }

        if (sortOrderEl) {
            sortOrderEl.value = criteria.sortOrder;
        }
    };

    const updateControlStates = () => {
        const isBusy = isMutating || activeRequest !== null;

        previousEl.disabled =
            isBusy || !lastPagination?.hasPreviousPage;

        nextEl.disabled =
            isBusy || !lastPagination?.hasNextPage;

        controlsEl?.querySelectorAll('input, select, button')
            .forEach((control) => {
                control.disabled = isBusy;
            });

        listEl.querySelectorAll(
            '[data-field="role-select"], [data-action="delete"], ' +
            '[data-field="display-name-input"], ' +
            '[data-action="update-display-name"] button'
        ).forEach((control) => {
            control.disabled = isBusy;
        });
    };

    const setMutating = (value) => {
        isMutating = value;
        updateControlStates();
    };

    const showSuccess = (message) => {
        if (!successEl) {
            return;
        }

        successEl.hidden = false;
        successEl.textContent = message;
    };

    const renderUsers = (users) => {
        const fragment = document.createDocumentFragment();

        summaryEl.hidden = !isAdmin;

        users.forEach((user) => {
            const card = templateEl.content.cloneNode(true);

            card.querySelector('[data-field="display-name"]').textContent =
                user.displayName ?? '';

            card.querySelector('[data-field="role"]').textContent =
                user.role
                    ? user.role.charAt(0).toUpperCase() + user.role.slice(1)
                    : '';

            card.querySelector('[data-field="username"]').textContent =
                user.username ?? '';

            card.querySelector('[data-field="email"]').textContent =
                user.email ?? '';

            if (!isAdmin) {
                const displayNameForm = card.querySelector(
                    '[data-action="update-display-name"]'
                );
                const displayNameInput = card.querySelector(
                    '[data-field="display-name-input"]'
                );
                const displayNameEl = card.querySelector(
                    '[data-field="display-name"]'
                );

                displayNameInput.value = user.displayName ?? '';

                displayNameForm.addEventListener('submit', async (event) => {
                    event.preventDefault();

                    if (isMutating || activeRequest) {
                        return;
                    }

                    const displayName = displayNameInput.value.trim();

                    if (!displayName) {
                        errorEl.hidden = false;
                        errorEl.textContent =
                            'Enter a display name before saving.';
                        displayNameInput.focus();
                        return;
                    }

                    setMutating(true);
                    errorEl.hidden = true;
                    successEl.hidden = true;

                    try {
                        const updateResponse = await fetch(
                            `/api/users/${user.id}`,
                            {
                                method: 'PUT',
                                credentials: 'same-origin',
                                headers: {
                                    'Content-Type': 'application/json'
                                },
                                body: JSON.stringify({ displayName })
                            }
                        );

                        if (!updateResponse.ok) {
                            throw new Error(
                                `Failed to update display name (${updateResponse.status})`
                            );
                        }

                        const updatedUser = await updateResponse.json();

                        if (typeof updatedUser?.displayName !== 'string') {
                            throw new Error(
                                'Updated user response did not include a display name'
                            );
                        }

                        user.displayName = updatedUser.displayName;
                        displayNameEl.textContent = updatedUser.displayName;
                        displayNameInput.value = updatedUser.displayName;
                        showSuccess('Your display name was updated.');
                    } catch (updateError) {
                        console.error(
                            'Error updating display name:',
                            updateError
                        );

                        errorEl.hidden = false;
                        errorEl.textContent =
                            'Unable to update your display name. Please try again.';
                    } finally {
                        setMutating(false);
                    }
                });
            }

            if (isAdmin) {
                const actionsEl = card.querySelector('[data-field="actions"]');
                const roleSelect = card.querySelector('[data-field="role-select"]');
                const roleTextEl = card.querySelector('[data-field="role"]');
                const cardEl = card.querySelector('.user-card');
                const deleteButton = card.querySelector('[data-action="delete"]');

                actionsEl.hidden = false;
                roleSelect.value = user.role || 'customer';
                cardEl.dataset.userId = user.id;

                roleSelect.addEventListener('change', async () => {
                    if (isMutating || activeRequest) {
                        roleSelect.value = user.role || 'customer';
                        return;
                    }

                    setMutating(true);
                    errorEl.hidden = true;
                    successEl.hidden = true;

                    try {
                        const updateResponse = await fetch(
                            `/api/users/${user.id}`,
                            {
                                method: 'PUT',
                                credentials: 'same-origin',
                                headers: {
                                    'Content-Type': 'application/json'
                                },
                                body: JSON.stringify({
                                    role: roleSelect.value
                                })
                            }
                        );

                        if (!updateResponse.ok) {
                            throw new Error(
                                `Failed to update role (${updateResponse.status})`
                            );
                        }

                        const updatedUser = await updateResponse.json();
                        const updatedRole = updatedUser.role || roleSelect.value;

                        roleTextEl.textContent =
                            updatedRole.charAt(0).toUpperCase() +
                            updatedRole.slice(1);

                        roleSelect.value = updatedRole;
                        user.role = updatedRole;

                        showSuccess(
                            `${updatedUser.displayName}'s role was updated.`
                        );

                        // A role change may remove the user from the
                        // currently filtered results.
                        if (
                            activeCriteria.role &&
                            updatedRole !== activeCriteria.role
                        ) {
                            cardEl.remove();

                            const refreshed = await loadUsers(currentPage);

                            if (!refreshed) {
                                summaryEl.textContent =
                                    'Role updated. Refresh the page for updated totals.';

                                lastPagination = null;
                                paginationEl.hidden = true;
                                emptyEl.hidden = true;

                                errorEl.hidden = false;
                                errorEl.textContent =
                                    'The role was updated successfully, but the user list could not be refreshed.';

                                updateControlStates();
                            }
                        }
                    } catch (updateError) {
                        console.error('Error updating user role:', updateError);

                        roleSelect.value = user.role || 'customer';

                        errorEl.hidden = false;
                        errorEl.textContent =
                            'Unable to update the user role. Please try again.';
                    } finally {
                        setMutating(false);
                    }
                });

                deleteButton.addEventListener('click', async () => {
                    if (isMutating || activeRequest) {
                        return;
                    }

                    const confirmed = window.confirm(
                        `Delete ${user.displayName || user.username}?`
                    );

                    if (!confirmed) {
                        return;
                    }

                    setMutating(true);
                    errorEl.hidden = true;
                    successEl.hidden = true;

                    try {
                        const deleteResponse = await fetch(
                            `/api/users/${user.id}`,
                            {
                                method: 'DELETE',
                                credentials: 'same-origin'
                            }
                        );

                        if (!deleteResponse.ok) {
                            throw new Error(
                                `Failed to delete user (${deleteResponse.status})`
                            );
                        }

                        cardEl.remove();

                        showSuccess(
                            `${user.displayName || user.username} was deleted.`
                        );

                        const refreshed = await loadUsers(currentPage);

                        if (!refreshed) {
                            summaryEl.textContent =
                                'User deleted. Refresh the page for updated totals.';

                            lastPagination = null;
                            paginationEl.hidden = true;
                            emptyEl.hidden = true;

                            errorEl.hidden = false;
                            errorEl.textContent =
                                'The user was deleted successfully, but the user list could not be refreshed.';

                            updateControlStates();
                        }
                    } catch (deleteError) {
                        console.error('Error deleting user:', deleteError);

                        errorEl.hidden = false;
                        errorEl.textContent =
                            'Unable to delete the user. Please try again.';
                    } finally {
                        setMutating(false);
                    }
                });
            }

            fragment.appendChild(card);
        });

        listEl.replaceChildren(fragment);
    };

    const updatePagination = (pagination, userCount) => {
        currentPage = pagination.currentPage;
        lastPagination = pagination;

        const firstItem = userCount === 0
            ? 0
            : (currentPage - 1) * pagination.itemsPerPage + 1;

        const lastItem = userCount === 0
            ? 0
            : firstItem + userCount - 1;

        summaryEl.textContent =
            `Showing ${firstItem}\u2013${lastItem} of ${pagination.totalItems} users`;

        pageInfoEl.textContent =
            `Page ${currentPage} of ${Math.max(1, pagination.totalPages)}`;

        paginationEl.hidden = pagination.totalPages <= 1;
        emptyEl.hidden = userCount > 0;

        updateControlStates();
    };

    const buildQuery = (page) => {
        const params = new URLSearchParams({
            page: String(page),
            limit: String(itemsPerPage),
            sortBy: 'username',
            sortOrder: activeCriteria.sortOrder
        });

        if (activeCriteria.search) {
            params.set('search', activeCriteria.search);
        }

        if (activeCriteria.role) {
            params.set('role', activeCriteria.role);
        }

        return params.toString();
    };

    const loadUsers = async (page = 1) => {
        if (activeRequest) {
            activeRequest.abort();
        }

        const controller = new AbortController();
        activeRequest = controller;

        loadingEl.hidden = false;
        errorEl.hidden = true;

        updateControlStates();

        try {
            const response = await fetch(
                `/api/users?${buildQuery(page)}`,
                {
                    credentials: 'same-origin',
                    signal: controller.signal
                }
            );

            if (!response.ok) {
                throw new Error(
                    `Failed to load users (${response.status})`
                );
            }

            const payload = await response.json();
            const pagination = payload?.pagination;

            if (
                !Array.isArray(payload?.users) ||
                !pagination ||
                !Number.isSafeInteger(pagination.totalItems) ||
                !Number.isSafeInteger(pagination.totalPages) ||
                !Number.isSafeInteger(pagination.currentPage) ||
                !Number.isSafeInteger(pagination.itemsPerPage)
            ) {
                throw new Error(
                    'Users data was not a valid paginated response'
                );
            }

            if (activeRequest !== controller) {
                return false;
            }

            const lastPage = Math.max(1, pagination.totalPages);

            if (page > lastPage) {
                return await loadUsers(lastPage);
            }

            renderUsers(payload.users);
            updatePagination(pagination, payload.users.length);

            lastCriteria = { ...activeCriteria };

            return true;
        } catch (error) {
            if (
                error.name === 'AbortError' ||
                activeRequest !== controller
            ) {
                return false;
            }

            console.error('Error loading users:', error);

            // Restore the criteria associated with the last
            // successfully loaded results.
            activeCriteria = { ...lastCriteria };
            restoreCriteria(lastCriteria);

            errorEl.hidden = false;
            errorEl.textContent = lastPagination
                ? 'Unable to refresh users. Previously loaded results are displayed.'
                : 'Unable to load users right now. Please try again in a moment.';

            return false;
        } finally {
            if (activeRequest === controller) {
                loadingEl.hidden = true;
                activeRequest = null;

                updateControlStates();
            }
        }
    };

    const applyCriteria = () => {
        if (isMutating || activeRequest) {
            return;
        }

        activeCriteria = getCriteria();
        loadUsers(1);
    };

    if (controlsEl) {
        controlsEl.addEventListener('submit', (event) => {
            event.preventDefault();
            applyCriteria();
        });

        controlsEl.addEventListener('reset', (event) => {
            event.preventDefault();

            if (isMutating || activeRequest) {
                return;
            }

            restoreCriteria(defaultCriteria);
            applyCriteria();
        });
    }

    previousEl.addEventListener('click', () => {
        if (isMutating || activeRequest) {
            return;
        }

        if (currentPage > 1 && lastPagination?.hasPreviousPage) {
            loadUsers(currentPage - 1);
        }
    });

    nextEl.addEventListener('click', () => {
        if (isMutating || activeRequest) {
            return;
        }

        if (lastPagination?.hasNextPage) {
            loadUsers(currentPage + 1);
        }
    });

    [roleEl, sortOrderEl].filter(Boolean).forEach((control) => {
        control.addEventListener('change', () => {
            applyCriteria();
        });
    });

    loadUsers();
});