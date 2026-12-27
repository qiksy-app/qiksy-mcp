/**
 * THE FRONT OF THE BROWSER IS ONE SEAT, AND AGENTS TAKE TURNS FOR IT (owner, 27.12.2026, council
 * step 2).
 *
 * Several agent sessions drive the same Chrome through one hub. Almost everything they do works in
 * a background tab, but three things need a tab IN FRONT: a real key or click from the OS, a
 * picture of a background tab (borrowed for a moment), and an explicit qa_focus_tab. Before this,
 * whichever session asked last simply took the front, so a session typing real keys into ChatGPT
 * could have its tab pulled away between two presses by a neighbour wanting a screenshot, and the
 * person watching saw tabs flicker back and forth.
 *
 * So the hub keeps one seat. A session that BORROWS the front for real presses holds the seat until
 * it gives the front back (or goes quiet for `idleMs`: a session that died mid-run must not hold
 * the browser forever). Any other session's front-taking call waits for the seat in arrival order;
 * if the wait outlasts its budget it gets a plain «busy» answer instead of snatching the front.
 * Calls that do not need the front are never held up, whoever sits in the seat.
 */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Which calls need the front of the browser, and whether they KEEP it after the call returns. */
export function frontNeed(tool, args = {}) {
  if (tool === 'qa_focus_tab') {
    if (args.giveBack != null) return 'release';
    return args.borrow ? 'hold' : 'pass';
  }
  /* A picture of a named tab may borrow the front for a moment inside the extension (1.95); a
     picture without a tabId is of the tab already in front and moves nothing. */
  if (tool === 'qa_screenshot' && args.tabId != null) return 'pass';
  return null;
}

export function createFrontDesk({ now = Date.now, idleMs = 20_000, maxWaitMs = 25_000, stepMs = 120 } = {}) {
  let holder = null; // { agent, since, seen }
  const queue = []; // agents waiting, in arrival order
  const held = () => holder && now() - holder.seen <= idleMs;

  /** The seat is this agent's to use now: nobody holds it, or it holds it itself, and nobody who
   *  came earlier is still waiting. */
  const mayGo = (agent) => (!held() || holder.agent === agent) && (queue[0] === agent || !queue.length || holder?.agent === agent);

  return {
    /** Any call from the agent in the seat keeps the seat warm (its presses are checked one by one
     *  with qa_tabs, so a long typing run is not mistaken for a dead session). */
    touch(agent) {
      if (holder && holder.agent === agent && held()) holder.seen = now();
    },

    /** Wait for the seat. Resolves `null` to go ahead, or a «busy» answer to send back instead. */
    async enter(agent, tool, args, budgetMs = 15_000) {
      const need = frontNeed(tool, args);
      if (!need || need === 'release') return null;
      const key = agent || 'anonymous';
      if (mayGo(key) && !queue.length) return null;
      const until = now() + Math.max(0, Math.min(maxWaitMs, budgetMs * 0.6));
      queue.push(key);
      try {
        while (!mayGo(key)) {
          if (now() >= until) {
            return {
              ok: false,
              busy: true,
              error: 'another agent session is using the front of this browser right now (real keys or a picture), and taking it away mid-press would send its keys to the wrong tab',
              whatNow: 'Call again in a few seconds. Reading verbs (qa_snapshot, qa_read, qa_collect) and synthetic actions (qa_click, qa_type, qa_fill_json) work in a background tab and do not need to wait.',
            };
          }
          await sleep(stepMs);
        }
        return null;
      } finally {
        const at = queue.indexOf(key);
        if (at !== -1) queue.splice(at, 1);
      }
    },

    /** After the call went through: a borrow takes the seat, a give-back frees it. */
    after(agent, tool, args, result) {
      const need = frontNeed(tool, args);
      const key = agent || 'anonymous';
      if (need === 'hold' && result && result.raised !== false && result.ok !== false) holder = { agent: key, since: now(), seen: now() };
      if (need === 'release' && holder && holder.agent === key) holder = null;
    },

    /** For qa_status and tests: who sits in the seat and who waits. */
    state() {
      return { holder: held() ? holder.agent : null, waiting: [...queue] };
    },
  };
}

/**
 * A TAB AN AGENT OPENED IS THAT AGENT'S WHILE IT IS STILL WORKING (council step 2).
 *
 * Two sessions on one browser used to share every tab, so a session told «act on the active tab»
 * could type into the ChatGPT tab its neighbour had just opened. The hub now remembers which
 * session opened a tab through the bridge, marks it in qa_tabs («yours» or «another agent's»), and
 * refuses to ACT in another session's tab while that session has been active within `quietMs`.
 * Reading is never refused, tabs the person opened belong to nobody, and once the other session
 * goes quiet its tabs are free to take over: a finished run must not lock a tab forever.
 */
const ACTS_IN_TAB = new Set([
  'qa_click', 'qa_press', 'qa_type', 'qa_type_many', 'qa_upload', 'qa_navigate', 'qa_reload',
  'qa_close_tab', 'qa_eval', 'qa_hover', 'qa_click_point', 'qa_drag_point',
]);

export function createTabClaims({ now = Date.now, quietMs = 120_000 } = {}) {
  const openedBy = new Map(); // tabId → agent
  const lastCall = new Map(); // agent → time of its last call through the hub
  const busy = (agent) => now() - (lastCall.get(agent) ?? 0) <= quietMs;

  return {
    seen(agent) {
      if (agent) lastCall.set(agent, now());
    },

    /** A reply that opened a tab: it is the caller's from now on. */
    opened(agent, tool, result) {
      if (!agent || !result || typeof result !== 'object' || result.tabId == null) return;
      if (tool === 'qa_open_tab' || tool === 'qa_open_isolated' || tool === 'qa_site_ask') openedBy.set(Number(result.tabId), agent);
    },

    closed(tabId) {
      openedBy.delete(Number(tabId));
    },

    /** Null to go ahead, or the refusal to send back. */
    check(agent, tool, args = {}) {
      const acts = ACTS_IN_TAB.has(tool) || (tool === 'qa_focus_tab' && args.borrow);
      if (!acts || !agent || args.tabId == null) return null;
      const owner = openedBy.get(Number(args.tabId));
      if (!owner || owner === agent || !busy(owner)) return null;
      return {
        ok: false,
        othersTab: true,
        error: 'this tab was opened by another agent session that is still working in it, and acting here would get in its way',
        whatNow: 'Open a tab of your own for this site with qa_open_tab { url }. Reading this tab (qa_snapshot, qa_read, qa_screenshot) is fine. The tab becomes free to take over once that session has been quiet for two minutes.',
      };
    },

    /** qa_tabs answered for this agent: say whose each tab is. */
    mark(agent, result) {
      if (!agent || !Array.isArray(result?.tabs)) return result;
      const tabs = result.tabs.map((t) => {
        const owner = openedBy.get(Number(t?.tabId));
        if (!owner) return t;
        if (owner === agent) return { ...t, openedBy: 'you' };
        return busy(owner) ? { ...t, openedBy: 'another agent', busy: true } : { ...t, openedBy: 'another agent' };
      });
      return { ...result, tabs };
    },
  };
}
