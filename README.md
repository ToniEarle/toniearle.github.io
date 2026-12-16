# Toni Earle-Randell — Retro Desktop Portfolio (`toniearle.github.io`)

A whimsical, retro OS-inspired personal and academic portfolio built with pure static HTML/CSS/JS and vibrant chartreuse/moss/teal accents. **Zero AI-generated artwork is used**—all decorative slots are reserved for your own hand-drawn sketches, pixel stickers, and photography.

## Quick Setup Checklist

### 1. Connect your Google Scholar, Substack, LinkedIn & Email
Edit `data/config.json`:
- `profiles.googleScholarId`: Your Google Scholar `user=` ID (from `https://scholar.google.com/citations?user=YOUR_ID`)
- `profiles.googleScholarUrl`: Full link to your Google Scholar profile
- `profiles.openAlexAuthorId` / `profiles.semanticScholarId` *(optional)*: Extra fallbacks in case Google Scholar rate-limits GitHub Actions
- `profiles.substackUrl`: e.g. `https://yourname.substack.com`
- `profiles.linkedinUrl`: Your LinkedIn profile URL
- `profiles.cvGoogleDocUrl`: Share or Publish-to-web link for your Google Doc CV
- `profiles.email`: Your contact email

Once `data/config.json` is pushed to `main`, GitHub Actions (`.github/workflows/sync-feeds.yml`) automatically runs weekly (and on config/post changes) to update:
- `data/publications.json` (Google Scholar with OpenAlex & Semantic Scholar fallback)
- `data/substack.json` (from `<substackUrl>/feed`)
- `data/posts.json` (indexed from `posts/*.md`)

You can also run it manually anytime locally:
```bash
python scripts/sync_feeds.py
```

### 2. Share LinkedIn Posts
Because LinkedIn does not provide a free public RSS feed or API for personal profile posts, update `data/linkedin.json`:
- Add a structured card (`date`, `headline`, `summary`, `tags`, `postUrl`), **or**
- Paste an official LinkedIn post embed URL into `embedUrl` (via LinkedIn's `...` → *Embed this post* → copy the `src="https://www.linkedin.com/embed/..."` URL).

### 3. Write Native Blog Posts
Create a new `.md` file in `posts/` (e.g., `posts/my-new-note.md`) with frontmatter:
```markdown
---
title: Notes from AIED
date: 2026-12-20
tags: Research, Conferences
excerpt: A quick reflection on human-agent collaboration panels.
---

Write your post in Markdown here!
```
GitHub Actions (or `python scripts/sync_feeds.py`) automatically adds it to `data/posts.json` and renders it on `blog.html`.

### 4. Add Your Own Art & Photos
Drop your own illustrations, pixel icons, or photos into:
- `images/stickers/desk-doodle.png` (appears on the Home pinboard window)
- `images/personal/hobby-gardening.jpg`
- `images/personal/hobby-hiking.jpg`
- `images/personal/hobby-sketchbook.jpg`
- `images/personal/travel-1.jpg`, `travel-2.jpg`, `travel-3.jpg`

Until you add an image, each slot displays a clean dashed craft placeholder with no broken image icons.
