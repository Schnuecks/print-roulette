<p align="center"><img src="static/logo.svg" width="96" alt="Print Roulette"></p>

# Print Roulette

**English** · [Deutsch](README.de.md)

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.15-3776AB?logo=python&logoColor=white" alt="Python 3.15">
  <img src="https://img.shields.io/badge/dependencies-none-4C9A2A" alt="No dependencies">
  <a href="https://github.com/Schnuecks/print-roulette/pkgs/container/print-roulette"><img src="https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white" alt="Docker ready"></a>
  <img src="https://img.shields.io/badge/platform-amd64%20%7C%20arm64-E4572E" alt="Platform amd64 | arm64">
  <a href="https://github.com/Schnuecks/print-roulette/actions/workflows/ci.yml"><img src="https://github.com/Schnuecks/print-roulette/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/Schnuecks/print-roulette/actions/workflows/zap.yml"><img src="https://github.com/Schnuecks/print-roulette/actions/workflows/zap.yml/badge.svg" alt="ZAP scan"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-4C9A2A" alt="License AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/maintained-yes-4C9A2A" alt="Maintained">
</p>

Spin the wheel and discover a random 3D print. Print Roulette picks a model from
**MakerWorld**, **Printables**, **Cults3D**, **Thingiverse** or **MyMiniFactory** and links
straight to its page, for the evenings when you want to print something but don't know what.

<p align="center">
  <img src="docs/screenshots/desktop-dark.png" width="640" alt="Print Roulette with the prize wheel, a result and the history">
  &nbsp;
  <img src="docs/screenshots/mobile-light.png" width="200" alt="Print Roulette on a phone in light mode">
</p>

## Features

- **Prize wheel** in the platform colours: spin for a random platform, click a segment or button
  to roll on one platform directly, or toggle individual platforms on and off the wheel
- **Special fields** in gold, can be switched off: 7 is the jackpot (three models, pick one), ? is
  the joker (a model with an extra task), 0 is a blank with a free spin, the star is a printable
  model from NASA, and the museum icon is an Open Access model from the Smithsonian (both can also
  be rolled directly); a legend below the wheel explains them
- **Challenge mode:** optionally attach a random extra task (16 tasks in total) to every roll
- **Daily print:** one shared free, SFW model per UTC day for all visitors, cached in memory
- **Synthetic wheel sound & confetti:** clicks as each segment passes the pointer, with a small
  fanfare on jackpot, NASA and Smithsonian (can be muted in the top bar; confetti respects
  “reduce motion”)
- **Saved list & sharing:** bookmark models in your browser for later and share results (including
  any challenge task) via the Web Share API or clipboard
- **Preview image, title and creator** wherever the platform provides them; every result
  links to the original model page
- **Filters** for free models only and for hiding NSFW content (on by default)
- **History** of the last twelve rolls, stored only in your own browser
- **Roll again** the same way as last time, with the button below the card or the space bar
- **Six languages:** English, German, French, Spanish, Italian and Dutch; the browser language is
  used by default, the choice is remembered
- **No database, no login, no tracking:** nothing is stored on the server
- **Light and dark mode**, installable on phone home screens (web app manifest), respects “reduce
  motion”
- **Small container:** standard library only, runs as a non-root user with a read-only file
  system and a built-in health check

## Platforms

| Platform | Source | Access | Free filter | NSFW filter |
|---|---|---|---|---|
| MakerWorld | public sitemaps, details from the website's model API | none | ✓ | ✓ |
| Printables | public GraphQL API, random model ID | none | ✓ | ✓ |
| Cults3D | official GraphQL API, five random weeks since 2014 | nickname + API key | ✓ | ✓ |
| Thingiverse | official REST API, random model ID | app token | always free | ✓ |
| MyMiniFactory | official REST API, random page of the search | API key | ✓ | – |
| NASA (special field) | [public GitHub repository](https://github.com/nasa/NASA-3D-Resources) | none | always free | nothing to filter |
| Smithsonian (special field) | [Smithsonian 3D Open Access API](https://3d.si.edu/) (CC0 STL) | none | always free | nothing to filter |

Platforms without access are greyed out and left off the wheel.

## Quick start

```yaml
services:
  print-roulette:
    image: ghcr.io/schnuecks/print-roulette:latest
    container_name: print-roulette
    restart: unless-stopped
    read_only: true
    cap_drop: [ALL]
    ports:
      - "8080:8080"
    environment:
      # PUBLIC_URL: https://roulette.example.com   # optional, otherwise taken from the request
      CULTS_USER: your-cults-nickname
      CULTS_API_KEY_FILE: /run/secrets/cults_api_key
      THINGIVERSE_TOKEN_FILE: /run/secrets/thingiverse_token
      MYMINIFACTORY_KEY_FILE: /run/secrets/myminifactory_key
    secrets:
      - cults_api_key
      - thingiverse_token
      - myminifactory_key

secrets:
  cults_api_key:
    file: ./secrets/cults_api_key.txt
  thingiverse_token:
    file: ./secrets/thingiverse_token.txt
  myminifactory_key:
    file: ./secrets/myminifactory_key.txt
```

```bash
docker compose up -d
```

Then open http://localhost:8080. Without Docker: `python app.py` (Python 3.12 or newer, no packages
needed).

### Getting access

- **Cults3D:** create a read-only API key at [cults3d.com/en/api/keys](https://cults3d.com/en/api/keys).
  The username is your Cults nickname.
- **Thingiverse:** create an app at [thingiverse.com/developers](https://www.thingiverse.com/developers)
  (type “Web App”) and use its *App Token*.
- **MyMiniFactory:** log in, open the [developer page](https://www.myminifactory.com/pages/for-developers)
  and register an app:
  - *Name* and *client key*: anything, e.g. `Print Roulette` and `print_roulette`
  - *Homepage URL* and *Redirect URI*: the address of your instance; the redirect is never used,
    because Print Roulette has no login

  Then **generate the API key in the app and switch it on**. It is a separate value: the client
  key and the client secret do not work here (`401 Invalid API key`). Put the key into
  `MYMINIFACTORY_KEY` or a file for `MYMINIFACTORY_KEY_FILE`. Please read the
  [API guidelines](https://www.myminifactory.com/pages/api-guidelines) first.

Leave out the variables and secrets of platforms you do not use.

**Behind a reverse proxy with custom error pages**, leave `/api/` out of them. The page reads
the JSON error responses of the API to show messages in the chosen language.

Docker secrets are mounted with the permissions of the file on the host. If the container
cannot read them, run it with your user (`user: "1000:1000"`) or make the files readable.

## Configuration

Every variable holding a credential can also be given as `NAME_FILE`, pointing to a file.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | Port inside the container |
| `PUBLIC_URL` | – (from the request) | Public address for the link preview image, recommended. If empty, it is taken from the request (`Host`, behind a proxy `X-Forwarded-Host`/`-Proto`) |
| `CULTS_USER`, `CULTS_API_KEY` | – | Cults3D access |
| `THINGIVERSE_TOKEN` | – | Thingiverse app token |
| `MYMINIFACTORY_KEY` | – | MyMiniFactory API key |
| `MW_LANG` | `en` | Language of MakerWorld links (`en`, `de`, …) |
| `RATE_PER_MINUTE` | `30` | Rolls per IP and minute |
| `TRUST_PROXY` | `0` | Set `1` behind a reverse proxy: clients are then counted by `X-Forwarded-For` and the link preview uses `X-Forwarded-Host`/`-Proto` |
| `TRUSTED_PROXY_HOPS` | `1` | Number of proxies in front of the app; the client address is taken that many entries from the end of `X-Forwarded-For` |
| `MAX_ROLLS` | `8` | Rolls handled at the same time; further requests get a short “busy” message |
| `USER_AGENT` | `PrintRoulette/<version> (+PUBLIC_URL or project URL)` | User agent for requests to the platforms |
| `SOURCE_URL` | `https://github.com/Schnuecks/print-roulette` | Link to the source code in the footer; empty hides it |
| `PRINTABLES_MAX_ID`, `THINGIVERSE_MAX_ID` | built in | Starting point for the highest model ID; the app probes upwards once a day |

## How it stays friendly to the platforms

- MakerWorld: the sitemap index is fetched at most once a day, sitemap pages are cached;
  one request per roll for image, creator and filters.
- Cults3D: at most one API call every three minutes, results are kept in a pool, well
  below the daily limit. Each model is shown once before the pool repeats itself.
- MyMiniFactory: normally at most one API call per minute with 20 entries, kept in a pool as well.
- NASA and Smithsonian: each catalog is loaded once a day.
- Daily print: rolled at most once per UTC day and cached in memory for all visitors.
- Printables and Thingiverse: one request per roll, plus a short daily probe for new IDs.
- Every request identifies itself with an honest user agent.

## Security

- Links and images reach the browser only if they use HTTPS and point to known hosts of
  the platforms.
- Strict Content Security Policy without inline code, plus the usual protective headers.
- Rate limit per IP, responses from the platforms are capped at 8 MB, error details stay in
  the log.
- Fonts are served locally; apart from the platforms' preview images the page loads nothing
  from third parties.
- CI checks the code with Ruff (including security rules) and scans the image with Trivy.
- Every change also runs an OWASP ZAP baseline scan against the running container.
- Before the first release, an AI-assisted security review checked the rate limit, the proxy
  handling and the calls to the platforms; the findings are fixed in versions 0.5.1 and 0.5.2
  (see the [changelog](CHANGELOG.md)).

What changed in each version is listed in the [CHANGELOG](CHANGELOG.md).

## How it's built

Print Roulette is developed with the help of an AI coding assistant. I define the features and
behaviour, review the changes and test them on my own server. Nothing is released without
passing the automated checks: the test suite and a security scan of the container image.

## Support

Print Roulette is free and stays free. If it found you a nice print, you can buy me a coffee
on Ko-fi; it keeps the project going. Thank you!

<p>
  <a href="https://ko-fi.com/schnuecks"><img src="https://ko-fi.com/img/githubbutton_sm.svg" alt="Support me on Ko-fi"></a>
</p>

## Feedback

Bug reports and ideas are welcome as [GitHub issues](https://github.com/Schnuecks/print-roulette/issues).
Security problems please report privately, see [SECURITY.md](SECURITY.md).

## License

Copyright (C) 2026 Schnuecks

Print Roulette is free software under the
[GNU Affero General Public License, version 3 or later](LICENSE) (AGPL-3.0-or-later). You
may use, modify and share it.

If you distribute a modified version or offer it to others over a network, you must make
the source code of your version available to them under the same license. The “Source
code on GitHub” link in the footer does that for this version; for your own version,
point it to your source code with `SOURCE_URL`.

The program is provided without any warranty. See the [license](LICENSE) for details.
The fonts Playfair Display and Manrope in `static/fonts/` are under the SIL Open Font
License (see the `OFL-*.txt` files there); Print Roulette serves them itself, so the page
loads no fonts from Google or other servers.

Print Roulette is an independent hobby project and not affiliated with MakerWorld,
Printables, Cults3D or Thingiverse. Models and images belong to their platforms and
creators.
