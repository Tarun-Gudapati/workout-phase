/* Ask: chat with an AI coach (Claude, through the coach-ai Edge Function) that is sent a summary of this log.
   The chat is kept in this browser only. */

const Ask = (() => {
  const KEEP = 30;
  const SEND = 12;
  const SUGGEST = [
    "How is my progress over the last month?",
    "Which lifts are lagging for my bodyweight?",
    "Should I switch to the 4-day plan?",
    "What should I do today if I only have 45 minutes?",
  ];
  let busy = false;

  const key = () => `jw.gym.ask:${Store.account || "local"}`;
  const load = () => {
    try {
      return JSON.parse(localStorage.getItem(key())) || [];
    } catch (e) {
      return [];
    }
  };
  const keep = (list) => localStorage.setItem(key(), JSON.stringify(list.slice(-KEEP)));
  const add = (msg) => keep([...load(), { ...msg, at: Date.now() }]);

  function context() {
    const db = Store.db, s = db.settings, bw = bodyweight();
    const fin = Store.finishedSessions();
    const today = new Date();
    const name = (Sync.profile && Sync.profile.display_name) || "the athlete";
    const dayName = (k) => {
      const id = s.week[k];
      return id ? PROGRAM.days[id].name : `Rest${s.restLabels[k] ? ` (${s.restLabels[k]})` : ""}`;
    };
    const out = [
      `Today: ${fmtDate(today)}, ${DAY_NAMES[Logic.dayKey(today)]}.`,
      `Athlete: ${name}. Bodyweight ${bw ? fmtKg(bw) + " kg" : "unknown"}. Diet: cutting at ${s.kcal} kcal/day, 175 g protein minimum.`,
      `Split: ${PROGRAM.plans[s.plan].name}. Week: ${Store.DAYS.map((k) => `${DAY_NAMES[k].slice(0, 3)} ${dayName(k)}`).join(", ")}.`,
      "",
      "Workouts in the plan (exercise sets x reps, RIR, Nippard tier):",
      ...Store.planOrder().map((id) => {
        const d = PROGRAM.days[id];
        return `- ${d.name}, about ${dayMinutes(id)} min: ` + daySlots(id).map((sl, k) => {
          const ex = EXERCISES[sl.exId];
          return `${ex.name} ${sl.sets}x${sl.reps[0]}-${sl.reps[1]} RIR ${d.slots[k].rir}${ex.tier ? ` [${ex.tier}]` : ""}`;
        }).join("; ");
      }),
    ];
    if (bw) {
      const ids = [...new Set(fin.flatMap((x) => x.entries.map((e) => e.exId)))].filter((id) => STANDARDS.ex[id]);
      out.push("", `Strength against men's standards at ${fmtKg(bw)} kg (best estimated 1RM, level, next level 1RM):`);
      ids.forEach((id) => {
        const r = Logic.strengthLevel(id, bw);
        if (r && r.e1) out.push(`- ${EXERCISES[id].name}: ${fmtInt(r.e1)} kg, ${r.name}${r.next ? `, ${r.next.name} at ${fmtInt(r.next.kg)} kg` : ""}`);
      });
    }
    out.push("", `Last workouts (newest last; sets are kg x reps, BW = bodyweight). ${fin.length} finished in total:`);
    fin.slice(-15).forEach((x) => {
      const st = Logic.sessionStats(x);
      out.push(`- ${fmtDate(x.date)} ${PROGRAM.days[x.dayId].name}, ${st.minutes} min: ` + x.entries.map((e) =>
        `${EXERCISES[e.exId].name} ${Logic.fmtSets(e) || "skipped"}${e.notes ? ` (note: ${e.notes})` : ""}`).join("; "));
    });
    const d = db.draft;
    if (d && !d.editingId) {
      out.push("", `Unsaved workout started ${fmtDate(d.date)} ${fmtTime(d.date)}: ${PROGRAM.days[d.dayId].name}, ` +
        d.entries.map((e) => `${EXERCISES[e.exId].name} ${e.sets.filter((x) => num(x.reps) > 0).map((x) => `${x.kg || "BW"}x${x.reps}`).join(", ") || "not done"}`).join("; "));
    }
    const checks = [...db.checkins].sort((a, b) => a.week.localeCompare(b.week)).slice(-6);
    if (checks.length) {
      out.push("", "Weekly check-ins (week, 7-day average weight, waist):");
      checks.forEach((c) => out.push(`- ${c.week}: ${c.weight || "-"} kg, waist ${c.waist || "-"} cm${c.creatine ? ", creatine" : ""}${c.perfDown ? ", performance falling" : ""}`));
    }
    return out.join("\n");
  }

  /* Small Markdown subset for replies: paragraphs, bullet and numbered lists, **bold**, `code`, ### headings. */
  function md(text) {
    const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>");
    const html = [];
    let list = null;
    const close = () => {
      if (list) html.push(`</${list}>`);
      list = null;
    };
    text.split("\n").forEach((line) => {
      const t = line.trim();
      const ul = t.match(/^[-*•]\s+(.*)/), ol = t.match(/^\d+[.)]\s+(.*)/);
      if (ul || ol) {
        const tag = ul ? "ul" : "ol";
        if (list !== tag) {
          close();
          html.push(`<${tag}>`);
          list = tag;
        }
        html.push(`<li>${inline((ul || ol)[1])}</li>`);
        return;
      }
      close();
      if (!t) return;
      const h = t.match(/^#{1,4}\s+(.*)/);
      html.push(h ? `<p><b>${inline(h[1])}</b></p>` : `<p>${inline(t)}</p>`);
    });
    close();
    return html.join("");
  }

  const bubble = (m) => m.role === "user"
    ? `<div class="bubble me">${esc(m.content)}</div>`
    : `<div class="bubble ai${m.error ? " err" : ""}">${md(m.content)}</div>`;

  function render() {
    const list = load();
    const ready = Sync.enabled && !!Store.account;
    app.innerHTML = `
      <h1 class="page-title">Ask</h1>
      ${ready ? "" : `<section class="panel"><p>Ask needs an account so each question can be checked and your log sent with it. <a class="link" href="#/account">Sign in</a></p></section>`}
      <div class="chat">
        ${list.length ? list.map(bubble).join("") : `<section class="panel">
          <p class="small muted">Ask about your training, lifts, recovery or the diet plan. The coach sees your plan, your last 15 workouts, your check-ins and your strength levels.</p>
          ${ready ? `<div class="sugg">${SUGGEST.map((q) => `<button class="btn sm" data-ask="${esc(q)}">${esc(q)}</button>`).join("")}</div>` : ""}
        </section>`}
        ${busy ? `<div class="bubble ai typing" aria-live="polite">Thinking…</div>` : ""}
      </div>
      ${ready ? `<form id="ask-form" class="ask-form">
        <textarea id="ask-q" rows="2" maxlength="2000" placeholder="Ask the coach…" aria-label="Your question"${busy ? " disabled" : ""}></textarea>
        <button class="btn acc"${busy ? " disabled" : ""}>Send</button>
      </form>` : ""}
      <p class="small muted" style="padding:8px 4px">Answers come from Claude Sonnet 5.5 and can be wrong. For pain or an injury, see a doctor or physio.${list.length ? ` <button class="link" data-act="ask-clear">Clear chat</button>` : ""}</p>
    `;
    const last = app.querySelector(".chat > :last-child");
    if (last && list.length) last.scrollIntoView({ block: "end" });
  }

  const repaint = () => currentView() === "ask" && rerender();

  async function send(text) {
    text = (text || "").trim();
    if (!text || busy) return;
    add({ role: "user", content: text });
    busy = true;
    repaint();
    try {
      const msgs = load().filter((m) => !m.error).slice(-SEND).map(({ role, content }) => ({ role, content }));
      add({ role: "assistant", content: await Sync.ask(msgs, context()) });
    } catch (err) {
      add({ role: "assistant", content: `No answer: ${err.message}`, error: true });
    }
    busy = false;
    repaint();
  }

  async function clear() {
    if (!(await UI.ask({ title: "Clear the chat?", text: "It is only stored on this device.", ok: "Clear", danger: true }))) return;
    localStorage.removeItem(key());
    repaint();
  }

  return { render, send, clear };
})();
