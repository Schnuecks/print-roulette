"""Tests for Print Roulette. Standard library only: python -m unittest"""

import http.client
import io
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from unittest import mock

import app


class SafeUrlTest(unittest.TestCase):
    def test_accepts_https_on_known_hosts(self):
        for url in (
            "https://makerworld.com/en/models/1-x",
            "https://media.printables.com/media/a.jpg",
            "https://cdn.thingiverse.com/x.png",
        ):
            self.assertEqual(app.safe_url(url), url)

    def test_rejects_everything_else(self):
        for url in (
            None,
            "",
            42,
            "http://makerworld.com/en/models/1-x",  # no https
            "https://evil.example/x",  # unknown host
            "https://makerworld.com.evil.example/x",  # look-alike host
            "https://user@makerworld.com/en/models/1-x",  # userinfo
            "https://makerworld.com:8443/en/models/1-x",  # custom port
            "https://makerworld.com/en/models/1 x",  # whitespace
            "javascript:alert(1)",
            "https://makerworld.com/" + "a" * 2000,  # too long
        ):
            self.assertIsNone(app.safe_url(url), url)


class SourceUrlTest(unittest.TestCase):
    def test_only_clean_https_links(self):
        cases = {
            "https://github.com/Schnuecks/print-roulette": "https://github.com/Schnuecks/print-roulette",
            "http://github.com/x": "",
            'https://github.com/x"><script>': "",
            "https://github.com/x'onclick": "",
            "": "",
        }
        for value, expected in cases.items():
            with mock.patch.object(app, "SOURCE_URL", value):
                self.assertEqual(app.safe_source_url(), expected, value)


class CleanModelTest(unittest.TestCase):
    def test_normalises_and_drops_internal_fields(self):
        model = app.clean_model(
            {
                "id": 7,
                "title": "  A   nice\n model ",
                "creator": " maker ",
                "url": "https://www.printables.com/model/7-a",
                "image": "https://evil.example/i.png",
                "_paid": True,
                "_nsfw": False,
            }
        )
        self.assertEqual(model["title"], "A nice model")
        self.assertEqual(model["creator"], "maker")
        self.assertIsNone(model["image"])  # image on an unknown host is dropped
        self.assertNotIn("_paid", model)
        self.assertNotIn("_nsfw", model)

    def test_rejects_model_link_to_unknown_or_image_host(self):
        for url in ("https://evil.example/model", "https://media.printables.com/x.png"):
            with self.assertRaises(RuntimeError):
                app.clean_model({"url": url})

    def test_drops_image_on_link_host(self):
        model = app.clean_model(
            {"url": "https://makerworld.com/en/models/1-a", "image": "https://makerworld.com/a.png"}
        )
        self.assertIsNone(model["image"])

    def test_truncates_long_texts(self):
        model = app.clean_model({"url": "https://cults3d.com/en/x", "title": "x" * 500, "creator": "y" * 500})
        self.assertEqual(len(model["title"]), 200)
        self.assertEqual(len(model["creator"]), 80)


class FilterTest(unittest.TestCase):
    def test_passes(self):
        self.assertTrue(app.passes({}, free=True, safe=True))
        self.assertFalse(app.passes({"_paid": True}, free=True, safe=False))
        self.assertTrue(app.passes({"_paid": True}, free=False, safe=False))
        self.assertFalse(app.passes({"_nsfw": True}, free=False, safe=True))
        self.assertTrue(app.passes({"_nsfw": True}, free=False, safe=False))


class SecretTest(unittest.TestCase):
    def test_file_wins_over_variable(self):
        with tempfile.NamedTemporaryFile("w", delete=False) as fh:
            fh.write("from-file\n")
        try:
            env = {"TOKEN": "from-env", "TOKEN_FILE": fh.name}
            with mock.patch.dict(os.environ, env):
                self.assertEqual(app.secret("TOKEN"), "from-file")
        finally:
            os.unlink(fh.name)

    def test_variable_and_missing(self):
        with mock.patch.dict(os.environ, {"TOKEN": " v "}, clear=False):
            os.environ.pop("TOKEN_FILE", None)
            self.assertEqual(app.secret("TOKEN"), "v")
        self.assertEqual(app.secret("SURELY_NOT_SET_ANYWHERE"), "")


class RateLimiterTest(unittest.TestCase):
    def test_limit_per_client(self):
        limiter = app.RateLimiter(2)
        self.assertTrue(limiter.allow("a"))
        self.assertTrue(limiter.allow("a"))
        self.assertFalse(limiter.allow("a"))
        self.assertTrue(limiter.allow("b"))

    def test_window_expires(self):
        limiter = app.RateLimiter(1)
        with mock.patch.object(app.time, "monotonic", return_value=1000.0):
            self.assertTrue(limiter.allow("a"))
            self.assertFalse(limiter.allow("a"))
        with mock.patch.object(app.time, "monotonic", return_value=1061.0):
            self.assertTrue(limiter.allow("a"))

    def test_bounds_client_table(self):
        limiter = app.RateLimiter(1)
        limiter.MAX_CLIENTS = 3
        for client in ("a", "b", "c", "d"):
            limiter.allow(client)
        self.assertEqual(list(limiter.hits.keys()), ["b", "c", "d"])


class PublicUrlTest(unittest.TestCase):
    def test_derived_from_headers(self):
        self.assertEqual(app.derive_public_url(None, None, "localhost:8080"), "http://localhost:8080")
        self.assertEqual(
            app.derive_public_url("roulette.example.com", "https", "app:8080"), "https://roulette.example.com"
        )
        self.assertEqual(app.derive_public_url(None, "https", "roulette.example.com"), "https://roulette.example.com")
        self.assertEqual(app.derive_public_url(None, "gopher", "x.example"), "http://x.example")

    def test_forged_host_is_ignored(self):
        for host in ('evil.example"><script>', "a b", "", None, "x" * 300):
            self.assertEqual(app.derive_public_url(None, None, host), "", host)

    def test_explicit_public_url_validation(self):
        self.assertEqual(app.safe_public_url("https://roulette.example.com/"), "https://roulette.example.com")
        for bad in ('https://x.example"><script>', "javascript:alert(1)", "https://x.example?a=1", ""):
            self.assertEqual(app.safe_public_url(bad), "", bad)


class HttpSecurityTest(unittest.TestCase):
    def test_rejects_disallowed_upstream_url(self):
        for url in ("http://makerworld.com/x", "https://evil.example/x", "https://127.0.0.1/x"):
            with self.assertRaises(ValueError):
                app.http(url)

    def test_redirect_handler_blocks_foreign_hosts(self):
        handler = app.SafeRedirectHandler()
        req = urllib.request.Request("https://makerworld.com/sitemaps/index.xml")
        for target in ("http://makerworld.com/x", "https://evil.example/x", "http://127.0.0.1/"):
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                handler.redirect_request(req, io.BytesIO(), 302, "Found", {}, target)
            ctx.exception.close()
        allowed = handler.redirect_request(req, io.BytesIO(), 302, "Found", {}, "/sitemaps/models.xml?page=1")
        self.assertEqual(allowed.full_url, "https://makerworld.com/sitemaps/models.xml?page=1")


class ServerTest(unittest.TestCase):
    """Starts the real handler on a free port."""

    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        cls.port = cls.server.server_address[1]
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def request(self, method, path, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        conn.request(method, path, headers=headers or {})
        resp = conn.getresponse()
        body = resp.read()
        conn.close()
        return resp, body

    def get(self, path, headers=None):
        return self.request("GET", path, headers=headers)

    def test_healthz(self):
        resp, body = self.get("/healthz")
        self.assertEqual((resp.status, body), (200, b"ok"))
        head_resp, head_body = self.request("HEAD", "/healthz")
        self.assertEqual((head_resp.status, head_body), (200, b""))

    def test_footer_shows_version(self):
        for source_url in (app.SOURCE_URL, ""):
            with mock.patch.object(app, "SOURCE_URL", source_url):
                resp, body = self.get("/")
            self.assertEqual(resp.status, 200)
            self.assertIn(f"Print Roulette {app.__version__}".encode(), body)
            self.assertNotIn(b"__VERSION__", body)

    def test_head_random_is_rejected(self):
        for path in ("/api/random?source=makerworld", "/api/daily"):
            resp, body = self.request("HEAD", path)
            self.assertEqual((resp.status, body), (405, b""), path)
            self.assertEqual(resp.getheader("Allow"), "GET")

    def test_manifest_is_served(self):
        resp, body = self.get("/manifest.webmanifest")
        self.assertEqual(resp.status, 200)
        self.assertTrue(resp.getheader("Content-Type").startswith("application/manifest+json"))
        manifest = json.loads(body)
        self.assertEqual(manifest["name"], "Print Roulette")

    def test_daily_endpoint(self):
        fake_daily = app.DailyPrint()
        fake_src = mock.Mock(key="makerworld", color="#00AE42", enabled=True, special=False)
        fake_src.name = "MakerWorld"
        fake_src.random.return_value = {
            "id": "1",
            "title": "Bench",
            "creator": "alice",
            "url": "https://makerworld.com/en/models/1-bench",
            "image": "https://makerworld.bblmw.com/bench.jpg",
        }
        with (
            mock.patch.object(app, "DAILY", fake_daily),
            mock.patch.object(app, "SOURCES", {"makerworld": fake_src}),
        ):
            resp1, body1 = self.get("/api/daily")
            resp2, body2 = self.get("/api/daily")
        self.assertEqual(resp1.status, 200)
        self.assertEqual(resp2.status, 200)
        self.assertEqual(json.loads(body1), json.loads(body2))
        self.assertEqual(fake_src.random.call_count, 1)
        self.assertTrue(resp1.getheader("Cache-Control").startswith("public"))

    def test_too_many_query_fields_returns_400(self):
        resp, body = self.get("/api/random?a=1&b=2&c=3&d=4&e=5&f=6")
        self.assertEqual(resp.status, 400)
        self.assertEqual(json.loads(body)["code"], "invalid_request")

    def test_sources(self):
        resp, body = self.get("/api/sources")
        self.assertEqual(resp.status, 200)
        sources = json.loads(body)
        self.assertEqual(
            [s["key"] for s in sources],
            ["makerworld", "printables", "cults", "thingiverse", "myminifactory", "nasa", "smithsonian"],
        )
        self.assertEqual([s["key"] for s in sources if s["special"]], ["nasa", "smithsonian"])

    def test_unknown_source(self):
        resp, body = self.get("/api/random?source=nope")
        self.assertEqual(resp.status, 404)
        self.assertEqual(json.loads(body)["code"], "unknown_source")

    def test_security_headers(self):
        resp, _ = self.get("/")
        self.assertIn("default-src 'none'", resp.getheader("Content-Security-Policy"))
        self.assertEqual(resp.getheader("X-Frame-Options"), "DENY")

    def test_index_uses_request_host_without_public_url(self):
        with mock.patch.object(app, "PUBLIC_URL", ""), mock.patch.object(app, "TRUST_PROXY", True):
            _, body = self.get("/", {"Host": "roulette.example.com", "X-Forwarded-Proto": "https"})
        self.assertIn(b'content="https://roulette.example.com/og.png"', body)
        self.assertNotIn(b"__PUBLIC_URL__", body)

    def test_index_uses_public_url_when_set(self):
        with mock.patch.object(app, "PUBLIC_URL", "https://fixed.example"):
            _, body = self.get("/", {"Host": "other.example"})
        self.assertIn(b'content="https://fixed.example/og.png"', body)

    def test_static_path_traversal_and_types(self):
        for path in ("/../app.py", "/%2e%2e/app.py", "/static/../../etc/passwd", "/fonts/OFL-manrope.txt%00.js"):
            resp, _ = self.get(path)
            self.assertEqual(resp.status, 404, path)
        resp, _ = self.get("/style.css")
        self.assertEqual(resp.status, 200)
        self.assertTrue(resp.getheader("Content-Type").startswith("text/css"))

    def test_index_is_private_without_public_url(self):
        with mock.patch.object(app, "PUBLIC_URL", ""):
            resp, _ = self.get("/")
        self.assertTrue(resp.getheader("Cache-Control").startswith("private"))
        with mock.patch.object(app, "PUBLIC_URL", "https://fixed.example"):
            resp, _ = self.get("/")
        self.assertTrue(resp.getheader("Cache-Control").startswith("public"))

    def test_busy_when_all_roll_slots_are_taken(self):
        slots = threading.BoundedSemaphore(1)
        slots.acquire()
        with mock.patch.object(app, "ROLL_SLOTS", slots):
            resp, body = self.get("/api/random?source=makerworld")
        self.assertEqual(resp.status, 503)
        self.assertEqual(json.loads(body)["code"], "busy")


class ContentSecurityPolicyTest(unittest.TestCase):
    def directive(self, name):
        csp = app.SECURITY_HEADERS["Content-Security-Policy"]
        parts = [p.strip().split() for p in csp.split(";") if p.strip()]
        return next(p[1:] for p in parts if p[0] == name)

    def test_img_src_has_no_wildcard(self):
        sources = self.directive("img-src")
        self.assertNotIn("https:", sources)
        self.assertNotIn("*", " ".join(sources))

    def test_every_image_host_is_allowed_in_img_src(self):
        sources = self.directive("img-src")
        for host in app.IMAGE_HOSTS:
            folder = app.IMAGE_PATHS.get(host, "")
            self.assertIn(f"https://{host}{folder}", sources)
            url = f"https://{host}{folder or '/'}x.png"
            self.assertEqual(app.safe_image(url), url)

    def test_shared_image_host_is_limited_to_a_folder(self):
        self.assertNotIn("https://raw.githubusercontent.com", self.directive("img-src"))
        self.assertNotIn("https://3d-api.si.edu", self.directive("img-src"))
        base = "https://raw.githubusercontent.com"
        for path in (
            "/evil/repo/master/x.png",
            "/nasa/NASA-3D-Resources-evil/x.png",
            "/nasa/NASA-3D-Resources/../../evil/x.png",
            "/nasa/NASA-3D-Resources/%2e%2e/%2E%2e/evil/x.png",
        ):
            self.assertIsNone(app.safe_image(base + path), path)
        self.assertIsNone(app.safe_image("https://3d-api.si.edu/other/x.jpg"))
        self.assertEqual(
            app.safe_image("https://3d-api.si.edu/content/document/3d_package:abc/scene-image-medium.jpg"),
            "https://3d-api.si.edu/content/document/3d_package:abc/scene-image-medium.jpg",
        )

    def test_embedder_policy(self):
        self.assertEqual(app.SECURITY_HEADERS["Cross-Origin-Embedder-Policy"], "credentialless")


class ClientAddressTest(unittest.TestCase):
    def client(self, xff, trust=True, hops=1, remote="192.0.2.1"):
        handler = app.Handler.__new__(app.Handler)
        handler.headers = {"X-Forwarded-For": xff} if xff is not None else {}
        handler.client_address = (remote, 12345)
        with mock.patch.object(app, "TRUST_PROXY", trust), mock.patch.object(app, "TRUSTED_PROXY_HOPS", hops):
            return handler.client()

    def test_last_entry_is_used(self):
        # The client may put anything in front; the proxy appends the real address at the end
        self.assertEqual(self.client("1.1.1.1, 203.0.113.9"), "203.0.113.9")
        self.assertEqual(self.client("9.9.9.9, 203.0.113.9"), "203.0.113.9")

    def test_spoofed_front_entries_count_as_one_client(self):
        limiter = app.RateLimiter(2)
        clients = [self.client(f"10.0.0.{i}, 203.0.113.9") for i in range(3)]
        self.assertEqual([limiter.allow(c) for c in clients], [True, True, False])

    def test_hops_from_the_end(self):
        self.assertEqual(self.client("6.6.6.6, 203.0.113.9, 10.0.0.2", hops=2), "203.0.113.9")
        self.assertEqual(self.client("203.0.113.9", hops=2), "192.0.2.1")  # too few entries

    def test_header_ignored_without_trust(self):
        self.assertEqual(self.client("203.0.113.9", trust=False), "192.0.2.1")
        self.assertEqual(self.client(None), "192.0.2.1")


class CultsRefillTest(unittest.TestCase):
    def make(self):
        cults = app.Cults.__new__(app.Cults)
        cults.user, cults.apikey, cults.enabled = "u", "k", True
        cults.lock = threading.Lock()
        cults.fill_lock = threading.Lock()
        cults.pools = {False: [], True: []}
        cults.used = {False: [], True: []}
        cults.last_call = None
        cults.paused_until = 0.0
        return cults

    def test_failure_pauses_refills(self):
        cults = self.make()
        calls = []

        def failing_fill(free):
            calls.append(free)
            cults.last_call = app.time.monotonic()
            raise RuntimeError("api down")

        cults.fill = failing_fill
        for _ in range(3):
            with self.assertRaises(RuntimeError):
                cults.random()
        self.assertEqual(len(calls), 1)  # pause after the error, no new calls
        self.assertGreater(cults.paused_until, app.time.monotonic())

    def test_empty_pool_is_not_refilled_on_every_request(self):
        cults = self.make()
        calls = []

        def empty_fill(free):
            calls.append(free)
            cults.last_call = app.time.monotonic()
            return 0

        cults.fill = empty_fill
        for _ in range(3):
            with self.assertRaises(RuntimeError):
                cults.random()
        self.assertEqual(len(calls), 3)  # one roll tries three weeks, the next ones wait

    def test_only_one_refill_at_a_time(self):
        cults = self.make()
        cults.fill_lock.acquire()  # another request is refilling
        cults.fill = mock.Mock(side_effect=AssertionError("must not refill"))
        with self.assertRaises(RuntimeError):
            cults.random()
        cults.fill.assert_not_called()

    def test_shown_models_do_not_repeat_until_the_pool_is_used_up(self):
        cults = self.make()
        cults.last_call = app.time.monotonic()  # no refill during the test
        cults.pools[False] = [{"url": f"https://cults3d.com/en/{i}"} for i in range(5)]
        urls = [cults.random()["url"] for _ in range(5)]
        self.assertEqual(len(set(urls)), 5)
        self.assertEqual(cults.pools[False], [])
        self.assertIn(cults.random()["url"], urls)  # nothing new left: an older one instead of an error

    def test_fill_reads_all_weeks_and_skips_known_models(self):
        cults = self.make()
        cults.used[False] = [{"url": "https://cults3d.com/en/old"}]

        def week(*names):
            return {"results": [{"name": n, "url": f"https://cults3d.com/en/{n}", "safe": True} for n in names]}

        answer = {"data": {"w0": week("a", "b"), "w1": week("old"), "w2": None, "w3": week("c"), "w4": week()}}
        with mock.patch.object(app, "http", return_value=json.dumps(answer)) as fake:
            cults.fill(False)
        variables = fake.call_args.args[1]["variables"]
        self.assertEqual(len([k for k in variables if k.startswith("a")]), app.Cults.WEEKS)
        self.assertEqual([m["title"] for m in cults.pools[False]], ["a", "b", "c"])


class MakerWorldTest(unittest.TestCase):
    API_ANSWER = {
        "id": 42,
        "title": "原名",
        "titleTranslated": "Nice model",
        "coverUrl": "https://makerworld.bblmw.com/makerworld/model/x.jpg",
        "designCreator": {"name": "maker"},
        "nsfw": False,
        "paidSetting": {"isPaid": False},
        "isPointRedeemable": False,
    }

    def make(self, answers):
        """MakerWorld with one sitemap page holding model 42; answers are returned by the API in turn."""
        mw = app.MakerWorld()
        mw.sitemap_pages = lambda: ["page"]
        mw.models_from_page = lambda url: [(42, "nice-model")]

        def fake_http(url, *args, **kwargs):
            answer = answers.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return json.dumps(answer)

        return mw, mock.patch.object(app, "http", side_effect=fake_http)

    def test_details_from_the_api(self):
        mw, patch = self.make([self.API_ANSWER])
        with patch:
            model = app.clean_model(mw.random())
        self.assertEqual(model["title"], "Nice model")
        self.assertEqual(model["creator"], "maker")
        self.assertEqual(model["image"], self.API_ANSWER["coverUrl"])
        self.assertEqual(model["url"], f"https://makerworld.com/{mw.LANG}/models/42-nice-model")

    def test_filters_apply(self):
        paid = {**self.API_ANSWER, "paidSetting": {"isPaid": True}}
        nsfw = {**self.API_ANSWER, "nsfw": True}
        gone = urllib.error.HTTPError("u", 404, "not found", None, io.BytesIO())
        mw, patch = self.make([paid, nsfw, gone, self.API_ANSWER])
        try:
            with patch:
                model = mw.random(free=True, safe=True)
        finally:
            gone.close()
        self.assertFalse(model["_paid"] or model["_nsfw"])

    def test_api_failure(self):
        down = urllib.error.URLError("down")
        mw, patch = self.make([down, down])
        with patch:
            with self.assertRaises(urllib.error.URLError):
                mw.random(free=False, safe=True)  # filters on: no unchecked model
            model = mw.random(free=False, safe=False)  # filters off: the link from the sitemap is enough
        self.assertEqual(model["title"], "Nice Model")
        self.assertIsNone(model["image"])

    def test_sitemap_ignores_foreign_hosts_and_cleanly_parses_attributes(self):
        mw = app.MakerWorld()
        index_xml = (
            "<loc>https://makerworld.com/sitemaps/models.xml?page=1</loc>"
            "<loc>https://evil.example/sitemaps/models.xml?page=2</loc>"
        )
        page_xml = (
            '<xhtml:link rel="alternate" href="https://makerworld.com/en/models/42-nice-model" />'
            "<loc>https://makerworld.com/en/models/99-other-model</loc>"
        )
        with mock.patch.object(app, "http", side_effect=[index_xml, page_xml]):
            pages = mw.sitemap_pages()
            self.assertEqual(pages, ["https://makerworld.com/sitemaps/models.xml?page=1"])
            self.assertEqual(mw.models_from_page(pages[0]), [(42, "nice-model"), (99, "other-model")])

    def test_models_page_cache_expires_and_skips_empty(self):
        mw = app.MakerWorld()
        url = "https://makerworld.com/sitemaps/models.xml?page=1"
        with (
            mock.patch.object(app.time, "monotonic", return_value=100.0),
            mock.patch.object(app, "http", return_value="<urlset/>"),
        ):
            self.assertEqual(mw.models_from_page(url), [])
        self.assertNotIn(url, mw.cache)

        xml_a = "<loc>https://makerworld.com/en/models/1-one</loc>"
        xml_b = "<loc>https://makerworld.com/en/models/2-two</loc>"
        with (
            mock.patch.object(app.time, "monotonic", return_value=100.0),
            mock.patch.object(app, "http", return_value=xml_a),
        ):
            self.assertEqual(mw.models_from_page(url), [(1, "one")])
        with (
            mock.patch.object(app.time, "monotonic", return_value=100.0 + app.DAY + 1),
            mock.patch.object(app, "http", return_value=xml_b),
        ):
            self.assertEqual(mw.models_from_page(url), [(2, "two")])


class PrintablesTest(unittest.TestCase):
    def test_handles_null_data_and_normal_model(self):
        src = app.Printables()
        with mock.patch.object(app, "http", return_value='{"data": null, "errors": [{"message": "err"}]}'):
            self.assertIsNone(src.exists(1))
        ok = {
            "data": {
                "print": {
                    "id": "12",
                    "name": "Cube",
                    "slug": "cube",
                    "nsfw": False,
                    "price": 0,
                    "premium": False,
                    "image": {"filePath": "media/a.jpg"},
                    "user": {"publicUsername": "maker"},
                }
            }
        }
        with mock.patch.object(app, "http", return_value=json.dumps(ok)):
            model = app.clean_model(src.exists(12))
        self.assertEqual(model["url"], "https://www.printables.com/model/12-cube")
        self.assertEqual(model["image"], "https://media.printables.com/media/a.jpg")


class ThingiverseTest(unittest.TestCase):
    def test_handles_missing_and_valid_response(self):
        src = app.Thingiverse()
        src.token = "tok"  # noqa: S105
        err = urllib.error.HTTPError("u", 404, "not found", None, io.BytesIO())
        try:
            with mock.patch.object(app, "http", side_effect=err):
                self.assertIsNone(src.exists(1))
        finally:
            err.close()
        ok = {
            "id": 5,
            "name": "Bracket",
            "thumbnail": "https://cdn.thingiverse.com/a.jpg",
            "creator": {"name": "alice"},
            "public_url": "https://www.thingiverse.com/thing:5",
            "is_nsfw": False,
        }
        with mock.patch.object(app, "http", return_value=json.dumps(ok)):
            model = app.clean_model(src.exists(5))
        self.assertEqual(model["title"], "Bracket")
        self.assertEqual(model["image"], "https://cdn.thingiverse.com/a.jpg")


class RandomIdProbeTest(unittest.TestCase):
    def test_failed_probe_uses_short_retry_window(self):
        src = app.Printables()
        done = threading.Event()

        def failing_probe():
            try:
                raise RuntimeError("boom")
            finally:
                done.set()

        src.probe_max = failing_probe
        with mock.patch.object(app.time, "monotonic", return_value=100.0):
            src.probe_in_background()
            self.assertTrue(done.wait(2))
        self.assertEqual(src.next_probe, 1000.0)


class MyMiniFactoryTest(unittest.TestCase):
    ITEM = {
        "id": 7,
        "name": "Dragon",
        "url": "https://www.myminifactory.com/object/3d-print-dragon-7",
        "status_name": "approved",
        "visibility_name": "public",
        "designer": {"name": "Ann"},
        "images": [
            {"is_primary": False, "standard": {"url": "https://assets.myminifactory.com/b.jpg"}},
            {"is_primary": True, "standard": {"url": "https://assets.myminifactory.com/a b.jpg"}},
        ],
    }

    def source(self):
        with mock.patch.dict(os.environ, {"MYMINIFACTORY_KEY": "k&y"}):
            return app.MyMiniFactory()

    def test_disabled_without_key(self):
        with mock.patch.dict(os.environ, {"MYMINIFACTORY_KEY": "", "MYMINIFACTORY_KEY_FILE": ""}):
            self.assertFalse(app.MyMiniFactory().enabled)

    def test_model(self):
        model = self.source().model(self.ITEM)
        self.assertEqual(app.clean_model(model)["image"], "https://assets.myminifactory.com/a%20b.jpg")
        self.assertEqual((model["creator"], model["_paid"]), ("Ann", False))
        self.assertTrue(self.source().model({**self.ITEM, "price": {"value": "4.99"}})["_paid"])

    def test_skips_prints_pdfs_and_hidden_objects(self):
        for change in (
            {"url": "https://www.myminifactory.com/prints/7"},
            {"name": "Bestiary (PDF)"},
            {"visibility_name": "private"},
            {"status_name": None},
        ):
            self.assertIsNone(self.source().model({**self.ITEM, **change}), change)

    def test_fill_uses_total_and_filters_paid(self):
        src = self.source()
        paid = {**self.ITEM, "url": self.ITEM["url"] + "1", "price": {"value": "1"}}
        answer = json.dumps({"total_count": 40, "items": [self.ITEM, paid]})
        with mock.patch.object(app, "http", return_value=answer) as call:
            self.assertEqual(src.random(free=True)["url"], self.ITEM["url"])
        self.assertIn("key=k%26y", call.call_args.args[0])
        self.assertEqual(src.total, 40)
        self.assertEqual(src.random(free=False)["url"], paid["url"])


class NasaTest(unittest.TestCase):
    TREE = [
        {"type": "blob", "path": "3D Printing/Cassini/Cassini.stl", "size": 1},
        {"type": "blob", "path": "3D Printing/Cassini/Cassini.png", "size": 1},
        {"type": "blob", "path": "3D Printing/Cassini/A part.png", "size": 1},
        {"type": "blob", "path": "3D Printing/No Model/No Model.png", "size": 1},
        {"type": "blob", "path": "3D Models/Other/Other.stl", "size": 1},
    ]

    def test_only_printable_models_and_one_call_a_day(self):
        src = app.Nasa()
        with mock.patch.object(app, "http", return_value=json.dumps({"tree": self.TREE})) as call:
            model = app.clean_model(src.random())
            src.random()
        self.assertEqual(call.call_count, 1)
        self.assertEqual(len(src.models), 1)
        self.assertTrue(model["image"].endswith("/3D%20Printing/Cassini/Cassini.png"))
        self.assertTrue(model["url"].endswith("/tree/master/3D%20Printing/Cassini"))

    def test_old_list_stays_available_while_reloading(self):
        src = app.Nasa()
        old = {"id": "old", "title": "old", "image": None, "creator": "NASA", "url": "https://github.com/x"}
        src.models = [old]
        started, release = threading.Event(), threading.Event()

        def slow(_url):
            started.set()
            release.wait(5)
            return json.dumps({"tree": self.TREE})

        with mock.patch.object(app, "http", side_effect=slow) as call:
            loader = threading.Thread(target=src.random)
            loader.start()
            self.assertTrue(started.wait(5))
            try:
                self.assertEqual(src.random()["id"], "old")
            finally:
                release.set()
                loader.join(5)
            self.assertEqual(src.random()["id"], "Cassini")
        self.assertEqual(call.call_count, 1)

    def test_first_rolls_wait_for_one_call(self):
        src = app.Nasa()
        started, release, results = threading.Event(), threading.Event(), []

        def slow(_url):
            started.set()
            release.wait(5)
            return json.dumps({"tree": self.TREE})

        with mock.patch.object(app, "http", side_effect=slow) as call:
            rolls = [threading.Thread(target=lambda: results.append(src.random()["id"])) for _ in range(3)]
            for thread in rolls:
                thread.start()
            self.assertTrue(started.wait(5))
            release.set()
            for thread in rolls:
                thread.join(5)
        self.assertEqual(results, ["Cassini"] * 3)
        self.assertEqual(call.call_count, 1)

    def test_failure_pauses_calls(self):
        src = app.Nasa()
        with mock.patch.object(app, "http", side_effect=OSError("down")) as call:
            for _ in range(2):
                with self.assertRaises(RuntimeError):
                    src.random()
        self.assertEqual(call.call_count, 1)


class SmithsonianTest(unittest.TestCase):
    ROWS = [
        {
            "title": "Hatch, Crew, Apollo 11",
            "content": {"model_url": "3d_package:e7514eea-3f12-490d-a2d0-999f2a1a70f7"},
        },
        {
            "title": "Duplicate entry",
            "content": {"model_url": "3d_package:e7514eea-3f12-490d-a2d0-999f2a1a70f7"},
        },
        {
            "title": "",
            "content": {"model_url": "3d_package:11111111-1111-1111-1111-111111111111"},
        },
        {
            "title": "Bad package id",
            "content": {"model_url": "3d_package:../evil"},
        },
    ]

    def test_parses_unique_valid_models_and_caches_for_a_day(self):
        src = app.Smithsonian()
        with mock.patch.object(app, "http", return_value=json.dumps({"rows": self.ROWS})) as call:
            model = app.clean_model(src.random())
            src.random()
        self.assertEqual(call.call_count, 1)
        self.assertEqual(len(src.models), 1)
        self.assertEqual(model["title"], "Hatch, Crew, Apollo 11")
        uid = "e7514eea-3f12-490d-a2d0-999f2a1a70f7"
        self.assertEqual(model["url"], f"https://3d.si.edu/object/3d/{uid}")
        self.assertEqual(
            model["image"],
            f"https://3d-api.si.edu/content/document/3d_package:{uid}/scene-image-medium.jpg",
        )


class DailyPrintTest(unittest.TestCase):
    def make_source(self, key, fail=False, title="Model"):
        src = mock.Mock(key=key, color="#123456", enabled=True, special=False)
        src.name = key.title()
        if fail:
            src.random.side_effect = RuntimeError("down")
        else:
            src.random.return_value = {
                "id": "1",
                "title": title,
                "creator": "maker",
                "url": f"https://makerworld.com/en/models/1-{key}",
                "image": None,
            }
        return src

    def test_caches_for_same_day_and_refreshes_next_day(self):
        daily = app.DailyPrint()
        src = self.make_source("makerworld")
        with mock.patch.object(daily, "today", return_value="2026-12-27"):
            first = daily.get({"makerworld": src})
            second = daily.get({"makerworld": src})
        self.assertEqual(first, second)
        self.assertEqual(first["date"], "2026-12-27")
        self.assertEqual(src.random.call_count, 1)
        src.random.assert_called_with(free=True, safe=True)

        with mock.patch.object(daily, "today", return_value="2026-12-28"):
            third = daily.get({"makerworld": src})
        self.assertEqual(third["date"], "2026-12-28")
        self.assertEqual(src.random.call_count, 2)

    def test_falls_back_to_working_platform_and_pauses_if_all_fail(self):
        daily = app.DailyPrint()
        broken = self.make_source("a", fail=True)
        ok = self.make_source("b", title="Backup")
        hit = daily.get({"a": broken, "b": ok})
        self.assertEqual(hit["title"], "Backup")

        daily_fail = app.DailyPrint()
        only_broken = self.make_source("a", fail=True)
        for _ in range(2):
            with self.assertRaises(RuntimeError):
                daily_fail.get({"a": only_broken})
        self.assertEqual(only_broken.random.call_count, 1)


if __name__ == "__main__":
    unittest.main()
