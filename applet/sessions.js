// Rules that turn what is known about a session into what the applet shows.
// Nothing here touches files or the UI, so it can be tested outside Cinnamon.

// Most urgent first
var STATES = ["attention", "error", "working", "doneLong", "doneQuick", "idle"];

var PHASE_BY_EVENT = {
    prompt: "working",
    attention: "attention",
    done: "done",
    error: "error",
    interrupted: "idle",
};

function isActive(phase) {
    return phase === "working" || phase === "attention";
}

function phaseFromRecord(record) {
    if (!record) return "idle";
    if (record.event === "done" && record.background) return "working";
    return PHASE_BY_EVENT[record.event] || "idle";
}

// Claude's own registry says if a session is busy, waiting or idle. The record
// left by the hooks says how the last turn ended, and replaces the registry
// when it has no status.
function readPhase(registry, record, previous) {
    const since = registry.statusUpdatedAt;

    switch (registry.status) {
    case "busy":
        return { phase: "working", since };
    case "waiting":
        // Opened by the user, such as /config
        if (registry.waitingFor === "dialog open")
            return previous || { phase: "idle", since };
        return { phase: "attention", since };
    case "idle": {
        const pending = record && (record.event === "prompt" || record.event === "attention");
        // Older versions have no hook for interrupted turns
        if (!record || (pending && record.at <= since))
            return { phase: "idle", since };
        return { phase: phaseFromRecord(record), since: record.at };
    }
    default:
        return { phase: phaseFromRecord(record), since: record ? record.at : 0 };
    }
}

// For a turn that was not followed since its start, the time spent waiting for
// the user before "since" is unknown and counts as work.
function joinTurn(phase, since, registry, record, notified) {
    const startedAt = (record && record.startedAt) || registry.promptedAt || since;
    const turn = record ? record.startedAt : 0;

    if (phase === "working") return { phase, since: startedAt, worked: 0, turn, notified };
    const worked = phase === "idle" ? 0 : Math.max(0, since - startedAt);
    return { phase, since, worked, turn, notified };
}

// Returns how a session is now, given how it was the last time. "worked" is the
// active time of the turn before "since", so waiting for the user never counts.
function track(previous, registry, record, now) {
    const { phase, since } = readPhase(registry, record, previous);
    if (!previous) return joinTurn(phase, since, registry, record, true);

    const turn = record ? record.startedAt : previous.turn;
    if (turn !== previous.turn && phase !== "idle") return joinTurn(phase, since, registry, record, false);
    if (phase === previous.phase) return previous;

    const at = Math.min(Math.max(since, previous.since), now);
    let worked = previous.worked;
    if (previous.phase === "working") worked += at - previous.since;
    if (isActive(phase) && !isActive(previous.phase)) worked = 0;
    return { phase, since: at, worked, turn, notified: false };
}

function displayState(session, now, limits) {
    if (session.phase !== "done") return session.phase;
    if (now - session.since >= limits.doneExpiry) return "idle";
    return session.worked >= limits.longTurn ? "doneLong" : "doneQuick";
}

function workedTime(session, now, limits) {
    if (displayState(session, now, limits) === "idle") return null;
    return session.worked + (session.phase === "working" ? now - session.since : 0);
}

function dueSound(session, now, limits) {
    if (session.notified) return null;
    switch (displayState(session, now, limits)) {
    case "attention":
        return now - session.since >= limits.attentionDelay ? "attention" : null;
    case "error":
        return "error";
    case "doneLong":
        return "done";
    default:
        return null;
    }
}

function byUrgency(a, b) {
    return STATES.indexOf(a.state) - STATES.indexOf(b.state) || a.since - b.since;
}

function countByState(rows) {
    return STATES
        .map(state => ({ state, count: rows.filter(row => row.state === state).length }))
        .filter(({ count }) => count > 0);
}

function formatDuration(ms) {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(seconds / 60);
    const pad = value => String(value).padStart(2, "0");

    if (minutes === 0) return `${seconds}s`;
    if (minutes < 60) return `${minutes}m ${pad(seconds % 60)}s`;
    return `${Math.floor(minutes / 60)}h ${pad(minutes % 60)}m`;
}

function shorten(text, length) {
    return text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;
}
