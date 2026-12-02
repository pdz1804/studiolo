/* Studiolo concept app core: one product, skinned by CSS. All data is sample data held in memory. */
(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = v => String(v ?? "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  const TODAY = "Wed 2 Dec";
  let seq = 200;
  const nid = p => `${p}-0${seq++}`;

  /* ---------------- sample data ---------------- */
  const S = {
    collections: [
      {id:"COL-1", name:"Retrieval", desc:"Search, embeddings and indexing"},
      {id:"COL-2", name:"Agents & MCP", desc:"Agent loops, tools and the MCP protocol"},
      {id:"COL-3", name:"Systems", desc:"Storage, files and reliability"},
      {id:"COL-4", name:"Vision", desc:"Detection and tracking"},
      {id:"COL-5", name:"Xử lý tiếng Việt", desc:"Vietnamese text processing"}
    ],
    notes: [
      {id:"N-0042", title:"Embedding vectors from different models are not comparable", col:"COL-1", tags:["embeddings","migrations"], status:"accepted",
        source:{label:"Migration postmortem (internal)", url:"local://snapshots/S-0031"}, snapshot:"S-0031", captured:"Fri 27 Nov", accepted:"Sat 28 Nov", by:"@Distiller", words:612,
        summary:"Two embedding models map the same text to unrelated spaces. A query embedded with one and compared against chunks from the other returns results that look plausible and are mostly wrong, and nothing raises an error.",
        ideas:["Store embedding_model_id, dim and normalization on every chunk.","Refuse to search across mixed models; re-embed instead.","Treat a model change as a migration, not a setting."],
        milestones:[{t:"Understood why recall dropped", done:true},{t:"Schema rule written down", done:true},{t:"Rule enforced in the migration", done:false}],
        quote:"Every chunk row must carry the model that produced it, from the first migration.",
        versions:[{v:3, at:"Sat 28 Nov 09:12", by:"You", change:"Added the third key idea"},{v:2, at:"Sat 28 Nov 09:05", by:"You", change:"Accepted the draft"},{v:1, at:"Fri 27 Nov 22:40", by:"@Distiller", change:"Draft from snapshot S-0031"}]},
      {id:"N-0051", title:"Re-embed in the background when the model changes", col:"COL-1", tags:["embeddings"], status:"accepted",
        source:{label:"Engineering blog post", url:"https://example.com/re-embedding"}, snapshot:"S-0036", captured:"Sun 29 Nov", accepted:"Sun 29 Nov", by:"@Distiller", words:430,
        summary:"Keep serving queries from the old index while a background job re-embeds every chunk with the new model, then swap atomically.",
        ideas:["Version the index by model id.","Swap with one pointer update.","Delete the old vectors only after the swap is verified."],
        milestones:[{t:"Read the approach", done:true},{t:"Sketch the job for Studiolo", done:false}], quote:"Never serve a half-migrated index.",
        versions:[{v:1, at:"Sun 29 Nov 10:02", by:"@Distiller", change:"Draft accepted as-is"}]},
      {id:"N-0044", title:"Atomic writes: write a temp file, then rename", col:"COL-3", tags:["files","reliability"], status:"accepted",
        source:{label:"man rename(2)", url:"https://man7.org/linux/man-pages/man2/rename.2.html"}, snapshot:"S-0033", captured:"Mon 30 Nov", accepted:"Mon 30 Nov", by:"You", words:280,
        summary:"Writing to a temporary file and renaming it over the target means readers only ever see the old or the new file, never a half-written one.",
        ideas:["Write to a temp file in the same directory.","fsync, then rename over the target."], milestones:[{t:"Use it in the vault write service", done:false}], quote:"",
        versions:[{v:1, at:"Mon 30 Nov 21:30", by:"You", change:"Written by hand"}]},
      {id:"N-0047", title:"sqlite-vec: brute force is fine below 100k vectors", col:"COL-1", tags:["sqlite","search"], status:"accepted",
        source:{label:"Project README", url:"https://github.com/asg017/sqlite-vec"}, snapshot:"S-0034", captured:"Mon 30 Nov", accepted:"Mon 30 Nov", by:"@Distiller", words:350,
        summary:"For a personal library, exact search over a few thousand vectors is fast enough; an approximate index is not needed yet.",
        ideas:["Measure at 10k notes before adding an index."], milestones:[{t:"Benchmark at 10k notes", done:false}], quote:"",
        versions:[{v:1, at:"Mon 30 Nov 22:10", by:"@Distiller", change:"Draft accepted"}]},
      {id:"N-0049", title:"Tách từ tiếng Việt trước khi chia chunk", col:"COL-5", tags:["tiếng việt","chunking"], status:"accepted",
        source:{label:"Ghi chú cá nhân", url:"local://notes"}, snapshot:"—", captured:"Tue 1 Dec", accepted:"Tue 1 Dec", by:"You", words:190,
        summary:"Tiếng Việt viết cách theo âm tiết, nên cần tách từ trước khi chia chunk để không cắt đôi một từ ghép.",
        ideas:["Chạy bộ tách từ trước khi chia chunk.","Giữ nguyên dấu; không bỏ dấu khi đánh chỉ mục."], milestones:[{t:"Chọn bộ tách từ", done:false}], quote:"",
        versions:[{v:1, at:"Tue 1 Dec 20:05", by:"You", change:"Viết tay"}]},
      {id:"N-0039", title:"ByteTrack keeps low-score boxes for a second match", col:"COL-4", tags:["tracking"], status:"accepted",
        source:{label:"arXiv paper", url:"https://arxiv.org/abs/2110.06864"}, snapshot:"S-0029", captured:"Tue 24 Nov", accepted:"Tue 24 Nov", by:"@Distiller", words:520,
        summary:"Instead of dropping low-confidence detections, ByteTrack matches them in a second pass, which recovers occluded objects.",
        ideas:["Two-pass association: high scores first, then low scores."], milestones:[{t:"Compare with OC-SORT", done:false}], quote:"",
        versions:[{v:1, at:"Tue 24 Nov 18:40", by:"@Distiller", change:"Draft accepted"}]},
      {id:"N-0058", title:"Streamable HTTP transport in MCP", col:"COL-2", tags:["mcp"], status:"draft", tainted:true,
        source:{label:"Web page (captured C-0019)", url:"https://modelcontextprotocol.io/specification"}, snapshot:"S-0040", captured:TODAY, accepted:"—", by:"@Distiller", words:540,
        summary:"MCP's Streamable HTTP transport uses one HTTP endpoint that can answer with a single response or upgrade to an SSE stream.",
        ideas:["One endpoint for requests and streamed responses.","Sessions are identified by a header."], milestones:[], quote:"",
        versions:[{v:1, at:TODAY+" 14:01", by:"@Distiller", change:"Draft from snapshot S-0040"}]}
    ],
    failed: [{id:"C-0020", url:"arxiv.org/abs/2412.0xxxx", reason:"The page did not answer within 20 s."}],
    tasks: [
      {id:"T-0121", title:"Read the MCP authorization spec", col:"inbox", pri:"should", due:"Fri 4 Dec", owner:"You", desc:"Skim the auth section before wiring the MCP server.", notes:["N-0058"], checklist:[], comments:[]},
      {id:"T-0117", title:"Pin embedding model id in chunk schema", col:"todo", pri:"must", due:"Thu 3 Dec", owner:"@Board Keeper", desc:"Add embedding_model_id, dim and normalization columns to the chunk table in the first migration.", notes:["N-0042","N-0051"], checklist:[{t:"Add three columns",done:false},{t:"Refuse mixed-model search",done:false}], comments:[{by:"@Board Keeper", at:"14:02", text:"Proposed moving this to Doing, since N-0042 settles the open schema question."}], wait:true},
      {id:"T-0118", title:"Write ADR-04: one write service for the vault", col:"todo", pri:"must", due:"Wed 2 Dec", owner:"You", desc:"Document temp-file-then-rename, the transaction and the outbox.", notes:["N-0044"], checklist:[], comments:[]},
      {id:"T-0119", title:"Benchmark sqlite-vec at 10k notes", col:"todo", pri:"should", due:"Mon 7 Dec", owner:"You", desc:"", notes:["N-0047"], checklist:[], comments:[]},
      {id:"T-0114", title:"Scaffold monorepo and CI gates", col:"doing", pri:"must", due:"Tue 1 Dec", late:true, owner:"You", desc:"uv backend, pnpm frontend, hooks and CI.", notes:[], checklist:[{t:"Backend skeleton",done:true},{t:"Frontend skeleton",done:false}], comments:[]},
      {id:"T-0115", title:"Chunking rules for Vietnamese notes (dấu, tách từ)", col:"doing", pri:"should", due:"Sat 5 Dec", owner:"@Distiller", desc:"", notes:["N-0049"], checklist:[], comments:[], blocked:"Waiting on a tokenizer choice"},
      {id:"T-0112", title:"Review Distill prompt against 5 saved pages", col:"review", pri:"could", due:"", owner:"You", desc:"", notes:[], checklist:[], comments:[]},
      {id:"T-0109", title:"Decide the license: MIT from the first public commit", col:"done", pri:"must", due:"Mon 30 Nov", owner:"You", desc:"", notes:[], checklist:[], comments:[]}
    ],
    agents: [
      {id:"A-01", name:"Paper Scout", kind:"yours", on:true, desc:"Each weekday at 07:30, checks arXiv for agent-eval and tracking papers and drafts the ones worth reading.", prof:"fast", skills:["arxiv-digest"], acts:["capture.submit","library.draft"], runs:["Wed 2 Dec · 3 drafts","Tue 1 Dec · 1 draft"]},
      {id:"A-02", name:"Librarian", kind:"system", on:true, desc:"Answers from your notes and board, always with citations.", prof:"fast", skills:["spaced-review"], acts:["library.search","library.get_note","board.find_tasks"], runs:["R-0312 · today 14:06"]},
      {id:"A-03", name:"Board Keeper", kind:"system", on:true, desc:"Proposes task moves and checklists. Every move waits for you.", prof:"fast", skills:[], acts:["library.get_note","board.find_tasks","board.move_task"], runs:["R-0311 · waiting for you"]},
      {id:"A-04", name:"Distiller", kind:"system", on:true, desc:"Turns one captured page into a draft note, and never writes anything else.", prof:"deep", skills:["distill"], acts:["library.draft"], runs:["C-0019 · today 14:01"]},
      {id:"A-05", name:"Digest Clerk", kind:"system", on:true, desc:"Writes the Sunday digest from the week's accepted notes and finished tasks.", prof:"deep", skills:["weekly-digest"], acts:["library.search","board.find_tasks","library.add_note"], runs:["Sun 29 Nov · ok"]}
    ],
    skills: [
      {id:"S-01", name:"arxiv-digest", kind:"yours", when:"New arXiv listings for my topics", acts:["capture.submit","library.draft"], body:"---\nname: arxiv-digest\ndescription: Draft notes from new arXiv papers on my topics.\n---\n1. List today's papers for: agent evaluation, multi-object tracking.\n2. Capture each promising one with capture.submit.\n3. Let Distiller draft it; never accept on my behalf."},
      {id:"S-02", name:"distill", kind:"system", when:"A captured page needs a draft note", acts:["library.draft"], body:"---\nname: distill\ndescription: Turn a source snapshot into a draft note.\n---\nWrite a summary, key ideas, milestones and one quote. Cite the snapshot."},
      {id:"S-03", name:"weekly-digest", kind:"system", when:"Summarise the week's notes and finished tasks", acts:["library.search","board.find_tasks","library.add_note"], body:"---\nname: weekly-digest\ndescription: Weekly digest of accepted notes and finished tasks.\n---\nGroup by collection. Link every item."},
      {id:"S-04", name:"spaced-review", kind:"system", when:"Quiz me on notes that are due", acts:["library.search"], body:"---\nname: spaced-review\ndescription: Ask one question per due note.\n---\nPick notes due today; ask, wait, then mark how it went."}
    ],
    autos: [
      {id:"U-01", name:"Weekly digest", on:true, trigger:"Sundays 20:00", agent:"Digest Clerk", skill:"weekly-digest", next:"Sun 6 Dec 20:00", last:"Sun 29 Nov · ok", log:["Sun 29 Nov 20:00 · ok · 1 note written","Sun 22 Nov 20:00 · ok · 1 note written"]},
      {id:"U-02", name:"Morning review", on:true, trigger:"Daily 08:00", agent:"Librarian", skill:"spaced-review", next:"Thu 3 Dec 08:00", last:"Wed 2 Dec · ok", log:["Wed 2 Dec 08:00 · ok · 4 questions"]},
      {id:"U-03", name:"Suggest tasks from accepted notes", on:false, trigger:"When a note is accepted", agent:"Board Keeper", skill:"", next:"off", last:"failed · model offline", log:["Tue 1 Dec 21:14 · failed · the deep model was offline"]}
    ],
    threads: [
      {id:"TH-1", title:"Embedding versioning, and is there a task?", updated:"14:06", msgs:[
        {role:"you", text:"What did I learn about embedding model versioning, and is there a task for it already?"},
        {role:"agent", agent:"@Librarian", text:"You saved two notes on it. Vectors from different embedding models can't be compared, and mixing them gives no error, only worse recall [N-0042]. Your fix was to store the model id, dimension and normalisation on every chunk, and to re-embed in the background when the model changes [N-0051]. There is a task for it: T-0117, due Thu 3 Dec, waiting for your approval to move to Doing [T-0117].",
         steps:[["library.search","read","142 ms"],["library.get_note","read","38 ms"],["board.find_tasks","read","21 ms"],["answer","stream","1.7 s"]]}
      ]},
      {id:"TH-2", title:"Weekly digest, 29 Nov", updated:"Sun", msgs:[{role:"agent", agent:"@Digest Clerk", text:"This week you accepted 4 notes and finished 2 tasks. Retrieval grew the most [N-0047].", steps:[["library.search","read","90 ms"],["library.add_note","write","approved"]]}]},
      {id:"TH-3", title:"ByteTrack vs OC-SORT", updated:"Thu", msgs:[{role:"you", text:"How does ByteTrack differ from OC-SORT?"},{role:"agent", agent:"@Librarian", text:"Your note covers ByteTrack's second match on low-score boxes [N-0039]. You have no note on OC-SORT yet.", steps:[["library.search","read","88 ms"]]}]}
    ],
    profiles: [{id:"fast", provider:"Anthropic", model:"Claude Haiku (latest)"},{id:"deep", provider:"Anthropic", model:"Claude Sonnet (latest)"},{id:"offline", provider:"Ollama", model:"qwen3:8b"}],
    trash: []
  };
  const COLS = [["inbox","Inbox"],["todo","To do"],["doing","Doing"],["review","Review"],["done","Done"]];
  const ACTIONS = [["library.search","read"],["library.get_note","read"],["board.find_tasks","read"],["capture.submit","write"],["library.draft","write"],["library.add_note","write"],["board.move_task","write"]];
  const UI = {view:"library", lib:{filter:"all", q:"", tag:"", sort:"updated", sel:"N-0042", tab:"note", edit:false}, board:{layout:"cols", sel:null}, chat:{sel:"TH-1"}, agents:{tab:"agents"}, panel:null, decided:null};

  const find = (list, id) => S[list].find(x => x.id === id);
  const colName = id => (S.collections.find(c => c.id === id) || {name:"Unfiled"}).name;
  const noteTitle = id => (find("notes", id) || {title:"(deleted note)"}).title;

  /* ---------------- toast with undo ---------------- */
  let undoFn = null;
  function toast(msg, undo){
    const t = $("#toast"); undoFn = undo || null;
    t.innerHTML = `<span>${esc(msg)}</span>${undo ? `<button type="button" class="btn ghost sm" data-act="undo">Undo</button>` : ""}`;
    t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; undoFn = null; }, undo ? 8000 : 2600);
  }

  /* ---------------- trash / delete ---------------- */
  const LIST = {note:"notes", task:"tasks", agent:"agents", skill:"skills", auto:"autos", thread:"threads", collection:"collections"};
  const LABEL = {note:"Note", task:"Task", agent:"Agent", skill:"Skill", auto:"Automation", thread:"Chat", collection:"Collection"};
  function removeItem(type, id){
    const list = S[LIST[type]], i = list.findIndex(x => x.id === id); if (i < 0) return;
    const [item] = list.splice(i, 1);
    const entry = {type, item, index:i, at:TODAY + " " + new Date().toTimeString().slice(0,5)};
    if (type === "collection") { entry.moved = S.notes.filter(n => n.col === id).map(n => n.id); entry.moved.forEach(nidv => { find("notes", nidv).col = ""; }); if (UI.lib.filter === id) UI.lib.filter = "all"; }
    S.trash.unshift(entry);
    if (UI.lib.sel === id) UI.lib.sel = (S.notes[0] || {}).id || null;
    if (UI.chat.sel === id) UI.chat.sel = (S.threads[0] || {}).id || null;
    UI.panel = null; render();
    toast(`${LABEL[type]} ${item.title || item.name} moved to Trash`, () => restore(entry));
  }
  function restore(entry){
    const k = S.trash.indexOf(entry); if (k >= 0) S.trash.splice(k, 1);
    S[LIST[entry.type]].splice(Math.min(entry.index, S[LIST[entry.type]].length), 0, entry.item);
    (entry.moved || []).forEach(nidv => { const n = find("notes", nidv); if (n && !n.col) n.col = entry.item.id; });
    render(); toast(`${LABEL[entry.type]} restored`);
  }

  /* ---------------- shared bits ---------------- */
  const tag = (txt, cls = "") => `<span class="tag ${cls}">${esc(txt)}</span>`;
  const pri = p => tag(p, "pri-" + p);
  const kindTag = k => k === "system" ? tag("System", "sys") : tag("Yours", "yours");
  function confirmBar(type, id){
    return `<div class="confirm" role="alert"><span>Move this ${LABEL[type].toLowerCase()} to Trash? You can restore it from Trash.</span><button class="btn danger sm" type="button" data-act="del-yes" data-type="${type}" data-id="${id}">Move to Trash</button><button class="btn ghost sm" type="button" data-act="del-no">Keep it</button></div>`;
  }
  function actionsBar(type, item){
    const sys = item.kind === "system";
    const dup = ["task","agent","skill","auto"].includes(type);
    return `<div class="actbar">
      ${sys ? "" : `<button class="btn sm" type="button" data-act="edit" data-type="${type}" data-id="${item.id}">Edit</button>`}
      ${dup ? `<button class="btn ghost sm" type="button" data-act="dup" data-type="${type}" data-id="${item.id}">${sys ? "Duplicate to edit" : "Duplicate"}</button>` : ""}
      ${sys ? `<span class="muted sm">System ${LABEL[type].toLowerCase()} · read-only</span>` : `<button class="btn ghost sm danger-txt" type="button" data-act="del" data-type="${type}" data-id="${item.id}">Delete</button>`}
    </div>`;
  }
  const dl = rows => `<dl class="fields">${rows.filter(Boolean).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
  const noteLink = id => `<button type="button" class="lnk" data-act="open-note" data-id="${id}"><span class="idf">${id}</span> ${esc(noteTitle(id))}</button>`;
  const taskLink = id => { const t = find("tasks", id); return `<button type="button" class="lnk" data-act="open-task" data-id="${id}"><span class="idf">${id}</span> ${esc(t ? t.title : "(deleted task)")}</button>`; };
  const citeify = txt => esc(txt).replace(/\[(N-\d{4}|T-\d{4})\]/g, (_, id) => `<button type="button" class="cite" data-act="${id[0] === "N" ? "open-note" : "open-task"}" data-id="${id}">[${id}]</button>`);

  /* ---------------- nav ---------------- */
  function reviewCount(){ return S.notes.filter(n => n.status === "draft").length + S.failed.length + (S.tasks.some(t => t.wait) ? 1 : 0); }
  function renderNav(){
    const c = {library:S.notes.length, board:S.tasks.length, chat:S.threads.length, agents:S.agents.length + S.skills.length + S.autos.length, trash:S.trash.length};
    $$("[data-nav]").forEach(a => { a.toggleAttribute("aria-current", a.dataset.nav === UI.view); if (a.dataset.nav === UI.view) a.setAttribute("aria-current", "page"); const n = a.querySelector(".n"); if (n) n.textContent = c[a.dataset.nav] ?? ""; });
    $$(".review-count").forEach(x => x.textContent = reviewCount());
  }

  /* ---------------- library ---------------- */
  function libList(){
    const f = UI.lib; let list = S.notes.slice();
    if (f.filter === "review") list = list.filter(n => n.status === "draft");
    else if (f.filter !== "all") list = list.filter(n => n.col === f.filter);
    if (f.tag) list = list.filter(n => n.tags.includes(f.tag));
    if (f.q) { const q = f.q.toLowerCase(); list = list.filter(n => (n.title + " " + n.summary + " " + n.tags.join(" ")).toLowerCase().includes(q)); }
    if (f.sort === "title") list.sort((a, b) => a.title.localeCompare(b.title));
    return list;
  }
  function renderLibrary(){
    const f = UI.lib, allTags = [...new Set(S.notes.flatMap(n => n.tags))];
    const rail = `<nav class="rail" aria-label="Collections">
      <div class="rail-h"><span>Library</span><button class="btn ghost sm" type="button" data-act="new-note">New note</button></div>
      <button type="button" class="rail-i" data-act="lib-filter" data-v="review" aria-pressed="${f.filter === "review"}"><span>To review</span><span class="n accent-n">${reviewCount()}</span></button>
      <button type="button" class="rail-i" data-act="lib-filter" data-v="all" aria-pressed="${f.filter === "all"}"><span>All notes</span><span class="n">${S.notes.length}</span></button>
      <div class="rail-h sub"><span>Collections</span><button class="btn ghost sm" type="button" data-act="new-collection" aria-label="New collection">+ New</button></div>
      ${S.collections.map(c => `<div class="rail-row"><button type="button" class="rail-i" data-act="lib-filter" data-v="${c.id}" aria-pressed="${f.filter === c.id}"><span>${esc(c.name)}</span><span class="n">${S.notes.filter(n => n.col === c.id).length}</span></button><button type="button" class="icon-btn" data-act="open-collection" data-id="${c.id}" aria-label="View, rename or delete ${esc(c.name)}">⋯</button></div>`).join("")}
      <div class="rail-h sub"><span>Tags</span></div>
      <div class="tagcloud">${allTags.map(t => `<button type="button" class="tagbtn" data-act="lib-tag" data-v="${esc(t)}" aria-pressed="${f.tag === t}">#${esc(t)}</button>`).join("")}</div>
    </nav>`;
    const list = libList();
    const review = f.filter === "review" ? `<div class="review-block">
        ${S.failed.map(c => `<article class="row warn-row"><div><div class="idf">${c.id}</div><b>Capture failed: ${esc(c.url)}</b><p class="muted sm">${esc(c.reason)} Retry, or paste the text yourself.</p></div><div class="row-acts"><button class="btn ghost sm" type="button" data-act="say" data-say="Paste the page text and Distiller drafts from it.">Paste text</button><button class="btn sm" type="button" data-act="retry" data-id="${c.id}">Retry</button></div></article>`).join("")}
        ${S.tasks.some(t => t.wait) ? `<article class="row warn-row"><div><div class="idf">R-0311</div><b>@Board Keeper wants to move T-0117 to Doing</b><p class="muted sm">Waiting for your approval.</p></div><div class="row-acts"><button class="btn sm" type="button" data-act="open-task" data-id="T-0117">Review</button></div></article>` : ""}
      </div>` : "";
    const listHtml = `<section class="list-pane" aria-label="Notes">
      <div class="list-h"><h1 class="view-title">${f.filter === "review" ? "To review" : f.filter === "all" ? "All notes" : esc(colName(f.filter))}</h1>
        <div class="list-tools"><label class="sr" for="libq">Search notes</label><input id="libq" class="input" type="search" placeholder="Search notes" value="${esc(f.q)}" data-act="lib-q">
        <label class="sr" for="libsort">Sort</label><select id="libsort" class="input" data-act="lib-sort"><option value="updated" ${f.sort === "updated" ? "selected" : ""}>Recent first</option><option value="title" ${f.sort === "title" ? "selected" : ""}>Title A–Z</option></select></div>
        ${f.tag ? `<p class="muted sm">Filtered by #${esc(f.tag)} <button class="lnk" type="button" data-act="lib-tag" data-v="${esc(f.tag)}">clear</button></p>` : ""}</div>
      ${review}
      <div class="note-list">${list.length ? list.map(n => `<button type="button" class="note-row" data-act="lib-sel" data-id="${n.id}" aria-current="${n.id === f.sel}">
          <span class="nr-top"><span class="idf">${n.id}</span>${n.status === "draft" ? tag("Draft", "draft") : ""}${n.tainted ? tag("From the web", "web") : ""}<span class="muted sm nr-date">${esc(n.accepted !== "—" ? n.accepted : n.captured)}</span></span>
          <span class="nr-title">${esc(n.title)}</span>
          <span class="nr-snip">${esc(n.summary.slice(0, 120))}${n.summary.length > 120 ? "…" : ""}</span>
          <span class="nr-meta">${esc(colName(n.col))} · ${n.tags.map(t => "#" + esc(t)).join(" ")} · ${S.tasks.filter(t => t.notes.includes(n.id)).length} linked task(s)</span>
        </button>`).join("") : `<div class="empty"><b>No notes here yet.</b><p>Paste a link in Capture at the top, or press <b>New note</b> to write one.</p></div>`}</div>
    </section>`;
    $("#view").innerHTML = `<div class="lib">${rail}${listHtml}<section class="reader" aria-label="Note" id="reader">${renderNote()}</section></div>`;
  }
  function renderNote(){
    const n = find("notes", UI.lib.sel);
    if (!n) return `<div class="empty"><b>Pick a note to read it.</b><p>Everything about a note shows here: its content, details and history.</p></div>`;
    if (UI.lib.edit) return noteForm(n);
    const linked = S.tasks.filter(t => t.notes.includes(n.id));
    const tabs = [["note","Note"],["details","Details"],["history","History · " + n.versions.length]];
    const body = UI.lib.tab === "details" ? dl([
        ["ID", `<span class="idf">${n.id}</span>`], ["Status", n.status === "draft" ? tag("Draft", "draft") : tag("Accepted", "ok")], ["Collection", esc(colName(n.col))],
        ["Tags", n.tags.map(t => tag("#" + t)).join(" ") || "—"], ["Source", `${esc(n.source.label)}<br><span class="muted sm">${esc(n.source.url)}</span>`],
        ["Snapshot", `<span class="idf">${esc(n.snapshot)}</span>`], ["Captured", esc(n.captured)], ["Accepted", esc(n.accepted)], ["Written by", esc(n.by)], ["Length", n.words + " words"],
        ["From the web", n.tainted ? "Yes. Any write an agent suggests from it will ask you first." : "No"],
        ["Linked tasks", linked.length ? linked.map(t => taskLink(t.id)).join("") : "None yet"],
        ["Cited by", n.id === "N-0042" || n.id === "N-0051" ? `<button type="button" class="lnk" data-act="go" data-v="chat">Chat answer R-0312</button>` : "Not cited yet"],
        ["File", `<span class="idf">vault/${esc(colName(n.col).toLowerCase().replace(/[^a-z0-9]+/g, "-"))}/${n.id.toLowerCase()}.md</span>`]])
      : UI.lib.tab === "history" ? `<ol class="history">${n.versions.map((v, i) => `<li><span class="idf">v${v.v}</span> <b>${esc(v.change)}</b><span class="muted sm"> · ${esc(v.at)} · ${esc(v.by)}</span>${i ? `<button class="btn ghost sm" type="button" data-act="say" data-say="Restored v${v.v} as a new version.">Restore</button>` : `<span class="muted sm"> · current</span>`}</li>`).join("")}</ol>`
      : `<p class="summary">${esc(n.summary)}</p>
        ${n.ideas.length ? `<h3>Key ideas</h3><ol class="ideas">${n.ideas.map(i => `<li>${esc(i)}</li>`).join("")}</ol>` : ""}
        ${n.milestones.length ? `<h3>Milestones</h3><ul class="checks">${n.milestones.map((m, i) => `<li><input type="checkbox" id="ms-${n.id}-${i}" ${m.done ? "checked" : ""} data-act="ms" data-i="${i}"><label for="ms-${n.id}-${i}">${esc(m.t)}</label></li>`).join("")}</ul>` : ""}
        ${n.quote ? `<blockquote>${esc(n.quote)} <span class="muted sm">(${esc(n.snapshot)})</span></blockquote>` : ""}
        <h3>Linked tasks</h3>${linked.length ? linked.map(t => taskLink(t.id)).join("") : `<p class="muted">No task uses this note yet.</p>`}
        <button class="btn ghost sm" type="button" data-act="task-from-note" data-id="${n.id}">+ Make a task from this note</button>`;
    return `<article class="note">
      <header class="note-h"><div class="note-meta"><span class="idf">${n.id}</span> · ${esc(colName(n.col))} · ${n.status === "draft" ? "draft" : "accepted " + esc(n.accepted)}</div>
        <h2 class="note-title">${esc(n.title)}</h2>
        ${n.status === "draft" ? `<div class="draft-bar"><span>${n.tainted ? "Drafted from a web page. Check it before accepting." : "Draft waiting for you."}</span><button class="btn primary sm" type="button" data-act="accept" data-id="${n.id}">Accept note</button><button class="btn ghost sm" type="button" data-act="edit" data-type="note" data-id="${n.id}">Edit first</button><button class="btn ghost sm danger-txt" type="button" data-act="del" data-type="note" data-id="${n.id}">Reject</button></div>` : actionsBar("note", n)}
        <div id="confirm-slot"></div>
        <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" aria-selected="${UI.lib.tab === k}" data-act="lib-tab" data-v="${k}">${l}</button>`).join("")}</div>
      </header>
      <div class="note-body">${body}</div></article>`;
  }
  function noteForm(n){
    return `<form class="form" data-form="note" data-id="${n.id}"><h2 class="form-h">Edit ${n.id}</h2>
      <div class="field"><label for="f-title">Title</label><input class="input" id="f-title" name="title" value="${esc(n.title)}" required></div>
      <div class="field two"><div><label for="f-col">Collection</label><select class="input" id="f-col" name="col">${S.collections.map(c => `<option value="${c.id}" ${c.id === n.col ? "selected" : ""}>${esc(c.name)}</option>`).join("")}<option value="" ${!n.col ? "selected" : ""}>Unfiled</option></select></div>
        <div><label for="f-tags">Tags, comma separated</label><input class="input" id="f-tags" name="tags" value="${esc(n.tags.join(", "))}"></div></div>
      <div class="field"><label for="f-sum">Summary</label><textarea class="input" id="f-sum" name="summary" rows="4">${esc(n.summary)}</textarea></div>
      <div class="field"><label for="f-ideas">Key ideas, one per line</label><textarea class="input" id="f-ideas" name="ideas" rows="4">${esc(n.ideas.join("\n"))}</textarea></div>
      <div class="field"><label for="f-ms">Milestones, one per line</label><textarea class="input" id="f-ms" name="milestones" rows="3">${esc(n.milestones.map(m => m.t).join("\n"))}</textarea></div>
      <div class="field"><label for="f-quote">Quote</label><input class="input" id="f-quote" name="quote" value="${esc(n.quote)}"></div>
      <div class="form-acts"><button class="btn primary" type="submit">Save as v${n.versions.length + 1}</button><button class="btn ghost" type="button" data-act="cancel-edit">Cancel</button></div></form>`;
  }

  /* ---------------- board ---------------- */
  function renderBoard(){
    const wait = S.tasks.find(t => t.wait);
    const head = `<div class="view-h"><h1 class="view-title">Board</h1><span class="muted">${S.tasks.length} tasks · ${S.tasks.filter(t => t.late).length} overdue · ${wait ? "1 waiting for you" : "nothing waiting for you"}</span>
      <div class="view-acts"><div class="seg" role="group" aria-label="Layout"><button type="button" aria-pressed="${UI.board.layout === "cols"}" data-act="lay" data-v="cols">Columns</button><button type="button" aria-pressed="${UI.board.layout === "list"}" data-act="lay" data-v="list">List</button></div><button class="btn primary" type="button" data-act="new-task" data-col="inbox">New task</button></div></div>
      ${wait ? `<div class="prop-strip"><span><b>Proposition.</b> @Board Keeper proposes moving ${wait.id} to Doing.</span><span class="row-acts"><button class="btn primary sm" type="button" data-act="approve">Approve move</button><button class="btn ghost sm" type="button" data-act="deny">Deny</button><button class="btn ghost sm" type="button" data-act="open-task" data-id="${wait.id}">Details</button></span></div>` : ""}
      <p class="muted sm hint">Click a card to see and edit everything. Drag it, or select it and press Alt + ← →.</p>`;
    const cols = `<div class="cols" id="cols">${COLS.map(([id, label]) => { const list = S.tasks.filter(t => t.col === id); return `<section class="col" data-col="${id}" aria-label="${label}">
        <div class="col-h"><span class="col-name">${label}</span><span class="n">${list.length}</span><button type="button" class="icon-btn" data-act="new-task" data-col="${id}" aria-label="Add a task to ${label}">+</button></div>
        <div class="col-body">${list.map(card).join("") || `<p class="col-empty">Nothing here. Press + to add a task.</p>`}</div></section>`; }).join("")}</div>`;
    const list = `<div class="table-wrap"><table class="table"><caption class="sr">All tasks</caption><thead><tr><th>ID</th><th>Task</th><th>Column</th><th>Priority</th><th>Due</th><th>Owner</th><th><span class="sr">Actions</span></th></tr></thead><tbody>
      ${S.tasks.map(t => `<tr><td class="idf">${t.id}</td><td><button type="button" class="lnk strong" data-act="open-task" data-id="${t.id}">${esc(t.title)}</button></td><td>${COLS.find(c => c[0] === t.col)[1]}</td><td>${pri(t.pri)}</td><td class="${t.late ? "late" : ""}">${esc(t.due || "—")}</td><td>${esc(t.owner)}</td><td class="row-acts"><button class="btn ghost sm" type="button" data-act="open-task" data-id="${t.id}">View</button><button class="btn ghost sm" type="button" data-act="edit" data-type="task" data-id="${t.id}">Edit</button><button class="btn ghost sm danger-txt" type="button" data-act="del" data-type="task" data-id="${t.id}">Delete</button></td></tr>`).join("")}</tbody></table></div>`;
    $("#view").innerHTML = `<div class="board">${head}${UI.board.layout === "cols" ? cols : list}</div>`;
  }
  function card(t){
    return `<article class="card ${t.wait ? "waiting" : ""}" tabindex="0" draggable="true" data-id="${t.id}" aria-current="${UI.board.sel === t.id}" aria-label="${esc(t.id + " " + t.title)}">
      <div class="card-top"><span class="idf">${t.id}</span>${pri(t.pri)}</div>
      <p class="card-title">${esc(t.title)}</p>
      <div class="card-meta">${t.due ? `<span class="${t.late ? "late" : ""}">${t.late ? "Overdue · " : ""}${esc(t.due)}</span>` : ""}${t.notes.length ? `<span>${t.notes.length} note${t.notes.length > 1 ? "s" : ""}</span>` : ""}${t.checklist.length ? `<span>${t.checklist.filter(c => c.done).length}/${t.checklist.length} done</span>` : ""}<span class="owner">${esc(t.owner)}</span></div>
      ${t.wait ? `<div class="card-flag">Waiting for your approval</div>` : ""}${t.blocked ? `<div class="card-flag blocked">Blocked: ${esc(t.blocked)}</div>` : ""}
    </article>`;
  }
  function taskPanel(t){
    if (UI.panel.mode === "edit") return taskForm(t);
    const run = t.id === "T-0117" ? `<h3>Agent run R-0311</h3><ol class="steps"><li><span class="idf">library.get_note</span> read · 41 ms · ok</li><li><span class="idf">board.move_task</span> write · ${UI.decided || "waiting for you"}</li></ol>
      ${t.wait ? `<div class="prop"><p><b>Proposition.</b> @Board Keeper proposes moving ${t.id} from To do to Doing, since N-0042 settles the open schema question.</p><div class="row-acts"><button class="btn primary" type="button" data-act="approve">Approve move</button><button class="btn ghost" type="button" data-act="deny">Deny</button></div><p class="muted sm">Nothing changes until you decide.</p></div>` : `<p class="muted">Proposal ${esc(UI.decided || "closed")}.</p>`}` : "";
    return `<header class="panel-h"><div class="panel-kicker"><span class="idf">${t.id}</span> · Task · ${COLS.find(c => c[0] === t.col)[1]}</div><h2>${esc(t.title)}</h2>${actionsBar("task", t)}<div id="confirm-slot"></div></header>
      <div class="panel-body">${dl([["Column", COLS.find(c => c[0] === t.col)[1]], ["Priority", pri(t.pri)], ["Due", t.due ? `<span class="${t.late ? "late" : ""}">${esc(t.due)}${t.late ? " (overdue)" : ""}</span>` : "No date"], ["Owner", esc(t.owner)], t.blocked && ["Blocked", esc(t.blocked)], ["Description", esc(t.desc) || `<span class="muted">No description</span>`]])}
      <h3>Checklist</h3>${t.checklist.length ? `<ul class="checks">${t.checklist.map((c, i) => `<li><input type="checkbox" id="ck-${t.id}-${i}" ${c.done ? "checked" : ""} data-act="ck" data-id="${t.id}" data-i="${i}"><label for="ck-${t.id}-${i}">${esc(c.t)}</label></li>`).join("")}</ul>` : `<p class="muted">No checklist. Add items in Edit.</p>`}
      <h3>Why this task exists</h3>${t.notes.length ? t.notes.map(noteLink).join("") : `<p class="muted">No linked notes. Link one in Edit so the task keeps its reason.</p>`}
      ${run}
      <h3>Comments</h3>${t.comments.map(c => `<div class="comment"><b>${esc(c.by)}</b> <span class="muted sm">${esc(c.at)}</span><p>${esc(c.text)}</p></div>`).join("") || `<p class="muted">No comments yet.</p>`}
      ${composer("comment", "Comment, or type @ to ask an agent")}
      </div>`;
  }
  function taskForm(t){
    return `<form class="form" data-form="task" data-id="${t.id}"><h2 class="form-h">${t.id.startsWith("NEW") ? "New task" : "Edit " + t.id}</h2>
      <div class="field"><label for="t-title">Title</label><input class="input" id="t-title" name="title" value="${esc(t.title)}" required></div>
      <div class="field"><label for="t-desc">Description</label><textarea class="input" id="t-desc" name="desc" rows="3">${esc(t.desc)}</textarea></div>
      <div class="field two"><div><label for="t-col">Column</label><select class="input" id="t-col" name="col">${COLS.map(([k, l]) => `<option value="${k}" ${k === t.col ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        <div><label for="t-pri">Priority</label><select class="input" id="t-pri" name="pri">${["must","should","could"].map(p => `<option ${p === t.pri ? "selected" : ""}>${p}</option>`).join("")}</select></div></div>
      <div class="field two"><div><label for="t-due">Due</label><input class="input" id="t-due" name="due" value="${esc(t.due)}" placeholder="e.g. Fri 4 Dec"></div>
        <div><label for="t-owner">Owner</label><select class="input" id="t-owner" name="owner">${["You", ...S.agents.map(a => "@" + a.name)].map(o => `<option ${o === t.owner ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></div></div>
      <div class="field"><label for="t-ck">Checklist, one item per line</label><textarea class="input" id="t-ck" name="checklist" rows="3">${esc(t.checklist.map(c => c.t).join("\n"))}</textarea></div>
      <fieldset class="field"><legend>Linked notes</legend><div class="checkgrid">${S.notes.map(n => `<label><input type="checkbox" name="notes" value="${n.id}" ${t.notes.includes(n.id) ? "checked" : ""}> <span class="idf">${n.id}</span> ${esc(n.title.slice(0, 48))}</label>`).join("")}</div></fieldset>
      <div class="form-acts"><button class="btn primary" type="submit">Save task</button><button class="btn ghost" type="button" data-act="cancel-edit">Cancel</button></div></form>`;
  }

  /* ---------------- chat ---------------- */
  function renderChat(){
    const th = find("threads", UI.chat.sel);
    $("#view").innerHTML = `<div class="chat">
      <nav class="rail" aria-label="Chats"><div class="rail-h"><span>Chats</span><button class="btn ghost sm" type="button" data-act="new-thread">New chat</button></div>
        ${S.threads.map(t => `<div class="rail-row"><button type="button" class="rail-i two-line" data-act="chat-sel" data-id="${t.id}" aria-pressed="${t.id === UI.chat.sel}"><span>${esc(t.title)}</span><span class="muted sm">${esc(t.updated)}</span></button><button type="button" class="icon-btn" data-act="open-thread" data-id="${t.id}" aria-label="Rename or delete ${esc(t.title)}">⋯</button></div>`).join("") || `<div class="empty"><p>No chats. Press New chat.</p></div>`}</nav>
      <section class="convo" aria-label="Conversation">${th ? `<div class="view-h"><h1 class="view-title">${esc(th.title)}</h1><button class="btn ghost sm" type="button" data-act="open-thread" data-id="${th.id}">Rename · Delete</button></div>
        <p class="sr" id="announce" aria-live="polite"></p>
        <div class="msgs" id="msgs">${th.msgs.map(msg).join("")}</div>${composer("chat", "Ask your library. Type @ for an agent, / for a skill")}` : `<div class="empty"><b>No chat selected.</b></div>`}</section></div>`;
  }
  function msg(m){
    if (m.role === "you") return `<div class="msg you">${m.html || esc(m.text)}</div>`;
    return `<div class="msg agent"><div class="who"><b>${esc(m.agent)}</b>${m.streaming ? " · writing" : ""}</div><p class="${m.streaming ? "typing" : ""}">${citeify(m.text)}</p>
      ${m.steps ? `<details class="steps-d"><summary>Show the ${m.steps.length} steps behind this answer</summary><ol class="steps">${m.steps.map(s => `<li><span class="idf">${esc(s[0])}</span> ${esc(s[1])} · ${esc(s[2])}</li>`).join("")}</ol></details>` : ""}</div>`;
  }

  /* ---------------- agents / skills / automations ---------------- */
  function renderAgents(){
    const tab = UI.agents.tab, T = [["agents","Agents"],["skills","Skills"],["autos","Automations"]];
    const rows = tab === "agents" ? S.agents.slice().sort((a, b) => (a.kind === "yours" ? 0 : 1) - (b.kind === "yours" ? 0 : 1)).map(a => `<button type="button" class="item-row" data-act="open-item" data-type="agent" data-id="${a.id}">
        <span class="ir-name">@${esc(a.name)}</span>${kindTag(a.kind)}<span class="ir-desc">${esc(a.desc)}</span><span class="ir-meta">${a.prof} · ${a.acts.length} actions · ${a.on ? "on" : "off"}</span></button>`).join("")
      : tab === "skills" ? S.skills.slice().sort((a, b) => (a.kind === "yours" ? 0 : 1) - (b.kind === "yours" ? 0 : 1)).map(s => `<button type="button" class="item-row" data-act="open-item" data-type="skill" data-id="${s.id}">
        <span class="ir-name">/${esc(s.name)}</span>${kindTag(s.kind)}<span class="ir-desc">${esc(s.when)}</span><span class="ir-meta">${s.acts.length} actions</span></button>`).join("")
      : S.autos.map(u => `<div class="item-row as-div"><button type="button" class="ir-main" data-act="open-item" data-type="auto" data-id="${u.id}"><span class="ir-name">${esc(u.name)}</span><span class="ir-desc">${esc(u.trigger)} · @${esc(u.agent)}${u.skill ? " /" + esc(u.skill) : ""}</span><span class="ir-meta ${/failed/.test(u.last) ? "late" : ""}">next ${esc(u.next)} · last ${esc(u.last)}</span></button><button class="switch" type="button" role="switch" aria-checked="${u.on}" aria-label="${esc(u.name)} on or off" data-act="toggle-auto" data-id="${u.id}"></button></div>`).join("");
    const newLabel = tab === "agents" ? "New agent" : tab === "skills" ? "New skill" : "New automation";
    $("#view").innerHTML = `<div class="agents-v"><div class="view-h"><h1 class="view-title">Agents</h1><span class="muted">Yours first, then System. Click any row to see and change everything.</span><div class="view-acts"><button class="btn primary" type="button" data-act="new-item" data-type="${tab === "agents" ? "agent" : tab === "skills" ? "skill" : "auto"}">${newLabel}</button></div></div>
      <div class="tabs" role="tablist">${T.map(([k, l]) => `<button type="button" role="tab" aria-selected="${tab === k}" data-act="ag-tab" data-v="${k}">${l} · ${S[k].length}</button>`).join("")}</div>
      <div class="item-list">${rows || `<div class="empty"><b>Nothing here yet.</b><p>Press ${newLabel}.</p></div>`}</div></div>`;
  }
  function itemPanel(type, it){
    if (UI.panel.mode === "edit") return itemForm(type, it);
    let body = "";
    if (type === "agent") body = dl([["Call it with", `<span class="idf">@${esc(it.name.replace(/\s/g, ""))}</span>`], ["Kind", kindTag(it.kind)], ["Status", it.on ? "On" : "Off"], ["What it does", esc(it.desc)], ["Model profile", esc(it.prof)], ["Skills", it.skills.map(s => tag("/" + s)).join(" ") || "None"], ["May call", it.acts.map(a => `<span class="idf">${a}</span>`).join(", ")], ["Recent runs", it.runs.map(esc).join("<br>")]])
      + `<h3>Agent spec (YAML)</h3><pre class="code">name: ${esc(it.name)}\nmodel_profile: ${esc(it.prof)}\nskills: [${it.skills.join(", ")}]\nallowed_actions:\n${it.acts.map(a => "  - " + a).join("\n")}</pre>`;
    if (type === "skill") body = dl([["Run it with", `<span class="idf">/${esc(it.name)}</span>`], ["Kind", kindTag(it.kind)], ["When to use", esc(it.when)], ["Allowed actions", it.acts.map(a => `<span class="idf">${a}</span>`).join(", ")], ["Used by", S.agents.filter(a => a.skills.includes(it.name)).map(a => "@" + esc(a.name)).join(", ") || "No agent yet"], ["File", `<span class="idf">${it.kind === "system" ? "system/skills/" : "vault/.studiolo/skills/"}${esc(it.name)}/SKILL.md</span>`]])
      + `<h3>SKILL.md</h3><pre class="code">${esc(it.body)}</pre>`;
    if (type === "auto") body = dl([["Status", it.on ? "On" : "Off"], ["Trigger", esc(it.trigger)], ["Agent", "@" + esc(it.agent)], ["Skill", it.skill ? "/" + esc(it.skill) : "None"], ["Next run", esc(it.next)], ["Last run", `<span class="${/failed/.test(it.last) ? "late" : ""}">${esc(it.last)}</span>`]])
      + `<h3>Run log</h3><ol class="steps">${it.log.map(l => `<li>${esc(l)}</li>`).join("")}</ol><button class="btn ghost sm" type="button" data-act="say" data-say="Running ${esc(it.name)} now. It shows in the run log when done.">Run now</button>`;
    if (type === "thread") body = dl([["Messages", it.msgs.length], ["Last activity", esc(it.updated)], ["Agents used", [...new Set(it.msgs.filter(m => m.agent).map(m => m.agent))].join(", ") || "—"]]);
    if (type === "collection") body = dl([["Notes", S.notes.filter(n => n.col === it.id).length], ["Description", esc(it.desc) || "—"]]) + `<p class="muted sm">Deleting a collection keeps its notes; they become Unfiled.</p>`;
    return `<header class="panel-h"><div class="panel-kicker"><span class="idf">${it.id}</span> · ${LABEL[type]}</div><h2>${esc(it.name || it.title)}</h2>${actionsBar(type, it)}<div id="confirm-slot"></div></header><div class="panel-body">${body}</div>`;
  }
  function itemForm(type, it){
    const name = it.name || it.title || "";
    const grants = ACTIONS.map(([a, p]) => `<label><input type="checkbox" name="acts" value="${a}" ${(it.acts || []).includes(a) ? "checked" : ""}> <span class="idf">${a}</span> <span class="muted sm">${p}</span></label>`).join("");
    let f = `<div class="field"><label for="i-name">Name</label><input class="input" id="i-name" name="name" value="${esc(name)}" required></div>`;
    if (type === "agent") f += `<div class="field"><label for="i-desc">What it does</label><textarea class="input" id="i-desc" name="desc" rows="2">${esc(it.desc)}</textarea></div>
      <div class="field"><label for="i-prof">Model profile</label><select class="input" id="i-prof" name="prof">${S.profiles.map(p => `<option ${p.id === it.prof ? "selected" : ""}>${p.id}</option>`).join("")}</select></div>
      <fieldset class="field"><legend>Skills</legend><div class="checkgrid">${S.skills.map(s => `<label><input type="checkbox" name="skills" value="${s.name}" ${(it.skills || []).includes(s.name) ? "checked" : ""}> /${esc(s.name)}</label>`).join("")}</div></fieldset>
      <fieldset class="field"><legend>May call</legend><div class="checkgrid">${grants}</div><small class="muted">Writes always stop for your approval.</small></fieldset>`;
    if (type === "skill") f += `<div class="field"><label for="i-when">When to use</label><input class="input" id="i-when" name="when" value="${esc(it.when)}"></div>
      <div class="field"><label for="i-body">Instructions (SKILL.md)</label><textarea class="input code" id="i-body" name="body" rows="8">${esc(it.body)}</textarea></div>
      <fieldset class="field"><legend>Allowed actions</legend><div class="checkgrid">${grants}</div></fieldset>`;
    if (type === "auto") f += `<div class="field two"><div><label for="i-trig">Trigger</label><input class="input" id="i-trig" name="trigger" value="${esc(it.trigger)}"></div>
      <div><label for="i-agent">Agent</label><select class="input" id="i-agent" name="agent">${S.agents.map(a => `<option ${a.name === it.agent ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></div></div>
      <div class="field"><label for="i-skill">Skill</label><select class="input" id="i-skill" name="skill"><option value="">None</option>${S.skills.map(s => `<option ${s.name === it.skill ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></div>`;
    if (type === "collection") f += `<div class="field"><label for="i-desc">Description</label><input class="input" id="i-desc" name="desc" value="${esc(it.desc)}"></div>`;
    return `<form class="form" data-form="item" data-type="${type}" data-id="${it.id}"><h2 class="form-h">${it._new ? "New " + LABEL[type].toLowerCase() : "Edit " + esc(name)}</h2>${f}
      <div class="form-acts"><button class="btn primary" type="submit">Save</button><button class="btn ghost" type="button" data-act="cancel-edit">Cancel</button></div></form>`;
  }

  /* ---------------- trash & settings ---------------- */
  function renderTrash(){
    $("#view").innerHTML = `<div class="plain-v"><div class="view-h"><h1 class="view-title">Trash</h1><span class="muted">Deleted items stay here until you delete them for good.</span>${S.trash.length ? `<div class="view-acts"><button class="btn ghost" type="button" data-act="empty-trash">Empty trash</button></div>` : ""}</div>
      ${S.trash.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Item</th><th>Type</th><th>Deleted</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${S.trash.map((e, i) => `<tr><td><b>${esc(e.item.title || e.item.name)}</b> <span class="idf">${e.item.id}</span></td><td>${LABEL[e.type]}</td><td>${esc(e.at)}</td><td class="row-acts"><button class="btn sm" type="button" data-act="restore" data-i="${i}">Restore</button><button class="btn ghost sm danger-txt" type="button" data-act="purge" data-i="${i}">Delete forever</button></td></tr>`).join("")}</tbody></table></div>`
      : `<div class="empty"><b>Trash is empty.</b><p>When you delete a note, task, agent, skill, automation, chat or collection, it lands here first, so nothing is lost by accident.</p></div>`}</div>`;
  }
  function renderSettings(){
    $("#view").innerHTML = `<div class="plain-v"><div class="view-h"><h1 class="view-title">Settings</h1></div>
      <h2 class="sec-h">Model profiles</h2><p class="muted">Agents ask for a profile, never a model. Change the model here and every agent follows.</p>
      <div class="table-wrap"><table class="table"><thead><tr><th>Profile</th><th>Provider</th><th>Model</th></tr></thead><tbody>${S.profiles.map((p, i) => `<tr><td><b>${p.id}</b></td><td><label class="sr" for="pp${i}">Provider for ${p.id}</label><select class="input" id="pp${i}" data-act="prof" data-i="${i}" data-k="provider">${["Anthropic","OpenAI","Google","Ollama"].map(o => `<option ${o === p.provider ? "selected" : ""}>${o}</option>`).join("")}</select></td><td><label class="sr" for="pm${i}">Model for ${p.id}</label><input class="input" id="pm${i}" value="${esc(p.model)}" data-act="prof" data-i="${i}" data-k="model"></td></tr>`).join("")}</tbody></table></div>
      <h2 class="sec-h">Vault</h2>${dl([["Folder", `<span class="idf">D:\\Studiolo\\vault</span>`], ["Notes", S.notes.length + " Markdown files"], ["Backup", `<button class="btn ghost sm" type="button" data-act="say" data-say="Backup written to vault/.studiolo/backups.">Back up now</button>`]])}
      <h2 class="sec-h">Privacy</h2>${dl([["Telemetry", "Off. Nothing leaves this computer except the model calls you choose."], ["Server", "Listens on 127.0.0.1 only"]])}</div>`;
  }

  /* ---------------- composer (@ agents, / skills) ---------------- */
  function composer(kind, ph){
    return `<div class="composer" data-composer="${kind}"><div class="cinput" contenteditable="true" role="textbox" aria-label="${esc(ph)}" data-ph="${esc(ph)}"></div>
      <div class="crow"><span class="kbd">@</span> agent <span class="kbd">/</span> skill<span class="grow"></span><button class="btn primary sm" type="button" data-act="send">${kind === "chat" ? "Send" : "Post"}</button></div></div>`;
  }
  const PICK = () => ({"@": S.agents.map(a => ({n:a.name, k:a.kind, d:a.desc})).concat([{n:"new-agent", k:"action", d:"Make a new agent"}]),
                       "/": S.skills.map(s => ({n:s.name, k:s.kind, d:s.when})).concat([{n:"new-skill", k:"action", d:"Make a new skill"}])});
  let pk = null;
  function caret(input){
    const s = getSelection(); if (!s.rangeCount) return null; const r = s.getRangeAt(0), node = r.startContainer;
    if (node.nodeType !== 3 || !input.contains(node)) return null;
    const m = node.textContent.slice(0, r.startOffset).match(/(^|\s)([@/])([\p{L}\p{M}\w-]*)$/u);
    return m ? {node, end:r.startOffset, start:r.startOffset - 1 - m[3].length, trig:m[2], q:m[3].toLowerCase()} : null;
  }
  function openPicker(comp, input, info){
    const rank = k => k === "yours" ? 0 : k === "system" ? 1 : 2;
    const items = PICK()[info.trig].filter(x => x.n.toLowerCase().replace(/\s/g, "").includes(info.q.replace(/-/g, "")) || x.n.toLowerCase().includes(info.q)).sort((a, b) => rank(a.k) - rank(b.k));
    if (!pk || pk.comp !== comp) { closePicker(); pk = {comp, input, el:document.createElement("div"), active:0}; pk.el.className = "picker"; comp.appendChild(pk.el); }
    pk.items = items; pk.trig = info.trig; pk.active = Math.min(pk.active, Math.max(items.length - 1, 0));
    pk.el.innerHTML = `<div class="picker-h">${info.trig === "@" ? "Agents" : "Skills"} · yours first</div>` + (items.length ? `<ul role="listbox">${items.map((x, i) => `<li role="option" aria-selected="${i === pk.active}" data-pick="${i}"><span class="pk-n">${info.trig}${esc(x.n)}</span><span class="pk-k">${x.k}</span><small>${esc(x.d)}</small></li>`).join("")}</ul>` : `<p class="muted sm pk-none">No match. Make one with ${info.trig === "@" ? "@new-agent" : "/new-skill"}.</p>`);
  }
  function closePicker(){ if (pk) { pk.el.remove(); pk = null; } }
  function choosePick(i){
    if (!pk) return; const info = caret(pk.input), x = pk.items[i], trig = pk.trig; if (!info || !x) return closePicker();
    const text = info.node.textContent;
    if (x.k === "action") { info.node.textContent = text.slice(0, info.start) + text.slice(info.end); closePicker(); go("agents"); UI.agents.tab = trig === "@" ? "agents" : "skills"; newItem(trig === "@" ? "agent" : "skill"); return; }
    const after = info.node.splitText(info.end); info.node.textContent = text.slice(0, info.start);
    const tok = document.createElement("span"); tok.className = "tok " + (trig === "@" ? "agent" : "skill"); tok.contentEditable = "false"; tok.textContent = trig + x.n.replace(/\s/g, "");
    const sp = document.createTextNode("\u00a0"); after.parentNode.insertBefore(tok, after); after.parentNode.insertBefore(sp, after);
    const r = document.createRange(); r.setStart(sp, 1); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); closePicker();
  }
  function send(comp){
    const input = comp.querySelector(".cinput"), text = input.innerText.trim();
    if (!text) { toast("Type something first"); input.focus(); return; }
    const agent = input.querySelector(".tok.agent")?.textContent || "@Librarian";
    if (comp.dataset.composer === "comment") {
      const t = find("tasks", UI.panel.id); t.comments.push({by:"You", at:"now", text}); input.innerHTML = ""; renderPanel(); toast(input.querySelector(".tok.agent") ? `Asked ${agent}` : "Comment posted"); return;
    }
    let th = find("threads", UI.chat.sel); if (!th) { newThread(); th = find("threads", UI.chat.sel); }
    th.msgs.push({role:"you", html:input.innerHTML}); const m = {role:"agent", agent, text:"", streaming:true}; th.msgs.push(m); th.updated = "now";
    if (UI.view !== "chat") go("chat"); else render();
    const words = "In the real app this answer streams in word by word as the model writes it, and every claim ends with the note it came from [N-0042].".split(" ");
    let i = 0; const tick = () => { if (i < words.length) { m.text += (i ? " " : "") + words[i++]; const p = $$("#msgs .msg.agent p").pop(); if (p) p.innerHTML = citeify(m.text); setTimeout(tick, 60); } else { m.streaming = false; m.steps = [["library.search","read","120 ms"],["answer","stream","1.4 s"]]; if (UI.view === "chat") renderChat(); const a = $("#announce"); if (a) a.textContent = agent + " answered: " + m.text; } };
    tick();
  }

  /* ---------------- panel (drawer) ---------------- */
  function openPanel(type, id, mode = "view"){ UI.panel = {type, id, mode}; if (type === "task") UI.board.sel = id; renderPanel(); }
  function renderPanel(){
    const P = $("#panel");
    if (!UI.panel) { P.hidden = true; document.body.classList.remove("panel-open"); return; }
    const {type, id} = UI.panel, it = UI.panel.draft || find(LIST[type], id);
    if (!it) { UI.panel = null; return renderPanel(); }
    P.hidden = false; document.body.classList.add("panel-open");
    P.innerHTML = `<button type="button" class="icon-btn panel-x" data-act="close-panel" aria-label="Close panel">✕</button>` + (type === "task" ? taskPanel(it) : itemPanel(type, it));
  }
  function newItem(type){
    const base = {agent:{id:nid("A"), name:"", kind:"yours", on:true, desc:"", prof:"fast", skills:[], acts:["library.search"], runs:[]},
      skill:{id:nid("S"), name:"", kind:"yours", when:"", acts:["library.search"], body:"---\nname: \ndescription: \n---\n"},
      auto:{id:nid("U"), name:"", on:true, trigger:"Daily 09:00", agent:"Librarian", skill:"", next:"—", last:"never", log:[]},
      collection:{id:nid("COL"), name:"", desc:""}}[type];
    base._new = true; UI.panel = {type, id:base.id, mode:"edit", draft:base}; renderPanel(); setTimeout(() => $("#panel input")?.focus(), 30);
  }
  function newThread(){ const th = {id:nid("TH"), title:"New chat", updated:"now", msgs:[]}; S.threads.unshift(th); UI.chat.sel = th.id; }

  /* ---------------- palette ---------------- */
  function openPalette(){
    const d = $("#palette"); d.showModal(); const q = $("#pq"); q.value = ""; paletteList(""); q.focus();
  }
  function paletteList(q){
    q = q.toLowerCase();
    const acts = [["New note","new-note"],["New task","new-task"],["New agent","new-agent-p"],["New skill","new-skill-p"],["New chat","new-thread"],["Open Trash","go-trash"],["Open Settings","go-settings"]].filter(a => a[0].toLowerCase().includes(q)).map(a => ({label:a[0], sub:"Action", act:a[1]}));
    const items = [...S.notes.map(n => ({label:n.title, sub:"Note " + n.id, act:"open-note", id:n.id})), ...S.tasks.map(t => ({label:t.title, sub:"Task " + t.id, act:"open-task", id:t.id})),
      ...S.agents.map(a => ({label:"@" + a.name, sub:"Agent", act:"open-item", type:"agent", id:a.id})), ...S.skills.map(s => ({label:"/" + s.name, sub:"Skill", act:"open-item", type:"skill", id:s.id})),
      ...S.threads.map(t => ({label:t.title, sub:"Chat", act:"chat-sel", id:t.id}))].filter(x => !q || (x.label + " " + x.sub).toLowerCase().includes(q));
    const all = [...acts, ...items].slice(0, 12);
    $("#pl").innerHTML = all.map((x, i) => `<li role="option" aria-selected="${i === 0}"><button type="button" data-act="${x.act}" ${x.id ? `data-id="${x.id}"` : ""} ${x.type ? `data-type="${x.type}"` : ""} data-pal="1"><span>${esc(x.label)}</span><span class="muted sm">${esc(x.sub)}</span></button></li>`).join("") || `<li class="muted pk-none">Nothing matches "${esc(q)}".</li>`;
  }

  /* ---------------- routing / render ---------------- */
  const VIEWS = new Set(["library", "board", "chat", "agents", "trash", "settings"]);
  function go(v){ if (!VIEWS.has(v)) v = "library"; UI.view = v; if (location.hash.slice(1) !== v) history.replaceState(null, "", "#" + v); render(); }
  function render(){ renderNav(); switch (UI.view) { case "board": renderBoard(); break; case "chat": renderChat(); break; case "agents": renderAgents(); break; case "trash": renderTrash(); break; case "settings": renderSettings(); break; default: renderLibrary(); } renderPanel(); }

  /* ---------------- events ---------------- */
  document.addEventListener("click", e => {
    const el = e.target.closest("[data-act]"); if (!el) return;
    if (el.tagName === "INPUT" || el.tagName === "SELECT") return;
    const a = el.dataset.act, id = el.dataset.id;
    if (el.dataset.pal) $("#palette").close();
    switch (a) {
      case "go": e.preventDefault(); UI.panel = null; go(el.dataset.v); break;
      case "go-review": UI.panel = null; UI.lib.filter = "review"; UI.lib.edit = false; { const d = S.notes.find(n => n.status === "draft"); if (d) UI.lib.sel = d.id; } go("library"); break;
      case "undo": if (undoFn) { const f = undoFn; undoFn = null; $("#toast").hidden = true; f(); } break;
      case "say": toast(el.dataset.say); break;
      case "lib-filter": UI.lib.filter = el.dataset.v; UI.lib.edit = false; const first = libList()[0]; if (first && !libList().some(n => n.id === UI.lib.sel)) UI.lib.sel = first.id; renderLibrary(); break;
      case "lib-tag": UI.lib.tag = UI.lib.tag === el.dataset.v ? "" : el.dataset.v; renderLibrary(); break;
      case "lib-sel": UI.lib.sel = id; UI.lib.edit = false; UI.lib.tab = "note"; renderLibrary(); $(`.note-row[data-id="${id}"]`)?.focus(); break;
      case "lib-tab": UI.lib.tab = el.dataset.v; $("#reader").innerHTML = renderNote(); break;
      case "open-note": UI.panel = null; UI.lib.sel = id; UI.lib.tab = "note"; UI.lib.edit = false; UI.lib.filter = "all"; UI.lib.tag = ""; UI.lib.q = ""; go("library"); break;
      case "open-task": if (UI.view !== "board") go("board"); openPanel("task", id); renderBoard(); break;
      case "open-item": openPanel(el.dataset.type, id); break;
      case "open-collection": openPanel("collection", id); break;
      case "open-thread": openPanel("thread", id); break;
      case "close-panel": UI.panel = null; UI.board.sel = null; render(); break;
      case "edit": if (el.dataset.type === "note") { UI.lib.edit = true; UI.lib.sel = id; if (UI.view !== "library") go("library"); else $("#reader").innerHTML = renderNote(); setTimeout(() => $("#f-title")?.focus(), 30); } else { UI.panel = {type:el.dataset.type, id, mode:"edit"}; renderPanel(); setTimeout(() => $("#panel input")?.focus(), 30); } break;
      case "cancel-edit": if (UI.lib.edit) { UI.lib.edit = false; $("#reader").innerHTML = renderNote(); } else if (UI.panel) { if (UI.panel.draft) UI.panel = null; else UI.panel.mode = "view"; renderPanel(); } break;
      case "del": { const slot = $("#confirm-slot"); if (slot) slot.innerHTML = confirmBar(el.dataset.type, id); $(".confirm .btn")?.focus(); break; }
      case "del-no": $("#confirm-slot").innerHTML = ""; break;
      case "del-yes": if (el.dataset.type === "note") UI.lib.edit = false; removeItem(el.dataset.type, id); break;
      case "dup": { const list = S[LIST[el.dataset.type]], src = find(LIST[el.dataset.type], id); const copy = JSON.parse(JSON.stringify(src)); copy.id = nid(el.dataset.type === "task" ? "T" : el.dataset.type === "agent" ? "A" : el.dataset.type === "skill" ? "S" : "U"); copy.kind = "yours"; if (copy.name) copy.name += " (copy)"; if (copy.title) copy.title += " (copy)"; delete copy.wait; list.splice(list.indexOf(src) + 1, 0, copy); render(); openPanel(el.dataset.type, copy.id, "edit"); toast("Duplicated. Edit the copy, then save.", () => { list.splice(list.indexOf(copy), 1); UI.panel = null; render(); }); break; }
      case "accept": { const n = find("notes", id); n.status = "accepted"; n.accepted = TODAY; n.versions.unshift({v:n.versions.length + 1, at:TODAY + " now", by:"You", change:"Accepted the draft"}); render(); toast(`Accepted ${id}`, () => { n.status = "draft"; n.accepted = "—"; n.versions.shift(); render(); }); break; }
      case "retry": S.failed = S.failed.filter(c => c.id !== id); render(); toast("Captured on retry. Distiller is drafting it."); break;
      case "ms": break;
      case "task-from-note": { const n = find("notes", id); const t = {id:nid("T"), title:"Act on: " + n.title, col:"inbox", pri:"should", due:"", owner:"You", desc:"", notes:[id], checklist:[], comments:[]}; S.tasks.unshift(t); go("board"); openPanel("task", t.id, "edit"); toast(`${t.id} created from ${id}`, () => { S.tasks.splice(S.tasks.indexOf(t), 1); UI.panel = null; render(); }); break; }
      case "new-note": { const n = {id:nid("N"), title:"Untitled note", col:S.collections[0]?.id || "", tags:[], status:"accepted", source:{label:"Written by hand", url:"local://notes"}, snapshot:"—", captured:TODAY, accepted:TODAY, by:"You", words:0, summary:"", ideas:[], milestones:[], quote:"", versions:[{v:1, at:TODAY + " now", by:"You", change:"Created"}]}; S.notes.unshift(n); UI.lib.sel = n.id; UI.lib.edit = true; UI.lib.filter = "all"; go("library"); setTimeout(() => { $("#f-title")?.select(); }, 30); break; }
      case "new-collection": newItem("collection"); break;
      case "new-task": { const t = {id:nid("T"), title:"", col:el.dataset.col || "inbox", pri:"should", due:"", owner:"You", desc:"", notes:[], checklist:[], comments:[]}; if (UI.view !== "board") go("board"); UI.panel = {type:"task", id:t.id, mode:"edit", draft:t}; renderPanel(); setTimeout(() => $("#t-title")?.focus(), 30); break; }
      case "new-item": newItem(el.dataset.type); break;
      case "new-agent-p": go("agents"); UI.agents.tab = "agents"; renderAgents(); newItem("agent"); break;
      case "new-skill-p": go("agents"); UI.agents.tab = "skills"; renderAgents(); newItem("skill"); break;
      case "go-trash": go("trash"); break;
      case "go-settings": go("settings"); break;
      case "new-thread": newThread(); go("chat"); setTimeout(() => $(".convo .cinput")?.focus(), 30); break;
      case "chat-sel": UI.chat.sel = id; go("chat"); break;
      case "ag-tab": UI.agents.tab = el.dataset.v; UI.panel = null; render(); break;
      case "toggle-auto": { const u = find("autos", id); u.on = !u.on; el.setAttribute("aria-checked", u.on); toast(`${u.name} turned ${u.on ? "on" : "off"}`); break; }
      case "lay": UI.board.layout = el.dataset.v; renderBoard(); break;
      case "approve": { const t = S.tasks.find(x => x.wait); if (!t) break; t.wait = false; const prev = t.col; t.col = "doing"; UI.decided = "approved"; render(); toast(`Approved. ${t.id} moved to Doing`, () => { t.col = prev; t.wait = true; UI.decided = null; render(); }); break; }
      case "deny": { const t = S.tasks.find(x => x.wait); if (!t) break; t.wait = false; UI.decided = "denied"; render(); toast("Denied. Board Keeper's run stopped", () => { t.wait = true; UI.decided = null; render(); }); break; }
      case "restore": restore(S.trash[+el.dataset.i]); break;
      case "purge": { const [x] = S.trash.splice(+el.dataset.i, 1); render(); toast(`${x.item.title || x.item.name} deleted for good`); break; }
      case "empty-trash": { const n = S.trash.length; S.trash = []; render(); toast(`${n} item(s) deleted for good`); break; }
      case "send": send(el.closest("[data-composer]")); break;
      case "open-palette": openPalette(); break;
    }
  });
  document.addEventListener("change", e => {
    const el = e.target;
    if (el.dataset.act === "ms") { const n = find("notes", UI.lib.sel); n.milestones[+el.dataset.i].done = el.checked; }
    if (el.dataset.act === "ck") { const t = find("tasks", el.dataset.id); t.checklist[+el.dataset.i].done = el.checked; renderBoard(); }
    if (el.dataset.act === "lib-sort") { UI.lib.sort = el.value; renderLibrary(); }
    if (el.dataset.act === "prof") { S.profiles[+el.dataset.i][el.dataset.k] = el.value; toast(`Profile ${S.profiles[+el.dataset.i].id} updated`); }
  });
  document.addEventListener("input", e => {
    const el = e.target;
    if (el.dataset.act === "lib-q") { UI.lib.q = el.value; const pos = el.selectionStart; renderLibrary(); const q = $("#libq"); q.focus(); q.setSelectionRange(pos, pos); }
    if (el.id === "pq") paletteList(el.value);
    if (el.classList.contains("cinput")) { const info = caret(el); info ? openPicker(el.closest("[data-composer]"), el, info) : closePicker(); }
  });
  document.addEventListener("submit", e => {
    e.preventDefault(); const f = e.target, fd = new FormData(f), kind = f.dataset.form;
    const name = (fd.get("title") ?? fd.get("name") ?? "").toString().trim();
    const err = !name ? "Give it a name." : /[^\p{L}\p{M}\p{N}\s().,:&'’-]/u.test(name) ? "Use letters (any language), numbers, spaces and simple punctuation." : "";
    const nameIn = f.querySelector('[name="title"],[name="name"]');
    if (kind === "item" && !err && ["agent","skill"].includes(f.dataset.type)) {
      const list = f.dataset.type === "agent" ? S.agents : S.skills, key = name.toLowerCase().replace(/\s/g, "");
      if (list.some(x => x.id !== f.dataset.id && x.name.toLowerCase().replace(/\s/g, "") === key)) { showErr(nameIn, `${f.dataset.type === "agent" ? "@" : "/"}${name.replace(/\s/g, "")} already exists. Pick another name.`); return; }
    }
    if (err) { showErr(nameIn, err); return; }
    if (kind === "note") {
      const n = find("notes", f.dataset.id);
      Object.assign(n, {title:name, col:fd.get("col"), tags:fd.get("tags").split(",").map(s => s.trim()).filter(Boolean), summary:fd.get("summary"), ideas:fd.get("ideas").split("\n").map(s => s.trim()).filter(Boolean), quote:fd.get("quote")});
      const ms = fd.get("milestones").split("\n").map(s => s.trim()).filter(Boolean); n.milestones = ms.map(t => ({t, done:(n.milestones.find(m => m.t === t) || {}).done || false}));
      n.versions.unshift({v:n.versions.length + 1, at:TODAY + " now", by:"You", change:"Edited"}); n.words = (n.summary + " " + n.ideas.join(" ")).split(/\s+/).filter(Boolean).length;
      UI.lib.edit = false; render(); toast(`Saved ${n.id} as v${n.versions[0].v}`);
    } else if (kind === "task") {
      let t = find("tasks", f.dataset.id); const isNew = !t; if (isNew) { t = UI.panel.draft; S.tasks.unshift(t); }
      Object.assign(t, {title:name, desc:fd.get("desc"), col:fd.get("col"), pri:fd.get("pri"), due:fd.get("due"), owner:fd.get("owner"), notes:fd.getAll("notes")});
      const ck = fd.get("checklist").split("\n").map(s => s.trim()).filter(Boolean); t.checklist = ck.map(x => ({t:x, done:(t.checklist.find(c => c.t === x) || {}).done || false}));
      UI.panel = {type:"task", id:t.id, mode:"view"}; UI.board.sel = t.id; render(); toast(isNew ? `${t.id} added to ${COLS.find(c => c[0] === t.col)[1]}` : `Saved ${t.id}`);
    } else if (kind === "item") {
      const type = f.dataset.type, list = S[LIST[type]]; let it = find(LIST[type], f.dataset.id); const isNew = !it;
      if (isNew) { it = UI.panel.draft; delete it._new; list.unshift(it); }
      it[type === "thread" ? "title" : "name"] = name; if (type === "thread") it.title = name;
      ["desc","prof","when","body","trigger","agent","skill"].forEach(k => { if (fd.has(k)) it[k] = fd.get(k); });
      if (f.querySelector('[name="acts"]')) it.acts = fd.getAll("acts");
      if (f.querySelector('[name="skills"]')) it.skills = fd.getAll("skills");
      UI.panel = {type, id:it.id, mode:"view"}; render(); toast(isNew ? `${LABEL[type]} created` : "Saved");
    }
  });
  function showErr(input, msg){ let e = input.parentNode.querySelector(".err"); if (!e) { e = document.createElement("small"); e.className = "err"; input.after(e); } e.textContent = msg; input.setAttribute("aria-invalid", "true"); input.focus(); }
  // thread rename uses the generic item form
  LIST.thread = "threads";

  /* keyboard */
  document.addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); return; }
    if (e.key === "Escape" && pk) { closePicker(); return; }
    if (e.key === "Escape" && UI.panel && !$("#palette").open) { UI.panel = null; UI.board.sel = null; render(); return; }
    const inp = e.target.closest?.(".cinput");
    if (inp) {
      if (e.isComposing) return;
      if (pk) { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); pk.active = (pk.active + (e.key === "ArrowDown" ? 1 : -1) + pk.items.length) % Math.max(pk.items.length, 1); const info = caret(inp); info && openPicker(pk.comp, inp, info); } else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); choosePick(pk.active); } return; }
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(inp.closest("[data-composer]")); } return;
    }
    if (e.target.id === "pq" && e.key === "Enter") { e.preventDefault(); $("#pl button")?.click(); return; }
    const c = e.target.closest?.(".card");
    if (c) {
      if (e.altKey && (e.key === "ArrowRight" || e.key === "ArrowLeft")) { e.preventDefault(); const t = find("tasks", c.dataset.id), k = COLS.findIndex(x => x[0] === t.col) + (e.key === "ArrowRight" ? 1 : -1); if (k >= 0 && k < COLS.length) moveTask(t, COLS[k][0]); }
      else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openPanel("task", c.dataset.id); renderBoard(); }
    }
  });
  document.addEventListener("mousedown", e => { const li = e.target.closest("[data-pick]"); if (li) { e.preventDefault(); choosePick(+li.dataset.pick); } });
  document.addEventListener("click", e => { const c = e.target.closest(".card"); if (c && !e.target.closest("[data-act]")) { openPanel("task", c.dataset.id); renderBoard(); } });
  function moveTask(t, col){
    if (t.col === col) return; const prev = t.col, wasWait = t.wait; t.col = col; if (t.wait) { t.wait = false; UI.decided = "superseded by your own move"; }
    render(); $(`.card[data-id="${t.id}"]`)?.focus();
    toast(`${t.id} moved to ${COLS.find(x => x[0] === col)[1]}`, () => { t.col = prev; t.wait = wasWait; if (wasWait) UI.decided = null; render(); });
  }
  document.addEventListener("dragstart", e => { const c = e.target.closest?.(".card"); if (c) { e.dataTransfer.setData("text/plain", c.dataset.id); c.classList.add("dragging"); } });
  document.addEventListener("dragend", e => { e.target.closest?.(".card")?.classList.remove("dragging"); $$(".col.drop").forEach(x => x.classList.remove("drop")); });
  document.addEventListener("dragover", e => { const col = e.target.closest?.(".col"); if (col) { e.preventDefault(); $$(".col.drop").forEach(x => x !== col && x.classList.remove("drop")); col.classList.add("drop"); } });
  document.addEventListener("drop", e => { const col = e.target.closest?.(".col"); if (!col) return; e.preventDefault(); const t = find("tasks", e.dataTransfer.getData("text/plain")); if (t) moveTask(t, col.dataset.col); });
  $("#capForm").addEventListener("submit", e => { e.preventDefault(); e.stopPropagation(); const v = $("#cap").value.trim(); if (!v) { toast("Paste a link first"); $("#cap").focus(); return; } $("#cap").value = ""; toast("Capturing. The draft will wait in To review."); }, true);
  window.addEventListener("hashchange", () => go(location.hash.slice(1)));
  go(location.hash.slice(1) || "library");
})();
