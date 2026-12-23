// Admin Users JavaScript

class AdminUsers {
    constructor() {
        this.currentEditingUser = null;
        this.currentPage = 1;
        this.itemsPerPage = 20;
        this.totalPages = 1;
        this.totalUsers = 0;
        this.roles = [];
        this.filters = {
            role: '',
            status: '',
            verified: '',
            search: '',
            sort: 'newest'
        };
        this.init();
    }
    
    init() {
        this.loadRoles(); // Load available roles for filter
        this.loadUsers();
        this.initEventListeners();
        this.setupFilterListeners();
    }
    
    async loadRoles() {
        try {
            const response = await window.adminPanel.fetchWithRetry('/api/admin/roles');
            if (response.ok) {
                const data = await response.json();
                this.roles = data.roles || [];
                this.populateRoleFilter();
            }
        } catch (error) {
            console.error('Error loading roles:', error);
        }
    }
    
    populateRoleFilter() {
        const roleFilter = document.getElementById('roleFilter');
        if (!roleFilter) return;
        
        roleFilter.innerHTML = '<option value="">All Roles</option>';
        this.roles.forEach(role => {
            const option = document.createElement('option');
            option.value = role.id;
            option.textContent = role.name;
            roleFilter.appendChild(option);
        });
    }
    
    setupFilterListeners() {
        // Search input with debounce
        const nameSearch = document.getElementById('nameSearch');
        if (nameSearch) {
            let searchTimeout;
            nameSearch.addEventListener('input', (e) => {
                clearTimeout(searchTimeout);
                searchTimeout = setTimeout(() => {
                    this.filters.search = e.target.value;
                    this.currentPage = 1;
                    this.loadUsers();
                }, 500);
            });
            
            // Search on Enter key
            nameSearch.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    clearTimeout(searchTimeout);
                    this.filters.search = e.target.value;
                    this.currentPage = 1;
                    this.loadUsers();
                }
            });
        }
        
        // Apply Filters button
        const applyBtn = document.getElementById('applyFiltersBtn');
        if (applyBtn) {
            applyBtn.addEventListener('click', () => {
                this.applyFilters();
            });
        }
    }
    
    applyFilters() {
        // Get filter values
        const roleFilter = document.getElementById('roleFilter');
        const statusFilter = document.getElementById('statusFilter');
        const verifiedFilter = document.getElementById('verifiedFilter');
        const nameSearch = document.getElementById('nameSearch');
        const sortFilter = document.getElementById('sortFilter');
        
        this.filters.role = roleFilter ? roleFilter.value : '';
        this.filters.status = statusFilter ? statusFilter.value : '';
        this.filters.verified = verifiedFilter ? verifiedFilter.value : '';
        this.filters.search = nameSearch ? nameSearch.value : '';
        this.filters.sort = sortFilter ? sortFilter.value : 'newest';
        
        // Reset to first page and reload
        this.currentPage = 1;
        this.loadUsers();
    }
    
    initEventListeners() {
        // Modal close buttons
        document.addEventListener('click', (e) => {
            if (e.target.dataset.action === 'close-modal') {
                this.closeUserModal();
            }
        });

        // Pagination event listeners
        document.getElementById('perPageSelect').addEventListener('change', (e) => {
            this.itemsPerPage = parseInt(e.target.value);
            this.currentPage = 1; // Reset to first page when changing items per page
            this.loadUsers();
        });

        document.getElementById('prevPageBtn').addEventListener('click', () => {
            if (this.currentPage > 1) {
                this.currentPage--;
                this.loadUsers();
            }
        });

        document.getElementById('nextPageBtn').addEventListener('click', () => {
            if (this.currentPage < this.totalPages) {
                this.currentPage++;
                this.loadUsers();
            }
        });

        document.getElementById('exportUsersBtn')?.addEventListener('click', async (e) => {
            e.preventDefault();
            try {
                const r = await window.adminPanel.fetchWithRetry('/api/admin/export/users');
                if (!r.ok) throw new Error('Export failed');
                const blob = await r.blob();
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = 'users-export.csv';
                a.click();
                URL.revokeObjectURL(a.href);
            } catch (err) {
                this.showError(err.message || 'Export failed');
            }
        });
    }
    
    async loadUsers() {
        try {
            
            // Build filter query string
            const filters = [];
            if (this.filters.role) filters.push(`role=${encodeURIComponent(this.filters.role)}`);
            if (this.filters.status) filters.push(`status=${encodeURIComponent(this.filters.status)}`);
            if (this.filters.verified) filters.push(`verified=${encodeURIComponent(this.filters.verified)}`);
            if (this.filters.search) filters.push(`search=${encodeURIComponent(this.filters.search.trim())}`);
            if (this.filters.sort) filters.push(`sort=${encodeURIComponent(this.filters.sort)}`);
            
            const filterQuery = filters.length > 0 ? '&' + filters.join('&') : '';
            
            const response = await window.adminPanel.fetchWithRetry(
                `/api/admin/users?page=${this.currentPage}&limit=${this.itemsPerPage}${filterQuery}`
            );
            
            if (!response.ok) {
                console.error('Users: API request failed with status:', response.status);
                throw new Error('Failed to load users');
            }
            
            const data = await response.json();

            this.totalPages = data.pagination.totalPages;
            this.totalUsers = data.pagination.totalUsers;

            this.renderUsers(data.users);
            this.updatePaginationControls(data.pagination);
            
        } catch (error) {
            console.error('Users: Error loading users:', error);
            this.showError('Failed to load users');
            
            // Don't let this error cause a logout
        }
    }
    
    renderUsers(users) {
        
        const table = document.getElementById('usersTable');
        
        if (!table) {
            console.error('Users: usersTable not found!');
            return;
        }
        
        if (!users || users.length === 0) {
            table.innerHTML = `
                <tbody>
                    <tr>
                        <td colspan="6" class="empty-state">
                            <i class="fas fa-users"></i>
                            <h3>No users found</h3>
                            <p>No users have registered yet.</p>
                        </td>
                    </tr>
                </tbody>
            `;
            return;
        }
        
        
        const tbody = table.querySelector('tbody') || table;
        
        // Clear the entire table and rebuild it properly
        table.innerHTML = `
            <thead>
                <tr>
                    <th>User</th>
                    <th>Email</th>
                    <th>Posts</th>
                    <th>Roles</th>
                    <th>Joined</th>
                    <th>Actions</th>
                </tr>
            </thead>
            <tbody>
                ${users.map(user => {
                    const displayUsername = user.is_archived ? (user.archived_username || user.username) : user.username;
                    const statusBadges = [];
                    if (user.is_archived) {
                        statusBadges.push('<span class="status-badge status-archived">Archived</span>');
                    } else {
                        if (user.is_banned) {
                            const tempBan = user.ban_expires_at && new Date(user.ban_expires_at) > new Date();
                            statusBadges.push(tempBan
                                ? '<span class="status-badge status-banned">Temp ban</span>'
                                : '<span class="status-badge status-banned">Banned</span>');
                        }
                        if (user.is_deactivated) {
                            statusBadges.push('<span class="status-badge status-deactivated">Deactivated</span>');
                        }
                        if (user.is_muted) {
                            statusBadges.push('<span class="status-badge status-muted">Muted</span>');
                        }
                    }
                    const badgesHtml = statusBadges.length ? ` ${statusBadges.join(' ')}` : '';
                    return `
                    <tr>
                        <td>
                            <div class="user-info">
                                <img src="${this.sanitizeImageUrl(user.profile_picture ? (user.profile_picture.startsWith('/uploads/') ? user.profile_picture : `/uploads/${user.profile_picture}`) : '/assets/default-avatar.svg')}" 
                                     alt="${this.escapeAttr(displayUsername || '')}" class="user-avatar"
                                     data-fallback-src="/assets/default-avatar.svg">
                                <div>
                                    <div class="user-name">${this.escapeHtml(displayUsername || '')}${badgesHtml}</div>
                                    <div class="user-display">${this.escapeHtml(user.display_name || `${user.first_name || ''} ${user.last_name || ''}`.trim())}</div>
                                </div>
                            </div>
                        </td>
                        <td>${this.escapeHtml(user.email || '')}</td>
                        <td>${user.post_count || 0}</td>
                        <td>
                            <div class="user-roles">
                                ${user.roles && user.roles.length > 0 ? 
                                    user.roles.map(role => 
                                        `<span class="role-badge" data-bg-color="${this.escapeAttr(this.sanitizeColor(role.color))}">${this.escapeHtml(role.name || '')}</span>`
                                    ).join('') : 
                                    '<span class="no-roles">No roles</span>'
                                }
                            </div>
                        </td>
                        <td>
                            <div class="user-joined">
                                ${new Date(user.created_at).toLocaleDateString()}
                            </div>
                        </td>
                        <td>
                            <div class="action-buttons">
                                <button class="btn btn-sm btn-primary" data-action="edit-user" data-user-id="${Number(user.id) || 0}">
                                    <i class="fas fa-edit"></i>
                                </button>
                                <button class="btn btn-sm ${user.wall_locked ? 'btn-danger' : 'btn-outline'}" data-action="toggle-wall-lock" data-user-id="${Number(user.id) || 0}" data-locked="${user.wall_locked ? 'true' : 'false'}" title="${user.wall_locked ? 'Unlock Wall' : 'Lock Wall'}">
                                    <i class="fas ${user.wall_locked ? 'fa-lock' : 'fa-lock-open'}"></i>
                                </button>
                                <button class="btn btn-sm btn-warning" data-action="moderate-user" data-user-id="${Number(user.id) || 0}" data-username="${this.escapeAttr(user.username || '')}" title="Moderate User">
                                    <i class="fas fa-gavel"></i>
                                </button>
                                <button class="btn btn-sm btn-info" data-action="history-user" data-user-id="${Number(user.id) || 0}" title="View User History">
                                    <i class="fas fa-history"></i>
                                </button>
                            </div>
                        </td>
                    </tr>
                `;
                }).join('')}
            </tbody>
        `;

        // Attach event delegation for row actions (no inline onclick).
        if (!this._usersTableDelegationBound) {
            table.addEventListener('click', (e) => {
                const btn = e.target && e.target.closest && e.target.closest('button[data-action]');
                if (!btn || !table.contains(btn)) return;
                const action = btn.getAttribute('data-action');
                const id = parseInt(btn.getAttribute('data-user-id'), 10);
                if (!Number.isFinite(id)) return;
                if (action === 'edit-user') return this.editUser(id);
                if (action === 'moderate-user') {
                    const username = btn.getAttribute('data-username') || '';
                    return this.showModerationModal(id, username);
                }
                if (action === 'history-user') return this.showUserHistory(id);
                if (action === 'toggle-wall-lock') {
                    const locked = btn.getAttribute('data-locked') === 'true';
                    return this.toggleUserWallLock(id, locked);
                }
            });
            this._usersTableDelegationBound = true;
        }
        
        
        // Debug: Check if the table content is actually visible
        const renderedRows = table.querySelectorAll('tbody tr');
        
        // Debug: Check CSS visibility
        const computedStyle = window.getComputedStyle(table);
        
        // Force visibility just in case
        table.style.display = 'table';
        table.style.visibility = 'visible';
        table.style.opacity = '1';
        
        // Add some basic styling to ensure visibility
        table.style.width = '100%';
        table.style.borderCollapse = 'collapse';
        table.style.border = '1px solid #e2e8f0';
        table.style.borderRadius = '8px';
        
        // Ensure the table container is visible
        const tableContainer = table.closest('.users-table-container');
        if (tableContainer) {
            tableContainer.style.display = 'block';
            tableContainer.style.visibility = 'visible';
            tableContainer.style.opacity = '1';
            tableContainer.style.minHeight = '200px';
        }
        
        // Ensure the page content area is visible
        const pageContent = table.closest('.page-content');
        if (pageContent) {
            pageContent.style.display = 'block';
            pageContent.style.visibility = 'visible';
            pageContent.style.opacity = '1';
        }
    }
    
    updatePaginationControls(pagination) {
        // Update pagination info
        const startItem = (pagination.currentPage - 1) * this.itemsPerPage + 1;
        const endItem = Math.min(pagination.currentPage * this.itemsPerPage, pagination.totalUsers);
        const infoText = `Showing ${startItem}-${endItem} of ${pagination.totalUsers} users`;
        document.getElementById('paginationInfo').textContent = infoText;

        // Update Previous/Next buttons
        const prevBtn = document.getElementById('prevPageBtn');
        const nextBtn = document.getElementById('nextPageBtn');
        
        prevBtn.disabled = !pagination.hasPrev;
        nextBtn.disabled = !pagination.hasNext;

        // Generate page numbers
        this.generatePageNumbers(pagination);
    }

    generatePageNumbers(pagination) {
        const pageNumbersContainer = document.getElementById('pageNumbers');
        pageNumbersContainer.innerHTML = '';

        const currentPage = pagination.currentPage;
        const totalPages = pagination.totalPages;
        
        // Show up to 7 page numbers
        let startPage = Math.max(1, currentPage - 3);
        let endPage = Math.min(totalPages, currentPage + 3);
        
        // Adjust if we're near the beginning or end
        if (endPage - startPage < 6) {
            if (startPage === 1) {
                endPage = Math.min(totalPages, startPage + 6);
            } else if (endPage === totalPages) {
                startPage = Math.max(1, endPage - 6);
            }
        }

        // Add first page and ellipsis if needed
        if (startPage > 1) {
            this.addPageNumber(1, currentPage);
            if (startPage > 2) {
                this.addEllipsis();
            }
        }

        // Add page numbers
        for (let i = startPage; i <= endPage; i++) {
            this.addPageNumber(i, currentPage);
        }

        // Add last page and ellipsis if needed
        if (endPage < totalPages) {
            if (endPage < totalPages - 1) {
                this.addEllipsis();
            }
            this.addPageNumber(totalPages, currentPage);
        }
    }

    addPageNumber(pageNum, currentPage) {
        const pageNumbersContainer = document.getElementById('pageNumbers');
        const pageLink = document.createElement('a');
        pageLink.href = '#';
        pageLink.className = `page-number ${pageNum === currentPage ? 'active' : ''}`;
        pageLink.textContent = pageNum;
        pageLink.addEventListener('click', (e) => {
            e.preventDefault();
            if (pageNum !== currentPage) {
                this.currentPage = pageNum;
                this.loadUsers();
            }
        });
        pageNumbersContainer.appendChild(pageLink);
    }

    addEllipsis() {
        const pageNumbersContainer = document.getElementById('pageNumbers');
        const ellipsis = document.createElement('span');
        ellipsis.className = 'page-number disabled';
        ellipsis.textContent = '...';
        pageNumbersContainer.appendChild(ellipsis);
    }
    
    async editUser(userId) {
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}`);
            
            if (!response.ok) {
                throw new Error('Failed to load user details');
            }
            
            const data = await response.json();
            this.currentEditingUser = data.user;
            this.openUserModal(data.user);
            
        } catch (error) {
            console.error('Error loading user details:', error);
            this.showError('Failed to load user details');
        }
    }
    
    openUserModal(user) {
        const modal = document.getElementById('userModal');
        const content = document.getElementById('userModalContent');
        
        if (content) {
            content.innerHTML = `
                <form id="userEditForm" enctype="multipart/form-data">
                    <div class="form-group">
                        <label for="userProfilePicture">Profile Picture</label>
                        <div class="profile-picture-section">
                            <div class="current-profile-picture">
                                <img src="${this.sanitizeImageUrl(user.profile_picture ? (user.profile_picture.startsWith('/uploads/') ? user.profile_picture : `/uploads/${user.profile_picture}`) : '/assets/default-avatar.svg')}" 
                                     alt="Current profile picture" class="profile-preview"
                                     data-fallback-src="/assets/default-avatar.svg">
                            </div>
                            <input type="file" id="userProfilePicture" name="profile_picture" accept="image/*">
                            <small>Upload a new profile picture (optional)</small>
                        </div>
                    </div>
                    
                    <div class="form-group">
                        <label for="userUsername">Username</label>
                        <input type="text" id="userUsername" name="username" value="${this.escapeAttr(user.is_archived ? (user.archived_username || user.username) : (user.username || ''))}" ${user.is_archived ? 'readonly' : ''} required>
                    </div>
                    
                    <div class="form-group">
                        <label for="userEmail">Email</label>
                        <input type="email" id="userEmail" name="email" value="${this.escapeAttr(user.email || '')}" required>
                    </div>
                    
                    <div class="form-row">
                        <div class="form-group">
                            <label for="userFirstName">First Name</label>
                            <input type="text" id="userFirstName" name="first_name" value="${this.escapeAttr(user.first_name || '')}">
                        </div>
                        <div class="form-group">
                            <label for="userLastName">Last Name</label>
                            <input type="text" id="userLastName" name="last_name" value="${this.escapeAttr(user.last_name || '')}">
                        </div>
                    </div>
                    
                    <div class="form-group">
                        <label for="userDisplayName">Display Name</label>
                        <input type="text" id="userDisplayName" name="display_name" value="${this.escapeAttr(user.display_name || '')}">
                    </div>
                    
                    <div class="form-group">
                        <label for="userBio">Bio</label>
                        <textarea id="userBio" name="bio" rows="3" placeholder="Tell us about yourself...">${this.escapeHtml(user.bio || '')}</textarea>
                    </div>
                    
                    <div class="form-group">
                        <label for="userWebsite">Website</label>
                        <input type="url" id="userWebsite" name="website" value="${this.escapeAttr(user.website || '')}" placeholder="https://example.com">
                    </div>
                    
                    <div class="form-group">
                        <label for="userLocation">Location</label>
                        <input type="text" id="userLocation" name="location" value="${this.escapeAttr(user.location || '')}" placeholder="City, Country">
                    </div>
                    
                    ${user.is_archived ? `<p class="form-help"><strong>Archived.</strong> Public profile hidden. Username <code>${this.escapeHtml(user.archived_username || '')}</code> is available for new accounts.</p>` : ''}
                    
                       <div class="form-group">
                           <label for="userStatus">Status</label>
                           <select id="userStatus" name="status">
                               <option value="active" ${!user.is_banned && !user.is_deactivated && !user.is_archived ? 'selected' : ''}>Active</option>
                               <option value="banned" ${user.is_banned ? 'selected' : ''}>Permanent Ban</option>
                               <option value="temp_banned" ${user.is_banned && user.ban_expires_at ? 'selected' : ''}>Temporary Ban</option>
                            <option value="deactivated" ${user.is_deactivated && !user.is_archived ? 'selected' : ''}>Deactivated</option>
                               <option value="archived" ${user.is_archived ? 'selected' : ''}>Archived</option>
                           </select>
                       </div>
                       
                       <div class="form-group d-none" id="banDurationGroup">
                           <label for="userBanDuration">Ban Duration (hours)</label>
                           <input type="number" id="userBanDuration" name="ban_duration_hours" min="1" max="8760" placeholder="24">
                           <small class="form-help">Leave empty for permanent ban. Maximum: 8760 hours (1 year)</small>
                       </div>
                    
                    <div class="form-group${user.is_banned ? '' : ' d-none'}" id="banReasonGroup">
                        <label for="userBanReason">Ban Reason</label>
                        <textarea id="userBanReason" name="ban_reason" rows="2" placeholder="Reason for banning this user...">${this.escapeHtml(user.ban_reason || '')}</textarea>
                    </div>
                    
                    <div class="form-group${user.is_deactivated ? '' : ' d-none'}" id="deactivationReasonGroup">
                        <label for="userDeactivationReason">Deactivation Reason</label>
                        <textarea id="userDeactivationReason" name="deactivation_reason" rows="2" placeholder="Reason for deactivating this user...">${this.escapeHtml(user.deactivation_reason || '')}</textarea>
                    </div>
                    
                    <div class="form-group">
                        <label for="userVerified">Email Verified</label>
                        <select id="userVerified" name="is_verified">
                            <option value="true" ${user.is_verified ? 'selected' : ''}>Verified</option>
                            <option value="false" ${!user.is_verified ? 'selected' : ''}>Not Verified</option>
                        </select>
                    </div>
                    
                    <div class="form-group">
                        <label for="userWallLocked">Profile Wall Locked</label>
                        <select id="userWallLocked" name="wall_locked">
                            <option value="true" ${user.wall_locked ? 'selected' : ''}>Locked</option>
                            <option value="false" ${!user.wall_locked ? 'selected' : ''}>Not Locked</option>
                        </select>
                    </div>
                    
                    <div class="form-group">
                        <label for="userRoles">Roles</label>
                        <div class="user-roles-multiselect">
                            <div class="multiselect-input" id="userRolesInput">
                                <span class="placeholder">Select roles for this user...</span>
                                <div class="selected-roles" id="selectedUserRoles"></div>
                            </div>
                            <button type="button" id="userRolesButton" class="multiselect-button">
                                <i class="fas fa-chevron-down"></i>
                            </button>
                            <div id="userRolesList" class="multiselect-list d-none">
                                <!-- Options will be loaded here -->
                            </div>
                        </div>
                        <small class="form-help">Select multiple roles for this user. Default role for verified users is "user".</small>
                    </div>
                    
                    <div class="form-group${!user.is_verified ? '' : ' d-none'}" id="verificationActions">
                        <label>Email Verification</label>
                        <div class="verification-section">
                            <p class="verification-status ${user.is_verified ? 'verified' : 'unverified'}">
                                <i class="fas fa-${user.is_verified ? 'check-circle' : 'exclamation-triangle'}"></i>
                                ${user.is_verified ? 'Email Verified' : 'Email Not Verified'}
                            </p>
                            ${!user.is_verified ? `
                                <button type="button" class="btn btn-sm btn-success" data-action="admin-call" data-target="adminUsers" data-method="verifyUserEmail" data-arg-0="${user.id}">
                                    <i class="fas fa-check"></i> Verify Email Manually
                                </button>
                            ` : ''}
                        </div>
                    </div>

                    <div class="form-group">
                        <label for="userResetPassword">Reset Password</label>
                        <div class="form-row">
                            <div class="form-group">
                                <input type="password" id="userResetPassword" placeholder="New password (min 8 chars)">
                            </div>
                            <div class="form-group">
                                <input type="password" id="userResetPasswordConfirm" placeholder="Confirm new password">
                            </div>
                        </div>
                        <button type="button" class="btn btn-warning btn-sm" data-action="admin-call" data-target="adminUsers" data-method="resetUserPassword" data-arg-0="${user.id}">
                            <i class="fas fa-key"></i> Reset Password
                        </button>
                        <small class="form-help">Updates immediately and signs them out of existing sessions. Requires uppercase, lowercase, and a number (min 8 chars).</small>
                    </div>

                    ${user.totp_enabled ? `
                    <div class="form-group moderation-section" id="adminMfaDisableSection">
                        <label><i class="fas fa-shield-alt"></i> Two-Factor Authentication (MFA)</label>
                        <p class="form-help">MFA is <strong>enabled</strong>. To disable it, send a verification code to the user's email. They must give you that code to complete the process.</p>
                        ${user.admin_mfa_disable_pending ? '<p class="form-help text-warning"><i class="fas fa-clock"></i> A verification code was sent recently and may still be valid (15 minutes).</p>' : ''}
                        <div class="d-flex gap-8 flex-wrap m-b-12">
                            <button type="button" class="btn btn-outline btn-sm" data-action="admin-call" data-target="adminUsers" data-method="requestMfaDisableCode" data-arg-0="${user.id}">
                                <i class="fas fa-envelope"></i> Send code to user's email
                            </button>
                        </div>
                        <div class="form-row u-align-end">
                            <div class="form-group u-flex-1-mb0">
                                <label for="adminMfaDisableCode">Verification code from user</label>
                                <input type="text" id="adminMfaDisableCode" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="6-digit code" autocomplete="one-time-code">
                            </div>
                            <button type="button" class="btn btn-danger btn-sm" data-action="admin-call" data-target="adminUsers" data-method="confirmMfaDisable" data-arg-0="${user.id}">
                                <i class="fas fa-unlock"></i> Disable MFA
                            </button>
                        </div>
                    </div>
                    ` : ''}
                    
                    <div class="form-actions">
                        <button type="submit" class="btn btn-primary">Save Changes</button>
                        <button type="button" class="btn btn-outline" data-action="admin-call" data-target="adminUsers" data-method="closeUserModal">Cancel</button>
                    </div>
                </form>
            `;
        }
        
        if (modal) {
            modal.style.display = 'block';
            document.body.style.overflow = 'hidden';
            
            // Add form submission handler
            const form = document.getElementById('userEditForm');
            if (form) {
                form.addEventListener('submit', (e) => this.handleUserSubmit(e, user.id));
            }
            
            // Add status change handler to show/hide reason fields
            const statusSelect = document.getElementById('userStatus');
            if (statusSelect) {
                statusSelect.addEventListener('change', (e) => this.handleStatusChange(e));
            }
            
            // Add profile picture preview
            const profilePictureInput = document.getElementById('userProfilePicture');
            if (profilePictureInput) {
                profilePictureInput.addEventListener('change', (e) => this.handleProfilePictureChange(e));
            }
            
            // Load and populate user roles
            this.loadAndPopulateUserRoles();
        }
    }
    
    closeUserModal() {
        const modal = document.getElementById('userModal');
        if (modal) {
            modal.style.display = 'none';
            document.body.style.overflow = 'auto';
        }
        this.currentEditingUser = null;
    }
    
    handleStatusChange(e) {
        const status = e.target.value;
        const banReasonGroup = document.getElementById('banReasonGroup');
        const deactivationReasonGroup = document.getElementById('deactivationReasonGroup');
        const banDurationGroup = document.getElementById('banDurationGroup');
        
        if (banReasonGroup && deactivationReasonGroup && banDurationGroup) {
            banReasonGroup.classList.toggle('d-none', !(status === 'banned' || status === 'temp_banned'));
            deactivationReasonGroup.classList.toggle('d-none', status !== 'deactivated');
            banDurationGroup.classList.toggle('d-none', status !== 'temp_banned');
        }
    }
    
    handleProfilePictureChange(e) {
        const file = e.target.files[0];
        const preview = document.querySelector('.profile-preview');
        
        if (file && preview) {
            const reader = new FileReader();
            reader.onload = function(e) {
                preview.src = e.target.result;
            };
            reader.readAsDataURL(file);
        }
    }
    
    async handleUserSubmit(e, userId) {
        e.preventDefault();
        
        const formData = new FormData(e.target);
        
        // Check if there's a profile picture to upload
        const profilePictureFile = formData.get('profile_picture');
        
        try {
            let response;
            
            if (profilePictureFile && profilePictureFile.size > 0) {
                // Upload profile picture first if provided
                const uploadFormData = new FormData();
                uploadFormData.append('profile_picture', profilePictureFile);
                
                const uploadResponse = await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}/profile-picture`, {
                    method: 'POST',
                    body: uploadFormData
                });
                
                if (!uploadResponse.ok) {
                    throw new Error('Failed to upload profile picture');
                }
            }
            
            // Prepare user data
            const status = formData.get('status');
            const banDurationHours = formData.get('ban_duration_hours');
            const userData = {
                username: formData.get('username'),
                email: formData.get('email'),
                first_name: formData.get('first_name'),
                last_name: formData.get('last_name'),
                display_name: formData.get('display_name'),
                bio: formData.get('bio'),
                website: formData.get('website'),
                location: formData.get('location'),
                status: status,
                is_banned: status === 'banned' || status === 'temp_banned',
                is_deactivated: status === 'deactivated',
                ban_reason: formData.get('ban_reason'),
                deactivation_reason: formData.get('deactivation_reason'),
                is_verified: formData.get('is_verified') === 'true',
                ban_duration_hours: banDurationHours ? parseInt(banDurationHours) : null
            };
            
            // Update user data
            response = await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(userData)
            });
            
            const data = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(data.message || 'Failed to update user');
            }
            
            // Check if wall_locked state changed
            const wallLockedVal = formData.get('wall_locked') === 'true';
            const wasWallLocked = !!(this.currentEditingUser && this.currentEditingUser.wall_locked);
            if (wallLockedVal !== wasWallLocked) {
                const wallLockResponse = await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}/wall-lock`, {
                    method: 'PATCH',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({ locked: wallLockedVal })
                });
                if (!wallLockResponse.ok) {
                    const wallLockData = await wallLockResponse.json().catch(() => ({}));
                    throw new Error(wallLockData.message || 'Failed to update profile wall lock state');
                }
            }
            
            if (status !== 'archived') {
                await this.updateUserRoles(userId);
            }
            
            this.closeUserModal();
            this.loadUsers();
            this.showSuccess(data.message || 'User updated successfully');
            
        } catch (error) {
            console.error('Error updating user:', error);
            this.showError('Failed to update user: ' + error.message);
        }
    }
    
    showSuccess(message) {
        const successDiv = document.createElement('div');
        successDiv.className = 'success-notification';
        successDiv.textContent = message;
        successDiv.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: #10b981;
            color: white;
            padding: 15px;
            border-radius: 5px;
            z-index: 1000;
        `;
        
        document.body.appendChild(successDiv);
        
        setTimeout(() => {
            if (successDiv.parentNode) {
                successDiv.parentNode.removeChild(successDiv);
            }
        }, 3000);
    }
    
    async toggleUserStatus(userId, isBanned) {
        const action = isBanned ? 'unban' : 'ban';
        const reason = prompt(`Reason for ${action}ing user:`);
        
        if (reason === null) return; // User cancelled
        
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}/status`, {
                method: 'PUT',
                body: JSON.stringify({
                    isBanned: !isBanned,
                    banReason: reason
                })
            });
            
            if (!response.ok) {
                throw new Error(`Failed to ${action} user`);
            }
            
            this.loadUsers(); // Reload users list
            this.closeUserModal();
            
        } catch (error) {
            console.error(`Error ${action}ing user:`, error);
            this.showError(`Failed to ${action} user`);
        }
    }
    
    async deactivateUser(userId) {
        const reason = prompt('Reason for deactivating user:');
        
        if (reason === null) return; // User cancelled
        
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}/deactivate`, {
                method: 'PATCH',
                body: JSON.stringify({ reason })
            });
            
            if (!response.ok) {
                throw new Error('Failed to deactivate user');
            }
            
            this.loadUsers(); // Reload users list
            this.closeUserModal();
            
        } catch (error) {
            console.error('Error deactivating user:', error);
            this.showError('Failed to deactivate user');
        }
    }
    
    async toggleUserWallLock(userId, currentLockedState) {
        const nextState = !currentLockedState;
        const actionText = nextState ? 'lock' : 'unlock';
        
        let confirmed = false;
        if (window.toast && window.toast.confirm) {
            confirmed = await window.toast.confirm(`Are you sure you want to ${actionText} comments on this user's profile wall?`, {
                title: `${nextState ? 'Lock' : 'Unlock'} Profile Wall`,
                confirmText: nextState ? 'Lock' : 'Unlock',
                confirmDanger: nextState
            });
        } else {
            confirmed = confirm(`Are you sure you want to ${actionText} comments on this user's profile wall?`);
        }
        
        if (!confirmed) return;
        
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}/wall-lock`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ locked: nextState })
            });
            
            if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                throw new Error(data.message || `Failed to ${actionText} profile wall`);
            }
            
            if (window.toast && window.toast.success) {
                window.toast.success(`Profile wall ${nextState ? 'locked' : 'unlocked'} successfully`);
            } else {
                this.showSuccess(`Profile wall ${nextState ? 'locked' : 'unlocked'} successfully`);
            }
            
            this.loadUsers(); // Reload users list
            if (this.currentEditingUser && this.currentEditingUser.id === userId) {
                this.editUser(userId);
            }
        } catch (error) {
            console.error(`Error toggling wall lock for user ${userId}:`, error);
            this.showError(error.message || `Failed to ${actionText} profile wall`);
        }
    }
    
    showError(message) {
        if (window.toast) {
            window.toast.error(message);
        } else {
            console.error('Admin Error:', message);
        }
    }
    
    async verifyUserEmail(userId) {
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}/verify-email`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                }
            });
            
            if (!response.ok) {
                throw new Error('Failed to verify user email');
            }
            
            this.showSuccess('User email verified successfully');
            this.closeUserModal();
            this.loadUsers(); // Reload users list
            
        } catch (error) {
            console.error('Error verifying user email:', error);
            this.showError('Failed to verify user email: ' + error.message);
        }
    }

    async resetUserPassword(userId) {
        try {
            const newPasswordInput = document.getElementById('userResetPassword');
            const confirmPasswordInput = document.getElementById('userResetPasswordConfirm');
            const newPassword = (newPasswordInput?.value || '').trim();
            const confirmPassword = (confirmPasswordInput?.value || '').trim();

            if (newPassword !== confirmPassword) {
                this.showError('Password confirmation does not match.');
                return;
            }
            if (typeof window.validatePasswordStrength === 'function') {
                const strength = window.validatePasswordStrength(newPassword, {
                    username: document.getElementById('userUsername')?.value || '',
                    email: document.getElementById('userEmail')?.value || ''
                });
                if (!strength.ok) {
                    this.showError(strength.reason || 'Password does not meet requirements.');
                    return;
                }
            } else if (newPassword.length < 8) {
                this.showError('Password must be at least 8 characters.');
                return;
            }

            const confirmed = await window.toast.confirm(
                'Reset this user password now?',
                { title: 'Reset password', confirmText: 'Reset', cancelText: 'Cancel' }
            );
            if (!confirmed) return;

            const response = await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}/reset-password`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ new_password: newPassword })
            });

            if (!response.ok) {
                const err = await response.json().catch(() => ({}));
                throw new Error(err.message || 'Failed to reset password');
            }

            if (newPasswordInput) newPasswordInput.value = '';
            if (confirmPasswordInput) confirmPasswordInput.value = '';
            this.showSuccess('Password reset successfully.');
        } catch (error) {
            console.error('Error resetting password:', error);
            this.showError(error.message || 'Failed to reset password');
        }
    }
    
    async loadAndPopulateUserRoles() {
        try {
            
            // Get all roles
            const response = await window.adminPanel.fetchWithRetry('/api/admin/roles');
            if (!response.ok) {
                console.error('Users: Failed to fetch roles');
                return;
            }
            
            const data = await response.json();
            const roles = data.roles || [];
            
            // Get the dropdown list
            const list = document.getElementById('userRolesList');
            if (!list) {
                console.error('Users: userRolesList not found');
                return;
            }
            
            // Clear existing content
            list.innerHTML = '';
            
            // Add all roles as options
            roles.forEach(role => {
                const option = document.createElement('div');
                option.className = 'multiselect-option';
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.id = `user_role_${role.id}`;
                checkbox.value = String(role.id);

                const label = document.createElement('label');
                label.setAttribute('for', `user_role_${role.id}`);
                label.textContent = `${role.name || ''}${role.is_system_role ? ' (System)' : ''}`;

                option.appendChild(checkbox);
                option.appendChild(label);
                list.appendChild(option);
            });
            
            // Set up click handlers
            this.setupUserRolesHandlers();
            
            // Pre-select user's current roles
            if (this.currentEditingUser && this.currentEditingUser.roles) {
                this.currentEditingUser.roles.forEach(userRole => {
                    const checkbox = document.querySelector(`input[value="${userRole.id}"]`);
                    if (checkbox) {
                        checkbox.checked = true;
                        this.addSelectedUserRole(userRole.id, userRole.name);
                    }
                });
            }
            
            
        } catch (error) {
            console.error('Users: Error loading user roles:', error);
        }
    }
    
    setupUserRolesHandlers() {
        const button = document.getElementById('userRolesButton');
        const input = document.getElementById('userRolesInput');
        const list = document.getElementById('userRolesList');
        const selectedRoles = document.getElementById('selectedUserRoles');
        
        if (!button || !input || !list || !selectedRoles) {
            console.error('Users: Missing elements for user roles handlers');
            return;
        }
        
        
        // Toggle dropdown on button click
        button.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            
            const isVisible = list.style.display === 'block';
            list.style.display = isVisible ? 'none' : 'block';
        };
        
        // Also make the input area clickable
        input.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            
            const isVisible = list.style.display === 'block';
            list.style.display = isVisible ? 'none' : 'block';
        };
        
        // Handle checkbox changes
        list.onchange = (e) => {
            if (e.target.type === 'checkbox') {
                const roleId = e.target.value;
                const roleName = e.target.nextElementSibling.textContent.trim();
                
                if (e.target.checked) {
                    this.addSelectedUserRole(roleId, roleName);
                } else {
                    this.removeSelectedUserRole(roleId);
                }
            }
        };
        
        // Close dropdown when clicking outside
        document.onclick = (e) => {
            const target = e.target;
            const inside = target instanceof Element
                ? target.closest('.user-roles-multiselect')
                : (target && target.parentElement ? target.parentElement.closest('.user-roles-multiselect') : null);
            if (!inside) {
                list.style.display = 'none';
            }
        };
        
    }
    
    addSelectedUserRole(roleId, roleName) {
        const selectedRoles = document.getElementById('selectedUserRoles');
        if (!selectedRoles) return;
        
        // Check if already selected
        if (selectedRoles.querySelector(`[data-role-id="${roleId}"]`)) return;
        
        const tag = document.createElement('div');
        tag.className = 'selected-role-tag';
        tag.setAttribute('data-role-id', roleId);
        const label = document.createElement('span');
        label.textContent = roleName;
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'remove-btn';
        removeBtn.textContent = '×';
        removeBtn.addEventListener('click', () => {
            this.removeSelectedUserRole(roleId);
        });
        tag.appendChild(label);
        tag.appendChild(removeBtn);
        
        selectedRoles.appendChild(tag);
        
        // Hide placeholder
        const placeholder = selectedRoles.previousElementSibling;
        if (placeholder && placeholder.classList.contains('placeholder')) {
            placeholder.style.display = 'none';
        }
        
    }
    
    removeSelectedUserRole(roleId) {
        const selectedRoles = document.getElementById('selectedUserRoles');
        if (!selectedRoles) return;
        
        const tag = selectedRoles.querySelector(`[data-role-id="${roleId}"]`);
        if (tag) {
            tag.remove();
        }
        
        // Uncheck checkbox
        const checkbox = document.querySelector(`input[value="${roleId}"]`);
        if (checkbox) {
            checkbox.checked = false;
        }
        
        // Show placeholder if no roles selected
        if (selectedRoles.children.length === 0) {
            const placeholder = selectedRoles.previousElementSibling;
            if (placeholder && placeholder.classList.contains('placeholder')) {
                placeholder.style.display = 'inline';
            }
        }
        
    }
    
    async updateUserRoles(userId) {
        try {
            const selectedRoleTags = document.querySelectorAll('#selectedUserRoles .selected-role-tag');
            const selectedRoleIds = Array.from(selectedRoleTags).map(tag => 
                parseInt(tag.getAttribute('data-role-id'))
            );
            
            
            // Get current user roles
            const currentRolesResponse = await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}/roles`);
            if (!currentRolesResponse.ok) {
                throw new Error('Failed to get current user roles');
            }
            
            const currentRolesData = await currentRolesResponse.json();
            const currentRoleIds = currentRolesData.roles.map(role => role.id);
            
            // Add new roles
            for (const roleId of selectedRoleIds) {
                if (!currentRoleIds.includes(roleId)) {
                    await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}/roles`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify({ roleId })
                    });
                }
            }
            
            // Remove roles that are no longer selected
            for (const roleId of currentRoleIds) {
                if (!selectedRoleIds.includes(roleId)) {
                    await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}/roles/${roleId}`, {
                        method: 'DELETE'
                    });
                }
            }
            
            
        } catch (error) {
            console.error('Users: Error updating user roles:', error);
            throw error;
        }
    }
    
    async showUserHistory(userId) {
        try {
            
            // Get user info first
            const userResponse = await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}`);
            if (!userResponse.ok) {
                throw new Error('Failed to load user details');
            }
            
            const userData = await userResponse.json();
            const user = userData.user;
            
            // Create and show the history modal
            this.createUserHistoryModal(user);
            
            // Load user-specific data
            await this.loadUserStaffActions(userId);
            await this.loadUserActivityLog(userId);
            
        } catch (error) {
            console.error('Users: Error showing user history:', error);
            this.showError('Failed to load user history');
        }
    }
    
    createUserHistoryModal(user) {
        // Create modal HTML
        const modalHTML = `
            <div id="userHistoryModal" class="modal d-block">
                <div class="modal-content u-modal-90vw">
                    <div class="modal-header">
                        <h3>User History: ${this.escapeHtml(user.display_name || user.username || '')}</h3>
                        <button class="close-btn modal-close" data-action="admin-call" data-target="adminUsers" data-method="closeUserHistoryModal" aria-label="Close">
                            &times;
                        </button>
                    </div>
                    <div class="modal-body">
                        <div class="user-history-tabs">
                            <button class="tab-button active" data-action="admin-call" data-target="adminUsers" data-method="switchHistoryTab" data-arg-0="staff-actions">
                                <i class="fas fa-user-shield"></i>
                                Staff Actions
                            </button>
                            <button class="tab-button" data-action="admin-call" data-target="adminUsers" data-method="switchHistoryTab" data-arg-0="activity">
                                <i class="fas fa-history"></i>
                                Activity Log
                            </button>
                            <button class="tab-button" data-action="admin-call" data-target="adminUsers" data-method="switchHistoryTab" data-arg-0="posts">
                                <i class="fas fa-file-alt"></i>
                                Posts
                            </button>
                            <button class="tab-button" data-action="admin-call" data-target="adminUsers" data-method="switchHistoryTab" data-arg-0="comments">
                                <i class="fas fa-comments"></i>
                                Comments
                            </button>
                        </div>
                        
                        <div id="staffActionsHistoryTab" class="tab-content active">
                            <div id="userStaffActions" class="staff-actions-list">
                                <div class="loading-state">
                                    <div class="history-loading-state"><i class="fas fa-history"></i></div>
                                    <p>Loading staff actions...</p>
                                </div>
                            </div>
                        </div>
                        
                        <div id="activityHistoryTab" class="tab-content">
                            <div id="userActivityLog" class="activity-list">
                                <div class="loading-state">
                                    <div class="history-loading-state"><i class="fas fa-history"></i></div>
                                    <p>Loading activity log...</p>
                                </div>
                            </div>
                        </div>
                        
                        <div id="postsHistoryTab" class="tab-content">
                            <div id="userPostsHistory" class="posts-list">
                                <div class="loading-state">
                                    <div class="history-loading-state"><i class="fas fa-file-alt"></i></div>
                                    <p>Loading posts...</p>
                                </div>
                            </div>
                        </div>
                        
                        <div id="commentsHistoryTab" class="tab-content">
                            <div id="userCommentsHistory" class="comments-list">
                                <div class="loading-state">
                                    <div class="history-loading-state"><i class="fas fa-comments"></i></div>
                                    <p>Loading comments...</p>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
        
        // Add modal to page
        document.body.insertAdjacentHTML('beforeend', modalHTML);
        document.body.style.overflow = 'hidden';
        this.currentHistoryUserId = user.id;
    }
    
    async loadUserPunishmentHistory(userId) {
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}/punishment-history`);
            if (!response.ok) {
                throw new Error('Failed to load user punishment history');
            }
            
            const data = await response.json();
            const punishments = data.punishments || [];
            
            const container = document.getElementById('userPunishmentHistory');
            if (!container) return;
            
            if (punishments.length === 0) {
                container.innerHTML = `
                    <div class="empty-state">
                        <i class="fas fa-gavel"></i>
                        <h3>No Punishment History</h3>
                        <p>This user has no recorded punishment actions.</p>
                    </div>
                `;
                return;
            }
            
            container.innerHTML = `
                <div class="punishment-history-list">
                    ${punishments.map(punishment => this.renderPunishmentItem(punishment)).join('')}
                </div>
            `;
            
        } catch (error) {
            console.error('Users: Error loading user punishment history:', error);
        }
    }
    
    async loadUserActivityLog(userId) {
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}/activity-log`);
            if (!response.ok) {
                throw new Error('Failed to load user activity log');
            }
            
            const data = await response.json();
            const activities = data.activities || [];
            
            const container = document.getElementById('userActivityLog');
            if (!container) return;
            
            if (activities.length === 0) {
                container.innerHTML = `
                    <div class="empty-state">
                        <i class="fas fa-history"></i>
                        <h3>No Activity Log</h3>
                        <p>This user has no recorded activity.</p>
                    </div>
                `;
                return;
            }
            
            container.innerHTML = `
                <div class="activity-list">
                    ${activities.map(activity => this.renderActivityItem(activity)).join('')}
                </div>
            `;
            
        } catch (error) {
            console.error('Users: Error loading user activity log:', error);
        }
    }
    
    async loadUserPosts(userId) {
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/posts?authorId=${userId}`);
            if (!response.ok) {
                throw new Error('Failed to load user posts');
            }
            
            const data = await response.json();
            const posts = data.posts || [];
            
            const container = document.getElementById('userPostsHistory');
            if (!container) return;
            
            if (posts.length === 0) {
                container.innerHTML = `
                    <div class="empty-state">
                        <i class="fas fa-file-alt"></i>
                        <h3>No Posts</h3>
                        <p>This user has not created any posts.</p>
                    </div>
                `;
                return;
            }
            
            container.innerHTML = `
                <div class="posts-list">
                    ${posts.map(post => this.renderPostItem(post)).join('')}
                </div>
            `;
            
        } catch (error) {
            console.error('Users: Error loading user posts:', error);
        }
    }
    
    async loadUserComments(userId) {
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/comments?userId=${userId}`);
            if (!response.ok) {
                throw new Error('Failed to load user comments');
            }
            
            const data = await response.json();
            const comments = data.comments || [];
            
            const container = document.getElementById('userCommentsHistory');
            if (!container) return;
            
            if (comments.length === 0) {
                container.innerHTML = `
                    <div class="empty-state">
                        <i class="fas fa-comments"></i>
                        <h3>No Comments</h3>
                        <p>This user has not made any comments.</p>
                    </div>
                `;
                return;
            }
            
            container.innerHTML = `
                <div class="comments-list">
                    ${comments.map(comment => this.renderCommentItem(comment)).join('')}
                </div>
            `;
            
        } catch (error) {
            console.error('Users: Error loading user comments:', error);
        }
    }
    
    renderPunishmentItem(punishment) {
        const actionIcon = this.getActionIcon(punishment.action_type);
        const actionColor = this.getActionColor(punishment.action_type);
        const actionText = this.getActionText(punishment.action_type);
        
        const durationText = Number(punishment.duration_hours) > 0 ? 
            ` (${Number(punishment.duration_hours)}h)` : '';
        
        const expiresText = punishment.expires_at ? 
            `<div class="punishment-expires">
                <i class="fas fa-clock"></i>
                Expires: ${new Date(punishment.expires_at).toLocaleString()}
            </div>` : '';
        
        return `
            <div class="punishment-item">
                <div class="punishment-header">
                    <div class="punishment-action">
                        <i class="fas ${actionIcon}" data-color="${this.escapeAttr(actionColor)}"></i>
                        <span class="action-text">${actionText}${durationText}</span>
                    </div>
                    <div class="punishment-date">
                        ${new Date(punishment.created_at).toLocaleString()}
                    </div>
                </div>
                
                <div class="punishment-details">
                    <div class="punishment-admin">
                        <strong>Admin:</strong> ${this.escapeHtml(punishment.admin_display_name || punishment.admin_username || '')}
                    </div>
                    ${punishment.reason ? `
                        <div class="punishment-reason">
                            <strong>Reason:</strong> ${this.escapeHtml(punishment.reason)}
                        </div>
                    ` : ''}
                    ${expiresText}
                </div>
            </div>
        `;
    }
    
    renderActivityItem(activity) {
        const activityIcon = this.getActivityIcon(activity.activity_type);
        const activityText = this.getActivityText(activity.activity_type);
        
        return `
            <div class="activity-item">
                <div class="activity-header">
                    <div class="activity-action">
                        <i class="fas ${activityIcon}"></i>
                        <span class="activity-text">${activityText}</span>
                    </div>
                    <div class="activity-date">
                        ${new Date(activity.created_at).toLocaleString()}
                    </div>
                </div>
                ${activity.description ? `
                    <div class="activity-description">
                        ${this.escapeHtml(activity.description)}
                    </div>
                ` : ''}
                ${activity.ip_address ? `
                    <div class="activity-meta">
                        <small>IP: ${this.escapeHtml(activity.ip_address)}</small>
                    </div>
                ` : ''}
            </div>
        `;
    }
    
    renderPostItem(post) {
        return `
            <div class="post-item">
                <div class="post-header">
                    <h4 class="post-title">${this.escapeHtml(post.title || '')}</h4>
                    <div class="post-date">
                        ${new Date(post.created_at).toLocaleString()}
                    </div>
                </div>
                <div class="post-content">
                    ${this.escapeHtml((post.content || '').substring(0, 200))}${(post.content || '').length > 200 ? '...' : ''}
                </div>
                <div class="post-meta">
                    <span class="post-status ${post.is_published ? 'published' : 'draft'}">
                        ${post.is_published ? 'Published' : 'Draft'}
                    </span>
                    ${Number(post.comment_count) > 0 ? `<span class="comment-count">${Number(post.comment_count)} comments</span>` : ''}
                </div>
            </div>
        `;
    }
    
    renderCommentItem(comment) {
        return `
            <div class="comment-item">
                <div class="comment-header">
                    <div class="comment-post">
                        <strong>Post:</strong> ${this.escapeHtml(comment.post_title || 'Unknown Post')}
                    </div>
                    <div class="comment-date">
                        ${new Date(comment.created_at).toLocaleString()}
                    </div>
                </div>
                <div class="comment-content">
                    ${this.escapeHtml((comment.content || '').substring(0, 150))}${(comment.content || '').length > 150 ? '...' : ''}
                </div>
                <div class="comment-meta">
                    <span class="comment-status ${comment.is_approved ? 'approved' : 'pending'}">
                        ${comment.is_approved ? 'Approved' : 'Pending'}
                    </span>
                    ${comment.is_hidden ? '<span class="comment-hidden">Hidden</span>' : ''}
                </div>
            </div>
        `;
    }
    
    async loadUserStaffActions(userId) {
        const container = document.getElementById('userStaffActions');
        if (!container) return;
        
        container.innerHTML = `
            <div class="loading-state">
                <div class="history-loading-state"><i class="fas fa-history"></i></div>
                <p>Loading staff actions...</p>
            </div>
        `;
        
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/staff-actions?targetUserId=${userId}&showActionsByUser=true`);
            
            if (!response.ok) {
                throw new Error('Failed to load staff actions');
            }
            
            const data = await response.json();
            const actions = data.actions || [];
            
            if (actions.length === 0) {
                container.innerHTML = `
                    <div class="no-staff-actions">
                        <i class="fas fa-info-circle"></i>
                        <p>No staff actions found for this user.</p>
                    </div>
                `;
                return;
            }
            
            const actionsHTML = actions.map(action => {
                // Parse metadata if it exists
                let metadata = {};
                if (action.metadata || action.details) {
                    try {
                        const metaStr = action.metadata || action.details;
                        metadata = typeof metaStr === 'string' ? JSON.parse(metaStr) : metaStr;
                    } catch (e) {
                        metadata = {};
                    }
                }
                
                // Determine the target user (either from target_username or from description)
                const targetUser = action.target_username || action.target_display_name || 'user';
                
                return `
                <div class="staff-action-item">
                    <div class="staff-action-header">
                        <div class="staff-action-info">
                            <i class="fas ${this.getActionIcon(action.action_type)}"></i>
                            <div class="staff-action-details">
                                <strong>${this.getActionText(action.action_type)}</strong>
                                <span class="staff-action-description">
                                    ${action.target_username 
                                        ? (action.action_type === 'unban' 
                                            ? `Unbanned ${this.escapeHtml(targetUser)}` 
                                            : action.action_type === 'temp_ban' || action.action_type === 'ban'
                                                ? `${this.getActionText(action.action_type)} on ${this.escapeHtml(targetUser)}`
                                                : `${this.getActionText(action.action_type)} on ${this.escapeHtml(targetUser)}`)
                                        : this.escapeHtml(action.description || `${this.getActionText(action.action_type)} on ${targetUser}`)}
                                </span>
                            </div>
                        </div>
                        <div class="staff-action-meta">
                            <span class="staff-action-date">${new Date(action.created_at).toLocaleString()}</span>
                        </div>
                    </div>
                    <div class="staff-action-body">
                        ${action.staff_username ? `
                            <div class="staff-action-row">
                                <strong>Staff:</strong> ${this.escapeHtml(action.staff_username)}
                            </div>
                        ` : ''}
                        ${action.target_user_id ? `
                            <div class="staff-action-row">
                                <strong>Target User:</strong> ${this.escapeHtml(action.target_username || `ID: ${action.target_user_id}`)}
                            </div>
                        ` : ''}
                        ${action.reason || metadata.reason ? `
                            <div class="staff-action-row">
                                <strong>Reason:</strong> ${this.escapeHtml(action.reason || metadata.reason)}
                            </div>
                        ` : ''}
                        ${action.duration_hours || metadata.duration_hours ? `
                            <div class="staff-action-row">
                                <strong>Duration:</strong> ${Number(action.duration_hours || metadata.duration_hours) || 0} hours
                            </div>
                        ` : ''}
                        ${action.expires_at || metadata.expires_at ? `
                            <div class="staff-action-row">
                                <strong>Expires:</strong> ${new Date(action.expires_at || metadata.expires_at).toLocaleString()}
                            </div>
                        ` : ''}
                    </div>
                </div>
            `;
            }).join('');
            
            container.innerHTML = actionsHTML;
            
        } catch (error) {
            console.error('Error loading staff actions:', error);
            container.innerHTML = `
                <div class="no-staff-actions">
                    <i class="fas fa-exclamation-circle"></i>
                    <p>Failed to load staff actions.</p>
                </div>
            `;
        }
    }
    
    switchHistoryTab(tabName) {
        // Update tab buttons
        document.querySelectorAll('.user-history-tabs .tab-button').forEach(btn => btn.classList.remove('active'));
        const tabButton = document.querySelector(`[data-method="switchHistoryTab"][data-arg-0="${tabName}"]`);
        if (tabButton) {
            tabButton.classList.add('active');
        }
        
        // Update tab content
        document.querySelectorAll('.tab-content').forEach(content => content.classList.remove('active'));
        
        // Handle special case for staff-actions
        let tabId;
        if (tabName === 'staff-actions') {
            tabId = 'staffActionsHistoryTab';
        } else {
            tabId = `${tabName}HistoryTab`;
        }
        
        const tabContent = document.getElementById(tabId);
        if (tabContent) {
            tabContent.classList.add('active');
        }
        
        // Load data for the selected tab
        if (tabName === 'posts' && this.currentHistoryUserId) {
            this.loadUserPosts(this.currentHistoryUserId);
        } else if (tabName === 'comments' && this.currentHistoryUserId) {
            this.loadUserComments(this.currentHistoryUserId);
        } else if (tabName === 'staff-actions' && this.currentHistoryUserId) {
            this.loadUserStaffActions(this.currentHistoryUserId);
        }
    }
    
    closeUserHistoryModal() {
        const modal = document.getElementById('userHistoryModal');
        if (modal) {
            modal.remove();
        }
        document.body.style.overflow = 'auto';
        this.currentHistoryUserId = null;
    }
    
    // Helper methods for punishment and activity rendering
    getActionIcon(actionType) {
        const icons = {
            'ban': 'fa-ban',
            'temp_ban': 'fa-clock',
            'unban': 'fa-unlock',
            'mute': 'fa-volume-mute',
            'unmute': 'fa-volume-up',
            'deactivate': 'fa-user-slash',
            'reactivate': 'fa-user-check',
            'warning': 'fa-exclamation-triangle',
            'comment_hidden': 'fa-eye-slash',
            'comment_shown': 'fa-eye',
            'post_hidden': 'fa-eye-slash',
            'post_shown': 'fa-eye'
        };
        return icons[actionType] || 'fa-gavel';
    }
    
    getActionColor(actionType) {
        const colors = {
            'ban': '#dc3545',
            'temp_ban': '#fd7e14',
            'unban': '#28a745',
            'mute': '#fd7e14',
            'unmute': '#28a745',
            'deactivate': '#6c757d',
            'reactivate': '#28a745',
            'warning': '#ffc107',
            'comment_hidden': '#dc3545',
            'comment_shown': '#28a745',
            'post_hidden': '#dc3545',
            'post_shown': '#28a745'
        };
        return colors[actionType] || '#6c757d';
    }
    
    getActionText(actionType) {
        const texts = {
            'ban': 'Permanent Ban',
            'temp_ban': 'Temporary Ban',
            'unban': 'Unban',
            'mute': 'Muted',
            'unmute': 'Unmuted',
            'deactivate': 'Account Deactivated',
            'reactivate': 'Account Reactivated',
            'warning': 'Warning Issued',
            'comment_hidden': 'Comment Hidden',
            'comment_shown': 'Comment Shown',
            'post_hidden': 'Post Hidden',
            'post_shown': 'Post Shown'
        };
        return texts[actionType] || actionType;
    }
    
    getActivityIcon(activityType) {
        const icons = {
            'login': 'fa-sign-in-alt',
            'logout': 'fa-sign-out-alt',
            'post_created': 'fa-plus',
            'post_edited': 'fa-edit',
            'post_deleted': 'fa-trash',
            'comment_created': 'fa-comment',
            'comment_edited': 'fa-edit',
            'comment_deleted': 'fa-trash',
            'wall_post': 'fa-comment-dots',
            'wall_reply': 'fa-reply',
            'profile_updated': 'fa-user-edit',
            'password_changed': 'fa-key',
            'email_changed': 'fa-envelope'
        };
        return icons[activityType] || 'fa-circle';
    }
    
    getActivityText(activityType) {
        const texts = {
            'login': 'User Login',
            'logout': 'User Logout',
            'post_created': 'Post Created',
            'post_edited': 'Post Edited',
            'post_deleted': 'Post Deleted',
            'comment_created': 'Comment Created',
            'comment_edited': 'Comment Edited',
            'comment_deleted': 'Comment Deleted',
            'wall_post': 'Wall Post',
            'wall_reply': 'Wall Reply',
            'profile_updated': 'Profile Updated',
            'password_changed': 'Password Changed',
            'email_changed': 'Email Changed'
        };
        return texts[activityType] || activityType;
    }
    
    showError(message) {
        console.error('Users Error:', message);
        // You can implement a toast notification here
    }
    
    // Moderation modal methods
    async showModerationModal(userId, username) {
        this.currentModerationUserId = userId;
        this.currentUserData = null; // Will be loaded with punishment history
        this.createModerationModal(username);
        await this.loadPunishmentHistory();
    }
    
    createModerationModal(username) {
        const safeUsername = this.escapeHtml(username || '');
        const modalHTML = `
            <div id="moderationModal" class="modal d-block">
                <div class="modal-content">
                    <div class="modal-header">
                        <h2>Moderate User: ${safeUsername}</h2>
                        <button class="close-btn modal-close" data-action="admin-call" data-target="adminUsers" data-method="closeModerationModal" aria-label="Close">
                            &times;
                        </button>
                    </div>
                    <div class="modal-body">
                        <div id="userStatusBanner"></div>
                        
                        <div class="punishments-display" id="punishmentsDisplay">
                            <h3><i class="fas fa-history"></i> Punishment History</h3>
                            <div class="history-loading-state d-block" id="punishmentsLoading">
                                <i class="fas fa-history"></i>
                                <p>Checking punishment history...</p>
                            </div>
                            <div id="punishmentsList" class="d-none"></div>
                        </div>
                        
                        <div class="moderation-group">
                            <div class="moderation-group-title"><i class="fas fa-gavel"></i> Restrictions</div>
                            <div class="moderation-grid">
                                <div class="moderation-card warning">
                                    <h3><i class="fas fa-exclamation-triangle"></i> Issue Warning</h3>
                                    <p class="moderation-card-desc">Formally warn the user. Recorded in their punishment history.</p>
                                    <textarea id="warningReason" placeholder="Warning reason..." rows="2"></textarea>
                                    <button class="btn btn-warning btn-block" data-action="admin-call" data-target="adminUsers" data-method="issueWarning">
                                        <i class="fas fa-exclamation-triangle"></i> Issue Warning
                                    </button>
                                </div>

                                <div class="moderation-card mute">
                                    <h3><i class="fas fa-volume-mute"></i> Mute (Silence)</h3>
                                    <p class="moderation-card-desc">User can browse but cannot post comments, wall messages, replies, or reactions.</p>
                                    <div class="form-group">
                                        <label for="muteDuration">Duration (hours) <span class="text-muted">— leave blank for permanent</span></label>
                                        <input type="number" id="muteDuration" min="1" max="43800" placeholder="e.g. 24">
                                    </div>
                                    <textarea id="muteReason" placeholder="Mute reason (optional)..." rows="2"></textarea>
                                    <button class="btn btn-warning btn-block" data-action="admin-call" data-target="adminUsers" data-method="muteUser">
                                        <i class="fas fa-volume-mute"></i> Apply Mute
                                    </button>
                                </div>

                                <div class="moderation-card danger">
                                    <h3><i class="fas fa-clock"></i> Temporary Ban</h3>
                                    <p class="moderation-card-desc">Blocks the user from signing in until the ban expires.</p>
                                    <div class="form-group">
                                        <label for="banDuration">Duration (hours):</label>
                                        <input type="number" id="banDuration" min="1" max="8760" value="24">
                                    </div>
                                    <textarea id="banReason" placeholder="Ban reason..." rows="2"></textarea>
                                    <button class="btn btn-danger btn-block" data-action="admin-call" data-target="adminUsers" data-method="temporaryBan">
                                        <i class="fas fa-clock"></i> Apply Temporary Ban
                                    </button>
                                </div>

                                <div class="moderation-card danger">
                                    <h3><i class="fas fa-ban"></i> Permanent Ban</h3>
                                    <p class="moderation-card-desc">Indefinitely blocks the user from signing in.</p>
                                    <textarea id="permanentBanReason" placeholder="Ban reason..." rows="2"></textarea>
                                    <button class="btn btn-danger btn-block" data-action="admin-call" data-target="adminUsers" data-method="permanentBan">
                                        <i class="fas fa-ban"></i> Apply Permanent Ban
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div class="moderation-group">
                            <div class="moderation-group-title"><i class="fas fa-undo"></i> Restore Access</div>
                            <div class="moderation-grid">
                                <div class="moderation-card success">
                                    <h3><i class="fas fa-volume-up"></i> Unmute</h3>
                                    <p class="moderation-card-desc">Lift the posting restriction immediately.</p>
                                    <button class="btn btn-success btn-block" data-action="admin-call" data-target="adminUsers" data-method="unmuteUser">
                                        <i class="fas fa-volume-up"></i> Unmute User
                                    </button>
                                </div>

                                <div class="moderation-card success">
                                    <h3><i class="fas fa-unlock"></i> Unban</h3>
                                    <p class="moderation-card-desc">Restore the user's ability to sign in.</p>
                                    <button class="btn btn-success btn-block" data-action="admin-call" data-target="adminUsers" data-method="unbanUser">
                                        <i class="fas fa-unlock"></i> Unban User
                                    </button>
                                </div>

                                <div class="moderation-card">
                                    <h3><i class="fas fa-undo"></i> Clear Warnings</h3>
                                    <p class="moderation-card-desc">Remove all warnings from this user's record.</p>
                                    <button class="btn btn-outline btn-block" data-action="admin-call" data-target="adminUsers" data-method="removeWarnings">
                                        <i class="fas fa-undo"></i> Clear All Warnings
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div class="moderation-group">
                            <div class="moderation-group-title"><i class="fas fa-shield-alt"></i> Content &amp; Security</div>
                            <div class="moderation-grid">
                                <div class="moderation-card danger">
                                    <h3><i class="fas fa-eye-slash"></i> Hide All Content</h3>
                                    <p class="moderation-card-desc">Remove all posts, comments, and wall messages from this user.</p>
                                    <button class="btn btn-danger btn-block" data-action="admin-call" data-target="adminUsers" data-method="hideUserActions">
                                        <i class="fas fa-eye-slash"></i> Hide All User Content
                                    </button>
                                </div>

                                <div class="moderation-card d-none" id="moderationMfaSection">
                                    <h3><i class="fas fa-shield-alt"></i> Disable MFA</h3>
                                    <p class="moderation-card-desc">Send a code to the user's email. They must share it with you to turn off two-factor authentication.</p>
                                    <button type="button" class="btn btn-outline btn-block m-b-12" id="moderationMfaSendBtn" data-action="admin-call" data-target="adminUsers" data-method="requestMfaDisableCode" data-arg-0="adminUsers.currentModerationUserId">
                                        <i class="fas fa-envelope"></i> Send code to user's email
                                    </button>
                                    <div class="form-group">
                                        <label for="moderationMfaCode">Code from user</label>
                                        <input type="text" id="moderationMfaCode" class="form-control" inputmode="numeric" maxlength="6" placeholder="6-digit code" autocomplete="one-time-code">
                                    </div>
                                    <button type="button" class="btn btn-danger btn-block" data-action="admin-call" data-target="adminUsers" data-method="confirmMfaDisableFromModeration">
                                        <i class="fas fa-unlock"></i> Disable MFA
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
        
        document.body.insertAdjacentHTML('beforeend', modalHTML);
        document.body.style.overflow = 'hidden';
    }
    
    async loadPunishmentHistory() {
        if (!this.currentModerationUserId) return;
        
        try {
            const [punishmentResponse, userResponse] = await Promise.all([
                window.adminPanel.fetchWithRetry(`/api/admin/users/${this.currentModerationUserId}/punishment-history`),
                window.adminPanel.fetchWithRetry(`/api/admin/users/${this.currentModerationUserId}`)
            ]);
            
            if (punishmentResponse.ok) {
                const data = await punishmentResponse.json();
                this.renderPunishmentHistory(data.punishments, this.currentUserData);
            } else {
                this.renderPunishmentHistoryError();
            }
            
            if (userResponse.ok) {
                const userData = await userResponse.json();
                this.currentUserData = userData.user; // Store for use in punishment history rendering
                this.renderUserStatusBanner(userData.user);
                this.updateModerationMfaSection(userData.user);
            }
        } catch (error) {
            console.error('Error loading punishment history:', error);
            this.renderPunishmentHistoryError();
        }
    }
    
    renderUserStatusBanner(user) {
        const bannerContainer = document.getElementById('userStatusBanner');
        if (!bannerContainer) return;
        
        let bannerHTML = '';
        
        // Check for bans
        if (user.is_banned) {
            if (user.ban_expires_at) {
                const expires = new Date(user.ban_expires_at);
                const now = new Date();
                if (expires > now) {
                    bannerHTML = `
                        <div class="user-status-banner temp-banned">
                            <i class="fas fa-clock"></i>
                            <div class="status-info">
                                <div class="status-title">Temporarily Banned</div>
                                <div class="status-details">Expires: ${expires.toLocaleString()}</div>
                            </div>
                        </div>
                    `;
                } else {
                    bannerHTML = `
                        <div class="user-status-banner banned">
                            <i class="fas fa-ban"></i>
                            <div class="status-info">
                                <div class="status-title">Permanently Banned</div>
                                <div class="status-details">User is banned from the platform</div>
                            </div>
                        </div>
                    `;
                }
            } else {
                bannerHTML = `
                    <div class="user-status-banner banned">
                        <i class="fas fa-ban"></i>
                        <div class="status-info">
                            <div class="status-title">Permanently Banned</div>
                            <div class="status-details">User is banned from the platform</div>
                        </div>
                    </div>
                `;
            }
        }
        
        // Check for active mute (silence)
        const isMuted = user.is_muted === true || Number(user.is_muted) === 1;
        if (isMuted) {
            let muteActive = true;
            let muteDetails = 'User cannot post comments, wall messages, or reactions';
            if (user.mute_expires_at) {
                const muteExpires = new Date(user.mute_expires_at);
                if (muteExpires > new Date()) {
                    muteDetails = `Muted until: ${muteExpires.toLocaleString()}`;
                } else {
                    muteActive = false;
                }
            } else {
                muteDetails = 'Muted indefinitely';
            }
            if (muteActive) {
                bannerHTML += `
                    <div class="user-status-banner muted">
                        <i class="fas fa-volume-mute"></i>
                        <div class="status-info">
                            <div class="status-title">Muted</div>
                            <div class="status-details">${muteDetails}</div>
                        </div>
                    </div>
                `;
            }
        }

        // Check for warnings (if there's a warnings count field)
        const warningsCount = Number(user.warnings_count) || 0;
        if (warningsCount > 0) {
            const warningText = warningsCount === 1 ? 'Warning' : 'Warnings';
            bannerHTML += `
                <div class="user-status-banner warned">
                    <i class="fas fa-exclamation-triangle"></i>
                    <div class="status-info">
                        <div class="status-title">${warningsCount} ${warningText}</div>
                        <div class="status-details">User has received ${warningsCount} ${warningText.toLowerCase()}</div>
                    </div>
                </div>
            `;
        }
        
        bannerContainer.innerHTML = bannerHTML;
    }
    
    renderPunishmentHistory(history, currentUserData) {
        const loading = document.getElementById('punishmentsLoading');
        const listContainer = document.getElementById('punishmentsList');
        
        if (!loading || !listContainer) return;
        
        // Hide loading spinner
        loading.style.display = 'none';
        listContainer.style.display = 'block';
        
        if (!history || history.length === 0) {
            listContainer.innerHTML = `
                <div class="no-punishments">
                    <i class="fas fa-check-circle"></i>
                    <p>No punishment history for this user.</p>
                </div>
            `;
            return;
        }
        
        // Check if user is currently banned
        const isCurrentlyBanned = currentUserData ? currentUserData.is_banned : false;
        
        const punishmentsHTML = history.map(p => {
            const fullDate = new Date(p.created_at);
            const date = fullDate.toLocaleDateString();
            const time = fullDate.toLocaleTimeString();
            
            // Parse metadata if it exists
            let details = {};
            if (p.metadata) {
                try {
                    details = typeof p.metadata === 'string' ? JSON.parse(p.metadata) : p.metadata;
                } catch (e) {
                    details = {};
                }
            }
            
            // Determine badge status based on current user state
            let badgeText = '';
            let badgeClass = '';
            
            if (p.action_type === 'ban') {
                // Check if user was unbanned after this ban
                const wasUnbanned = history.some(h => 
                    h.action_type === 'unban' && 
                    new Date(h.created_at) > new Date(p.created_at)
                );
                // Check if ban is still active
                if (isCurrentlyBanned && !wasUnbanned) {
                    badgeText = 'Active';
                    badgeClass = 'active';
                } else {
                    badgeText = 'Inactive';
                    badgeClass = 'expired';
                }
            } else if (p.action_type === 'temp_ban') {
                // Check if temp ban is still active
                const expiresAt = p.expires_at || details.expires_at;
                const wasUnbanned = history.some(h => 
                    h.action_type === 'unban' && 
                    new Date(h.created_at) > new Date(p.created_at)
                );
                const isActive = expiresAt && new Date(expiresAt) > new Date() && !wasUnbanned;
                badgeText = isActive ? 'Active' : 'Expired';
                badgeClass = isActive ? 'active' : 'expired';
            } else if (p.action_type === 'unban') {
                badgeText = 'Completed';
                badgeClass = 'success';
            } else if (p.action_type === 'warning') {
                // Warnings are always active unless cleared
                const wasCleared = history.some(h => 
                    h.action_type === 'clear_warnings' && 
                    new Date(h.created_at) > new Date(p.created_at)
                );
                badgeText = wasCleared ? 'Cleared' : 'Active';
                badgeClass = wasCleared ? 'expired' : 'active';
            } else if (p.action_type === 'clear_warnings') {
                badgeText = 'Completed';
                badgeClass = 'success';
            }
            
            const reason = p.reason || details.reason || 'No reason provided';
            
            return `
                <div class="punishment-item">
                    <div class="punishment-info">
                        <div class="punishment-type">
                            <i class="fas fa-${this.getPunishmentIcon(p.action_type)}"></i>
                            ${this.getPunishmentText(p.action_type)}
                        </div>
                        <div class="punishment-reason">${this.escapeHtml(reason)}</div>
                        <div class="punishment-date">${this.escapeHtml(date)} at ${this.escapeHtml(time)} by ${this.escapeHtml(p.admin_username || 'Staff')}</div>
                    </div>
                    ${badgeText ? `<div class="punishment-badge ${badgeClass}">${badgeText}</div>` : ''}
                </div>
            `;
        }).join('');
        
        listContainer.innerHTML = punishmentsHTML;
    }
    
    renderPunishmentHistoryError() {
        const loading = document.getElementById('punishmentsLoading');
        const listContainer = document.getElementById('punishmentsList');
        
        if (!loading || !listContainer) return;
        
        loading.style.display = 'none';
        listContainer.style.display = 'block';
        listContainer.innerHTML = `
            <div class="no-punishments">
                <i class="fas fa-exclamation-circle"></i>
                <p>Failed to load punishment history.</p>
            </div>
        `;
    }
    
    getPunishmentIcon(actionType) {
        const icons = {
            'warning': 'exclamation-triangle',
            'ban': 'ban',
            'temp_ban': 'clock',
            'unban': 'unlock',
            'deactivate': 'user-slash',
            'reactivate': 'user-check'
        };
        return icons[actionType] || 'gavel';
    }
    
    getPunishmentText(actionType) {
        const texts = {
            'warning': 'Warning',
            'ban': 'Permanent Ban',
            'temp_ban': 'Temporary Ban',
            'unban': 'Unbanned',
            'deactivate': 'Account Deactivated',
            'reactivate': 'Account Reactivated'
        };
        return texts[actionType] || actionType;
    }
    
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    escapeAttr(text) {
        return this.escapeHtml(text).replace(/`/g, '&#96;');
    }

    escapeJsString(text) {
        return String(text)
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'")
            .replace(/"/g, '\\"')
            .replace(/\n/g, '\\n')
            .replace(/\r/g, '\\r')
            .replace(/\u2028/g, '\\u2028')
            .replace(/\u2029/g, '\\u2029');
    }

    sanitizeImageUrl(url) {
        const raw = String(url || '').trim();
        if (!raw) return '/assets/default-avatar.svg';
        if (raw.startsWith('/')) return raw;
        if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
        return '/assets/default-avatar.svg';
    }

    sanitizeColor(color) {
        const candidate = String(color || '').trim();
        if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(candidate)) return candidate;
        if (/^rgb(a)?\([\d\s.,%]+\)$/i.test(candidate)) return candidate;
        return '#64748b';
    }
    
    closeModerationModal() {
        const modal = document.getElementById('moderationModal');
        if (modal) {
            modal.remove();
        }
        document.body.style.overflow = 'auto';
        this.currentModerationUserId = null;
    }
    
    async issueWarning() {
        if (!this.currentModerationUserId) return;
        
        const reason = document.getElementById('warningReason').value.trim();
        if (!reason) {
            window.toast.error('Please enter a warning reason.');
            return;
        }
        
        try {
            const response = await window.adminPanel.fetchWithRetry('/api/admin/users/' + this.currentModerationUserId + '/warn', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ reason })
            });
            
            if (response.ok) {
                window.toast.success('Warning issued successfully.');
                this.closeModerationModal();
                this.loadUsers();
            } else {
                window.toast.error('Failed to issue warning.');
            }
        } catch (error) {
            console.error('Error issuing warning:', error);
            window.toast.error('Error issuing warning.');
        }
    }
    
    async temporaryBan() {
        if (!this.currentModerationUserId) return;
        
        const reason = document.getElementById('banReason').value.trim();
        const duration = parseInt(document.getElementById('banDuration').value);
        
        if (!reason) {
            if (window.toast) {
                window.toast.error('Please enter a ban reason.');
            } else {
                window.toast.alert('Please enter a ban reason.');
            }
            return;
        }
        
        if (!duration || duration < 1) {
            window.toast.error('Please enter a valid ban duration.');
            return;
        }
        
        try {
            const response = await window.adminPanel.fetchWithRetry('/api/admin/users/' + this.currentModerationUserId + '/temp-ban', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ reason, duration_hours: duration })
            });
            
            if (response.ok) {
                window.toast.success('Temporary ban applied successfully.');
                this.closeModerationModal();
                this.loadUsers();
            } else {
                window.toast.error('Failed to apply temporary ban.');
            }
        } catch (error) {
            console.error('Error applying temporary ban:', error);
            window.toast.error('Error applying temporary ban.');
        }
    }
    
    async muteUser() {
        if (!this.currentModerationUserId) return;

        const reasonEl = document.getElementById('muteReason');
        const durationEl = document.getElementById('muteDuration');
        const reason = reasonEl ? reasonEl.value.trim() : '';
        const durationRaw = durationEl ? durationEl.value.trim() : '';

        let duration_hours;
        if (durationRaw !== '') {
            const parsed = parseInt(durationRaw, 10);
            if (!Number.isFinite(parsed) || parsed < 1) {
                window.toast.error('Enter a valid mute duration in hours, or leave it blank for a permanent mute.');
                return;
            }
            duration_hours = parsed;
        }

        const durationLabel = duration_hours ? `for ${duration_hours} hour(s)` : 'permanently';
        const confirmed = await window.toast.confirm(`Mute this user ${durationLabel}? They will not be able to post comments, wall messages, or reactions.`, { title: 'Mute user', confirmText: 'Mute', cancelText: 'Cancel' });
        if (!confirmed) return;

        try {
            const response = await window.adminPanel.fetchWithRetry('/api/admin/users/' + this.currentModerationUserId + '/mute', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason, duration_hours })
            });

            if (response.ok) {
                window.toast.success('User muted successfully.');
                this.closeModerationModal();
                this.loadUsers();
            } else {
                const data = await response.json().catch(() => ({}));
                window.toast.error(data && data.message ? data.message : 'Failed to mute user.');
            }
        } catch (error) {
            console.error('Error muting user:', error);
            window.toast.error('Error muting user.');
        }
    }

    async unmuteUser() {
        if (!this.currentModerationUserId) return;

        const confirmed = await window.toast.confirm('Lift the mute on this user?', { title: 'Unmute user', confirmText: 'Unmute', cancelText: 'Cancel' });
        if (!confirmed) return;

        try {
            const response = await window.adminPanel.fetchWithRetry('/api/admin/users/' + this.currentModerationUserId + '/unmute', {
                method: 'POST'
            });

            if (response.ok) {
                window.toast.success('User unmuted successfully.');
                this.closeModerationModal();
                this.loadUsers();
            } else {
                window.toast.error('Failed to unmute user.');
            }
        } catch (error) {
            console.error('Error unmuting user:', error);
            window.toast.error('Error unmuting user.');
        }
    }

    async permanentBan() {
        if (!this.currentModerationUserId) return;
        
        const reason = document.getElementById('permanentBanReason').value.trim();
        if (!reason) {
            if (window.toast) {
                window.toast.error('Please enter a ban reason.');
            } else {
                window.toast.alert('Please enter a ban reason.');
            }
            return;
        }
        
        try {
            const response = await window.adminPanel.fetchWithRetry('/api/admin/users/' + this.currentModerationUserId + '/ban', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ reason })
            });
            
            if (response.ok) {
                window.toast.success('Permanent ban applied successfully.');
                this.closeModerationModal();
                this.loadUsers();
            } else {
                window.toast.error('Failed to apply permanent ban.');
            }
        } catch (error) {
            console.error('Error applying permanent ban:', error);
            window.toast.error('Error applying permanent ban.');
        }
    }
    
    async unbanUser() {
        if (!this.currentModerationUserId) return;
        
        const confirmed = await window.toast.confirm('Are you sure you want to unban this user?', { title: 'Unban user', confirmText: 'Yes', cancelText: 'No' });
        if (!confirmed) return;
        
        try {
            const response = await window.adminPanel.fetchWithRetry('/api/admin/users/' + this.currentModerationUserId + '/unban', {
                method: 'POST'
            });
            
            if (response.ok) {
                window.toast.alert('User unbanned successfully.', { title: 'Success' });
                this.closeModerationModal();
                this.loadUsers();
            } else {
                window.toast.alert('Failed to unban user.', { title: 'Error' });
            }
        } catch (error) {
            console.error('Error unbanning user:', error);
            window.toast.alert('Error unbanning user.', { title: 'Error' });
        }
    }
    
    async removeWarnings() {
        if (!this.currentModerationUserId) return;
        
        // Store confirmation state
        if (!this.removeWarningsConfirmed) {
            window.toast.warning('Click "Clear All Warnings" again to confirm', 3000);
            this.removeWarningsConfirmed = true;
            setTimeout(() => {
                this.removeWarningsConfirmed = false;
            }, 5000);
            return;
        }
        
        this.removeWarningsConfirmed = false;
        
        try {
            const response = await window.adminPanel.fetchWithRetry('/api/admin/users/' + this.currentModerationUserId + '/clear-warnings', {
                method: 'POST'
            });
            
            if (response.ok) {
                window.toast.alert('All warnings cleared successfully.', { title: 'Success' });
                this.closeModerationModal();
                this.loadUsers();
            } else {
                window.toast.alert('Failed to clear warnings.', { title: 'Error' });
            }
        } catch (error) {
            console.error('Error clearing warnings:', error);
            window.toast.alert('Error clearing warnings.', { title: 'Error' });
        }
    }
    
    async hideUserActions() {
        if (!this.currentModerationUserId) return;
        
        // Store confirmation state
        if (!this.hideUserActionsConfirmed) {
            window.toast.error('Click "Hide All User Content" again to confirm. This action cannot be undone.', 5000);
            this.hideUserActionsConfirmed = true;
            setTimeout(() => {
                this.hideUserActionsConfirmed = false;
            }, 6000);
            return;
        }
        
        this.hideUserActionsConfirmed = false;
        
        try {
            const response = await window.adminPanel.fetchWithRetry('/api/admin/users/' + this.currentModerationUserId + '/hide-content', {
                method: 'POST'
            });
            
            if (response.ok) {
                window.toast.alert('All user content has been hidden successfully.', { title: 'Success' });
                this.closeModerationModal();
                this.loadUsers();
            } else {
                window.toast.alert('Failed to hide user content.', { title: 'Error' });
            }
        } catch (error) {
            console.error('Error hiding user content:', error);
            window.toast.alert('Error hiding user content.', { title: 'Error' });
        }
    }

    updateModerationMfaSection(user) {
        const section = document.getElementById('moderationMfaSection');
        if (!section) return;
        const enabled = !!(user && user.totp_enabled);
        section.style.display = enabled ? 'block' : 'none';
    }

    async requestMfaDisableCode(userId) {
        if (!userId) return;
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}/mfa-disable/request`, {
                method: 'POST',
            });
            const data = await response.json().catch(() => ({}));
            if (response.ok) {
                window.toast.success(data.message || 'Verification code sent to the user\'s email.');
                if (this.currentEditingUser && Number(this.currentEditingUser.id) === Number(userId)) {
                    this.currentEditingUser.admin_mfa_disable_pending = true;
                }
                if (this.currentUserData && Number(this.currentUserData.id) === Number(userId)) {
                    this.currentUserData.admin_mfa_disable_pending = true;
                }
            } else {
                window.toast.error(data.message || 'Failed to send verification code.');
            }
        } catch (error) {
            console.error('Error requesting MFA disable code:', error);
            window.toast.error('Error sending verification code.');
        }
    }

    async confirmMfaDisable(userId, codeOverride) {
        if (!userId) return;
        const input = document.getElementById('adminMfaDisableCode');
        const code = (codeOverride != null ? String(codeOverride) : (input && input.value) || '').trim().replace(/\s+/g, '');
        if (!/^\d{6}$/.test(code)) {
            window.toast.warning('Enter the 6-digit code the user received by email.');
            return;
        }
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/users/${userId}/mfa-disable/confirm`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code }),
            });
            const data = await response.json().catch(() => ({}));
            if (response.ok) {
                window.toast.success(data.message || 'MFA disabled.');
                if (input) input.value = '';
                const modCode = document.getElementById('moderationMfaCode');
                if (modCode) modCode.value = '';
                if (this.currentEditingUser && Number(this.currentEditingUser.id) === Number(userId)) {
                    this.currentEditingUser.totp_enabled = false;
                    this.currentEditingUser.admin_mfa_disable_pending = false;
                }
                if (this.currentUserData && Number(this.currentUserData.id) === Number(userId)) {
                    this.currentUserData.totp_enabled = false;
                    this.updateModerationMfaSection(this.currentUserData);
                }
                const section = document.getElementById('adminMfaDisableSection');
                if (section) section.remove();
            } else {
                window.toast.error(data.message || 'Failed to disable MFA.');
            }
        } catch (error) {
            console.error('Error confirming MFA disable:', error);
            window.toast.error('Error disabling MFA.');
        }
    }

    async confirmMfaDisableFromModeration() {
        if (!this.currentModerationUserId) return;
        const input = document.getElementById('moderationMfaCode');
        const code = (input && input.value) || '';
        await this.confirmMfaDisable(this.currentModerationUserId, code);
    }
}

// Initialize users when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    
    // Wait for admin panel to be initialized
    const initUsers = () => {
        
        if (window.adminPanel && window.adminPanel.isReady) {
            window.adminUsers = new AdminUsers();
        } else {
            setTimeout(initUsers, 100);
        }
    };
    
    // Only initialize if we're on the users page
    if (window.location.pathname.includes('users')) {
        setTimeout(initUsers, 500);
    } else {
    }
});
