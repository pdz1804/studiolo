# Git history privacy sweep: studiolo (read-only)

Scope: all 8 commits reachable from `git rev-list --all` (main ae7a54c; origin/main and 4 `worktree-agent-*` branches all point at 98d4a26, an ancestor of main). No tags. 574 objects, 336 distinct paths ever committed. Nothing was modified.

Method: gitleaks 8.28.0 (`git --log-opts=--all`, 8 commits, 9.46 MB scanned) plus regex sweeps over every added line of `git log --all -p` (61.5k lines) for keys, emails, phones, local paths, personal names, URLs, IPs and base64 images; blob-size listing; manual look at screenshots.

| # | Finding | Severity | Where | Recommended fix |
|---|---|---|---|---|
| 1 | gitleaks: no leaks in full history. Regex sweep for sk-, AKIA, ghp_, AIza, xox, BEGIN PRIVATE KEY, password/token/secret assignments: zero hits. No dotenv, session.token, .db, keychain, key/pem files ever committed (`.gitignore` covers them) | OK | all 8 commits | None |
| 2 | Commit metadata: 8/8 commits author and committer are the owner's GitHub identity (pdz1804, owner's gmail address); all 8 end with the Co-authored-by trailer for the owner's real name and same gmail address. No Claude/Anthropic trailers, no other identities | OWNER-ACCEPTED | every commit | None |
| 3 | "Phu Nguyen, HCMC, VN" footer in UI and screenshots; `Copyright (c) 2026 Nguyen Quang Phu` in LICENSE; repo URL github.com/pdz1804/studiolo in a User-Agent string | OWNER-ACCEPTED | LICENSE, frontend footer, screenshots | None |
| 4 | Other email-shaped strings are test fixtures only (`pw@example.com`, `pw@site.test`, `user:pw@...` in SSRF/redaction tests). No phone numbers (hits were only IPs such as public example 93.184.216.34, 10.x/192.168 test addresses, 127.0.0.1) | OK | backend/tests | None |
| 5 | No absolute local paths of the machine user (no `C:\Users\...`, `D:\FPT`, `D:\PDZ`, `/Users/...`). Only `D:\Studiolo\vault` appears, as mock UI sample data in concept HTML | OK | concept/*.html | None |
| 6 | No private people's names, no Nuskin/FSoft/FPT client names. Only "Zalo-to-self" as a generic habit phrase in the PRD and the sample note "Đại học Bách Khoa" (public institution) in screenshots | OK | plans/.../prd.md, screens-05b | None |
| 7 | 9 distinct `https://claude.ai/artifact/<id>` links (private artifacts: concept, gallery, 02/07 directions, side-by-side, PRD). Not secret, but they will 404 for outsiders and show the artifact workflow | SHOULD-FIX (low) | HEAD: `concept/directions/studiolo-02-vs-07.html` lines 40-41; `plans/261202-1112-.../phase-02-impeccable-design.md` lines 21-30, 40; `plans/.../plan.md` line 15; also in earlier commits | Remove from HEAD in a forward commit, or accept. History rewrite not needed (IDs grant no access unless shared). If zero trace is wanted: `git filter-repo --replace-text` with `regex:https://claude\.ai/artifact/[A-Za-z0-9]+==>(private artifact link removed)` (changes all hashes, needs force-push) |
| 8 | 16 PNG screenshots (plans/.../reports/screens-05b/) and 2 concept HTML files embedding base64 JPEG mockups. Two screenshots opened: seeded sample notes (ByteTrack, Đồng Nai, phở, lãi kép) and the owner footer; no real personal data. The base64 JPEGs are design-direction mockups (judged from context, not individually viewed) | OK | screens-05b/, concept/directions/*.html | None. Optional: owner glances at the two concept HTML files |
| 9 | Large blobs: `concept/directions/studiolo-02-vs-07.html` 2.8 MB, `concept/directions/studiolo-directions.html` 2.4 MB (embedded base64), `.claude/skills/impeccable/scripts/data/font-index.json` 1.1 MB, `live-browser.js` 567 KB. Pack 6.7 MiB total. No archives, DB files, node_modules or virtualenvs | SHOULD-FIX (low, hygiene) | the four paths at ae7a54c | Not a privacy issue; can leave as is |
| 10 | Vendored Apache-2.0 impeccable skill (v0.1.34) and 5 agents are listed in THIRD_PARTY_NOTICES.md, but no Apache-2.0 license text or upstream NOTICE ships in the vendored folder (only `license: Apache 2.0` in SKILL.md frontmatter) | SHOULD-FIX | `.claude/skills/impeccable/` at HEAD | Add the Apache-2.0 text (`.claude/skills/impeccable/LICENSE`, from github.com/pbakaus/impeccable) plus any upstream NOTICE. Forward commit |
| 11 | `.claude/skills/impeccable/scripts/modern-screenshot.umd.js` (minified third-party library) is vendored and not listed in THIRD_PARTY_NOTICES.md; `font-index.json` provenance also unlisted | SHOULD-FIX | `.claude/skills/impeccable/scripts/` at HEAD | Add rows with source and license (verify the license first). Forward commit |
| 12 | `.claude/settings.local.json` gitignored and never committed; `.claude/` holds only impeccable skill and agents | OK | git ls-tree | None |

## Verdict reasoning

No secret, credential, private personal data or machine-identifying path exists anywhere in history, so no history rewrite is required. Remaining items are forward-fix polish (private artifact links, Apache license text, third-party notice rows).

Pre-flip checklist: (a) fix #10 and #11 in one commit; (b) decide on #7; (c) after publishing, re-run gitleaks on a fresh clone.
