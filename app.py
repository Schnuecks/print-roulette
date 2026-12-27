"""Print Roulette: random 3D models from MakerWorld, Printables, Cults3D, Thingiverse and MyMiniFactory."""

import base64
import json
import logging
import os
import random
import re
import signal
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

__version__ = "1.0.0"

PORT = int(os.environ.get("PORT", "8080"))
STATIC_DIR = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "static"))
DAY = 24 * 3600
MAX_BODY = 8 * 1024 * 1024  # largest expected response (a sitemap page is about 1.3 MB)
RATE_PER_MINUTE = int(os.environ.get("RATE_PER_MINUTE", "30"))  # rolls per IP and minute
TRUST_PROXY = os.environ.get("TRUST_PROXY", "0") == "1"  # use X-Forwarded-* from the reverse proxy
# How many trusted proxies stand in front of the app; the client address is that many entries
# from the end of X-Forwarded-For (the front entries are chosen by the client and not trusted)
TRUSTED_PROXY_HOPS = max(1, int(os.environ.get("TRUSTED_PROXY_HOPS", "1")))
# Rolls handled at the same time; further requests get "busy" right away instead of piling up
MAX_ROLLS = max(1, int(os.environ.get("MAX_ROLLS", "8")))
UPSTREAM_TIMEOUT = 8  # seconds per request to a platform
ROLL_DEADLINE = 20  # seconds for all attempts of one roll
# Public address for link previews; empty means: derive it from the request (Host header)
PUBLIC_URL = os.environ.get("PUBLIC_URL", "").strip().rstrip("/")
# Link to the source code in the footer (AGPL); empty hides it
SOURCE_URL = os.environ.get("SOURCE_URL", "https://github.com/Schnuecks/print-roulette").strip()
# Honest user agent: points to this instance if PUBLIC_URL is set, otherwise to the project
UA = os.environ.get(
    "USER_AGENT", f"PrintRoulette/{__version__} (+{PUBLIC_URL or 'https://github.com/Schnuecks/print-roulette'})"
)

log = logging.getLogger("roulette")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

# Links and images sent to the browser may only point to these hosts
# Hosts that preview images come from; the CSP allows images only from these
IMAGE_HOSTS = (
    "makerworld.bblmw.com",
    "media.printables.com",
    "images.cults3d.com",
    "fbi.cults3d.com",
    "cdn.thingiverse.com",
    "resize.thingiverse.com",
    "assets.myminifactory.com",
    "cdn2.myminifactory.com",
    "dl4.myminifactory.com",
    "raw.githubusercontent.com",
    "3d-api.si.edu",
)
# Hosts that serve content of everyone: only this folder is allowed
IMAGE_PATHS = {
    "raw.githubusercontent.com": "/nasa/NASA-3D-Resources/",
    "3d-api.si.edu": "/content/document/",
}
# Hosts of the model pages the result links to
LINK_HOSTS = (
    "makerworld.com",
    "www.printables.com",
    "cults3d.com",
    "www.thingiverse.com",
    "www.myminifactory.com",
    "github.com",
    "3d.si.edu",
)
# Hosts the server itself may contact (including redirects)
UPSTREAM_HOSTS = frozenset(
    (
        "makerworld.com",
        "api.printables.com",
        "cults3d.com",
        "api.thingiverse.com",
        "www.myminifactory.com",
        "api.github.com",
        "3d-api.si.edu",
    )
)
IMAGE_HOST_SET = frozenset(IMAGE_HOSTS)
LINK_HOST_SET = frozenset(LINK_HOSTS)
ALLOWED_HOSTS = IMAGE_HOST_SET | LINK_HOST_SET


def _has_control_or_space(value):
    return any(ord(c) <= 0x20 or ord(c) == 0x7F for c in value)


def safe_url(url, hosts=ALLOWED_HOSTS):
    """Return the URL if it uses https on an allowed host without userinfo or custom ports."""
    if not url or not isinstance(url, str) or len(url) > 2000 or _has_control_or_space(url):
        return None
    try:
        parts = urllib.parse.urlsplit(url)
    except ValueError:
        return None
    if (
        parts.scheme != "https"
        or parts.hostname not in hosts
        or parts.username is not None
        or parts.password is not None
        or parts.port is not None
    ):
        return None
    return url


def safe_image(url):
    """Like safe_url for image hosts, limited to the folder in IMAGE_PATHS where one is set."""
    url = safe_url(url, IMAGE_HOST_SET)
    if not url:
        return None
    parts = urllib.parse.urlsplit(url)
    folder = IMAGE_PATHS.get(parts.hostname)
    if folder and (not parts.path.startswith(folder) or ".." in urllib.parse.unquote(parts.path).split("/")):
        return None
    return url


def safe_source_url():
    """Only https links go into the footer; anything else hides the link."""
    if not SOURCE_URL or _has_control_or_space(SOURCE_URL) or any(c in SOURCE_URL for c in ('"', "'", "<", ">")):
        return ""
    try:
        parts = urllib.parse.urlsplit(SOURCE_URL)
    except ValueError:
        return ""
    if parts.scheme != "https" or not parts.hostname:
        return ""
    return SOURCE_URL


def safe_public_url(url):
    """Validate an explicit PUBLIC_URL so it cannot inject markup into HTML attributes."""
    if not url or _has_control_or_space(url) or any(c in url for c in ('"', "'", "<", ">")):
        return ""
    try:
        parts = urllib.parse.urlsplit(url)
    except ValueError:
        return ""
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.query or parts.fragment:
        return ""
    return url.rstrip("/")


def clean_model(model):
    """Normalise and check what is sent to the browser."""
    url = safe_url(model.get("url"), LINK_HOST_SET)
    if not url:
        raise RuntimeError("Model link points to an unexpected host")
    title = re.sub(r"\s+", " ", str(model.get("title") or "")).strip()[:200] or ""
    creator = model.get("creator")
    creator = re.sub(r"\s+", " ", str(creator)).strip()[:80] if creator else None
    return {
        "id": str(model.get("id", ""))[:80],
        "title": title,
        "creator": creator,
        "url": url,
        "image": safe_image(model.get("image")),
    }


HOST_RE = re.compile(r"^[A-Za-z0-9.-]{1,253}(:[0-9]{1,5})?$")


def derive_public_url(forwarded_host, forwarded_proto, host):
    """Build the public base URL from request headers; only plain host names are accepted.

    Falls back to a relative URL ("") if nothing usable is sent, so a forged Host header can
    never put foreign markup into the page."""
    candidate = (forwarded_host or host or "").split(",")[0].strip()
    if not HOST_RE.match(candidate):
        return ""
    # The app itself speaks plain HTTP; behind a proxy X-Forwarded-Proto tells the real scheme
    proto = (forwarded_proto or "").split(",")[0].strip().lower()
    if proto not in ("http", "https"):
        proto = "http"
    return f"{proto}://{candidate}"


def secret(name):
    """Read NAME, or the file named in NAME_FILE."""
    path = os.environ.get(name + "_FILE")
    if path and os.path.isfile(path):
        with open(path, encoding="utf-8") as fh:
            return fh.read().strip()
    return os.environ.get(name, "").strip()


class SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Follow redirects only within the known https upstream hosts."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urllib.parse.urljoin(req.full_url, newurl)
        if not safe_url(target, UPSTREAM_HOSTS):
            raise urllib.error.HTTPError(req.full_url, code, "Redirect to disallowed host", headers, fp)
        return super().redirect_request(req, fp, code, msg, headers, target)


HTTP_OPENER = urllib.request.build_opener(SafeRedirectHandler)


def http(url, data=None, headers=None, timeout=UPSTREAM_TIMEOUT):
    hdrs = {"User-Agent": UA, "Accept": "application/json, application/xml, text/xml"}
    hdrs.update(headers or {})
    body = None
    if data is not None:
        body = json.dumps(data).encode()
        hdrs["Content-Type"] = "application/json"
    if not safe_url(url, UPSTREAM_HOSTS):
        raise ValueError("Only https on allowed platform hosts is allowed")
    req = urllib.request.Request(url, data=body, headers=hdrs)  # noqa: S310 - fixed https hosts
    with HTTP_OPENER.open(req, timeout=timeout) as resp:
        raw = resp.read(MAX_BODY + 1)
    if len(raw) > MAX_BODY:
        raise RuntimeError(f"Response from {urllib.parse.urlsplit(url).hostname} is too large")
    return raw.decode("utf-8", "replace")


def slug_title(slug):
    return re.sub(r"[-_]+", " ", slug).strip().title()


class Source:
    key = ""
    name = ""
    color = ""
    enabled = True
    reason = ""
    # Which filters the source can check
    can_free = False
    can_nsfw = False
    special = False  # only a special field on the wheel, no platform of its own

    def info(self):
        return {
            "key": self.key,
            "name": self.name,
            "color": self.color,
            "enabled": self.enabled,
            "reason": self.reason,
            "filters": {"free": self.can_free, "nsfw": self.can_nsfw},
            "special": self.special,
        }

    def random(self, free=False, safe=True):
        raise NotImplementedError


def passes(model, free, safe):
    """Apply the filters using the internal fields _paid and _nsfw."""
    if free and model.get("_paid"):
        return False
    return not (safe and model.get("_nsfw"))


# ---------------------------------------------------------------- MakerWorld


class MakerWorld(Source):
    """Rolls a model from the public sitemaps, then asks the model API for image, creator and flags."""

    key, name, color = "makerworld", "MakerWorld", "#00AE42"
    can_free = can_nsfw = True
    BASE = "https://makerworld.com"
    API = "https://makerworld.com/api/v1/design-service/design/%d"
    LANG = os.environ.get("MW_LANG", "en")
    LOC_RE = re.compile(r"<loc>([^<]+)</loc>")
    attempts = 6

    def __init__(self):
        self.lock = threading.Lock()
        self.pages, self.fetched = [], None
        self.cache = OrderedDict()
        self.model_re = re.compile(re.escape(self.BASE) + "/" + re.escape(self.LANG) + r'/models/(\d+)-([^<"\s]+)')

    def sitemap_pages(self):
        now = time.monotonic()
        with self.lock:
            if self.pages and self.fetched is not None and now - self.fetched < DAY:
                return self.pages
        mw_host = frozenset(("makerworld.com",))
        pages = [
            u
            for u in self.LOC_RE.findall(http(f"{self.BASE}/sitemaps/index.xml"))
            if "/sitemaps/models.xml" in u and safe_url(u, mw_host)
        ]
        if not pages:
            raise RuntimeError("Sitemap index contains no model pages")
        with self.lock:
            self.pages, self.fetched = pages, time.monotonic()
        return pages

    def models_from_page(self, url):
        now = time.monotonic()
        with self.lock:
            entry = self.cache.get(url)
            if entry is not None:
                models, cached_at = entry
                if now - cached_at < DAY:
                    self.cache.move_to_end(url)
                    return models
                del self.cache[url]
        models = [(int(i), s) for i, s in self.model_re.findall(http(url))]
        if models:
            with self.lock:
                self.cache[url] = (models, time.monotonic())
                while len(self.cache) > 16:
                    self.cache.popitem(last=False)
        return models

    def details(self, mid, slug):
        """Return the model dict, or None if the model is gone."""
        try:
            data = json.loads(http(self.API % mid))
        except urllib.error.HTTPError as exc:
            if exc.code in (403, 404):
                return None
            raise
        if not isinstance(data, dict) or not data.get("id"):
            return None
        return {
            "id": str(mid),
            "title": data.get("titleTranslated") or data.get("title") or slug_title(slug),
            "image": data.get("coverUrl"),
            "creator": (data.get("designCreator") or {}).get("name"),
            "url": f"{self.BASE}/{self.LANG}/models/{mid}-{slug}",
            "_nsfw": bool(data.get("nsfw")),
            "_paid": bool((data.get("paidSetting") or {}).get("isPaid")) or bool(data.get("isPointRedeemable")),
        }

    def random(self, free=False, safe=True):
        pages = self.sitemap_pages()
        deadline = time.monotonic() + ROLL_DEADLINE
        for _ in range(self.attempts):
            if time.monotonic() > deadline:
                break
            models = self.models_from_page(random.choice(pages))
            if not models:
                continue
            mid, slug = random.choice(models)
            try:
                model = self.details(mid, slug)
            except Exception:
                # Without the API the filters cannot be checked; without filters the link is enough
                if free or safe:
                    raise
                return {
                    "id": str(mid),
                    "title": slug_title(slug),
                    "image": None,
                    "creator": None,
                    "url": f"{self.BASE}/{self.LANG}/models/{mid}-{slug}",
                }
            if model and passes(model, free, safe):
                return model
        raise RuntimeError("No matching model found after several attempts")


# --------------------------------------------- random ID below an upper bound


class RandomIdSource(Source):
    """Rolls IDs below an upper bound that is probed upwards once a day."""

    start_max = 1
    step = 1
    attempts = 12

    def __init__(self):
        self.lock = threading.Lock()
        self.max_id = max(1, int(os.environ.get(self.key.upper() + "_MAX_ID", self.start_max)))
        self.next_probe = 0.0

    def exists(self, mid):
        """Return the model dict, or None if the ID does not exist."""
        raise NotImplementedError

    def probe_max(self):
        with self.lock:
            hi = self.max_id
        # probe upwards while there are hits (at most 20 steps)
        for _ in range(20):
            cand = hi + self.step
            found = any(self.exists(cand - random.randint(0, self.step // 10 or 1)) for _ in range(3))
            if not found:
                break
            hi = cand
        with self.lock:
            self.max_id = max(self.max_id, hi)

    def probe_in_background(self):
        """Probe the upper bound at most once a day, without delaying the roll."""
        now = time.monotonic()
        with self.lock:
            if now < self.next_probe:
                return
            # Retry after 15 minutes if probing fails; extended to DAY on success
            self.next_probe = now + 900

        def run():
            try:
                self.probe_max()
            except Exception as exc:
                log.warning("%s: upper bound not probed: %s", self.key, exc)
            else:
                with self.lock:
                    self.next_probe = time.monotonic() + DAY

        threading.Thread(target=run, name=f"probe-{self.key}", daemon=True).start()

    def random(self, free=False, safe=True):
        self.probe_in_background()
        deadline = time.monotonic() + ROLL_DEADLINE
        for _ in range(self.attempts):
            if time.monotonic() > deadline:
                break
            with self.lock:
                upper = self.max_id
            model = self.exists(random.randint(1, upper))
            if model and passes(model, free, safe):
                return model
        raise RuntimeError("No matching model found after several attempts")


class Printables(RandomIdSource):
    key, name, color = "printables", "Printables", "#FA6831"
    can_free = can_nsfw = True
    start_max, step = 1_800_000, 20_000
    API = "https://api.printables.com/graphql/"
    QUERY = '{ print(id: "%d") { id name slug nsfw price premium image { filePath } user { publicUsername } } }'

    def exists(self, mid):
        payload = json.loads(http(self.API, {"query": self.QUERY % mid}))
        data = (payload.get("data") or {}).get("print") if isinstance(payload, dict) else None
        if not isinstance(data, dict):
            return None
        img = data.get("image") or {}
        image = None
        if img.get("filePath"):
            image = "https://media.printables.com/" + img["filePath"]
        return {
            "id": data["id"],
            "title": data.get("name") or "",
            "image": image,
            "creator": (data.get("user") or {}).get("publicUsername"),
            "url": f"https://www.printables.com/model/{data['id']}-{data['slug']}",
            "_nsfw": bool(data.get("nsfw")),
            "_paid": bool(data.get("price")) or bool(data.get("premium")),
        }


class Thingiverse(RandomIdSource):
    key, name, color = "thingiverse", "Thingiverse", "#248BFB"
    can_free = can_nsfw = True  # everything on Thingiverse is free
    start_max, step = 7_000_000, 50_000
    API = "https://api.thingiverse.com"

    def __init__(self):
        super().__init__()
        self.token = secret("THINGIVERSE_TOKEN")
        if not self.token:
            self.enabled, self.reason = False, "No API token (THINGIVERSE_TOKEN) configured"

    def exists(self, mid):
        try:
            raw = http(f"{self.API}/things/{mid}", headers={"Authorization": f"Bearer {self.token}"})
        except urllib.error.HTTPError as exc:
            if exc.code in (403, 404):
                return None
            raise
        data = json.loads(raw)
        if not isinstance(data, dict) or not data.get("public_url"):
            return None
        return {
            "id": str(data.get("id", mid)),
            "title": data.get("name") or "",
            "image": data.get("thumbnail"),
            "creator": (data.get("creator") or {}).get("name"),
            "url": data["public_url"],
            "_nsfw": bool(data.get("is_nsfw")),
            "_paid": False,
        }


def weeks_query(weeks, per_week, fields):
    """One GraphQL query with a creationsBatch for each week, named w0, w1, …"""
    params = ", ".join(f"$a{i}: ISO8601DateTime, $b{i}: ISO8601DateTime" for i in range(weeks))
    batches = " ".join(
        f"w{i}: creationsBatch(limit: {per_week}, offset: 0, onlyFree: $free, "
        f"submittedAfter: $a{i}, submittedBefore: $b{i}) {{ results {{ {fields} }} }}"
        for i in range(weeks)
    )
    return f"query($free: Boolean, {params}) {{ {batches} }}"


class PoolSource(Source):
    """Keeps the results of one API call in a pool; a model leaves the pool once it was shown, so
    rolls in a row do not repeat."""

    POOL_MAX = 500
    MIN_INTERVAL = 180  # seconds between two API calls
    EMPTY_INTERVAL = 15  # an empty pool may be refilled sooner, but not on every request
    BACKOFF = 120  # pause after a failed API call

    def __init__(self):
        self.lock = threading.Lock()
        self.pools = {False: [], True: []}  # not shown yet; key: free models only?
        self.used = {False: [], True: []}  # already shown, used again only when nothing new is left
        self.last_call = None
        self.paused_until = 0.0
        self.fill_lock = threading.Lock()  # only one refill at a time

    def fill(self, free):
        """Make one API call and hand the models to add()."""
        raise NotImplementedError

    def add(self, free, batch):
        with self.lock:
            pool = self.pools[free]
            known = {m["url"] for m in pool + self.used[free]}
            pool.extend(m for m in batch if m["url"] not in known)
            del pool[: max(0, len(pool) - self.POOL_MAX)]
        return len(batch)

    def candidates(self, free, safe, used=False):
        with self.lock:
            return [m for m in (self.used if used else self.pools)[free] if passes(m, free, safe)]

    def take(self, free, safe):
        """Draw a model that was not shown yet and move it to the used ones; when nothing new is
        left, an already shown model is better than an error."""
        with self.lock:
            pool, used = self.pools[free], self.used[free]
            fresh = [i for i, m in enumerate(pool) if passes(m, free, safe)]
            if fresh:
                model = pool.pop(random.choice(fresh))
                used.append(model)
                del used[: max(0, len(used) - self.POOL_MAX)]
                return dict(model)
            old = [m for m in used if passes(m, free, safe)]
            return dict(random.choice(old)) if old else None

    def random(self, free=False, safe=True):
        known = self.candidates(free, safe) or self.candidates(free, safe, used=True)
        now = time.monotonic()
        with self.lock:
            since = float("inf") if self.last_call is None else now - self.last_call
            paused = now < self.paused_until
        # Refill when nothing is known yet (not more often than EMPTY_INTERVAL) or MIN_INTERVAL
        # has passed. Never during a pause after an error, and only one request refills at a
        # time; the others use the pool or get "unavailable". Empty weeks (early years) are
        # rolled again up to three times.
        if paused:
            tries = 0
        elif not known:
            tries = 3 if since > self.EMPTY_INTERVAL else 0
        else:
            tries = 1 if since > self.MIN_INTERVAL else 0
        if tries and self.fill_lock.acquire(blocking=False):
            try:
                for _ in range(tries):
                    self.fill(free)
                    if self.candidates(free, safe):
                        break
            except Exception as exc:
                with self.lock:
                    self.paused_until = time.monotonic() + self.BACKOFF
                log.warning("%s: refill failed, pausing %ss: %s", self.key, self.BACKOFF, exc)
            finally:
                self.fill_lock.release()
        model = self.take(free, safe)
        if not model:
            raise RuntimeError("No matching model in the pool")
        return model


# -------------------------------------------------------------------- Cults3D


class Cults(PoolSource):
    """Official API. Rolls several random weeks since 2014 in one call, see PoolSource."""

    key, name, color = "cults", "Cults3D", "#822EF5"
    can_free = can_nsfw = True
    API = "https://cults3d.com/graphql"
    WEEKS = 5  # weeks per API call; one week alone is often a series by the same creator
    PER_WEEK = 10
    FIELDS = (
        "name(locale: EN) url(locale: EN) illustrationImageUrl safe price(currency: EUR) { cents } creator { nick }"
    )
    QUERY = weeks_query(WEEKS, PER_WEEK, FIELDS)
    START = 1388534400  # 2014-01-01, launch of Cults
    WINDOW = 7 * DAY
    MIN_INTERVAL = 180  # keeps well below the daily limit (about 500)

    def __init__(self):
        super().__init__()
        self.user, self.apikey = secret("CULTS_USER"), secret("CULTS_API_KEY")
        if not (self.user and self.apikey):
            self.enabled, self.reason = False, "No API key (CULTS_USER / CULTS_API_KEY) configured"

    def fill(self, free):
        auth = base64.b64encode(f"{self.user}:{self.apikey}".encode()).decode()
        iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))  # noqa: E731
        variables = {"free": free}
        for i in range(self.WEEKS):
            after = random.randint(self.START, int(time.time()) - self.WINDOW)
            variables[f"a{i}"], variables[f"b{i}"] = iso(after), iso(after + self.WINDOW)
        with self.lock:
            self.last_call = time.monotonic()
        raw = http(self.API, {"query": self.QUERY, "variables": variables}, headers={"Authorization": f"Basic {auth}"})
        data = json.loads(raw)
        if data.get("errors"):
            raise RuntimeError(data["errors"][0].get("message", "Cults API error"))
        items = [c for week in (data.get("data") or {}).values() for c in ((week or {}).get("results") or [])]
        batch = [
            {
                "id": c["url"].rstrip("/").rsplit("/", 1)[-1],
                "title": c.get("name") or "",
                "image": c.get("illustrationImageUrl"),
                "creator": (c.get("creator") or {}).get("nick"),
                "url": c["url"],
                "_nsfw": not c.get("safe", True),
                "_paid": bool((c.get("price") or {}).get("cents")),
            }
            for c in items
            if isinstance(c, dict) and c.get("url")
        ]
        return self.add(free, batch)


# -------------------------------------------------------------- MyMiniFactory


class MyMiniFactory(PoolSource):
    """Official API with an API key. Rolls a random page of the whole search, see PoolSource."""

    key, name, color = "myminifactory", "MyMiniFactory", "#D6336C"
    can_free = True  # the API has no mark for NSFW content
    BASE = "https://www.myminifactory.com"
    PER_PAGE = 20
    START_TOTAL = 500_000  # the real number comes with every answer
    MIN_INTERVAL = 60

    def __init__(self):
        super().__init__()
        self.apikey = secret("MYMINIFACTORY_KEY")
        if not self.apikey:
            self.enabled, self.reason = False, "No API key (MYMINIFACTORY_KEY) configured"
        # The API cannot search for free models only, so both choices share one pool
        self.pools[True], self.used[True] = self.pools[False], self.used[False]
        self.total = self.START_TOTAL

    def model(self, item):
        """Return the model dict, or None for photos of prints, PDFs and hidden objects."""
        url, title = item.get("url") or "", item.get("name") or ""
        if not url.startswith(self.BASE + "/object/") or re.search(r"\bPDF\b", title, re.I):
            return None
        if item.get("status_name") != "approved" or item.get("visibility_name") != "public":
            return None
        images = [i for i in item.get("images") or [] if isinstance(i, dict)]
        images.sort(key=lambda i: not i.get("is_primary"))
        image = (images[0].get("standard") or {}).get("url") if images else None
        return {
            "id": item.get("id"),
            "title": title,
            # Some file names contain spaces
            "image": urllib.parse.quote(image, safe=":/?&=%+,~@!$'()*;") if image else None,
            "creator": (item.get("designer") or {}).get("name"),
            "url": url,
            "_nsfw": False,
            "_paid": bool(item.get("price")),
        }

    def fill(self, free):
        with self.lock:
            self.last_call = time.monotonic()
            page = random.randint(1, max(1, self.total // self.PER_PAGE))
        query = urllib.parse.urlencode({"per_page": self.PER_PAGE, "page": page, "key": self.apikey})
        data = json.loads(http(f"{self.BASE}/api/v2/search?{query}"))
        items = data.get("items") if isinstance(data, dict) else None
        if not isinstance(items, list):
            raise RuntimeError("Unexpected answer from the API")
        if isinstance(data.get("total_count"), int) and data["total_count"] > 0:
            with self.lock:
                self.total = data["total_count"]
        return self.add(free, [m for m in (self.model(i) for i in items if isinstance(i, dict)) if m])


# ------------------------------------------------------------ Special catalogs


class CatalogSource(Source):
    """Special field backed by a static catalog that is reloaded once a day."""

    can_free = can_nsfw = True  # everything is free and suitable for everyone
    special = True
    RETRY = 900

    def __init__(self):
        self.lock = threading.Lock()
        self.models = []
        self.next_load = float("-inf")
        self.fill_lock = threading.Lock()  # only one reload at a time

    def fetch_models(self):
        raise NotImplementedError

    def load(self):
        """Fetch the catalog without holding the lock, so rolls can use the old list meanwhile."""
        pause = self.RETRY
        try:
            models = self.fetch_models()
            if models:
                pause = DAY
                with self.lock:
                    self.models = models
        except Exception as exc:
            log.warning("%s: catalog not loaded: %s", self.key, exc)
        with self.lock:
            self.next_load = time.monotonic() + pause

    def due(self):
        with self.lock:
            return time.monotonic() >= self.next_load

    def random(self, free=False, safe=True):
        with self.lock:
            known = bool(self.models)
        # One roll reloads the list; the others use the old one, or wait if there is none yet
        if self.due() and self.fill_lock.acquire(blocking=not known):
            try:
                if self.due():
                    self.load()
            finally:
                self.fill_lock.release()
        with self.lock:
            if not self.models:
                raise RuntimeError(f"No {self.name} models available")
            return dict(random.choice(self.models))


class Nasa(CatalogSource):
    """Printable models from NASA's public GitHub repository. The file list is loaded once a day."""

    key, name, color = "nasa", "NASA", "#0B3D91"
    REPO = "nasa/NASA-3D-Resources"
    FOLDER = "3D Printing"
    MAX_IMAGE = 5 * 1024 * 1024

    def parse(self, tree):
        folders = {}
        for entry in tree:
            parts = str(entry.get("path", "")).split("/")
            if entry.get("type") == "blob" and len(parts) == 3 and parts[0] == self.FOLDER:
                folders.setdefault(parts[1], []).append((parts[2], entry.get("size") or 0))
        models = []
        for folder, files in sorted(folders.items()):
            images = [
                (not name.lower().startswith(folder.lower()), name)
                for name, size in files
                if name.lower().endswith((".png", ".jpg", ".jpeg")) and size <= self.MAX_IMAGE
            ]
            if not images or not any(name.lower().endswith(".stl") for name, _ in files):
                continue
            path = urllib.parse.quote(f"{self.FOLDER}/{folder}")
            image = urllib.parse.quote(min(images)[1])
            models.append(
                {
                    "id": folder,
                    "title": folder,
                    "image": f"https://raw.githubusercontent.com/{self.REPO}/master/{path}/{image}",
                    "creator": "NASA",
                    "url": f"https://github.com/{self.REPO}/tree/master/{path}",
                }
            )
        return models

    def fetch_models(self):
        data = json.loads(http(f"https://api.github.com/repos/{self.REPO}/git/trees/master?recursive=1"))
        return self.parse(data["tree"])


class Smithsonian(CatalogSource):
    """Printable CC0 STL models from Smithsonian 3D Digitization, loaded once a day."""

    key, name, color = "smithsonian", "Smithsonian", "#1A5F7A"
    API = "https://3d-api.si.edu/api/v1.0/content/file/search?model_type=stl&rows=500"
    PACKAGE_RE = re.compile(r"^3d_package:([0-9a-f-]+)$", re.I)

    def parse(self, rows):
        seen = set()
        models = []
        for row in rows:
            if not isinstance(row, dict):
                continue
            title = str(row.get("title") or "").strip()
            content = row.get("content")
            if not title or not isinstance(content, dict):
                continue
            package = str(content.get("model_url") or "")
            match = self.PACKAGE_RE.match(package)
            if not match or package in seen:
                continue
            seen.add(package)
            uid = match.group(1)
            models.append(
                {
                    "id": uid,
                    "title": title,
                    "image": f"https://3d-api.si.edu/content/document/{package}/scene-image-medium.jpg",
                    "creator": "Smithsonian",
                    "url": f"https://3d.si.edu/object/3d/{uid}",
                }
            )
        return models

    def fetch_models(self):
        data = json.loads(http(self.API))
        rows = data.get("rows") if isinstance(data, dict) else None
        if not isinstance(rows, list):
            raise RuntimeError("Unexpected answer from Smithsonian 3D API")
        return self.parse(rows)


SOURCES = OrderedDict(
    (s.key, s) for s in (MakerWorld(), Printables(), Cults(), Thingiverse(), MyMiniFactory(), Nasa(), Smithsonian())
)


# ---------------------------------------------------------------- Daily print


class DailyPrint:
    """One shared free, SFW model per UTC day, kept in memory (at most one roll a day)."""

    RETRY = 60

    def __init__(self):
        self.lock = threading.Lock()
        self.fill_lock = threading.Lock()
        self.date = ""
        self.model = None
        self.next_retry = 0.0

    @staticmethod
    def today():
        return time.strftime("%Y-%m-%d", time.gmtime())

    def cached(self):
        day = self.today()
        with self.lock:
            if self.date == day and self.model is not None:
                return dict(self.model)
        return None

    def get(self, sources):
        hit = self.cached()
        if hit is not None:
            return hit
        with self.fill_lock:
            hit = self.cached()
            if hit is not None:
                return hit
            if time.monotonic() < self.next_retry:
                raise RuntimeError("Daily print temporarily unavailable")
            day = self.today()
            candidates = [s for s in sources.values() if s.enabled and not s.special]
            if not candidates:
                candidates = [s for s in sources.values() if s.enabled]
            # Same day picks platforms in a deterministic order; if one fails, try the next
            rng = random.Random(f"print-roulette-daily-{day}")
            rng.shuffle(candidates)
            last_error = None
            for src in candidates:
                try:
                    model = clean_model(src.random(free=True, safe=True))
                    model.update({"source": src.key, "sourceName": src.name, "color": src.color, "date": day})
                    with self.lock:
                        self.date = day
                        self.model = model
                    return dict(model)
                except Exception as exc:
                    last_error = exc
                    log.warning("daily (%s): %s", src.key, exc)
            self.next_retry = time.monotonic() + self.RETRY
            raise RuntimeError(f"Could not pick a daily print: {last_error or 'no active source'}")


DAILY = DailyPrint()


# ----------------------------------------------------------------- rate limit


class RateLimiter:
    """Simple window per client: at most N rolls per minute."""

    MAX_CLIENTS = 10_000

    def __init__(self, per_minute):
        self.per_minute = max(1, per_minute)
        self.lock = threading.Lock()
        self.hits = OrderedDict()

    def allow(self, client):
        now = time.monotonic()
        with self.lock:
            times = [t for t in self.hits.get(client, []) if t > now - 60]
            if len(times) >= self.per_minute:
                self.hits[client] = times
                self.hits.move_to_end(client)
                return False
            times.append(now)
            self.hits[client] = times
            self.hits.move_to_end(client)
            while len(self.hits) > self.MAX_CLIENTS:
                self.hits.popitem(last=False)
            return True


LIMITER = RateLimiter(RATE_PER_MINUTE)
ROLL_SLOTS = threading.BoundedSemaphore(MAX_ROLLS)

STATIC_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".woff2": "font/woff2",
    ".txt": "text/plain; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
}

SECURITY_HEADERS = {
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; "
    "img-src 'self' " + " ".join(f"https://{h}{IMAGE_PATHS.get(h, '')}" for h in IMAGE_HOSTS) + "; "
    "font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; "
    "form-action 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    # credentialless instead of require-corp: the preview images come from foreign hosts that
    # send no Cross-Origin-Resource-Policy header and would not load with require-corp
    "Cross-Origin-Embedder-Policy": "credentialless",
}


# --------------------------------------------------------------------- server


class Handler(BaseHTTPRequestHandler):
    server_version = "PrintRoulette"
    sys_version = ""
    timeout = 10

    def log_message(self, fmt, *args):
        pass

    def client(self):
        """Client address for the rate limit. Behind TRUSTED_PROXY_HOPS proxies it is that many
        entries from the end of X-Forwarded-For; entries further to the front come from the
        client and could be chosen freely."""
        if TRUST_PROXY:
            hops = [h.strip() for h in self.headers.get("X-Forwarded-For", "").split(",") if h.strip()]
            if len(hops) >= TRUSTED_PROXY_HOPS:
                return hops[-TRUSTED_PROXY_HOPS][:64]
        return self.client_address[0]

    def public_url(self):
        """PUBLIC_URL, or the address the page was requested under (for link previews)."""
        explicit = safe_public_url(PUBLIC_URL)
        if explicit:
            return explicit
        return derive_public_url(
            self.headers.get("X-Forwarded-Host") if TRUST_PROXY else None,
            self.headers.get("X-Forwarded-Proto") if TRUST_PROXY else None,
            self.headers.get("Host"),
        )

    def _send(self, code, body, ctype, cache="no-store", extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        for k, v in {**SECURITY_HEADERS, **(extra or {})}.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, code, obj, extra=None, cache="no-store"):
        self._send(code, json.dumps(obj).encode(), "application/json; charset=utf-8", cache=cache, extra=extra)

    def do_HEAD(self):
        path = urllib.parse.unquote(self.path.partition("?")[0])
        if path in ("/api/random", "/api/daily"):
            self._send(405, b"", "text/plain", extra={"Allow": "GET"})
            return
        self.do_GET()

    def do_GET(self):
        path, _, query = self.path.partition("?")
        path = urllib.parse.unquote(path)
        if path == "/api/sources":
            self._json(200, [s.info() for s in SOURCES.values()])
            return
        if path == "/api/daily":
            cached = DAILY.cached()
            if cached is not None:
                self._json(200, cached, cache="public, max-age=300")
                return
            if not LIMITER.allow(self.client()):
                self._json(429, {"code": "rate_limit", "error": "Too many rolls"}, extra={"Retry-After": "60"})
                return
            if not ROLL_SLOTS.acquire(blocking=False):
                self._json(
                    503, {"code": "busy", "error": "Too many rolls at the same time"}, extra={"Retry-After": "5"}
                )
                return
            try:
                self._json(200, DAILY.get(SOURCES), cache="public, max-age=300")
            except Exception as exc:
                log.warning("daily: %s", exc)
                self._json(502, {"code": "unavailable", "error": "Daily print is not available"})
            finally:
                ROLL_SLOTS.release()
            return
        if path == "/api/random":
            try:
                params = urllib.parse.parse_qs(query, max_num_fields=5)
            except ValueError:
                self._json(400, {"code": "invalid_request", "error": "Invalid query"})
                return
            src = SOURCES.get((params.get("source") or ["makerworld"])[0])
            # Errors carry a code that the page translates into the chosen language
            if not src:
                self._json(404, {"code": "unknown_source", "error": "Unknown platform"})
                return
            if not src.enabled:
                self._json(503, {"code": "not_configured", "error": src.reason})
                return
            if not LIMITER.allow(self.client()):
                self._json(429, {"code": "rate_limit", "error": "Too many rolls"}, extra={"Retry-After": "60"})
                return
            free = (params.get("free") or ["0"])[0] == "1"
            safe = (params.get("nsfw") or ["0"])[0] != "1"
            if not ROLL_SLOTS.acquire(blocking=False):
                self._json(
                    503, {"code": "busy", "error": "Too many rolls at the same time"}, extra={"Retry-After": "5"}
                )
                return
            try:
                model = clean_model(src.random(free=free, safe=safe))
                model.update({"source": src.key, "sourceName": src.name, "color": src.color})
                self._json(200, model)
            except Exception as exc:
                log.warning("%s: %s", src.key, exc)
                self._json(502, {"code": "unavailable", "error": f"{src.name} is not responding"})
            finally:
                ROLL_SLOTS.release()
            return
        if path == "/healthz":
            self._send(200, b"ok", "text/plain")
            return
        if path == "/":
            path = "/index.html"
        if "\x00" in path or ".." in path or "\\" in path:
            self._send(404, b"not found", "text/plain")
            return
        file = os.path.realpath(os.path.join(STATIC_DIR, path.lstrip("/")))
        if not file.startswith(STATIC_DIR + os.sep) or not os.path.isfile(file):
            self._send(404, b"not found", "text/plain")
            return
        # Fixed list instead of guessing from the path: only known file types are served
        ctype = STATIC_TYPES.get(os.path.splitext(file)[1].lower())
        if not ctype:
            self._send(404, b"not found", "text/plain")
            return
        with open(file, "rb") as fh:
            body = fh.read()
        if file.endswith(".html"):
            # The regex runs on the static file only; values from the request are inserted afterwards
            if safe_source_url():
                body = body.replace(b"__SOURCE_URL__", safe_source_url().encode())
            else:
                body = re.sub(rb"<!--source-->.*?<!--/source-->", b"", body, flags=re.S)
            body = body.replace(b"__VERSION__", __version__.encode())
            body = body.replace(b"__PUBLIC_URL__", self.public_url().encode())
        # Without PUBLIC_URL the page contains the requested host, so shared caches must not keep it
        private = file.endswith(".html") and not safe_public_url(PUBLIC_URL)
        cache = "private, max-age=300" if private else "public, max-age=300"
        self._send(200, body, ctype, cache)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    block_on_close = False


if __name__ == "__main__":
    if "--version" in sys.argv:
        print(__version__)
        raise SystemExit(0)
    active = ", ".join(s.name for s in SOURCES.values() if s.enabled)
    log.info("Print Roulette listening on port %s; active sources: %s", PORT, active)
    server = Server(("0.0.0.0", PORT), Handler)

    def _shutdown(_signum, _frame):
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, _shutdown)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
