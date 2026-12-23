document.addEventListener('DOMContentLoaded', async () => {
    const contactForm = document.getElementById('contactForm');
    if (!contactForm) return;

    const categorySelect = document.getElementById('category');
    const categoryPanel = document.getElementById('categoryPanel');
    const categoryIntro = document.getElementById('categoryIntro');
    const categoryHint = document.getElementById('categoryHint');
    const categoryFields = document.getElementById('categoryFields');
    const submitBtn = contactForm.querySelector('.submit-btn');

    let categories = [];
    let categoriesById = {};
    const headerEl = document.querySelector('.page-header');
    const infoEl = document.querySelector('.contact-info');
    const defaultHeaderHtml = headerEl ? headerEl.innerHTML : '';
    const defaultInfoHtml = infoEl ? infoEl.innerHTML : '';
    const defaultSubmitLabel = submitBtn ? submitBtn.innerHTML : '';

    try {
        const settingsRes = await fetch('/api/settings/public');
        if (settingsRes.ok) {
            const settings = await settingsRes.json();
            if (settings.contact_requests_open === '0' || settings.contact_requests_open === 0) {
                const container = document.querySelector('.contact-container');
                if (container) {
                    container.innerHTML = `
                        <div class="contact-closed-wrap">
                            <div class="contact-closed-emoji">📭</div>
                            <h2 class="contact-closed-title">Contact Form Closed</h2>
                            <p class="contact-closed-copy">
                                Our contact form is currently closed. Please check back later or reach us through our other channels.
                            </p>
                        </div>
                    `;
                }
                return;
            }
        }
    } catch (_) {
        // If settings fetch fails, show the form anyway — the server will gate on submit
    }

    try {
        const catRes = await fetch('/api/contact/categories');
        if (!catRes.ok) throw new Error('Failed to load contact topics');
        const data = await catRes.json();
        categories = data.categories || [];
        categoriesById = Object.fromEntries(categories.map((c) => [c.id, c]));
    } catch (err) {
        console.error('Contact categories load error:', err);
        if (categorySelect) {
            categorySelect.innerHTML = '<option value="">Unable to load topics</option>';
        }
        return;
    }

    populateCategorySelect();
    applyCategoryFromQuery();
    if (submitBtn) submitBtn.disabled = false;

    prefillContactIdentity();

    if (categorySelect) {
        categorySelect.addEventListener('change', () => {
            renderCategoryFields(categorySelect.value);
            polishContributorMode(categorySelect.value);
        });
    }

    contactForm.addEventListener('submit', handleSubmit);

    async function prefillContactIdentity() {
        try {
            if (!window.authManager) return;
            const user = window.authManager.getCurrentUser()
                || (window.authManager.isAuthenticated?.() ? await window.authManager.loadCurrentUser() : null);
            if (!user) return;
            const nameEl = document.getElementById('name');
            const emailEl = document.getElementById('email');
            if (nameEl && !nameEl.value.trim()) {
                nameEl.value = user.display_name || user.username || '';
            }
            if (emailEl && !emailEl.value.trim() && user.email) {
                emailEl.value = user.email;
            }
        } catch (_) { /* ignore */ }
    }

    function populateCategorySelect() {
        if (!categorySelect) return;
        categorySelect.innerHTML = [
            '<option value="">Select a topic…</option>',
            ...categories.map((c) => `<option value="${escapeAttr(c.id)}">${escapeHtml(c.label)}</option>`),
        ].join('');
        categorySelect.disabled = false;
    }

    function applyCategoryFromQuery() {
        if (!categorySelect) return;
        const params = new URLSearchParams(window.location.search);
        const wanted = (params.get('category') || '').trim();
        if (!wanted || !categoriesById[wanted]) return;
        categorySelect.value = wanted;
        renderCategoryFields(wanted);
        polishContributorMode(wanted);
    }

    function polishContributorMode(categoryId) {
        const header = headerEl || document.querySelector('.page-header');
        const info = infoEl || document.querySelector('.contact-info');
        if (categoryId !== 'contributor') {
            document.body.classList.remove('contact-contributor-mode');
            if (header && defaultHeaderHtml) header.innerHTML = defaultHeaderHtml;
            if (info && defaultInfoHtml) info.innerHTML = defaultInfoHtml;
            if (submitBtn && defaultSubmitLabel) submitBtn.innerHTML = defaultSubmitLabel;
            return;
        }
        document.body.classList.add('contact-contributor-mode');
        if (header) {
            header.innerHTML = `
                <p class="contact-kicker">Contributor applications</p>
                <h1>Apply to write with 3Z0</h1>
                <p>Tell us what you’d like to contribute. Staff review every application and reply in your ticket thread.</p>
            `;
        }
        if (info) {
            info.innerHTML = `
                <h2>How it works</h2>
                <p>Share your interest and experience. If you’re approved, we’ll grant access or send a one-time invite code.</p>
                <div class="info-item"><i class="fas fa-pen-nib"></i><p>Writing, code, design, or moderation</p></div>
                <div class="info-item"><i class="fas fa-ticket"></i><p>Track status in Account → Messages</p></div>
                <div class="info-item"><i class="fas fa-key"></i><p>Redeem invite codes under Contributor Access</p></div>
            `;
        }
        if (submitBtn) {
            submitBtn.innerHTML = '<i class="fas fa-paper-plane"></i> Submit application';
        }
    }

    function renderCategoryFields(categoryId) {
        if (!categoryPanel || !categoryFields) return;

        const cat = categoriesById[categoryId];
        if (!cat) {
            categoryPanel.hidden = true;
            categoryFields.innerHTML = '';
            return;
        }

        categoryPanel.hidden = false;
        renderCategoryIntro(cat);

        if (categoryHint) {
            if (cat.hint) {
                categoryHint.textContent = cat.hint;
                categoryHint.hidden = false;
            } else {
                categoryHint.textContent = '';
                categoryHint.hidden = true;
            }
        }

        categoryFields.innerHTML = (cat.fields || []).map((field) => {
            const requiredAttr = field.required ? ' required' : '';
            const maxLengthAttr = field.maxLength ? ` maxlength="${field.maxLength}"` : '';
            const placeholderAttr = field.placeholder ? ` placeholder="${escapeAttr(field.placeholder)}"` : '';
            const name = `field_${field.id}`;

            if (field.type === 'select') {
                const options = (field.options || []).map((opt) =>
                    `<option value="${escapeAttr(opt.value)}">${escapeHtml(opt.label)}</option>`
                ).join('');
                return `
                    <div class="form-group">
                        <label for="${escapeAttr(name)}">${escapeHtml(field.label)}${field.required ? '' : ' (optional)'}</label>
                        <select id="${escapeAttr(name)}" name="${escapeAttr(name)}"${requiredAttr}>
                            <option value="">Select…</option>
                            ${options}
                        </select>
                    </div>
                `;
            }

            if (field.type === 'textarea') {
                return `
                    <div class="form-group">
                        <label for="${escapeAttr(name)}">${escapeHtml(field.label)}${field.required ? '' : ' (optional)'}</label>
                        <textarea id="${escapeAttr(name)}" name="${escapeAttr(name)}"${requiredAttr}${maxLengthAttr}${placeholderAttr}></textarea>
                    </div>
                `;
            }

            return `
                <div class="form-group">
                    <label for="${escapeAttr(name)}">${escapeHtml(field.label)}${field.required ? '' : ' (optional)'}</label>
                    <input type="text" id="${escapeAttr(name)}" name="${escapeAttr(name)}"${requiredAttr}${maxLengthAttr}${placeholderAttr}>
                </div>
            `;
        }).join('');
    }

    function renderCategoryIntro(cat) {
        if (!categoryIntro) return;
        categoryIntro.replaceChildren();

        if (Array.isArray(cat.introParts) && cat.introParts.length) {
            for (const part of cat.introParts) {
                if (part.type === 'link' && part.href) {
                    const link = document.createElement('a');
                    link.href = part.href;
                    link.textContent = part.label || part.href;
                    link.className = 'category-intro-link';
                    categoryIntro.appendChild(link);
                } else if (part.type === 'text' && part.value) {
                    categoryIntro.appendChild(document.createTextNode(part.value));
                }
            }
            return;
        }

        if (cat.introHtml) {
            categoryIntro.innerHTML = cat.introHtml;
            return;
        }

        categoryIntro.textContent = cat.intro || '';
    }

    async function handleSubmit(e) {
        e.preventDefault();

        const formData = new FormData(contactForm);
        const data = Object.fromEntries(formData.entries());
        const errors = [];

        if (!data.category) {
            errors.push('Please select what you would like to contact us about');
        }

        if (!data.name || !data.name.trim()) {
            errors.push('Name is required');
        }

        if (!data.email || !data.email.trim()) {
            errors.push('Email is required');
        } else if (!isValidEmail(data.email)) {
            errors.push('Please enter a valid email address');
        }

        const cat = categoriesById[data.category];
        const answers = {};

        if (cat) {
            for (const field of cat.fields) {
                const key = `field_${field.id}`;
                const val = (data[key] || '').trim();
                if (field.required && !val) {
                    errors.push(`${field.label} is required`);
                } else if (val) {
                    answers[field.id] = val;
                }
            }
        }

        if (errors.length) {
            const msg = errors.length === 1 ? errors[0] : errors.join('\n');
            await window.toast.alert(msg, { title: 'Validation Error' });
            return;
        }

        try {
            submitBtn.disabled = true;
            submitBtn.textContent = 'Sending...';

            const response = await fetch('/api/contact', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Requested-With': 'XMLHttpRequest',
                },
                credentials: 'same-origin',
                body: JSON.stringify({
                    name: data.name.trim(),
                    email: data.email.trim(),
                    category: data.category,
                    answers,
                }),
            });

            const result = await response.json().catch(() => ({}));

            if (!response.ok) {
                const msg = result.message || result.errors?.[0]?.msg || result.errors?.[0] || 'Something went wrong. Please try again.';
                await window.toast.alert(msg, { title: 'Error' });
                if (response.status === 429 && typeof result.retryAfter === 'number') {
                    submitBtn.disabled = true;
                    const mins = Math.ceil(result.retryAfter / 60);
                    submitBtn.textContent = `Try again in ${mins} min`;
                    setTimeout(() => {
                        submitBtn.disabled = false;
                        submitBtn.textContent = 'Send Message';
                    }, Math.min(result.retryAfter * 1000, 15 * 60 * 1000));
                }
                return;
            }

            await window.toast.alert(result.message || 'Thank you for your message! We will get back to you soon.', { title: 'Message sent' });
            contactForm.reset();
            if (categoryPanel) categoryPanel.hidden = true;
            if (categoryFields) categoryFields.innerHTML = '';
        } catch (err) {
            console.error('Contact submit error:', err);
            await window.toast.alert('An error occurred. Please try again later.', { title: 'Error' });
        } finally {
            if (submitBtn.textContent === 'Sending...') {
                submitBtn.disabled = false;
                submitBtn.textContent = 'Send Message';
            }
        }
    }
});

function isValidEmail(email) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
}

function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function escapeAttr(str) {
    return escapeHtml(str).replace(/'/g, '&#39;');
}
