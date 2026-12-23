// User Profile JavaScript

// --- XSS-safe rendering helpers -------------------------------------------
function _upEscHtml(v) {
    if (v === null || v === undefined) return '';
    return String(v)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
function _upEscAttr(v) {
    return _upEscHtml(v);
}
// Only allow safe internal (/...) or http(s) absolute URLs in an <img src>.
function _upSafeImg(url, fallback = '') {
    if (typeof url !== 'string') return fallback;
    const s = url.trim();
    if (!s) return fallback;
    if (s.startsWith('/') && !s.startsWith('//')) return s;
    if (/^https?:\/\//i.test(s)) return s;
    return fallback;
}
// Allow only http(s) or mailto links as generic user-provided URLs.
function _upSafeExternalUrl(url) {
    if (typeof url !== 'string') return '';
    const s = url.trim();
    if (!s) return '';
    if (/^(https?:\/\/|mailto:)/i.test(s)) return s;
    return '';
}
// Restrict social handles to a safe character class before interpolating into URLs.
function _upSafeHandle(handle) {
    if (typeof handle !== 'string') return '';
    const s = handle.trim();
    if (!s) return '';
    // Strip everything but letters, digits, _ . - (common in handle formats).
    return s.replace(/[^A-Za-z0-9_.\-]/g, '').slice(0, 100);
}
// --------------------------------------------------------------------------

// Image error handling with retry limit
function handleImageError(img, fallbackSrc, maxRetries = 1) {
    if (!img.dataset.retryCount) {
        img.dataset.retryCount = '0';
    }
    
    const retryCount = parseInt(img.dataset.retryCount);
    
    if (retryCount < maxRetries) {
        img.dataset.retryCount = (retryCount + 1).toString();
        img.src = fallbackSrc;
    } else {
        // Max retries reached, show placeholder or hide image
        img.classList.add('d-none');
        console.warn(`Image failed to load after ${maxRetries + 1} attempts: ${img.src}`);
    }
}

class UserProfile {
    constructor() {
        this.currentUser = null;
        this.profileUser = null;
        this.authToken = null; // Token handled by httpOnly cookies now
        this.currentWallPage = 1;
        this.wallMessagesPerPage = 10;
        
        this.init();
    }
    
    init() {
        this.loadProfileData();
        this.setupEventListeners();
    }
    
    async loadProfileData() {
        // Get username from URL path
        const pathParts = window.location.pathname.split('/');
        const username = pathParts[pathParts.length - 1] || 'admin'; // Default to admin for testing
        
        try {
            const response = await fetch(`/api/users/${username}/profile`);
            const data = await response.json();
            
            if (response.ok) {
                this.profileUser = data.user;
                this.renderProfile();
                this.loadWallMessages(1);
                this.loadRecentPosts();
            } else if (response.status === 403 && (data.reason === 'banned' || data.reason === 'deactivated')) {
                this.renderDeactivatedProfile(data.reason, username);
            } else {
                this.showError('User not found');
            }
        } catch (error) {
            console.error('Profile load error:', error);
            this.showError('Failed to load profile');
        }
    }
    
    renderProfile() {
        const user = this.profileUser;
        
        // Update profile info
        document.getElementById('displayName').textContent = user.display_name || `${user.first_name} ${user.last_name}`;
        document.getElementById('username').textContent = `@${user.username}`;
        document.getElementById('bio').textContent = user.bio || 'No bio yet';
        document.getElementById('postsCount').textContent = user.posts_count || 0;
        document.getElementById('wallMessagesCount').textContent = user.wall_messages_count || 0;
        document.getElementById('memberSince').textContent = new Date(user.created_at).getFullYear();
        
        // Update avatar
        const avatar = document.getElementById('profileAvatar');
        if (user.profile_picture) {
            const safePic = _upSafeImg(user.profile_picture, '/assets/default-avatar.svg');
            avatar.innerHTML = `<img src="${_upEscAttr(safePic)}" alt="${_upEscAttr(user.display_name || '')}" data-fallback-src="/assets/default-avatar.svg">`;
        } else {
            avatar.innerHTML = `<i class="fas fa-user"></i>`;
        }
        
        // Update banner — banner_image is treated as a bare filename under /uploads;
        // strip everything but a safe character set to prevent CSS injection / url() escape.
        const banner = document.getElementById('profileBanner');
        if (user.banner_image) {
            const rawBanner = String(user.banner_image);
            const safeBanner = rawBanner.replace(/[^A-Za-z0-9._\-\/]/g, '');
            if (safeBanner) {
                banner.style.background = `url("/uploads/${encodeURI(safeBanner)}") center center / cover no-repeat`;
            } else {
                banner.style.background = 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)';
            }
        } else {
            // Reset to default gradient if no banner image
            banner.style.background = 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)';
        }
        
        // Update social links
        this.renderSocialLinks(user.social_links || {});
        
        // Update page title
        document.title = `${user.display_name || user.username} - 3Z0 Blog`;
    }
    
    renderDeactivatedProfile(reason, username) {
        document.getElementById('displayName').textContent = 'Account Unavailable';
        document.getElementById('username').textContent = `@${username}`;
        document.getElementById('bio').textContent = reason === 'banned' ? 'This account has been terminated/banned.' : 'This account has been temporarily disabled.';
        document.getElementById('postsCount').textContent = '0';
        document.getElementById('wallMessagesCount').textContent = '0';
        document.getElementById('memberSince').textContent = 'N/A';
        
        const avatar = document.getElementById('profileAvatar');
        avatar.innerHTML = `<i class="fas fa-user-slash avatar-slash-icon"></i>`;
        avatar.style.background = '#9ca3af';
        avatar.classList.add('d-flex');
        avatar.style.alignItems = 'center';
        avatar.style.justifyContent = 'center';
        
        const banner = document.getElementById('profileBanner');
        banner.style.background = '#e5e7eb';
        
        document.getElementById('socialLinks').innerHTML = '<div class="no-links">Social links unavailable</div>';
        
        const recentPosts = document.getElementById('recentPosts');
        if (recentPosts) {
            recentPosts.innerHTML = '<div class="no-posts">Posts unavailable</div>';
        }
        
        const wallMessages = document.getElementById('wallMessages');
        if (wallMessages) {
            wallMessages.innerHTML = '<div class="no-messages">Wall is unavailable</div>';
        }

        const messageText = document.getElementById('messageText');
        const postMessageBtn = document.getElementById('postMessageBtn');
        if (messageText) messageText.disabled = true;
        if (postMessageBtn) postMessageBtn.disabled = true;

        document.title = `Account Unavailable - 3Z0 Blog`;
    }
    
    renderSocialLinks(socialLinks) {
        const container = document.getElementById('socialLinks');
        
        if (Object.keys(socialLinks).length === 0) {
            container.innerHTML = '<div class="no-links">No social links added</div>';
            return;
        }
        
        const links = [];
        const rel = 'noopener noreferrer nofollow ugc';

        const websiteUrl = _upSafeExternalUrl(socialLinks.website);
        if (websiteUrl) {
            links.push(`
                <a href="${_upEscAttr(websiteUrl)}" class="social-link" target="_blank" rel="${rel}">
                    <i class="fas fa-globe"></i>
                    <span>Website</span>
                </a>
            `);
        }

        const ghHandle = _upSafeHandle(socialLinks.github);
        if (ghHandle) {
            links.push(`
                <a href="https://github.com/${encodeURIComponent(ghHandle)}" class="social-link" target="_blank" rel="${rel}">
                    <i class="fab fa-github"></i>
                    <span>GitHub</span>
                </a>
            `);
        }

        const twHandle = _upSafeHandle(socialLinks.twitter);
        if (twHandle) {
            links.push(`
                <a href="https://twitter.com/${encodeURIComponent(twHandle)}" class="social-link" target="_blank" rel="${rel}">
                    <i class="fab fa-twitter"></i>
                    <span>Twitter</span>
                </a>
            `);
        }

        const liHandle = _upSafeHandle(socialLinks.linkedin);
        if (liHandle) {
            links.push(`
                <a href="https://linkedin.com/in/${encodeURIComponent(liHandle)}" class="social-link" target="_blank" rel="${rel}">
                    <i class="fab fa-linkedin"></i>
                    <span>LinkedIn</span>
                </a>
            `);
        }

        const igHandle = _upSafeHandle(socialLinks.instagram);
        if (igHandle) {
            links.push(`
                <a href="https://instagram.com/${encodeURIComponent(igHandle)}" class="social-link" target="_blank" rel="${rel}">
                    <i class="fab fa-instagram"></i>
                    <span>Instagram</span>
                </a>
            `);
        }

        const ytHandle = _upSafeHandle(socialLinks.youtube);
        if (ytHandle) {
            links.push(`
                <a href="https://youtube.com/${encodeURIComponent(ytHandle)}" class="social-link" target="_blank" rel="${rel}">
                    <i class="fab fa-youtube"></i>
                    <span>YouTube</span>
                </a>
            `);
        }

        container.innerHTML = links.join('');
    }
    
    async loadRecentPosts() {
        if (!this.profileUser) return;
        
        try {
            const response = await fetch(`/api/users/${this.profileUser.username}/posts?limit=5`);
            const data = await response.json();
            
            if (response.ok) {
                this.renderRecentPosts(data.posts || []);
            }
        } catch (error) {
            console.error('Recent posts load error:', error);
        }
    }
    
    renderRecentPosts(posts) {
        const container = document.getElementById('recentPosts');
        
        if (posts.length === 0) {
            container.innerHTML = '<div class="no-posts">No posts yet</div>';
            return;
        }
        
        container.innerHTML = posts.map(post => {
            const rawSlug = typeof post.slug === 'string' ? post.slug : '';
            const safeSlug = rawSlug.replace(/[^A-Za-z0-9\-_]/g, '').slice(0, 200);
            const href = safeSlug ? `/blogs/${encodeURIComponent(safeSlug)}` : '#';
            const rawExcerpt = post.excerpt || (typeof post.content === 'string' ? post.content.substring(0, 100) : '');
            let safeDate = '';
            try { safeDate = new Date(post.created_at).toLocaleDateString(); } catch (_) { safeDate = ''; }
            return `
            <div class="recent-post">
                <h4><a href="${_upEscAttr(href)}" class="link-inherit-none">${_upEscHtml(post.title)}</a></h4>
                <p>${_upEscHtml(rawExcerpt)}...</p>
                <span class="post-date">${_upEscHtml(safeDate)} · <i class="fas fa-eye"></i> ${Number(post.view_count) || 0} views</span>
            </div>
        `;
        }).join('');
    }
    
    async loadWallMessages(page = 1) {
        if (!this.profileUser) return;
        
        try {
            const response = await fetch(`/api/users/${this.profileUser.username}/wall?page=${page}&limit=${this.wallMessagesPerPage}`, {
                headers: { 'X-Requested-With': 'XMLHttpRequest' },
                credentials: 'same-origin'
            });
            const data = await response.json();
            
            if (response.ok) {
                this.currentWallPage = page;
                this.renderWallMessages(data.messages || [], data.pagination);
            }
        } catch (error) {
            console.error('Wall messages load error:', error);
        }
    }
    
    renderWallMessages(messages, pagination = null) {
        const container = document.getElementById('wallMessages');
        
        if (!messages || messages.length === 0) {
            container.innerHTML = '<div class="no-messages">No messages yet. Be the first to leave one!</div>';
            return;
        }
        
        console.log('Rendering wall messages:', messages);
        
        let html = messages.map(message => {
            console.log('Message data:', { 
                id: message.id, 
                author_name: message.author_name, 
                author_username: message.author_username,
                author_avatar: message.author_avatar 
            });
            
            const msgId = Number.isFinite(Number(message.id)) ? Number(message.id) : 0;
            const authorName = message.author_name || '';
            const authorUsername = message.author_username || 'unknown';
            const initial = (authorName || authorUsername || 'U').charAt(0).toUpperCase();
            const safeAvatar = _upSafeImg(message.author_avatar, '');
            let safeDate = '';
            try { safeDate = new Date(message.created_at).toLocaleString(); } catch (_) { safeDate = ''; }

            const avatarBlock = safeAvatar
                ? `<img src="${_upEscAttr(safeAvatar)}" alt="${_upEscAttr(authorName || authorUsername)}"
                      class="comment-avatar"
                      data-username="${_upEscAttr(authorUsername)}"
                      data-fallback-src="/assets/default-avatar.svg">`
                : `<div class="comment-avatar comment-avatar-fallback" data-username="${_upEscAttr(authorUsername)}">${_upEscHtml(initial)}</div>`;

            let repliesBlock = '';
            if (message.replies && message.replies.length > 0) {
                repliesBlock = `
                        <div class="message-replies">
                            ${message.replies.map(reply => {
                                const rAuthorName = reply.author_name || '';
                                const rAuthorUsername = reply.author_username || 'unknown';
                                const rInitial = (rAuthorName || rAuthorUsername || 'U').charAt(0).toUpperCase();
                                const rSafeAvatar = _upSafeImg(reply.author_avatar, '');
                                let rSafeDate = '';
                                try { rSafeDate = new Date(reply.created_at).toLocaleString(); } catch (_) { rSafeDate = ''; }
                                const rAvatarBlock = rSafeAvatar
                                    ? `<img src="${_upEscAttr(rSafeAvatar)}" alt="${_upEscAttr(rAuthorName)}"
                                          class="comment-avatar"
                                          data-username="${_upEscAttr(rAuthorUsername)}"
                                          data-fallback-src="/assets/default-avatar.svg">`
                                    : `<div class="comment-avatar comment-avatar-fallback" data-username="${_upEscAttr(rAuthorUsername)}">${_upEscHtml(rInitial)}</div>`;
                                return `
                                <div class="wall-reply wall-reply-card">
                                    <div class="comment-author comment-author-row">
                                        ${rAvatarBlock}
                                        <div class="comment-author-info comment-author-info-col">
                                            <div class="comment-author-name-row">
                                                <span class="author-name author-name-click" data-username="${_upEscAttr(rAuthorUsername)}">${_upEscHtml(rAuthorName)}</span>
                                                <span class="author-username author-username-muted">@${_upEscHtml(rAuthorUsername)}</span>
                                            </div>
                                            <span class="comment-date">${_upEscHtml(rSafeDate)}</span>
                                        </div>
                                    </div>
                                    <div class="reply-content m-t-sm">
                                        <p class="reply-text">${this.escapeHtml(reply.content)}</p>
                                    </div>
                                </div>`;
                            }).join('')}
                        </div>`;
            }

            return `
            <div class="wall-message" id="wall-message-${msgId}" data-message-id="${msgId}">
                <div class="comment-header">
                    <div class="comment-author comment-author-row">
                        ${avatarBlock}
                        <div class="comment-author-info comment-author-info-col">
                            <div class="comment-author-name-row">
                                <span class="author-name author-name-click" data-username="${_upEscAttr(authorUsername)}">${_upEscHtml(authorName)}</span>
                                <span class="author-username author-username-muted">@${_upEscHtml(authorUsername)}</span>
                            </div>
                            <span class="comment-date">${_upEscHtml(safeDate)}</span>
                        </div>
                    </div>
                </div>
                <div class="message-content">
                    <p class="message-text">${this.escapeHtml(message.content)}</p>
                    <div class="message-actions">
                        <button class="btn btn-sm btn-outline reply-btn" data-action="call" data-target="userProfile" data-method="showReplyForm" data-arg-0="${msgId}">
                            <i class="fas fa-reply"></i> Reply
                        </button>
                    </div>
                    
                    <!-- Reply form (hidden by default) -->
                    <div class="reply-form d-none" id="reply-form-${msgId}">
                        <textarea 
                            class="reply-textarea" 
                            placeholder="Write a reply..." 
                            maxlength="500"
                            rows="2"
                        ></textarea>
                        <div class="reply-actions">
                            <span class="char-count">0/500</span>
                            <button class="btn btn-sm btn-primary" data-action="call" data-target="userProfile" data-method="postReply" data-arg-0="${msgId}">
                                Post Reply
                            </button>
                            <button class="btn btn-sm btn-outline" data-action="call" data-target="userProfile" data-method="hideReplyForm" data-arg-0="${msgId}">
                                Cancel
                            </button>
                        </div>
                    </div>
                    
                    <!-- Replies -->
                    ${repliesBlock}
                </div>
            </div>
        `;
        }).join('');
        
        // Add pagination controls if pagination data is available
        if (pagination && pagination.totalPages > 1) {
            html += this.renderPaginationControls(pagination);
        }
        
        if (typeof window.assignHtmlPartial === 'function') {
            window.assignHtmlPartial(container, html);
        } else {
            container.innerHTML = html;
        }

        // If the page was opened via a wall-message deep link (e.g. from a
        // notification), scroll to and briefly highlight the target message.
        this.scrollToHashedWallMessage();
    }

    scrollToHashedWallMessage() {
        const hash = window.location.hash || '';
        if (!/^#wall-message-\d+$/.test(hash)) return;
        const target = document.getElementById(hash.slice(1));
        if (!target) return;
        // Defer to allow layout to settle after innerHTML assignment.
        setTimeout(() => {
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            target.classList.add('wall-message-highlight');
            setTimeout(() => target.classList.remove('wall-message-highlight'), 2600);
        }, 150);
    }

    renderPaginationControls(pagination) {
        const { currentPage, totalPages, hasNextPage, hasPrevPage } = pagination;
        
        console.log('Rendering pagination controls:', { currentPage, totalPages, hasNextPage, hasPrevPage });
        
        return `
            <div class="wall-pagination">
                <div class="pagination-info">
                    Page ${currentPage} of ${totalPages}
                </div>
                <div class="pagination-controls">
                    ${hasPrevPage ? `
                        <button class="btn btn-outline btn-sm" data-action="call" data-target="userProfile" data-method="loadWallMessages" data-arg-0="${currentPage - 1}">
                            <i class="fas fa-chevron-left"></i> Previous
                        </button>
                    ` : ''}
                    ${hasNextPage ? `
                        <button class="btn btn-outline btn-sm" data-action="call" data-target="userProfile" data-method="loadWallMessages" data-arg-0="${currentPage + 1}">
                            Next <i class="fas fa-chevron-right"></i>
                        </button>
                    ` : ''}
                </div>
            </div>
        `;
    }
    
    setupEventListeners() {
        // Character count for message textarea
        const messageText = document.getElementById('messageText');
        const charCount = document.getElementById('charCount');
        const postBtn = document.getElementById('postMessageBtn');
        
        if (messageText) {
            messageText.addEventListener('input', () => {
                const length = messageText.value.length;
                charCount.textContent = `${length}/500`;
                
                if (length > 500) {
                    charCount.style.color = 'var(--profile-danger)';
                    postBtn.disabled = true;
                } else {
                    charCount.style.color = 'var(--text-secondary)';
                    postBtn.disabled = false;
                }
            });
        }
        
        // Post message button
        if (postBtn) {
            postBtn.addEventListener('click', () => {
                this.postMessage();
            });
        }
        
        // Enter key to post message
        if (messageText) {
            messageText.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && e.ctrlKey) {
                    this.postMessage();
                }
            });
        }
        
        // Setup event delegation for wall message profile clicks
        const wallMessagesContainer = document.getElementById('wallMessages');
        if (wallMessagesContainer) {
            wallMessagesContainer.addEventListener('click', (e) => {
                let username = null;
                
                // Check if clicked on an avatar with data-username
                if (e.target.classList.contains('comment-avatar') || e.target.closest('.comment-avatar')) {
                    const avatar = e.target.classList.contains('comment-avatar') ? e.target : e.target.closest('.comment-avatar');
                    username = avatar.getAttribute('data-username');
                }
                
                // Check if clicked on an author name
                if (!username && (e.target.classList.contains('author-name') || e.target.closest('.author-name'))) {
                    const authorName = e.target.classList.contains('author-name') ? e.target : e.target.closest('.author-name');
                    username = authorName.getAttribute('data-username');
                }
                
                // Check if clicked inside comment-author-info
                if (!username) {
                    const authorInfo = e.target.closest('.comment-author-info');
                    if (authorInfo) {
                        const authorName = authorInfo.querySelector('.author-name');
                        if (authorName) {
                            username = authorName.getAttribute('data-username');
                        }
                    }
                }
                
                // Navigate to profile if we found a username
                if (username) {
                    e.preventDefault();
                    e.stopPropagation();
                    window.location.href = `/user/${username}`;
                }
            });
        }
    }
    
    async postMessage() {
        // Use authManager for check if available
        if (window.authManager && !window.authManager.isAuthenticated()) {
            this.showError('Please log in to post a message');
            return;
        }
        
        if (!this.profileUser) {
            this.showError('Profile not loaded');
            return;
        }
        
        const messageText = document.getElementById('messageText');
        const message = messageText.value.trim();
        
        if (!message) {
            this.showError('Please enter a message');
            return;
        }
        
        if (message.length > 500) {
            this.showError('Message is too long (max 500 characters)');
            return;
        }
        
        try {
            const response = await fetch(`/api/users/${this.profileUser.username}/wall`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Requested-With': 'XMLHttpRequest'
                },
                credentials: 'same-origin',
                body: JSON.stringify({ message })
            });
            
            const data = await response.json();
            
            if (response.ok) {
                messageText.value = '';
                document.getElementById('charCount').textContent = '0/500';
                this.loadWallMessages(1);
                if (data.isHidden) {
                    this.showMessage(data.message || 'Message posted but hidden for moderation', 'warning');
                } else {
                    this.showSuccess(data.message || 'Message posted successfully!');
                }
            } else {
                this.showError(data.message || 'Failed to post message');
            }
        } catch (error) {
            console.error('Post message error:', error);
            this.showError('Failed to post message');
        }
    }
    
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }
    
    showError(message) {
        this.showMessage(message, 'error');
    }
    
    showSuccess(message) {
        this.showMessage(message, 'success');
    }
    
    showReplyForm(messageId) {
        const replyForm = document.getElementById(`reply-form-${messageId}`);
        if (replyForm) {
            replyForm.classList.remove('d-none');
            replyForm.classList.add('d-block');
            const textarea = replyForm.querySelector('.reply-textarea');
            textarea.focus();
            
            // Add character count listener
            textarea.addEventListener('input', (e) => {
                const length = e.target.value.length;
                const charCount = replyForm.querySelector('.char-count');
                charCount.textContent = `${length}/500`;
                
                if (length > 500) {
                    charCount.style.color = 'var(--profile-danger)';
                } else {
                    charCount.style.color = 'var(--text-secondary)';
                }
            });
        }
    }
    
    hideReplyForm(messageId) {
        const replyForm = document.getElementById(`reply-form-${messageId}`);
        if (replyForm) {
            replyForm.classList.remove('d-block');
            replyForm.classList.add('d-none');
            const textarea = replyForm.querySelector('.reply-textarea');
            textarea.value = '';
            const charCount = replyForm.querySelector('.char-count');
            charCount.textContent = '0/500';
            charCount.style.color = 'var(--text-secondary)';
        }
    }
    
    async postReply(messageId) {
        // Use authManager for check if available
        if (window.authManager && !window.authManager.isAuthenticated()) {
            this.showError('Please log in to reply');
            return;
        }
        
        if (!this.profileUser) {
            this.showError('Profile not loaded');
            return;
        }
        
        const replyForm = document.getElementById(`reply-form-${messageId}`);
        const textarea = replyForm.querySelector('.reply-textarea');
        const content = textarea.value.trim();
        
        if (!content) {
            this.showError('Please enter a reply');
            return;
        }
        
        if (content.length > 500) {
            this.showError('Reply is too long (max 500 characters)');
            return;
        }
        
        try {
            const response = await fetch(`/api/users/${this.profileUser.username}/wall/${messageId}/reply`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Requested-With': 'XMLHttpRequest'
                },
                credentials: 'same-origin',
                body: JSON.stringify({ content })
            });
            
            const data = await response.json();
            
            if (response.ok) {
                textarea.value = '';
                this.hideReplyForm(messageId);
                this.loadWallMessages(this.currentWallPage);
                if (data.isHidden) {
                    this.showMessage(data.message || 'Reply posted but hidden for moderation', 'warning');
                } else {
                    this.showSuccess(data.message || 'Reply posted successfully!');
                }
            } else {
                this.showError(data.message || 'Failed to post reply');
            }
        } catch (error) {
            console.error('Post reply error:', error);
            this.showError('Failed to post reply');
        }
    }
    
    showMessage(message, type = 'info') {
        // Create message element
        const messageEl = document.createElement('div');
        messageEl.className = `profile-message profile-message-${type}`;
        messageEl.textContent = message;
        
        // Add styles
        messageEl.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            padding: 1rem 1.5rem;
            border-radius: 0.5rem;
            color: white;
            font-weight: 500;
            z-index: 1000;
            max-width: 300px;
            word-wrap: break-word;
            animation: slideIn 0.3s ease;
        `;
        
        // Set background color based on type
        switch (type) {
            case 'error':
                messageEl.style.backgroundColor = 'var(--profile-danger)';
                break;
            case 'success':
                messageEl.style.backgroundColor = 'var(--profile-success)';
                break;
            case 'warning':
                messageEl.style.backgroundColor = 'var(--profile-warning, #d97706)';
                break;
            default:
                messageEl.style.backgroundColor = 'var(--profile-primary)';
        }
        
        // Add to page
        document.body.appendChild(messageEl);
        
        // Remove after 3 seconds
        setTimeout(() => {
            messageEl.style.animation = 'slideOut 0.3s ease';
            setTimeout(() => {
                if (messageEl.parentNode) {
                    messageEl.parentNode.removeChild(messageEl);
                }
            }, 300);
        }, 3000);
    }
}

// Initialize user profile
const userProfile = new UserProfile(); 