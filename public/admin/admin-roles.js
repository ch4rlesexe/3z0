// Admin Roles JavaScript

function _roleEscHtml(v) {
    if (v === null || v === undefined) return '';
    const d = document.createElement('div');
    d.textContent = String(v);
    return d.innerHTML;
}
function _roleEscAttr(v) { return _roleEscHtml(v).replace(/`/g, '&#96;'); }
function _roleSafeColor(c) {
    const s = String(c == null ? '' : c).trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
    if (/^[a-zA-Z]{3,20}$/.test(s)) return s;
    return '#2563eb';
}

class AdminRoles {
    constructor() {
        this.currentRoleId = null;
        this.permissionsCache = null; // Cache for all permissions
        this.init();
    }
    
    init() {
        console.log('Roles: Initializing AdminRoles...');
        this.loadRoles();
        this.initEventListeners();
        console.log('Roles: AdminRoles initialized');
    }
    
    initEventListeners() {
        // New role button
        const newRoleBtn = document.querySelector('[data-action="new-role"]');
        if (newRoleBtn) {
            newRoleBtn.addEventListener('click', () => this.openRoleModal());
        }
        
        // Modal close buttons
        document.addEventListener('click', (e) => {
            if (e.target.dataset.action === 'close-modal') {
                this.closeRoleModal();
            }
        });
        
        // Role form submission
        const roleForm = document.getElementById('roleForm');
        if (roleForm) {
            roleForm.addEventListener('submit', (e) => this.handleRoleSubmit(e));
        }
        
        // Permission control buttons
        const selectAllBtn = document.getElementById('selectAllPermissions');
        if (selectAllBtn) {
            selectAllBtn.addEventListener('click', () => this.selectAllPermissions());
        }
        
        const deselectAllBtn = document.getElementById('deselectAllPermissions');
        if (deselectAllBtn) {
            deselectAllBtn.addEventListener('click', () => this.deselectAllPermissions());
        }
    }
    
    async loadRoles() {
        try {
            console.log('Roles: Making API call to /api/admin/roles');
            const response = await window.adminPanel.fetchWithRetry('/api/admin/roles');
            
            console.log('Roles: API response status:', response.status);
            console.log('Roles: API response ok:', response.ok);
            
            if (!response.ok) {
                const errorText = await response.text();
                console.error('Roles: API error response:', errorText);
                throw new Error(`Failed to load roles: ${response.status} ${errorText}`);
            }
            
            const data = await response.json();
            console.log('Roles: Received data:', data);
            console.log('Roles: Number of roles:', data.roles ? data.roles.length : 0);
            this.renderRoles(data.roles);
            
        } catch (error) {
            console.error('Roles: Error loading roles:', error);
            this.showError('Failed to load roles: ' + error.message);
        }
    }
    
    renderRoles(roles) {
        console.log('Roles: renderRoles called with:', roles);
        const tbody = document.getElementById('roles-tbody');
        console.log('Roles: tbody element found:', !!tbody);
        
        if (!tbody) {
            console.error('Roles: roles-tbody element not found!');
            return;
        }
        
        if (!roles || roles.length === 0) {
            console.log('Roles: No roles to render, showing empty state');
            tbody.innerHTML = `
                <tr>
                    <td colspan="6" class="empty-state">
                        <i class="fas fa-user-tag"></i>
                        <h3>No roles found</h3>
                        <p>Create your first role to get started.</p>
                    </td>
                </tr>
            `;
            return;
        }
        
        console.log('Roles: Rendering', roles.length, 'roles');
        
        tbody.innerHTML = roles.map(role => {
            const rid = Number(role.id) || 0;
            const safeColor = _roleSafeColor(role.color);
            const isSystem = !!role.is_system_role;
            return `
            <tr data-role-id="${rid}">
                <td>
                    <div class="role-info">
                        <span class="role-badge" data-bg-color="${_roleEscAttr(safeColor)}">${_roleEscHtml(role.name)}</span>
                    </div>
                </td>
                <td>${_roleEscHtml(role.description || 'No description')}</td>
                <td>${Number(role.user_count) || 0}</td>
                <td>
                    <div class="permissions-list">
                        <span class="permission-tag">Loading...</span>
                    </div>
                </td>
                <td>
                    <span class="role-type ${isSystem ? 'system' : 'custom'}">
                        ${isSystem ? 'System' : 'Custom'}
                    </span>
                </td>
                <td>
                    <div class="action-buttons">
                        <button class="btn btn-sm btn-primary" data-action="admin-call" data-target="adminRoles" data-method="editRole" data-arg-0="${rid}">
                            <i class="fas fa-edit"></i>
                        </button>
                        ${!isSystem ? `
                            <button class="btn btn-sm btn-outline" data-action="admin-call" data-target="adminRoles" data-method="deleteRole" data-arg-0="${rid}">
                                <i class="fas fa-trash"></i>
                            </button>
                        ` : ''}
                    </div>
                </td>
            </tr>
        `;
        }).join('');
        
        // Load permissions for each role with a small delay to prevent overwhelming the API
        roles.forEach((role, index) => {
            setTimeout(() => {
                this.loadRolePermissions(role.id);
            }, index * 100); // 100ms delay between each call
        });
        
        // Ensure the roles table is visible
        const table = tbody.closest('table');
        if (table) {
            table.style.display = 'table';
            table.style.visibility = 'visible';
            table.style.opacity = '1';
            table.style.width = '100%';
            table.style.borderCollapse = 'collapse';
            table.style.border = '1px solid var(--admin-border)';
            table.style.borderRadius = '8px';
            console.log('Roles: Table styled');
        }
        
        // Ensure the page content area is visible
        const pageContent = tbody.closest('.page-content');
        if (pageContent) {
            pageContent.style.display = 'block';
            pageContent.style.visibility = 'visible';
            pageContent.style.opacity = '1';
            console.log('Roles: Page content styled');
        }
        
        console.log('Roles: Roles rendered successfully');
    }
    
    async loadRolePermissions(roleId) {
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/roles/${roleId}/permissions`);
            
            if (!response.ok) {
                console.warn(`Roles: Failed to load permissions for role ${roleId}`);
                return;
            }
            
            const data = await response.json();
            const permissions = data.permissions || [];
            
            // Find the permissions list element for this role
            const row = document.querySelector(`tr[data-role-id="${roleId}"]`);
            if (row) {
                const permissionsList = row.querySelector('.permissions-list');
                if (permissionsList) {
                    if (permissions.length === 0) {
                        permissionsList.innerHTML = '<span class="permission-tag no-permissions">No permissions</span>';
                    } else {
                        permissionsList.innerHTML = permissions.map(permission => {
                            const category = String(permission.name || '').split('.')[0];
                            const titleText = permission.description || permission.name || '';
                            return `<span class="permission-tag" data-category="${_roleEscAttr(category)}" title="${_roleEscAttr(titleText)}">${_roleEscHtml(permission.name)}</span>`;
                        }).join('');
                    }
                }
            }
            
        } catch (error) {
            console.warn(`Roles: Error loading permissions for role ${roleId}:`, error);
        }
    }
    
    openRoleModal(roleId = null) {
        const modal = document.getElementById('roleModal');
        const modalTitle = document.getElementById('roleModalTitle');
        
        if (modalTitle) {
            modalTitle.textContent = roleId ? 'Edit Role' : 'Create New Role';
        }
        
        // Store the role ID for later use
        this.currentRoleId = roleId;
        
        if (modal) {
            modal.style.display = 'block';
            // Don't disable body scrolling - let the modal handle its own scrolling
        }
        
        if (roleId) {
            this.loadRoleData(roleId);
        } else {
            this.resetRoleForm();
            // Load all permissions for new role
            this.loadAllPermissions();
        }
        
        // Load inheritance options immediately
        this.loadAndPopulateInheritanceOptions();
    }
    
    closeRoleModal() {
        const modal = document.getElementById('roleModal');
        if (modal) {
            modal.style.display = 'none';
            // Don't need to reset body overflow since we're not setting it
        }
        this.resetRoleForm();
        this.currentRoleId = null; // Clear the stored role ID
    }
    
    selectAllPermissions() {
        console.log('Roles: Selecting all permissions');
        const permissionCheckboxes = document.querySelectorAll('#permissionsContainer input[type="checkbox"]');
        permissionCheckboxes.forEach(checkbox => {
            checkbox.checked = true;
        });
        
        // Update visual feedback
        this.updatePermissionControlButtons();
    }
    
    deselectAllPermissions() {
        console.log('Roles: Deselecting all permissions');
        const permissionCheckboxes = document.querySelectorAll('#permissionsContainer input[type="checkbox"]');
        permissionCheckboxes.forEach(checkbox => {
            checkbox.checked = false;
        });
        
        // Update visual feedback
        this.updatePermissionControlButtons();
    }
    
    updatePermissionControlButtons() {
        const permissionCheckboxes = document.querySelectorAll('#permissionsContainer input[type="checkbox"]');
        const checkedCount = document.querySelectorAll('#permissionsContainer input[type="checkbox"]:checked').length;
        const totalCount = permissionCheckboxes.length;
        
        const selectAllBtn = document.getElementById('selectAllPermissions');
        const deselectAllBtn = document.getElementById('deselectAllPermissions');
        
        if (selectAllBtn && deselectAllBtn) {
            // Update button states based on current selection
            if (checkedCount === totalCount) {
                selectAllBtn.classList.add('active');
                deselectAllBtn.classList.remove('active');
            } else if (checkedCount === 0) {
                selectAllBtn.classList.remove('active');
                deselectAllBtn.classList.add('active');
            } else {
                selectAllBtn.classList.remove('active');
                deselectAllBtn.classList.remove('active');
            }
        }
    }
    
    resetRoleForm() {
        const form = document.getElementById('roleForm');
        if (form) {
            form.reset();
        }
        
        // Reset color to default
        const colorInput = document.getElementById('roleColor');
        if (colorInput) {
            colorInput.value = '#2563eb';
        }
        
        // Enable all form fields for new roles
        const nameInput = document.getElementById('roleName');
        const descriptionTextarea = document.getElementById('roleDescription');
        const inheritsInput = document.getElementById('roleInheritsInput');
        
        if (nameInput) {
            nameInput.disabled = false;
            nameInput.title = '';
        }
        if (descriptionTextarea) {
            descriptionTextarea.disabled = false;
            descriptionTextarea.title = '';
        }
        if (colorInput) {
            colorInput.disabled = false;
            colorInput.title = '';
        }
        // Reset inheritance multiselect
        const selectedRoles = document.getElementById('selectedRoles');
        if (selectedRoles) {
            selectedRoles.innerHTML = '';
            
            // Show placeholder
            const placeholder = selectedRoles.previousElementSibling;
            if (placeholder && placeholder.classList.contains('placeholder')) {
                placeholder.style.display = 'inline';
            }
        }
        
        // Clear all checkboxes
        const checkboxes = document.querySelectorAll('#roleInheritsList input[type="checkbox"]');
        checkboxes.forEach(checkbox => {
            checkbox.checked = false;
        });
        
        // Clear hidden inputs
        const hiddenInputs = document.querySelectorAll('input[name="inheritsFrom[]"]');
        hiddenInputs.forEach(input => input.remove());
        
        const inheritsButton = document.getElementById('roleInheritsButton');
        if (inheritsButton) {
            inheritsButton.disabled = false;
            inheritsButton.title = '';
        }
        
        // Clear permissions container
        const permissionsContainer = document.getElementById('permissionsContainer');
        if (permissionsContainer) {
            permissionsContainer.innerHTML = '<p>Loading permissions...</p>';
        }
    }
    
    async loadRoleData(roleId) {
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/roles/${roleId}`);
            
            if (!response.ok) {
                throw new Error('Failed to load role data');
            }
            
            const data = await response.json();
            this.populateRoleForm(data.role);
            
            // Also load permissions for this role
            await this.loadRolePermissionsForModal(roleId);
            
        } catch (error) {
            console.error('Error loading role data:', error);
            this.showError('Failed to load role data');
        }
    }
    
    async loadRolePermissionsForModal(roleId) {
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/roles/${roleId}/permissions`);
            
            if (!response.ok) {
                console.warn(`Roles: Failed to load permissions for role ${roleId} in modal`);
                return;
            }
            
            const data = await response.json();
            const permissions = data.permissions || [];
            
            // Populate permissions container in modal
            const permissionsContainer = document.getElementById('permissionsContainer');
            if (permissionsContainer) {
                // First load all available permissions
                await this.loadAllPermissions();
                
                // Then mark the role's permissions as selected
                this.markRolePermissions(permissions);
            }
            
        } catch (error) {
            console.warn(`Roles: Error loading permissions for role ${roleId} in modal:`, error);
        }
    }
    
    async loadAllPermissions() {
        // Return cached permissions if available
        if (this.permissionsCache) {
            console.log('Roles: Using cached permissions');
            this.renderPermissionsInModal(this.permissionsCache);
            return;
        }
        
        try {
            console.log('Roles: Loading all permissions from API...');
            const response = await window.adminPanel.fetchWithRetry('/api/admin/permissions');
            
            if (!response.ok) {
                console.warn('Roles: Failed to load all permissions');
                return;
            }
            
            const data = await response.json();
            const permissions = data.permissions || [];
            
            // Cache the permissions
            this.permissionsCache = permissions;
            console.log('Roles: Permissions cached');
            
            this.renderPermissionsInModal(permissions);
            
        } catch (error) {
            console.error('Roles: Error loading all permissions:', error);
        }
    }

    async loadAndPopulateInheritanceOptions() {
        try {
            console.log('Roles: Loading and populating inheritance options...');
            
            // Get all roles
            const response = await window.adminPanel.fetchWithRetry('/api/admin/roles');
            if (!response.ok) {
                console.error('Roles: Failed to fetch roles');
                return;
            }
            
            const data = await response.json();
            const roles = data.roles || [];
            console.log('Roles: Found roles:', roles);
            
            // Get the dropdown list
            const list = document.getElementById('roleInheritsList');
            if (!list) {
                console.error('Roles: roleInheritsList not found');
                return;
            }
            
            // Clear existing content
            list.innerHTML = '';
            
            // Add all roles as options (except self if editing)
            roles.forEach(role => {
                if (this.currentRoleId && role.id === this.currentRoleId) {
                    return; // Skip self
                }
                
                const option = document.createElement('div');
                option.className = 'multiselect-option';
                const rid = Number(role.id) || 0;
                option.innerHTML = `
                    <input type="checkbox" id="inherit_${rid}" value="${rid}">
                    <label for="inherit_${rid}">${_roleEscHtml(role.name)} ${role.is_system_role ? '(System)' : ''}</label>
                `;
                list.appendChild(option);
                console.log('Roles: Added option:', role.name);
            });
            
            // Set up simple click handlers
            this.setupSimpleInheritanceHandlers();
            
            // Auto-select "user" role for new roles (not when editing)
            if (!this.currentRoleId) {
                const userRole = roles.find(role => role.name === 'user');
                if (userRole) {
                    console.log('Roles: Auto-selecting user role for new role');
                    const userCheckbox = document.querySelector(`input[value="${userRole.id}"]`);
                    if (userCheckbox) {
                        userCheckbox.checked = true;
                        this.addSelectedRoleSimple(userRole.id, userRole.name);
                    }
                }
            }
            
            console.log('Roles: Inheritance options populated successfully');
            
        } catch (error) {
            console.error('Roles: Error loading inheritance options:', error);
        }
    }
    
    setupSimpleInheritanceHandlers() {
        const button = document.getElementById('roleInheritsButton');
        const input = document.getElementById('roleInheritsInput');
        const list = document.getElementById('roleInheritsList');
        const selectedRoles = document.getElementById('selectedRoles');
        
        if (!button || !input || !list || !selectedRoles) {
            console.error('Roles: Missing elements for inheritance handlers');
            return;
        }
        
        console.log('Roles: Setting up simple inheritance handlers');
        
        // Simple toggle on button click OR input click
        button.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            console.log('Roles: Button clicked, toggling dropdown');
            
            const isVisible = list.style.display === 'block';
            list.style.display = isVisible ? 'none' : 'block';
            console.log('Roles: Dropdown display:', list.style.display);
        };
        
        // Also make the input area clickable
        input.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            console.log('Roles: Input clicked, toggling dropdown');
            
            const isVisible = list.style.display === 'block';
            list.style.display = isVisible ? 'none' : 'block';
            console.log('Roles: Dropdown display:', list.style.display);
        };
        
        // Handle checkbox changes
        list.onchange = (e) => {
            if (e.target.type === 'checkbox') {
                const roleId = e.target.value;
                const roleName = e.target.nextElementSibling.textContent.trim();
                console.log('Roles: Checkbox changed:', roleId, roleName, e.target.checked);
                
                if (e.target.checked) {
                    this.addSelectedRoleSimple(roleId, roleName);
                } else {
                    this.removeSelectedRoleSimple(roleId);
                }
            }
        };
        
        // Close dropdown when clicking outside
        document.onclick = (e) => {
            const target = e.target;
            const inside = target instanceof Element
                ? target.closest('.inheritance-multiselect')
                : (target && target.parentElement ? target.parentElement.closest('.inheritance-multiselect') : null);
            if (!inside) {
                list.style.display = 'none';
            }
        };
        
        console.log('Roles: Simple handlers set up');
    }
    
    addSelectedRoleSimple(roleId, roleName) {
        const selectedRoles = document.getElementById('selectedRoles');
        if (!selectedRoles) return;
        
        // Check if already selected
        if (selectedRoles.querySelector(`[data-role-id="${roleId}"]`)) return;
        
        const tag = document.createElement('div');
        tag.className = 'selected-role-tag';
        const safeRoleId = Number(roleId) || 0;
        tag.setAttribute('data-role-id', String(safeRoleId));
        tag.innerHTML = `
            ${_roleEscHtml(roleName)}
            <button type="button" class="remove-btn" data-remove-role-id="${safeRoleId}">&times;</button>
        `;
        const removeBtn = tag.querySelector('.remove-btn');
        if (removeBtn) {
            removeBtn.addEventListener('click', () => {
                tag.remove();
                const cb = document.querySelector(`input[value="${safeRoleId}"]`);
                if (cb) cb.checked = false;
            });
        }
        
        selectedRoles.appendChild(tag);
        
        // Hide placeholder
        const placeholder = selectedRoles.previousElementSibling;
        if (placeholder && placeholder.classList.contains('placeholder')) {
            placeholder.style.display = 'none';
        }
        
        console.log('Roles: Added selected role:', roleName);
    }
    
    removeSelectedRoleSimple(roleId) {
        const selectedRoles = document.getElementById('selectedRoles');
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
        
        console.log('Roles: Removed selected role:', roleId);
    }

    setupInheritanceMultiselect() {
        const button = document.getElementById('roleInheritsButton');
        const input = document.getElementById('roleInheritsInput');
        const list = document.getElementById('roleInheritsList');
        const selectedRoles = document.getElementById('selectedRoles');
        
        console.log('Roles: Setting up inheritance multiselect...');
        console.log('Roles: Button found:', !!button);
        console.log('Roles: Input found:', !!input);
        console.log('Roles: List found:', !!list);
        console.log('Roles: Selected roles found:', !!selectedRoles);
        
        if (!button || !input || !list || !selectedRoles) {
            console.error('Roles: Missing required elements for multiselect');
            return;
        }
        
        // Toggle dropdown
        button.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            console.log('Roles: Inheritance multiselect button clicked');
            console.log('Roles: Current list display:', list.style.display);
            console.log('Roles: List element:', list);
            console.log('Roles: List innerHTML:', list.innerHTML);
            
            const isOpen = list.style.display === 'block';
            list.style.display = isOpen ? 'none' : 'block';
            console.log('Roles: New list display:', list.style.display);
            
            // Force visibility for debugging
            if (list.style.display === 'block') {
                list.style.visibility = 'visible';
                list.style.opacity = '1';
                list.style.position = 'absolute';
                list.style.zIndex = '99999';
                console.log('Roles: Forced visibility - should be visible now');
                
                // Add a test element to see if anything shows up
                if (list.children.length === 0) {
                    const testDiv = document.createElement('div');
                    testDiv.innerHTML = 'TEST - NO ROLES LOADED';
                    testDiv.style.cssText = 'background: red; color: white; padding: 10px; border: 2px solid black;';
                    list.appendChild(testDiv);
                    console.log('Roles: Added test element - should see red box');
                }
            }
        });
        
        // Close dropdown when clicking outside
        document.addEventListener('click', (e) => {
            const target = e.target;
            const inside = target instanceof Element
                ? target.closest('.inheritance-multiselect')
                : (target && target.parentElement ? target.parentElement.closest('.inheritance-multiselect') : null);
            if (!inside) {
                list.style.display = 'none';
            }
        });
        
        // Handle checkbox changes
        list.addEventListener('change', (e) => {
            if (e.target.type === 'checkbox') {
                const roleId = e.target.value;
                const roleName = e.target.nextElementSibling.textContent;
                
                console.log('Roles: Inheritance checkbox changed:', roleId, roleName, e.target.checked);
                
                if (e.target.checked) {
                    this.addSelectedRole(roleId, roleName);
                } else {
                    this.removeSelectedRole(roleId);
                }
                
                this.updateHiddenInputs();
            }
        });
        
        // Handle clicking on labels
        list.addEventListener('click', (e) => {
            if (e.target.tagName === 'LABEL') {
                const checkbox = e.target.previousElementSibling;
                checkbox.checked = !checkbox.checked;
                checkbox.dispatchEvent(new Event('change'));
            }
        });
        
        console.log('Roles: Inheritance multiselect setup complete');
    }

    addSelectedRole(roleId, roleName) {
        const selectedRoles = document.getElementById('selectedRoles');
        if (!selectedRoles) return;
        
        // Check if already selected
        if (selectedRoles.querySelector(`[data-role-id="${roleId}"]`)) return;
        
        const tag = document.createElement('div');
        tag.className = 'selected-role-tag';
        const safeRoleId = Number(roleId) || 0;
        tag.setAttribute('data-role-id', String(safeRoleId));
        tag.innerHTML = `
            ${_roleEscHtml(roleName)}
            <button type="button" class="remove-btn" data-remove-role-id="${safeRoleId}">&times;</button>
        `;
        const removeBtn = tag.querySelector('.remove-btn');
        if (removeBtn) {
            removeBtn.addEventListener('click', () => adminRoles.removeSelectedRole(safeRoleId));
        }
        
        selectedRoles.appendChild(tag);
        
        // Hide placeholder if there are selected roles
        const placeholder = selectedRoles.previousElementSibling;
        if (placeholder && placeholder.classList.contains('placeholder')) {
            placeholder.style.display = 'none';
        }
    }

    removeSelectedRole(roleId) {
        const selectedRoles = document.getElementById('selectedRoles');
        if (!selectedRoles) return;
        
        const tag = selectedRoles.querySelector(`[data-role-id="${roleId}"]`);
        if (tag) {
            tag.remove();
        }
        
        // Uncheck the checkbox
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
        
        this.updateHiddenInputs();
    }

    updateHiddenInputs() {
        const selectedRoles = document.getElementById('selectedRoles');
        if (!selectedRoles) return;
        
        const roleIds = Array.from(selectedRoles.children).map(tag => tag.getAttribute('data-role-id'));
        
        // Remove existing hidden inputs
        const existingInputs = document.querySelectorAll('input[name="inheritsFrom[]"]');
        existingInputs.forEach(input => input.remove());
        
        // Add new hidden inputs for each selected role
        roleIds.forEach(roleId => {
            const hiddenInput = document.createElement('input');
            hiddenInput.type = 'hidden';
            hiddenInput.name = 'inheritsFrom[]';
            hiddenInput.value = roleId;
            selectedRoles.parentElement.appendChild(hiddenInput);
        });
        
        console.log('Roles: Updated hidden inputs with role IDs:', roleIds);
    }
    
    selectPendingParentRoles(allRoles) {
        if (!this.pendingParentRoles) return;
        
        this.pendingParentRoles.forEach(parentName => {
            // Find the role by name
            const parentRole = allRoles.find(role => role.name === parentName.trim());
            if (parentRole) {
                console.log('Roles: Selecting parent role:', parentRole.name);
                
                // Check the checkbox
                const checkbox = document.querySelector(`input[value="${parentRole.id}"]`);
                if (checkbox) {
                    checkbox.checked = true;
                    this.addSelectedRole(parentRole.id, parentRole.name);
                }
            }
        });
        
        this.updateHiddenInputs();
    }
    
    renderPermissionsInModal(permissions) {
        const permissionsContainer = document.getElementById('permissionsContainer');
        if (!permissionsContainer) return;
        
        // Group permissions by category
        const groupedPermissions = this.groupPermissionsByCategory(permissions);
        
        permissionsContainer.innerHTML = Object.entries(groupedPermissions).map(([category, perms]) => `
            <div class="permission-category">
                <h4 class="category-title">${_roleEscHtml(category)}</h4>
                <div class="category-permissions">
                    ${perms.map(permission => {
                        const categoryName = String(permission.name || '').split('.')[0];
                        const pid = Number(permission.id) || 0;
                        const titleText = permission.description || permission.name || '';
                        return `
                            <label class="permission-bubble-checkbox">
                                <input type="checkbox" name="permissions" value="${pid}" data-permission-name="${_roleEscAttr(permission.name)}" data-category="${_roleEscAttr(categoryName)}">
                                <span class="permission-bubble" data-category="${_roleEscAttr(categoryName)}" title="${_roleEscAttr(titleText)}">
                                    ${_roleEscHtml(permission.name)}
                                </span>
                            </label>
                        `;
                    }).join('')}
                </div>
            </div>
        `).join('');
        
        // Add event listeners to permission checkboxes
        this.setupPermissionCheckboxListeners();
        
        // Update button states
        this.updatePermissionControlButtons();
    }
    
    setupPermissionCheckboxListeners() {
        const permissionCheckboxes = document.querySelectorAll('#permissionsContainer input[type="checkbox"]');
        permissionCheckboxes.forEach(checkbox => {
            checkbox.addEventListener('change', () => {
                this.updatePermissionControlButtons();
            });
        });
    }
    
    groupPermissionsByCategory(permissions) {
        const categories = {
            'User Management': [],
            'Post Management': [],
            'Comment Management': [],
            'Analytics': [],
            'System': []
        };
        
        permissions.forEach(permission => {
            if (permission.name.startsWith('users.')) {
                categories['User Management'].push(permission);
            } else if (permission.name.startsWith('posts.')) {
                categories['Post Management'].push(permission);
            } else if (permission.name.startsWith('comments.') || 
                      permission.name.startsWith('wall.comment') ||
                      permission.name.startsWith('post.comment') ||
                      permission.name.startsWith('post.reply') ||
                      permission.name.startsWith('post.react')) {
                categories['Comment Management'].push(permission);
            } else if (permission.name.startsWith('analytics.')) {
                categories['Analytics'].push(permission);
            } else if (permission.name.startsWith('system.') || permission.name.startsWith('admin.')) {
                categories['System'].push(permission);
            } else {
                categories['System'].push(permission);
            }
        });
        
        // Remove empty categories
        Object.keys(categories).forEach(key => {
            if (categories[key].length === 0) {
                delete categories[key];
            }
        });
        
        return categories;
    }
    
    markRolePermissions(rolePermissions) {
        const checkboxes = document.querySelectorAll('input[name="permissions"]');
        const rolePermissionIds = rolePermissions.map(p => p.id);
        
        checkboxes.forEach(checkbox => {
            if (rolePermissionIds.includes(parseInt(checkbox.value))) {
                checkbox.checked = true;
            }
        });
    }
    
    populateRoleForm(role) {
        const nameInput = document.getElementById('roleName');
        const descriptionTextarea = document.getElementById('roleDescription');
        const colorInput = document.getElementById('roleColor');
        const inheritsInput = document.getElementById('roleInheritsInput');
        
        if (nameInput) nameInput.value = role.name || '';
        if (descriptionTextarea) descriptionTextarea.value = role.description || '';
        if (colorInput) colorInput.value = role.color || '#2563eb';
        
        // Handle inheritance dropdown
        const selectedRoles = document.getElementById('selectedRoles');
        if (inheritsInput && selectedRoles) {
            // Clear existing selections
            selectedRoles.innerHTML = '';
            
            // Show placeholder
            const placeholder = selectedRoles.previousElementSibling;
            if (placeholder && placeholder.classList.contains('placeholder')) {
                placeholder.style.display = 'inline';
            }
            
            // If role has parent roles, load them
            if (role.parent_role_names) {
                const parentNames = role.parent_role_names.split(',').filter(name => name.trim());
                console.log('Roles: Role has parent roles:', parentNames);
                
                // We need to match these names with role IDs and check the checkboxes
                // This will be handled after loadInheritanceOptions completes
                this.pendingParentRoles = parentNames;
            }
        }
        
        // Disable form fields for system roles
        if (role.is_system_role) {
            if (nameInput) {
                nameInput.disabled = true;
                nameInput.title = 'Cannot edit system role name';
            }
            if (descriptionTextarea) {
                descriptionTextarea.disabled = true;
                descriptionTextarea.title = 'Cannot edit system role description';
            }
            if (colorInput) {
                colorInput.disabled = true;
                colorInput.title = 'Cannot edit system role color';
            }
            if (inheritsInput) {
                inheritsInput.disabled = true;
                inheritsInput.title = 'Cannot edit system role inheritance';
            }
            const inheritsButton = document.getElementById('roleInheritsButton');
            if (inheritsButton) {
                inheritsButton.disabled = true;
                inheritsButton.title = 'Cannot edit system role inheritance';
            }
        } else {
            // Enable form fields for custom roles
            if (nameInput) {
                nameInput.disabled = false;
                nameInput.title = '';
            }
            if (descriptionTextarea) {
                descriptionTextarea.disabled = false;
                descriptionTextarea.title = '';
            }
            if (colorInput) {
                colorInput.disabled = false;
                colorInput.title = '';
            }
            if (inheritsInput) {
                inheritsInput.disabled = false;
                inheritsInput.title = '';
            }
            const inheritsButton = document.getElementById('roleInheritsButton');
            if (inheritsButton) {
                inheritsButton.disabled = false;
                inheritsButton.title = '';
            }
        }
        
        // Update permission control button states
        this.updatePermissionControlButtons();
    }
    
    async handleRoleSubmit(event) {
        event.preventDefault();
        
        const form = event.target;
        // Get selected inheritance roles from the selected roles container
        const selectedRoleTags = document.querySelectorAll('#selectedRoles .selected-role-tag');
        const selectedInheritanceRoles = Array.from(selectedRoleTags).map(tag => 
            parseInt(tag.getAttribute('data-role-id'))
        );
        
        const formData = {
            name: form.name.value,
            description: form.description.value,
            color: form.color.value,
            inheritsFrom: selectedInheritanceRoles
        };
        
        // Get selected permissions
        const selectedPermissions = Array.from(document.querySelectorAll('input[name="permissions"]:checked'))
            .map(checkbox => parseInt(checkbox.value));
        
        try {
            // Check if we're editing an existing role
            const isEditing = this.currentRoleId !== null;
            let roleId = this.currentRoleId;
            
            if (isEditing) {
                // Check if this is a system role by looking at the role data
                const roleRow = document.querySelector(`tr[data-role-id="${roleId}"]`);
                const isSystemRole = roleRow && roleRow.querySelector('.role-type.system');
                
                if (isSystemRole) {
                    // For system roles, only update permissions, not role metadata
                    console.log('Editing system role - only updating permissions');
                } else {
                    // Update role metadata for non-system roles
                    const response = await window.adminPanel.fetchWithRetry(`/api/admin/roles/${roleId}`, {
                        method: 'PUT',
                        body: JSON.stringify(formData)
                    });
                    
                    if (!response.ok) {
                        const errorData = await response.json();
                        throw new Error(errorData.message || 'Failed to update role');
                    }
                }
            } else {
                // Create new role
                const response = await window.adminPanel.fetchWithRetry('/api/admin/roles', {
                    method: 'POST',
                    body: JSON.stringify(formData)
                });
                
                if (!response.ok) {
                    const errorData = await response.json();
                    throw new Error(errorData.message || 'Failed to create role');
                }
                
                const data = await response.json();
                roleId = data.roleId;
            }
            
            // Update role permissions (this works for both system and custom roles)
            const permissionsResponse = await window.adminPanel.fetchWithRetry(`/api/admin/roles/${roleId}/permissions`, {
                method: 'PUT',
                body: JSON.stringify({ permissions: selectedPermissions })
            });
            
            if (!permissionsResponse.ok) {
                const errorData = await permissionsResponse.json();
                throw new Error(errorData.message || 'Failed to update permissions');
            }
            
            this.closeRoleModal();
            this.loadRoles(); // Reload roles list
            
        } catch (error) {
            console.error('Error saving role:', error);
            this.showError('Failed to save role: ' + error.message);
        }
    }
    
    async editRole(roleId) {
        this.openRoleModal(roleId);
    }
    
    async deleteRole(roleId) {
        const confirmed = await window.toast.confirm('Are you sure you want to delete this role?', { title: 'Delete role', confirmText: 'Yes', cancelText: 'No' });
        if (!confirmed) return;
        
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/roles/${roleId}`, {
                method: 'DELETE'
            });
            
            if (!response.ok) {
                throw new Error('Failed to delete role');
            }
            
            this.loadRoles(); // Reload roles list
            
        } catch (error) {
            console.error('Error deleting role:', error);
            this.showError('Failed to delete role');
        }
    }
    
    showError(message) {
        const errorDiv = document.createElement('div');
        errorDiv.className = 'error-notification';
        errorDiv.textContent = message;
        errorDiv.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: #dc3545;
            color: white;
            padding: 15px;
            border-radius: 5px;
            z-index: 1000;
        `;
        
        document.body.appendChild(errorDiv);
        
        setTimeout(() => {
            if (errorDiv.parentNode) {
                errorDiv.parentNode.removeChild(errorDiv);
            }
        }, 5000);
    }
}

// Initialize roles when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    console.log('Roles: DOM loaded, checking for roles page...');
    console.log('Roles: Current pathname:', window.location.pathname);
    
    // Wait for admin panel to be initialized
    const initRoles = () => {
        console.log('Roles: Checking if adminPanel is ready...');
        console.log('Roles: window.adminPanel exists:', !!window.adminPanel);
        console.log('Roles: window.adminPanel.isReady exists:', !!(window.adminPanel && window.adminPanel.isReady));
        
        if (window.adminPanel && window.adminPanel.isReady) {
            console.log('Roles: Initializing AdminRoles...');
            window.adminRoles = new AdminRoles();
        } else {
            console.log('Roles: Waiting for adminPanel to be ready...');
            setTimeout(initRoles, 100);
        }
    };
    
    // Only initialize if we're on the roles page
    if (window.location.pathname.includes('roles')) {
        console.log('Roles: Roles page detected, initializing...');
        setTimeout(initRoles, 500);
    } else {
        console.log('Roles: Not on roles page, skipping initialization');
    }
});
