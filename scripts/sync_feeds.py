#!/usr/bin/env python3
"""
Sync publications (Google Scholar with ORCID / OpenAlex / Semantic Scholar fallback),
Substack RSS feed, and local Markdown blog posts into data/*.json.

Usage:
    python scripts/sync_feeds.py
"""

from __future__ import annotations

import datetime as dt
import html
import json
import re
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
POSTS_DIR = ROOT / "posts"

USER_AGENT = "toniearle-portfolio-sync/1.0 (mailto:github-actions@users.noreply.github.com)"
BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"


def load_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def save_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, indent=2, ensure_ascii=False)
        fh.write("\n")


def http_get_json(url: str, timeout: int = 20, extra_headers: dict[str, str] | None = None) -> Any:
    headers = {"User-Agent": USER_AGENT, **(extra_headers or {})}
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def http_get_text(url: str, timeout: int = 20, user_agent: str = USER_AGENT) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": user_agent, "Accept-Language": "en-US,en;q=0.9"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def normalize_title(title: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (title or "").lower())


def slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-")
    return slug or "item"


def extract_scholar_id(profiles: dict[str, Any]) -> str:
    direct = (profiles.get("googleScholarId") or "").strip()
    if direct and "YOUR_" not in direct:
        return direct
    url = (profiles.get("googleScholarUrl") or "").strip()
    if url:
        parsed = urllib.parse.urlparse(url)
        qs = urllib.parse.parse_qs(parsed.query)
        uid = (qs.get("user") or [""])[0].strip()
        if uid and "YOUR_" not in uid:
            return uid
    return ""


def extract_orcid(profiles: dict[str, Any]) -> str:
    raw = (profiles.get("orcidUrl") or "").strip()
    match = re.search(r"(\d{4}-\d{4}-\d{4}-\d{3}[\dX])", raw, re.IGNORECASE)
    return match.group(1) if match else ""


class ScholarProfileParser(HTMLParser):
    """Lightweight stdlib parser for public Google Scholar citation profile pages."""

    def __init__(self) -> None:
        super().__init__()
        self.pubs: list[dict[str, Any]] = []
        self.metrics: list[int] = []
        self._in_row = False
        self._current_pub: dict[str, Any] = {}
        self._capture_target: str | None = None
        self._gray_index = 0
        self._buffer: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = dict(attrs)
        cls = attr_map.get("class") or ""

        if tag == "td" and "gsc_rsb_std" in cls:
            self._capture_target = "metric"
            self._buffer = []
            return

        if tag == "tr" and "gsc_a_tr" in cls:
            self._in_row = True
            self._gray_index = 0
            self._current_pub = {
                "title": "",
                "authors": "",
                "venue": "",
                "year": None,
                "citations": None,
                "scholarUrl": "",
            }
            return

        if not self._in_row:
            return

        if tag == "a" and "gsc_a_at" in cls:
            href = attr_map.get("href") or ""
            if href:
                self._current_pub["scholarUrl"] = urllib.parse.urljoin("https://scholar.google.com", href)
            self._capture_target = "title"
            self._buffer = []
        elif tag == "div" and "gs_gray" in cls:
            self._capture_target = "authors" if self._gray_index == 0 else "venue"
            self._gray_index += 1
            self._buffer = []
        elif tag == "a" and "gsc_a_ac" in cls:
            self._capture_target = "citations"
            self._buffer = []
        elif tag == "span" and "gsc_a_h" in cls:
            self._capture_target = "year"
            self._buffer = []

    def handle_data(self, data: str) -> None:
        if self._capture_target:
            self._buffer.append(data)

    def handle_endtag(self, tag: str) -> None:
        if self._capture_target == "metric" and tag == "td":
            txt = "".join(self._buffer).strip()
            if txt.isdigit():
                self.metrics.append(int(txt))
            self._capture_target = None
            return

        if not self._in_row:
            return

        if self._capture_target == "title" and tag == "a":
            self._current_pub["title"] = html.unescape("".join(self._buffer)).strip()
            self._capture_target = None
        elif self._capture_target in ("authors", "venue") and tag == "div":
            val = html.unescape("".join(self._buffer)).strip()
            self._current_pub[self._capture_target] = val
            self._capture_target = None
        elif self._capture_target == "citations" and tag == "a":
            txt = "".join(self._buffer).strip()
            if txt.isdigit():
                self._current_pub["citations"] = int(txt)
            self._capture_target = None
        elif self._capture_target == "year" and tag == "span":
            txt = "".join(self._buffer).strip()
            if txt.isdigit():
                self._current_pub["year"] = int(txt)
            self._capture_target = None
        elif tag == "tr":
            if self._current_pub.get("title"):
                self.pubs.append(self._current_pub)
            self._in_row = False


def fetch_from_google_scholar_html(scholar_id: str) -> dict[str, Any] | None:
    """Fetch public Google Scholar profile HTML respectfully; abort immediately on CAPTCHA/block."""
    url = f"https://scholar.google.com/citations?user={urllib.parse.quote(scholar_id)}&hl=en&pagesize=100"
    try:
        page = http_get_text(url, user_agent=BROWSER_UA)
    except Exception as exc:
        print(f"[scholar-html] Request failed ({exc}); falling back.")
        return None

    lowered = page.lower()
    if "gs_captcha" in lowered or "unusual traffic" in lowered or "not a robot" in lowered:
        print("[scholar-html] Google Scholar presented a challenge/CAPTCHA; falling back to open APIs.")
        return None

    parser = ScholarProfileParser()
    parser.feed(page)
    if not parser.pubs:
        print("[scholar-html] No publications parsed from HTML; falling back.")
        return None

    pubs: list[dict[str, Any]] = []
    for item in parser.pubs:
        title = item["title"]
        pubs.append(
            {
                "id": f"gs-{slugify(title)[:48]}",
                "title": title,
                "authors": item["authors"],
                "year": item["year"],
                "venue": item["venue"],
                "type": "Publication",
                "citations": item["citations"],
                "doiUrl": "",
                "pdfUrl": "",
                "scholarUrl": item["scholarUrl"],
                "abstract": "",
                "bibtex": "",
                "tags": [],
            }
        )

    total_citations = parser.metrics[0] if len(parser.metrics) >= 1 else None
    h_index = parser.metrics[2] if len(parser.metrics) >= 3 else None

    return {
        "source": "Google Scholar",
        "metrics": {
            "totalPublications": len(pubs),
            "totalCitations": total_citations,
            "hIndex": h_index,
        },
        "publications": pubs,
    }


def fetch_from_google_scholar_pkg(scholar_id: str) -> dict[str, Any] | None:
    """Attempt sync via optional `scholarly` package; abort immediately on block/CAPTCHA."""
    try:
        from scholarly import scholarly  # type: ignore
    except ImportError:
        return None

    try:
        author = scholarly.search_author_id(scholar_id)
        author = scholarly.fill(author, sections=["basics", "indices", "publications"])
    except Exception as exc:
        print(f"[scholarly] Skipping ({exc}); falling back.")
        return None

    pubs: list[dict[str, Any]] = []
    for raw in author.get("publications", []):
        bib = raw.get("bib", {})
        title = bib.get("title", "").strip()
        if not title:
            continue
        year_raw = bib.get("pub_year")
        year = int(year_raw) if year_raw and str(year_raw).isdigit() else None
        pubs.append(
            {
                "id": f"gs-{slugify(title)[:48]}",
                "title": title,
                "authors": bib.get("author", "").replace(" and ", ", "),
                "year": year,
                "venue": bib.get("venue") or bib.get("journal") or bib.get("booktitle") or "",
                "type": "Publication",
                "citations": raw.get("num_citations"),
                "doiUrl": "",
                "pdfUrl": raw.get("eprint_url") or "",
                "scholarUrl": f"https://scholar.google.com/citations?view_op=view_citation&hl=en&user={scholar_id}&citation_for_view={raw.get('author_pub_id', '')}",
                "abstract": bib.get("abstract", ""),
                "bibtex": "",
                "tags": [],
            }
        )

    return {
        "source": "Google Scholar",
        "metrics": {
            "totalPublications": len(pubs),
            "totalCitations": author.get("citedby"),
            "hIndex": author.get("hindex"),
        },
        "publications": pubs,
    }


def reconstruct_openalex_abstract(inverted_idx: dict[str, list[int]] | None) -> str:
    if not inverted_idx:
        return ""
    words: dict[int, str] = {}
    for token, positions in inverted_idx.items():
        for pos in positions:
            words[pos] = token
    return " ".join(words[idx] for idx in sorted(words))


def fetch_from_openalex(author_id: str, author_name: str, orcid: str = "") -> dict[str, Any] | None:
    """Fetch publications from the open, CAPTCHA-free OpenAlex API (ORCID first, then name)."""
    resolved_id = author_id.strip()
    h_index = None
    cited_by = None

    try:
        if not resolved_id and orcid:
            author_obj = http_get_json(f"https://api.openalex.org/authors/https://orcid.org/{urllib.parse.quote(orcid)}")
            resolved_id = (author_obj.get("id") or "").rsplit("/", 1)[-1]
            cited_by = author_obj.get("cited_by_count")
            h_index = (author_obj.get("summary_stats") or {}).get("h_index")

        if not resolved_id and author_name:
            q = urllib.parse.quote(author_name)
            search_res = http_get_json(f"https://api.openalex.org/authors?search={q}&per-page=3")
            results = search_res.get("results", [])
            if results:
                first = results[0]
                resolved_id = first.get("id", "").rsplit("/", 1)[-1]
                cited_by = first.get("cited_by_count")
                h_index = (first.get("summary_stats") or {}).get("h_index")

        if not resolved_id:
            return None

        works_res = http_get_json(
            f"https://api.openalex.org/works?filter=author.id:{urllib.parse.quote(resolved_id)}&sort=publication_year:desc&per-page=100"
        )
    except Exception as exc:
        print(f"[openalex] Failed to fetch works: {exc}")
        return None

    pubs: list[dict[str, Any]] = []
    for w in works_res.get("results", []):
        title = (w.get("title") or "").strip()
        if not title:
            continue
        authorships = w.get("authorships") or []
        authors = ", ".join(
            (a.get("author") or {}).get("display_name", "")
            for a in authorships
            if (a.get("author") or {}).get("display_name")
        )
        source_info = ((w.get("primary_location") or {}).get("source")) or {}
        venue = source_info.get("display_name") or ""
        w_type = (w.get("type") or "article").replace("-", " ").title()
        doi = w.get("doi") or ""
        oa_url = ((w.get("open_access") or {}).get("oa_url")) or ""
        concepts = [
            c.get("display_name")
            for c in (w.get("concepts") or [])[:4]
            if c.get("display_name")
        ]
        pubs.append(
            {
                "id": f"oa-{slugify(title)[:48]}",
                "title": title,
                "authors": authors,
                "year": w.get("publication_year"),
                "venue": venue,
                "type": w_type,
                "citations": w.get("cited_by_count"),
                "doiUrl": doi,
                "pdfUrl": oa_url,
                "scholarUrl": "",
                "abstract": reconstruct_openalex_abstract(w.get("abstract_inverted_index")),
                "bibtex": "",
                "tags": concepts,
            }
        )

    if not pubs:
        return None

    return {
        "source": "OpenAlex",
        "metrics": {
            "totalPublications": len(pubs),
            "totalCitations": cited_by if cited_by is not None else sum((p.get("citations") or 0) for p in pubs),
            "hIndex": h_index,
        },
        "publications": pubs,
    }


def fetch_from_orcid(orcid: str) -> dict[str, Any] | None:
    """Fetch works directly from the official public ORCID API."""
    if not orcid:
        return None
    try:
        res = http_get_json(
            f"https://pub.orcid.org/v3.0/{urllib.parse.quote(orcid)}/works",
            extra_headers={"Accept": "application/json"},
        )
    except Exception as exc:
        print(f"[orcid] Failed to fetch works: {exc}")
        return None

    pubs: list[dict[str, Any]] = []
    for group in res.get("group", []):
        summaries = group.get("work-summary") or []
        if not summaries:
            continue
        s = summaries[0]
        title = (((s.get("title") or {}).get("title") or {}).get("value") or "").strip()
        if not title:
            continue
        year_val = ((s.get("publication-date") or {}).get("year") or {}).get("value")
        year = int(year_val) if year_val and str(year_val).isdigit() else None
        venue = ((s.get("journal-title") or {}).get("value")) or ""
        w_type = (s.get("type") or "publication").replace("-", " ").replace("_", " ").title()
        doi_url = ""
        for eid in ((s.get("external-ids") or {}).get("external-id") or []):
            if (eid.get("external-id-type") or "").lower() == "doi":
                val = eid.get("external-id-value") or ""
                if val:
                    doi_url = f"https://doi.org/{val}" if not val.startswith("http") else val
                    break
        pubs.append(
            {
                "id": f"orcid-{slugify(title)[:48]}",
                "title": title,
                "authors": "",
                "year": year,
                "venue": venue,
                "type": w_type,
                "citations": None,
                "doiUrl": doi_url,
                "pdfUrl": "",
                "scholarUrl": "",
                "abstract": "",
                "bibtex": "",
                "tags": [],
            }
        )

    if not pubs:
        return None

    return {
        "source": "ORCID",
        "metrics": {
            "totalPublications": len(pubs),
            "totalCitations": None,
            "hIndex": None,
        },
        "publications": pubs,
    }


def fetch_from_semantic_scholar(s2_id: str, author_name: str) -> dict[str, Any] | None:
    """Secondary fallback using the public Semantic Scholar Graph API."""
    resolved_id = s2_id.strip()
    try:
        if not resolved_id and author_name:
            q = urllib.parse.quote(author_name)
            res = http_get_json(f"https://api.semanticscholar.org/graph/v1/author/search?query={q}&limit=1")
            data = res.get("data") or []
            if data:
                resolved_id = data[0].get("authorId", "")
        if not resolved_id:
            return None

        fields = "name,citationCount,hIndex,papers.title,papers.year,papers.venue,papers.citationCount,papers.abstract,papers.externalIds,papers.openAccessPdf,papers.authors"
        author = http_get_json(f"https://api.semanticscholar.org/graph/v1/author/{urllib.parse.quote(resolved_id)}?fields={fields}")
    except Exception as exc:
        print(f"[semanticscholar] Failed to fetch works: {exc}")
        return None

    pubs: list[dict[str, Any]] = []
    for p in author.get("papers", []):
        title = (p.get("title") or "").strip()
        if not title:
            continue
        ext_ids = p.get("externalIds") or {}
        doi_val = ext_ids.get("DOI")
        doi_url = f"https://doi.org/{doi_val}" if doi_val else ""
        pdf_url = ((p.get("openAccessPdf") or {}).get("url")) or ""
        authors = ", ".join(a.get("name", "") for a in (p.get("authors") or []) if a.get("name"))
        pubs.append(
            {
                "id": f"s2-{slugify(title)[:48]}",
                "title": title,
                "authors": authors,
                "year": p.get("year"),
                "venue": p.get("venue") or "",
                "type": "Publication",
                "citations": p.get("citationCount"),
                "doiUrl": doi_url,
                "pdfUrl": pdf_url,
                "scholarUrl": "",
                "abstract": p.get("abstract") or "",
                "bibtex": "",
                "tags": [],
            }
        )

    if not pubs:
        return None

    return {
        "source": "Semantic Scholar",
        "metrics": {
            "totalPublications": len(pubs),
            "totalCitations": author.get("citationCount"),
            "hIndex": author.get("hIndex"),
        },
        "publications": pubs,
    }


def merge_publications(
    fetched: list[dict[str, Any]],
    manual_cfg: dict[str, Any],
    existing_pubs: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    by_title: dict[str, dict[str, Any]] = {}
    existing_by_title = {
        normalize_title(p.get("title", "")): p
        for p in (existing_pubs or [])
        if p.get("title")
    }

    for item in fetched:
        key = normalize_title(item.get("title", ""))
        if not key:
            continue
        prev = existing_by_title.get(key) or {}
        # Keep non-empty existing details (such as abstracts/bibtex/doiUrl) if new fetch omits them
        merged_with_prev = {
            **prev,
            **{k: v for k, v in item.items() if v not in (None, "", [])},
        }
        by_title[key] = merged_with_prev

    for override in manual_cfg.get("overrides", []):
        key = normalize_title(override.get("title", ""))
        if key in by_title:
            merged = {**by_title[key], **{k: v for k, v in override.items() if v not in (None, "", [])}}
            by_title[key] = merged
        elif key:
            by_title[key] = override

    for pinned in manual_cfg.get("pinned", []):
        key = normalize_title(pinned.get("title", ""))
        if key and key not in by_title:
            by_title[key] = pinned

    result = list(by_title.values())
    result.sort(key=lambda p: (p.get("year") or 0, p.get("citations") or 0), reverse=True)
    return result


def enrich_with_openalex(
    primary_pubs: list[dict[str, Any]],
    openalex_pubs: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Fill full author lists, full venues, DOIs, PDFs, years, and abstracts from OpenAlex."""
    oa_by_title = {
        normalize_title(p.get("title", "")): p
        for p in openalex_pubs
        if p.get("title")
    }

    enriched: list[dict[str, Any]] = []
    seen_keys: set[str] = set()

    for pub in primary_pubs:
        key = normalize_title(pub.get("title", ""))
        seen_keys.add(key)
        oa = oa_by_title.get(key)
        if not oa:
            enriched.append(pub)
            continue

        merged = dict(pub)
        # Prefer OpenAlex full authors & venue when Google Scholar truncates or uses initials
        if oa.get("authors"):
            merged["authors"] = oa["authors"]
        if oa.get("venue") and ("…" in (pub.get("venue") or "") or "..." in (pub.get("venue") or "") or not pub.get("venue")):
            # Preserve any award emoji prefix from Scholar if present
            prefix = ""
            for badge in ("🏆", "🏅"):
                if (pub.get("venue") or "").startswith(badge):
                    prefix = f"{badge} "
                    break
            merged["venue"] = f"{prefix}{oa['venue']}"
        for field in ("year", "doiUrl", "pdfUrl", "abstract", "type"):
            if oa.get(field) and not merged.get(field):
                merged[field] = oa[field]
        if oa.get("tags") and not merged.get("tags"):
            merged["tags"] = oa["tags"]
        enriched.append(merged)

    for key, oa in oa_by_title.items():
        if key not in seen_keys:
            enriched.append(oa)

    return enriched


def sync_publications(config: dict[str, Any]) -> None:
    profiles = config.get("profiles") or {}
    scholar_id = extract_scholar_id(profiles)
    openalex_id = (profiles.get("openAlexAuthorId") or "").strip()
    s2_id = (profiles.get("semanticScholarId") or "").strip()
    orcid = extract_orcid(profiles)
    author_name = (profiles.get("authorSearchName") or "").strip()

    manual_cfg = load_json(DATA_DIR / "publications_manual.json", {"overrides": [], "pinned": []})
    existing = load_json(DATA_DIR / "publications.json", {"publications": []})

    scholar_bundle = None
    if scholar_id:
        scholar_bundle = fetch_from_google_scholar_html(scholar_id) or fetch_from_google_scholar_pkg(scholar_id)

    openalex_bundle = None
    if openalex_id or orcid or author_name:
        openalex_bundle = fetch_from_openalex(openalex_id, author_name, orcid=orcid)

    if scholar_bundle and openalex_bundle:
        fetched_pubs = enrich_with_openalex(scholar_bundle["publications"], openalex_bundle["publications"])
        fetched_bundle = {
            "source": "Google Scholar + OpenAlex",
            "metrics": scholar_bundle["metrics"],
            "publications": fetched_pubs,
        }
    elif scholar_bundle:
        fetched_bundle = scholar_bundle
    elif openalex_bundle:
        fetched_bundle = openalex_bundle
    else:
        fetched_bundle = None

    if fetched_bundle is None and orcid:
        fetched_bundle = fetch_from_orcid(orcid)

    if fetched_bundle is None and (s2_id or author_name):
        fetched_bundle = fetch_from_semantic_scholar(s2_id, author_name)

    if fetched_bundle is None:
        print("[publications] Could not fetch external publications; keeping existing data/publications.json.")
        return

    merged = merge_publications(fetched_bundle["publications"], manual_cfg, existing.get("publications"))
    if not merged and existing.get("publications"):
        print("[publications] Fetched list empty; preserving existing publications.")
        return

    out = {
        "lastSynced": dt.date.today().isoformat(),
        "source": fetched_bundle["source"],
        "metrics": {
            **fetched_bundle["metrics"],
            "totalPublications": len(merged),
        },
        "publications": merged,
    }
    save_json(DATA_DIR / "publications.json", out)
    print(f"[publications] Synced {len(merged)} publications from {fetched_bundle['source']}.")


def strip_html_tags(raw: str) -> str:
    no_tags = re.sub(r"<[^>]+>", " ", raw or "")
    cleaned = html.unescape(re.sub(r"\s+", " ", no_tags)).strip()
    return cleaned


def parse_rss_date(raw_date: str) -> str:
    if not raw_date:
        return ""
    try:
        return parsedate_to_datetime(raw_date).date().isoformat()
    except Exception:
        return raw_date[:10]


def parse_substack_rss(xml_text: str, substack_url: str, feed_url: str) -> dict[str, Any]:
    root = ET.fromstring(xml_text)
    items: list[dict[str, Any]] = []

    for item in root.findall("./channel/item"):
        title = (item.findtext("title") or "").strip()
        link = (item.findtext("link") or "").strip()
        pub_date = parse_rss_date((item.findtext("pubDate") or "").strip())
        desc = strip_html_tags(item.findtext("description") or "")
        if len(desc) > 260:
            desc = desc[:257].rstrip() + "..."
        categories = [c.text.strip() for c in item.findall("category") if c.text and c.text.strip()]
        items.append(
            {
                "id": f"sub-{slugify(title)[:48]}",
                "title": title,
                "date": pub_date,
                "url": link,
                "excerpt": desc,
                "tags": categories[:4] or ["Substack"],
            }
        )

    return {
        "feedUrl": feed_url,
        "substackUrl": substack_url,
        "lastSynced": dt.date.today().isoformat(),
        "posts": items,
    }


def sync_substack(config: dict[str, Any]) -> None:
    substack_url = ((config.get("profiles") or {}).get("substackUrl") or "").strip().rstrip("/")
    if not substack_url or "YOUR_SUBSTACK" in substack_url:
        print("[substack] Placeholder Substack URL detected; skipping RSS fetch.")
        return

    feed_url = f"{substack_url}/feed"
    try:
        xml_text = http_get_text(feed_url)
        payload = parse_substack_rss(xml_text, substack_url, feed_url)
        save_json(DATA_DIR / "substack.json", payload)
        print(f"[substack] Synced {len(payload['posts'])} posts from {feed_url}.")
    except Exception as exc:
        print(f"[substack] Could not fetch {feed_url}: {exc}")


def parse_markdown_frontmatter(md_text: str) -> tuple[dict[str, str], str]:
    match = re.match(r"^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$", md_text)
    if not match:
        return {}, md_text
    meta: dict[str, str] = {}
    for line in match.group(1).splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            meta[k.strip().lower()] = v.strip()
    return meta, match.group(2)


def sync_local_posts() -> None:
    """Index all posts/*.md files into data/posts.json."""
    if not POSTS_DIR.exists():
        return

    indexed: list[dict[str, Any]] = []
    for md_path in sorted(POSTS_DIR.glob("*.md")):
        raw = md_path.read_text(encoding="utf-8")
        meta, body = parse_markdown_frontmatter(raw)
        slug = md_path.stem
        title = meta.get("title") or slug.replace("-", " ").title()
        date_str = meta.get("date") or dt.date.today().isoformat()
        tags = [t.strip() for t in meta.get("tags", "").split(",") if t.strip()]
        word_count = len(body.split())
        read_mins = max(1, round(word_count / 200))
        excerpt = meta.get("excerpt") or strip_html_tags(body)[:180]
        indexed.append(
            {
                "slug": slug,
                "title": title,
                "date": date_str,
                "readingTime": f"{read_mins} min read",
                "tags": tags,
                "excerpt": excerpt,
                "file": f"posts/{md_path.name}",
            }
        )

    indexed.sort(key=lambda p: p.get("date", ""), reverse=True)
    save_json(
        DATA_DIR / "posts.json",
        {
            "lastUpdated": dt.date.today().isoformat(),
            "posts": indexed,
        },
    )
    print(f"[posts] Indexed {len(indexed)} local Markdown posts.")


def main() -> None:
    config = load_json(DATA_DIR / "config.json", {})
    sync_publications(config)
    sync_substack(config)
    sync_local_posts()


if __name__ == "__main__":
    main()
