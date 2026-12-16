/**
 * Google Doc CV Embedder
 * Reads profiles.cvGoogleDocUrl from data/config.json and turns either a
 * "Publish to web" URL (/d/e/.../pub) or a standard Share URL (/d/<id>/edit)
 * into a clean embedded Google Docs viewer + optional PDF download link.
 */

(function () {
    function parseGoogleDocUrl(rawUrl) {
        const url = (rawUrl || "").trim();
        if (!url || url.includes("YOUR_")) return null;

        // Case 1: Published to web link (e.g., .../document/d/e/2PACX-.../pub)
        const pubMatch = url.match(/https:\/\/docs\.google\.com\/document\/d\/e\/([a-zA-Z0-9_-]+)/);
        if (pubMatch) {
            const basePub = `https://docs.google.com/document/d/e/${pubMatch[1]}/pub`;
            return {
                embedUrl: `${basePub}?embedded=true`,
                viewUrl: basePub,
                pdfUrl: ""
            };
        }

        // Case 2: Standard Share link (e.g., .../document/d/<DOC_ID>/edit or /view or /preview)
        const docMatch = url.match(/https:\/\/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/);
        if (docMatch) {
            const docId = docMatch[1];
            return {
                embedUrl: `https://docs.google.com/document/d/${docId}/preview`,
                viewUrl: `https://docs.google.com/document/d/${docId}/view`,
                pdfUrl: `https://docs.google.com/document/d/${docId}/export?format=pdf`
            };
        }

        return null;
    }

    async function initCvPage() {
        const container = document.getElementById("cv-embed-container");
        if (!container) return;

        try {
            const config = await window.RetroSite.fetchJson("data/config.json");
            const rawUrl = (config.profiles || {}).cvGoogleDocUrl || "";
            const parsed = parseGoogleDocUrl(rawUrl);

            if (!parsed) {
                container.innerHTML = `
                    <div class="art-slot" style="text-align: left; padding: 20px;">
                        <h3 style="margin-bottom: 8px;">Connect Your Google Doc CV</h3>
                        <p style="margin-top: 0;">To display your CV right inside this window:</p>
                        <ol style="margin: 0 0 12px 18px; padding: 0;">
                            <li>Open your CV in Google Docs and click <strong>File → Share → Publish to web</strong> (or set Share to <em>Anyone with the link can view</em>).</li>
                            <li>Copy the link and paste it into <code>profiles.cvGoogleDocUrl</code> inside <code>data/config.json</code>.</li>
                        </ol>
                        <p class="mono-note" style="margin: 0;">Supports both <code>/document/d/e/.../pub</code> and <code>/document/d/.../edit</code> URLs.</p>
                    </div>
                `;
                return;
            }

            const { escapeHtml } = window.RetroSite;
            container.innerHTML = `
                <div class="cv-frame-wrap">
                    <iframe src="${escapeHtml(parsed.embedUrl)}" title="Toni Earle-Randell Curriculum Vitae" loading="lazy"></iframe>
                </div>
            `;

            const actions = document.getElementById("cv-action-buttons");
            const openBtn = document.getElementById("cv-open-btn");
            const topBtn = document.getElementById("cv-open-top-btn");
            const pdfBtn = document.getElementById("cv-pdf-btn");

            if (actions) actions.hidden = false;
            if (openBtn) openBtn.href = parsed.viewUrl;
            if (topBtn) {
                topBtn.href = parsed.viewUrl;
                topBtn.hidden = false;
            }
            if (pdfBtn && parsed.pdfUrl) {
                pdfBtn.href = parsed.pdfUrl;
                pdfBtn.hidden = false;
            }
        } catch (err) {
            container.innerHTML = `<p class="muted">Could not load CV configuration (${window.RetroSite.escapeHtml(err.message)}).</p>`;
        }
    }

    document.addEventListener("DOMContentLoaded", initCvPage);
})();
