/**
 * Shared Retro OS Desktop Shell
 * Handles config binding, draggable/collapsible windows, live clock,
 * custom art-slot fallbacks, and the LinkedIn feed widget.
 */

(function () {
    const state = {
        topZ: 20,
        config: null
    };

    /** Escape HTML special characters for safe DOM rendering. */
    function escapeHtml(str) {
        if (str === null || str === undefined) return "";
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    /** Format ISO date string cleanly (e.g., "Apr 15, 2025"). */
    function formatDate(iso) {
        if (!iso) return "";
        const parsed = new Date(iso + (iso.length === 10 ? "T12:00:00" : ""));
        if (Number.isNaN(parsed.getTime())) return iso;
        return parsed.toLocaleDateString("en-US", {
            year: "numeric",
            month: "short",
            day: "numeric"
        });
    }

    /** Fetch JSON with friendly error reporting. */
    async function fetchJson(path) {
        const res = await fetch(path, { cache: "no-cache" });
        if (!res.ok) {
            throw new Error(`Failed to load ${path} (${res.status})`);
        }
        return res.json();
    }

    /** Resolve dotted path inside an object (e.g. "profiles.linkedinUrl"). */
    function getNested(obj, dottedPath) {
        return dottedPath.split(".").reduce((acc, key) => (acc ? acc[key] : undefined), obj);
    }

    /** Bind data/config.json values into elements with data-config-href or data-config-text. */
    async function loadSiteConfig() {
        try {
            const config = await fetchJson("data/config.json");
            state.config = config;

            document.querySelectorAll("[data-config-href]").forEach((el) => {
                const key = el.getAttribute("data-config-href");
                const val = getNested(config, key);
                if (val) {
                    el.setAttribute("href", val);
                }
            });

            document.querySelectorAll("[data-config-text]").forEach((el) => {
                const key = el.getAttribute("data-config-text");
                const val = getNested(config, key);
                if (val) {
                    el.textContent = val;
                }
            });
        } catch (err) {
            console.warn("Could not load data/config.json:", err);
        }
    }

    /** Live taskbar clock in Gainesville / Eastern or local browser time. */
    function startClock() {
        const clockEl = document.getElementById("os-clock");
        if (!clockEl) return;

        function update() {
            const now = new Date();
            const timeStr = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
            clockEl.textContent = `Gainesville, FL • ${timeStr}`;
        }

        update();
        setInterval(update, 30000);
    }

    /** Initialize draggable & minimizable retro windows on desktop viewports. */
    function initWindows() {
        const windows = document.querySelectorAll(".retro-window");
        const isDesktop = () => window.innerWidth >= 960;

        windows.forEach((win) => {
            // Focus bump on click
            win.addEventListener("mousedown", () => {
                state.topZ += 1;
                win.style.zIndex = String(state.topZ);
            });

            // Minimize toggle
            const minBtn = win.querySelector('[data-win-action="minimize"]');
            if (minBtn) {
                minBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    const collapsed = win.classList.toggle("is-minimized");
                    minBtn.textContent = collapsed ? "+" : "−";
                    minBtn.setAttribute("aria-expanded", String(!collapsed));
                });
            }

            // Draggable by titlebar on desktop
            if (win.getAttribute("data-draggable") === "true") {
                const titlebar = win.querySelector(".window-titlebar");
                if (!titlebar) return;

                let startX = 0;
                let startY = 0;
                let offsetX = 0;
                let offsetY = 0;
                let dragging = false;

                const onPointerMove = (e) => {
                    if (!dragging) return;
                    const dx = offsetX + (e.clientX - startX);
                    const dy = offsetY + (e.clientY - startY);
                    win.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
                    win.dataset.dx = String(dx);
                    win.dataset.dy = String(dy);
                };

                const onPointerUp = () => {
                    if (!dragging) return;
                    dragging = false;
                    win.classList.remove("is-dragging");
                    window.removeEventListener("pointermove", onPointerMove);
                    window.removeEventListener("pointerup", onPointerUp);
                };

                titlebar.addEventListener("pointerdown", (e) => {
                    if (!isDesktop()) return;
                    if (e.target.closest(".win-btn")) return;
                    dragging = true;
                    state.topZ += 1;
                    win.style.zIndex = String(state.topZ);
                    win.classList.add("is-dragging");
                    startX = e.clientX;
                    startY = e.clientY;
                    offsetX = Number(win.dataset.dx || 0);
                    offsetY = Number(win.dataset.dy || 0);
                    window.addEventListener("pointermove", onPointerMove);
                    window.addEventListener("pointerup", onPointerUp);
                });
            }
        });

        const resetBtn = document.getElementById("reset-layout-btn");
        if (resetBtn) {
            resetBtn.addEventListener("click", () => {
                windows.forEach((win) => {
                    win.style.transform = "";
                    win.style.zIndex = "";
                    win.dataset.dx = "0";
                    win.dataset.dy = "0";
                    win.classList.remove("is-minimized");
                    const minBtn = win.querySelector('[data-win-action="minimize"]');
                    if (minBtn) {
                        minBtn.textContent = "−";
                        minBtn.setAttribute("aria-expanded", "true");
                    }
                });
                state.topZ = 20;
            });
        }
    }

    /** Gracefully handle user-supplied art slots without showing broken image icons. */
    function initArtSlots() {
        document.querySelectorAll("[data-art-slot]").forEach((slot) => {
            const img = slot.querySelector("img");
            const placeholder = slot.querySelector(".art-slot-placeholder");
            if (!img) return;

            const showImage = () => {
                img.hidden = false;
                slot.classList.add("has-image");
                if (placeholder) placeholder.hidden = true;
            };

            const showPlaceholder = () => {
                img.hidden = true;
                slot.classList.remove("has-image");
                if (placeholder) placeholder.hidden = false;
            };

            if (img.complete) {
                if (img.naturalWidth > 0) showImage();
                else showPlaceholder();
            } else {
                img.addEventListener("load", showImage);
                img.addEventListener("error", showPlaceholder);
            }
        });
    }

    /** Extract an official LinkedIn embed URL from an iframe snippet, embed URL, or post URL. */
    function resolveLinkedInEmbedUrl(post) {
        const rawEmbed = (post.embedUrl || "").trim();
        if (rawEmbed) {
            const iframeSrc = rawEmbed.match(/src=["'](https:\/\/www\.linkedin\.com\/embed\/[^"']+)["']/i);
            if (iframeSrc) return iframeSrc[1];
            if (rawEmbed.startsWith("https://www.linkedin.com/embed/")) return rawEmbed;
        }

        const candidate = rawEmbed || (post.postUrl || "").trim();
        const urnMatch = candidate.match(/urn:li:(?:activity|share|ugcPost):\d+/i);
        if (urnMatch) {
            return `https://www.linkedin.com/embed/feed/update/${urnMatch[0]}`;
        }
        const typedMatch = candidate.match(/-(share|ugcPost|activity)-(\d{15,25})/i);
        if (typedMatch) {
            const rawKind = typedMatch[1].toLowerCase();
            const urnKind = rawKind === "ugcpost" ? "ugcPost" : rawKind;
            return `https://www.linkedin.com/embed/feed/update/urn:li:${urnKind}:${typedMatch[2]}`;
        }
        return "";
    }

    /** Render LinkedIn feed cards or official LinkedIn embeds on the Home page. */
    async function loadLinkedInFeed() {
        const container = document.getElementById("linkedin-feed-container");
        if (!container) return;

        try {
            const data = await fetchJson("data/linkedin.json");
            const posts = Array.isArray(data.posts) ? data.posts : [];

            if (!posts.length) {
                container.innerHTML = `<p class="muted">No LinkedIn posts added yet. Paste your LinkedIn post URLs into <code>data/linkedin.json</code>.</p>`;
                return;
            }

            container.innerHTML = posts
                .map((post) => {
                    const resolvedEmbed = resolveLinkedInEmbedUrl(post);
                    if (resolvedEmbed) {
                        return `
                            <article class="feed-card">
                                <div class="feed-card-meta">
                                    <span>LinkedIn Post</span>
                                    <span>${escapeHtml(formatDate(post.date))}</span>
                                </div>
                                <div class="linkedin-embed-wrap">
                                    <iframe src="${escapeHtml(resolvedEmbed)}" title="${escapeHtml(post.headline || "LinkedIn Post")}" loading="lazy" allowfullscreen></iframe>
                                </div>
                                ${
                                    post.postUrl
                                        ? `<div style="margin-top: 10px;"><a class="btn-retro btn-retro--cream" href="${escapeHtml(post.postUrl)}" target="_blank" rel="noopener noreferrer">Open on LinkedIn ↗</a></div>`
                                        : ""
                                }
                            </article>
                        `;
                    }

                    const tagsHtml = (post.tags || [])
                        .map((t) => `<span class="chip chip--teal">#${escapeHtml(t)}</span>`)
                        .join("");

                    return `
                        <article class="feed-card">
                            <div class="feed-card-meta">
                                <span>LinkedIn Post</span>
                                <span>${escapeHtml(formatDate(post.date))}</span>
                            </div>
                            <h4>${escapeHtml(post.headline)}</h4>
                            <p>${escapeHtml(post.summary)}</p>
                            <div class="chip-list" style="margin-bottom: 10px;">${tagsHtml}</div>
                            ${
                                post.postUrl
                                    ? `<a class="btn-retro btn-retro--cream" href="${escapeHtml(post.postUrl)}" target="_blank" rel="noopener noreferrer">Open on LinkedIn ↗</a>`
                                    : ""
                            }
                        </article>
                    `;
                })
                .join("");
        } catch (err) {
            container.innerHTML = `<p class="muted">Could not load LinkedIn feed (${escapeHtml(err.message)}). Serve the site over HTTP (e.g., GitHub Pages or a local server) to load JSON files.</p>`;
        }
    }

    window.RetroSite = {
        escapeHtml,
        formatDate,
        fetchJson
    };

    document.addEventListener("DOMContentLoaded", () => {
        startClock();
        initWindows();
        initArtSlots();
        loadSiteConfig();
        loadLinkedInFeed();
    });
})();
