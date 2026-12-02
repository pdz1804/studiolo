"""Build the 02-vs-07 comparison page from screenshots (embedded as JPEG data URIs)."""
import base64, sys
from pathlib import Path

SHOTS = Path(sys.argv[1])
OUT = Path(sys.argv[2])
LINK_02, LINK_07 = sys.argv[3], sys.argv[4]

PAIRS = [
    ("Library", "Collections rail, a searchable list with snippets, and the full note. Light theme.", "library-l"),
    ("Library at night", "The same screen in the dark theme.", "library-d"),
    ("Board + task panel", "Click any card: every field, the checklist, the notes behind it, the agent run, comments, and Edit / Duplicate / Delete.", "board-panel-l"),
    ("Board + task panel, dark", "", "board-panel-d"),
    ("Every field of a note", "The Details tab: source, snapshot, dates, who wrote it, linked tasks, citations and the vault file.", "details-l"),
    ("Agents and their full spec", "System agents are read-only (Duplicate to edit); yours can be edited and deleted.", "agents-d"),
    ("Ctrl K: find or do anything", "Search every note, task, agent, skill and chat, or run an action.", "palette-l"),
]


def img(name: str) -> str:
    return "data:image/jpeg;base64," + base64.b64encode((SHOTS / f"{name}.jpg").read_bytes()).decode()


rows = "".join(f'''
<section class="pair"><h2>{t}</h2>{f'<p class="cap">{c}</p>' if c else ''}
  <div class="two"><figure><figcaption><b>02</b> Vở Ô Li Notebook</figcaption><img loading="lazy" src="{img('notebook-' + k)}" alt="02 Vở Ô Li: {t}"></figure>
  <figure><figcaption><b>07</b> Espresso Atelier</figcaption><img loading="lazy" src="{img('atelier-' + k)}" alt="07 Espresso Atelier: {t}"></figure></div></section>''' for t, c, k in PAIRS)

page = f'''<title>Studiolo 02 vs 07</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;600;800&display=swap">
<style>
/* Layout: one column of side-by-side pairs; the two live concepts are one click away at the top. */
:root{{--bg:#f4f4f2;--card:#ffffff;--fg:#17171a;--muted:#5d5d63;--line:#dcdcd8;--a02:#5b3fc4;--a07:#8a5a1c;--ui:"Schibsted Grotesk",system-ui,sans-serif}}
@media (prefers-color-scheme:dark){{:root:not([data-theme="light"]){{--bg:#121214;--card:#1b1b1f;--fg:#ececef;--muted:#a3a3ab;--line:#2e2e34;--a02:#a995ff;--a07:#e2b06a;color-scheme:dark}}}}
:root[data-theme="dark"]{{--bg:#121214;--card:#1b1b1f;--fg:#ececef;--muted:#a3a3ab;--line:#2e2e34;--a02:#a995ff;--a07:#e2b06a;color-scheme:dark}}
*{{box-sizing:border-box}}
body{{background:var(--bg);color:var(--fg);font:16px/1.55 var(--ui);margin:0;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px));padding-block:28px 40px}}
main{{max-width:1500px;margin:0 auto}}
h1{{font-size:clamp(30px,4vw,44px);font-weight:800;letter-spacing:-.02em;margin:0 0 8px;text-wrap:balance}}
.lede{{color:var(--muted);max-width:68ch;margin:0 0 18px}}
.open{{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:12px;margin-bottom:10px}}
.open a{{display:grid;gap:4px;padding:16px 18px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--fg);text-decoration:none}}
.open a:hover{{border-color:var(--muted)}}
.open b{{font-size:20px}} .open span{{color:var(--muted);font-size:14.5px}}
.open .o2 b{{color:var(--a02)}} .open .o7 b{{color:var(--a07)}}
.same{{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 18px;margin:18px 0 8px;max-width:980px}}
.same h2{{font-size:18px;margin:0 0 8px}}
.same ul{{margin:0;padding-left:20px;display:grid;gap:4px}}
.pair{{margin-top:34px}}
.pair h2{{font-size:22px;margin:0 0 4px;letter-spacing:-.01em}}
.cap{{color:var(--muted);margin:0 0 12px;max-width:72ch}}
.two{{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}}
figure{{margin:0;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}}
figcaption{{padding:9px 14px;font-size:14.5px;border-bottom:1px solid var(--line)}}
figure:first-child figcaption b{{color:var(--a02)}} figure:last-child figcaption b{{color:var(--a07)}}
figure img{{display:block;width:100%;height:auto}}
.mob{{display:grid;grid-template-columns:repeat(2,minmax(0,300px));gap:14px}}
.choose{{margin-top:36px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px;max-width:820px}}
.choose h2{{margin:0 0 6px;font-size:20px}}
footer{{margin-top:32px;color:var(--muted);font-size:13px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px}}
@media (max-width:760px){{.two{{grid-template-columns:1fr}}}}
</style>
<main>
<h1>Studiolo: 02 or 07?</h1>
<p class="lede">The same product built twice, with identical features and data, so you are only choosing a look. Open each one and click around: every note, task, agent, skill, automation, chat and collection can be viewed in full, edited and deleted, and deletes can be undone.</p>
<div class="open">
  <a class="o2" href="{LINK_02}"><b>Open 02 · Vở Ô Li Notebook</b><span>Sky-blue cover, ô-li grid paper, purple ink for your actions, and the teacher's red pen only for what needs you.</span></a>
  <a class="o7" href="{LINK_07}"><b>Open 07 · Espresso Atelier</b><span>Espresso and brass, serif titles, machined plates in trays. Dark first, with a porcelain light theme.</span></a>
</div>
<section class="same"><h2>New in both, from your feedback</h2><ul>
  <li><b>See everything:</b> click any item to open a panel with all its fields, relations and history. Notes have Note / Details / History tabs.</li>
  <li><b>View, edit, delete on every item:</b> notes, collections, tasks, chats, agents, skills and automations. Delete goes to <b>Trash</b>, with Undo for 8 seconds and Restore later.</li>
  <li><b>A Library that reads well:</b> a collections rail with rename and delete, search, sort, tags, and a "To review" queue.</li>
  <li><b>Create from anywhere:</b> New note, + in any board column, New agent, skill and automation, and Ctrl K for any action.</li>
  <li>System agents and skills are protected: duplicate one to make it yours.</li>
  <li>Settings for model profiles, the vault folder and privacy.</li>
  <li>Checked: 34 of 34 click-through tests pass on both, and the impeccable detector finds 0 issues on every screen in both themes.</li>
</ul></section>
{rows}
<section class="pair"><h2>Phone width</h2><p class="cap">The board scrolls sideways one column at a time.</p>
  <div class="mob"><figure><figcaption><b>02</b> Vở Ô Li</figcaption><img loading="lazy" src="{img('notebook-mobile')}" alt="02 on a phone"></figure>
  <figure><figcaption><b>07</b> Espresso Atelier</figcaption><img loading="lazy" src="{img('atelier-mobile')}" alt="07 on a phone"></figure></div></section>
<section class="choose"><h2>To choose</h2><p>Reply <b>02</b> or <b>07</b>. You can also mix, for example "07, but with 02's red pen for approvals". I then make it the official design (DESIGN.md) and stop before any code.</p></section>
<footer><span>Studiolo · direction comparison · 2 Dec 2026 · all data is sample data</span><span>Phu Nguyen — HCMC, VN</span></footer>
</main>
'''
OUT.write_text(page, encoding="utf-8")
print("wrote", OUT, round(OUT.stat().st_size / 1024), "KB")
