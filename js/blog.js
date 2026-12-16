/**
 * Writing, Native Markdown Blog & Substack Feed Renderer
 * Combines native posts from data/posts.json + posts/*.md with Substack RSS
 * entries synced into data/substack.json.
 */

(function () {
    let combinedPosts = [];
    let currentFilter = "all";

    /** Minimal safe Markdown-to-HTML parser for native blog posts. */
    function renderMarkdown(rawMd) {
        const { escapeHtml } = window.RetroSite;
        // Strip YAML frontmatter if present
        const md = rawMd.replace(/^---\s*\r?\n[\s\S]*?\r?\n---\s*\r?\n?/, "");
        const lines = md.split(/\r?\n/);
        const html = [];
        let inList = false;

        const inlineFormat = (text) => {
            let safe = escapeHtml(text);
            safe = safe.replace(/`([^`]+)`/g, "<code>$1</code>");
            safe = safe.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
            safe = safe.replace(/\*([^*]+)\*/g, "<em>$1</em>");
            safe = safe.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
            return safe;
        };

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) {
                if (inList) {
                    html.push("</ul>");
                    inList = false;
                }
                continue;
            }
            if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
                if (!inList) {
                    html.push("<ul>");
                    inList = true;
                }
                html.push(`<li>${inlineFormat(trimmed.slice(2))}</li>`);
                continue;
            }
            if (inList) {
                html.push("</ul>");
                inList = false;
            }
            if (trimmed.startsWith("### ")) {
                html.push(`<h3>${inlineFormat(trimmed.slice(4))}</h3>`);
            } else if (trimmed.startsWith("## ")) {
                html.push(`<h2>${inlineFormat(trimmed.slice(3))}</h2>`);
            } else if (trimmed.startsWith("# ")) {
                html.push(`<h1>${inlineFormat(trimmed.slice(2))}</h1>`);
            } else if (trimmed.startsWith("> ")) {
                html.push(`<blockquote>${inlineFormat(trimmed.slice(2))}</blockquote>`);
            } else {
                html.push(`<p>${inlineFormat(trimmed)}</p>`);
            }
        }
        if (inList) html.push("</ul>");
        return html.join("\n");
    }

    async function openNativePost(post) {
        const readerWin = document.getElementById("blog-reader-window");
        const readerTitle = document.getElementById("reader-window-title");
        const readerBody = document.getElementById("blog-reader-body");
        if (!readerWin || !readerBody || !readerTitle) return;

        readerWin.hidden = false;
        readerTitle.textContent = `${post.slug}.md`;
        readerBody.innerHTML = `<p class="mono-note">Loading post...</p>`;

        try {
            const res = await fetch(post.file, { cache: "no-cache" });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const text = await res.text();
            const { escapeHtml, formatDate } = window.RetroSite;
            const tagsHtml = (post.tags || [])
                .map((t) => `<span class="chip chip--chartreuse">${escapeHtml(t)}</span>`)
                .join("");

            readerBody.innerHTML = `
                <div class="feed-card-meta">
                    <span>Native Blog Post • ${escapeHtml(formatDate(post.date))}</span>
                    <span>${escapeHtml(post.readingTime || "")}</span>
                </div>
                <h2 style="margin-bottom: 10px;">${escapeHtml(post.title)}</h2>
                ${tagsHtml ? `<div class="chip-list" style="margin-bottom: 16px;">${tagsHtml}</div>` : ""}
                <hr style="border: 0; border-top: 2px solid var(--border-color); margin-bottom: 16px;">
                ${renderMarkdown(text)}
            `;
            readerWin.scrollIntoView({ behavior: "smooth", block: "start" });
            history.replaceState(null, "", `#post=${encodeURIComponent(post.slug)}`);
        } catch (err) {
            readerBody.innerHTML = `<p class="muted">Could not load Markdown file: ${window.RetroSite.escapeHtml(err.message)}</p>`;
        }
    }

    function renderWritingList() {
        const container = document.getElementById("writing-list");
        if (!container) return;

        const filtered = combinedPosts.filter((item) => {
            if (currentFilter === "all") return true;
            return item.source === currentFilter;
        });

        if (!filtered.length) {
            container.innerHTML = `<div class="feed-card"><p class="muted" style="margin:0;">No posts in this category yet.</p></div>`;
            return;
        }

        const { escapeHtml, formatDate } = window.RetroSite;
        container.innerHTML = filtered
            .map((item, idx) => {
                const badge = item.source === "substack"
                    ? `<span class="chip chip--teal">Substack</span>`
                    : `<span class="chip chip--chartreuse">Blog Note</span>`;
                const tagsHtml = (item.tags || [])
                    .map((t) => `<span class="chip">${escapeHtml(t)}</span>`)
                    .join("");

                const actionBtn = item.source === "substack"
                    ? `<a class="btn-retro btn-retro--teal" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Read on Substack ↗</a>`
                    : `<button class="btn-retro" type="button" data-open-post="${idx}">Read Post →</button>`;

                return `
                    <article class="feed-card">
                        <div class="feed-card-meta">
                            <span>${badge}</span>
                            <span>${escapeHtml(formatDate(item.date))}</span>
                        </div>
                        <h3>${escapeHtml(item.title)}</h3>
                        <p>${escapeHtml(item.excerpt)}</p>
                        ${tagsHtml ? `<div class="chip-list" style="margin-bottom: 12px;">${tagsHtml}</div>` : ""}
                        ${actionBtn}
                    </article>
                `;
            })
            .join("");

        container.querySelectorAll("[data-open-post]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const idx = Number(btn.getAttribute("data-open-post"));
                const item = filtered[idx];
                if (item) openNativePost(item);
            });
        });
    }

    async function initBlogPage() {
        const container = document.getElementById("writing-list");
        if (!container) return;

        try {
            const [nativeData, substackData] = await Promise.all([
                window.RetroSite.fetchJson("data/posts.json"),
                window.RetroSite.fetchJson("data/substack.json")
            ]);

            const nativePosts = (nativeData.posts || []).map((p) => ({
                ...p,
                source: "blog"
            }));
            const substackPosts = (substackData.posts || []).map((p) => ({
                ...p,
                source: "substack"
            }));

            combinedPosts = [...nativePosts, ...substackPosts].sort((a, b) =>
                String(b.date || "").localeCompare(String(a.date || ""))
            );

            const syncMeta = document.getElementById("substack-sync-meta");
            if (syncMeta) {
                syncMeta.textContent = `Substack feed synced: ${window.RetroSite.formatDate(substackData.lastSynced)}`;
            }

            renderWritingList();

            // Subtab filtering
            document.querySelectorAll("[data-writing-tab]").forEach((btn) => {
                btn.addEventListener("click", () => {
                    currentFilter = btn.getAttribute("data-writing-tab");
                    document.querySelectorAll("[data-writing-tab]").forEach((b) =>
                        b.classList.toggle("is-active", b === btn)
                    );
                    renderWritingList();
                });
            });

            // Close reader
            const closeBtn = document.getElementById("close-reader-btn");
            if (closeBtn) {
                closeBtn.addEventListener("click", () => {
                    const readerWin = document.getElementById("blog-reader-window");
                    if (readerWin) readerWin.hidden = true;
                    history.replaceState(null, "", "blog.html");
                });
            }

            // Deep link #post=slug
            const hashMatch = window.location.hash.match(/^#post=([^&]+)/);
            if (hashMatch) {
                const slug = decodeURIComponent(hashMatch[1]);
                const target = nativePosts.find((p) => p.slug === slug);
                if (target) openNativePost(target);
            }
        } catch (err) {
            container.innerHTML = `<p class="muted">Could not load posts (${window.RetroSite.escapeHtml(err.message)}).</p>`;
        }
    }

    document.addEventListener("DOMContentLoaded", initBlogPage);
})();
