# deClaude: block Anthropic crawlers and Claude agents

The documentation site at <https://homelab2.e-whisper.com/> blocks Anthropic crawler, training, and agent traffic. The defence has three layers: robots/TDM declarations, an edge middleware on Cloudflare Pages, and Cloudflare's existing edge protection. No Cloudflare WAF or other paid feature is used.

## What is enabled

| Layer | File / setting | Behaviour |
| --- | --- | --- |
| Crawler policy | `docs/robots.txt` | Disallows `ClaudeBot`, `Claude-SearchBot`, `Claude-User`, `Claude-Web`, and `anthropic-ai` |
| TDM reservation | `docs/.well-known/tdmrep.json` | Served at `/.well-known/tdmrep.json` |
| Edge blocking | `functions/_middleware.js` | Returns `403` when the User-Agent or client IP matches the block list |
| Existing edge protection | Cloudflare Managed Content and edge bot protection | Cloudflare prepends its managed `robots.txt` rules; some Claude User-Agents are blocked before the Pages Function runs |

The repository also carries the repository-level no-claude guard files (`.claude/`, `CLAUDE.md`, `.no-claude/`). This page covers the docs-site layer.

## Why `exclude_docs` is needed

MkDocs excludes dotfiles (`.*`) by default, so the `.well-known` directory never reached `site/` and `/.well-known/tdmrep.json` returned 404. `mkdocs.yml` re-includes it:

```yaml
exclude_docs: |
  !.well-known/
  !.well-known/tdmrep.json
```

After `mkdocs build --strict`, confirm that `site/.well-known/tdmrep.json` exists. Do not edit files under `site/` directly: `site/` is build output and is ignored by git.

## Edge middleware

Cloudflare Pages runs `functions/_middleware.js` on every request, including requests for static files. It:

- blocks any case-insensitive `User-Agent` containing `claudebot`, `claude-searchbot`, `claude-user`, `claude-web`, `anthropic-ai`, or `claude-agent`;
- blocks a `CF-Connecting-IP` that falls in any of the configured IPv4 CIDR ranges;
- returns `403 Forbidden` with `cache-control: no-store` and `x-robots-tag: noindex, nofollow`.

The IP prefixes are merged from the official [Anthropic crawler list](https://claude.com/crawling/bots.json) and the [SAIL well-known document](https://claude.com/.well-known/sail). The snapshot in `functions/_middleware.js` (2026-12-26) contains 83 collapsed IPv4 prefixes. `sail.toml` declares `expires_after = 3600`, so the IP list must be refreshed periodically; UA blocking is not affected by IP changes.

Pages Functions requests count against the Workers Free plan quota (about 100,000 requests per day). The middleware runs on every request, so this quota applies to normal site traffic as well.

## Deployment and verification

The Cloudflare Pages project is `homelab2`, connected to the GitHub mirror. Pushing to `master` triggers a production build; other branches trigger preview builds. The project settings (documented in [Updating documentation](updating-documentation.md)) are:

| Setting | Value |
| --- | --- |
| Build command | `pip install uv && uv run --frozen --only-group docs mkdocs build --strict` |
| Build output directory | `site` |
| Production branch | `master` |

Verify the deployed site:

```bash
curl -s https://homelab2.e-whisper.com/robots.txt | grep -A2 ClaudeBot
curl -s -o /dev/null -w '%{http_code}\n' https://homelab2.e-whisper.com/.well-known/tdmrep.json
curl -s -o /dev/null -w '%{http_code}\n' -A 'ClaudeBot/1.0' https://homelab2.e-whisper.com/
curl -s -o /dev/null -w '%{http_code}\n' -A 'Claude-User/1.0' https://homelab2.e-whisper.com/
curl -s -o /dev/null -w '%{http_code}\n' -A 'Mozilla/5.0' https://homelab2.e-whisper.com/
```

Expected: `200` for `tdmrep.json` and a normal browser User-Agent; `403` for every Claude User-Agent. On 2026-12-26 all six blocked User-Agents returned `403`; `Claude-User` and `Claude-Agent` were handled by the Pages Function, while the others were already blocked at the Cloudflare edge.

Local checks before deploying:

1. Run `mkdocs build --strict` and confirm `site/robots.txt` and `site/.well-known/tdmrep.json`.
2. Test the middleware logic with representative User-Agents, blocked IPs, and CIDR boundaries.
3. Push to a topic branch first if you need a preview deployment; merge to `master` to publish.

## Maintenance

- Refresh the IP snapshot when `sail.toml` changes: merge `bots.json` and `sail.toml`, collapse overlapping prefixes, update the array in `functions/_middleware.js`, and deploy.
- Keep the `exclude_docs` negation; removing it makes `tdmrep.json` disappear from the built site again.
- Verify the live responses after each Pages deployment; the Pages Functions deployment is part of the site build, not a separate WAF rule.

## References

- [Anthropic crawler list](https://claude.com/crawling/bots.json)
- [Anthropic SAIL well-known](https://claude.com/.well-known/sail)
- [Cloudflare Pages Functions middleware](https://developers.cloudflare.com/pages/functions/middleware/)
- [MkDocs configuration: exclude_docs](https://www.mkdocs.org/user-guide/configuration/#exclude_docs)
- [Updating documentation](updating-documentation.md)
