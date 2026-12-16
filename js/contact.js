/**
 * Contact Page Helper
 * Handles copy-to-clipboard for email and mailto draft composition.
 */

(function () {
    document.addEventListener("DOMContentLoaded", () => {
        const copyBtn = document.getElementById("copy-email-btn");
        const emailDisplay = document.getElementById("contact-email-display");
        if (copyBtn && emailDisplay) {
            copyBtn.addEventListener("click", async () => {
                const email = emailDisplay.textContent.trim();
                try {
                    await navigator.clipboard.writeText(email);
                    const original = copyBtn.textContent;
                    copyBtn.textContent = "Copied!";
                    setTimeout(() => {
                        copyBtn.textContent = original;
                    }, 1800);
                } catch {
                    copyBtn.textContent = email;
                }
            });
        }

        const form = document.getElementById("contact-mailto-form");
        if (form) {
            form.addEventListener("submit", (e) => {
                e.preventDefault();
                const email = emailDisplay ? emailDisplay.textContent.trim() : "your.email@ufl.edu";
                const name = document.getElementById("msg-name")?.value.trim() || "";
                const subject = document.getElementById("msg-subject")?.value.trim() || "Hello from your website!";
                const body = document.getElementById("msg-body")?.value.trim() || "";
                const fullBody = name ? `From: ${name}\n\n${body}` : body;
                const mailto = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(fullBody)}`;
                window.location.href = mailto;
            });
        }
    });
})();
