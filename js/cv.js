/**
 * Google Doc CV Embedder
 * Reads profiles.cvGoogleDocUrl from data/config.json, supports both
 * "Publish to web" (/d/e/.../pub) and Share (/d/<id>/edit) URLs,
 * and auto-scales Google's fixed-width /preview page to fit the window.
 */

(function () {
    const BASE_DOC_WIDTH = 860;

    function parseGoogleDocUrl(rawUrl) {
        const url = (rawUrl || "").trim();
        if (!url || url.includes("YOUR_")) return null;

        const pubMatch = url.match(/https:\/\/docs\.google\.com\/document\/d\/e\/([a-zA-Z0-9_-]+)/);
        if (pubMatch) {
            const basePub = `https://docs.google.com/document/d/e/${pubMatch[1]}/pub`;
            return {
                embedUrl: `${basePub}?embedded=true`,
                viewUrl: basePub,
                pdfUrl: ""
            };
        }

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

    function applyFitLayout(wrap, iframe, fitEnabled) {
        if (!wrap || !iframe) return;
        const availWidth = wrap.clientWidth;
        const targetHeight = Math.max(760, Math.round(window.innerHeight * 0.82));

        if (!fitEnabled || availWidth <= BASE_DOC_WIDTH) {
            iframe.style.width = "100%";
            iframe.style.height = `${targetHeight}px`;
            iframe.style.transform = "none";
            wrap.style.height = `${targetHeight}px`;
            return;
        }

        const scale = Math.min(1.55, availWidth / BASE_DOC_WIDTH);
        iframe.style.width = `${(100 / scale).toFixed(3)}%`;
        iframe.style.height = `${Math.round(targetHeight / scale)}px`;
        iframe.style.transform = `scale(${scale.toFixed(4)})`;
        iframe.style.transformOrigin = "top left";
        wrap.style.height = `${targetHeight}px`;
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
                    <div class="art-slot" style="text-align: left; padding: 20px; margin: 16px;">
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
                <div class="cv-frame-wrap" id="cv-frame-wrap">
                    <iframe id="cv-iframe" src="${escapeHtml(parsed.embedUrl)}" title="Toni Earle-Randell Curriculum Vitae" loading="lazy"></iframe>
                </div>
            `;

            const wrap = document.getElementById("cv-frame-wrap");
            const iframe = document.getElementById("cv-iframe");
            const fitBtn = document.getElementById("cv-fit-toggle");
            let fitEnabled = true;

            const refreshFit = () => applyFitLayout(wrap, iframe, fitEnabled);
            refreshFit();

            if (typeof ResizeObserver !== "undefined" && wrap) {
                new ResizeObserver(refreshFit).observe(wrap);
            } else {
                window.addEventListener("resize", refreshFit);
            }

            if (fitBtn) {
                fitBtn.addEventListener("click", () => {
                    fitEnabled = !fitEnabled;
                    fitBtn.textContent = fitEnabled ? "Fit Width" : "100%";
                    refreshFit();
                });
            }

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
            container.innerHTML = `<p class="muted" style="padding: 16px;">Could not load CV configuration (${window.RetroSite.escapeHtml(err.message)}).</p>`;
        }
    }

    document.addEventListener("DOMContentLoaded", initCvPage);
})();
