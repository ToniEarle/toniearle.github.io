/**
 * Research & Auto-Synced Publications Renderer
 * Reads data/publications.json (updated by scripts/sync_feeds.py via GitHub Actions)
 * and provides search, year/type filtering, and sorting.
 */

(function () {
    let allPubs = [];

    function renderStats(data) {
        const statsEl = document.getElementById("pub-stats");
        const syncEl = document.getElementById("pub-sync-info");
        if (!statsEl || !syncEl) return;

        const metrics = data.metrics || {};
        const count = metrics.totalPublications ?? allPubs.length;
        const citations = metrics.totalCitations !== null && metrics.totalCitations !== undefined
            ? metrics.totalCitations
            : "—";
        const hIndex = metrics.hIndex !== null && metrics.hIndex !== undefined
            ? metrics.hIndex
            : "—";

        statsEl.innerHTML = `
            <span class="chip chip--chartreuse">Papers: ${window.RetroSite.escapeHtml(count)}</span>
            <span class="chip chip--teal">Citations: ${window.RetroSite.escapeHtml(citations)}</span>
            <span class="chip">h-index: ${window.RetroSite.escapeHtml(hIndex)}</span>
        `;

        syncEl.textContent = `Last synced: ${window.RetroSite.formatDate(data.lastSynced)} • Source: ${data.source || "manual"}`;
    }

    function populateFilters() {
        const yearSelect = document.getElementById("pub-year-filter");
        if (yearSelect) {
            const years = [...new Set(allPubs.map((p) => p.year).filter(Boolean))].sort((a, b) => b - a);
            years.forEach((yr) => {
                const opt = document.createElement("option");
                opt.value = String(yr);
                opt.textContent = String(yr);
                yearSelect.appendChild(opt);
            });
        }

        const typeSelect = document.getElementById("pub-type-filter");
        if (typeSelect) {
            const types = [...new Set(allPubs.map((p) => p.type).filter(Boolean))].sort();
            types.forEach((tp) => {
                const opt = document.createElement("option");
                opt.value = tp;
                opt.textContent = tp;
                typeSelect.appendChild(opt);
            });
        }
    }

    function renderList() {
        const container = document.getElementById("publications-list");
        const query = (document.getElementById("pub-search")?.value || "").trim().toLowerCase();
        const yearFilter = document.getElementById("pub-year-filter")?.value || "all";
        const typeFilter = document.getElementById("pub-type-filter")?.value || "all";
        const sortBy = document.getElementById("pub-sort")?.value || "year-desc";
        if (!container) return;

        let filtered = allPubs.filter((pub) => {
            if (yearFilter !== "all" && String(pub.year) !== yearFilter) return false;
            if (typeFilter !== "all" && pub.type !== typeFilter) return false;
            if (query) {
                const haystack = `${pub.title} ${pub.authors} ${pub.venue} ${(pub.tags || []).join(" ")}`.toLowerCase();
                if (!haystack.includes(query)) return false;
            }
            return true;
        });

        filtered.sort((a, b) => {
            if (sortBy === "citations-desc") {
                return (b.citations || 0) - (a.citations || 0);
            }
            return (b.year || 0) - (a.year || 0);
        });

        if (!filtered.length) {
            container.innerHTML = `<div class="feed-card"><p class="muted" style="margin:0;">No publications matched your filter.</p></div>`;
            return;
        }

        const { escapeHtml } = window.RetroSite;
        container.innerHTML = filtered
            .map((pub) => {
                const tagsHtml = (pub.tags || [])
                    .map((t) => `<span class="chip">${escapeHtml(t)}</span>`)
                    .join("");

                const linksHtml = [
                    pub.doiUrl ? `<a class="btn-retro" href="${escapeHtml(pub.doiUrl)}" target="_blank" rel="noopener noreferrer">DOI / Publisher ↗</a>` : "",
                    pub.pdfUrl ? `<a class="btn-retro btn-retro--cream" href="${escapeHtml(pub.pdfUrl)}" target="_blank" rel="noopener noreferrer">PDF ↗</a>` : "",
                    pub.scholarUrl ? `<a class="btn-retro btn-retro--teal" href="${escapeHtml(pub.scholarUrl)}" target="_blank" rel="noopener noreferrer">Scholar ↗</a>` : ""
                ].filter(Boolean).join("");

                const abstractHtml = pub.abstract
                    ? `<details class="pub-details"><summary>Show Abstract</summary><p class="pub-abstract">${escapeHtml(pub.abstract)}</p></details>`
                    : "";

                const bibtexHtml = pub.bibtex
                    ? `<details class="pub-details"><summary>BibTeX Citation</summary><pre class="pub-bibtex">${escapeHtml(pub.bibtex)}</pre></details>`
                    : "";

                const citationBadge = pub.citations !== null && pub.citations !== undefined
                    ? `<span class="chip chip--teal">Cited by ${escapeHtml(pub.citations)}</span>`
                    : "";

                return `
                    <article class="pub-card">
                        <div class="feed-card-meta">
                            <span>${escapeHtml(pub.type || "Publication")} • ${escapeHtml(pub.year || "n.d.")}</span>
                            ${citationBadge}
                        </div>
                        <h3 class="pub-title">${escapeHtml(pub.title)}</h3>
                        <p class="pub-authors">${escapeHtml(pub.authors)}</p>
                        <p class="pub-venue">${escapeHtml(pub.venue)}</p>
                        ${tagsHtml ? `<div class="chip-list" style="margin-bottom: 12px;">${tagsHtml}</div>` : ""}
                        ${linksHtml ? `<div class="hero-actions">${linksHtml}</div>` : ""}
                        ${abstractHtml}
                        ${bibtexHtml}
                    </article>
                `;
            })
            .join("");
    }

    async function initResearchPage() {
        const container = document.getElementById("publications-list");
        if (!container) return;

        try {
            const data = await window.RetroSite.fetchJson("data/publications.json");
            allPubs = Array.isArray(data.publications) ? data.publications : [];
            renderStats(data);
            populateFilters();
            renderList();

            ["pub-search", "pub-year-filter", "pub-type-filter", "pub-sort"].forEach((id) => {
                const el = document.getElementById(id);
                if (el) {
                    el.addEventListener("input", renderList);
                    el.addEventListener("change", renderList);
                }
            });
        } catch (err) {
            container.innerHTML = `<p class="muted">Could not load publications (${window.RetroSite.escapeHtml(err.message)}).</p>`;
        }
    }

    document.addEventListener("DOMContentLoaded", initResearchPage);
})();
