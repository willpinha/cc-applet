const System = imports.system;
imports.searchPath.unshift("applet");
const S = imports.sessions;
const { COLORS, ROWS, SPRITES } = imports.sprites;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const LIMITS = { longTurn: MINUTE, doneExpiry: 10 * MINUTE, attentionDelay: 10 * SECOND };

const busy = at => ({ status: "busy", statusUpdatedAt: at });
const idle = at => ({ status: "idle", statusUpdatedAt: at });
const waiting = (at, waitingFor = "permission prompt") => ({ status: "waiting", statusUpdatedAt: at, waitingFor });
const record = (event, at, startedAt, background = false) => ({ event, at, startedAt, background });

// Runs [now, registry, record] steps, starting from an idle session
function play(...steps) {
    return steps.reduce(
        (session, [now, registry, rec = null]) => S.track(session, registry, rec, now),
        S.track(undefined, idle(0), null, 0)
    );
}

function equal(actual, expected) {
    const [a, b] = [JSON.stringify(actual), JSON.stringify(expected)];
    if (a !== b) throw new Error(`expected ${b}, got ${a}`);
}

const tests = {
    "a turn goes from working to done"() {
        const working = [1000, busy(1000), record("prompt", 1000, 1000)];
        equal(S.displayState(play(working), 5000, LIMITS), "working");
        equal(S.workedTime(play(working), 5000, LIMITS), 4000);

        const done = play(working, [31000, idle(31010), record("done", 31000, 1000)]);
        equal(S.displayState(done, 32000, LIMITS), "doneQuick");
        equal(S.workedTime(done, 99000, LIMITS), 30000);
    },

    "a turn is long from the limit on"() {
        const end = worked => play(
            [1000, busy(1000), record("prompt", 1000, 1000)],
            [1000 + worked, idle(1000 + worked), record("done", 1000 + worked, 1000)]
        );
        equal(S.displayState(end(MINUTE - 1), 2 * MINUTE, LIMITS), "doneQuick");
        equal(S.displayState(end(MINUTE), 2 * MINUTE, LIMITS), "doneLong");
    },

    "waiting for the user does not count as work"() {
        const prompt = record("prompt", 0, 0);
        const asked = record("attention", 20 * SECOND, 0);
        const steps = [
            [0, busy(0), prompt],
            [20 * SECOND, waiting(20 * SECOND), asked],
        ];
        equal(S.workedTime(play(...steps), 5 * MINUTE, LIMITS), 20 * SECOND);

        const resumed = [320 * SECOND, busy(320 * SECOND), asked];
        equal(S.displayState(play(...steps, resumed), 321 * SECOND, LIMITS), "working");

        const done = play(...steps, resumed, [330 * SECOND, idle(330 * SECOND), record("done", 330 * SECOND, 0)]);
        equal(S.workedTime(done, 330 * SECOND, LIMITS), 30 * SECOND);
        equal(S.displayState(done, 330 * SECOND, LIMITS), "doneQuick");
    },

    "done becomes idle after the limit, but error and attention do not"() {
        const start = [0, busy(0), record("prompt", 0, 0)];
        const done = play(start, [1000, idle(1000), record("done", 1000, 0)]);
        equal(S.displayState(done, 1000 + 10 * MINUTE - 1, LIMITS), "doneQuick");
        equal(S.displayState(done, 1000 + 10 * MINUTE, LIMITS), "idle");
        equal(S.workedTime(done, 1000 + 10 * MINUTE, LIMITS), null);

        const error = play(start, [1000, idle(1000), record("error", 1000, 0)]);
        equal(S.displayState(error, 600 * MINUTE, LIMITS), "error");
        equal(S.displayState(play(start, [1000, waiting(1000)]), 600 * MINUTE, LIMITS), "attention");
    },

    "an interrupted turn is idle, with or without the hook"() {
        const start = [0, busy(0), record("prompt", 0, 0)];
        equal(play(start, [5000, idle(5000), record("interrupted", 5000, 0)]).phase, "idle");
        equal(play(start, [5000, idle(5000), record("prompt", 0, 0)]).phase, "idle");
    },

    "a prompt counts before the registry notices it"() {
        equal(play([5000, idle(0), record("prompt", 5000, 5000)]).phase, "working");
    },

    "finite background work keeps the clock running"() {
        const start = [0, busy(0), record("prompt", 0, 0)];
        const paused = [30 * SECOND, idle(30 * SECOND), record("done", 30 * SECOND, 0, true)];
        equal(S.workedTime(play(start, paused), 50 * SECOND, LIMITS), 50 * SECOND);

        const done = play(start, paused, [70 * SECOND, busy(70 * SECOND), paused[2]],
            [80 * SECOND, idle(80 * SECOND), record("done", 80 * SECOND, 0)]);
        equal(S.workedTime(done, 80 * SECOND, LIMITS), 80 * SECOND);
    },

    "each turn starts its own clock"() {
        const first = [
            [0, busy(0), record("prompt", 0, 0)],
            [90 * SECOND, idle(90 * SECOND), record("done", 90 * SECOND, 0)],
        ];
        const second = [100 * SECOND, busy(100 * SECOND), record("prompt", 100 * SECOND, 100 * SECOND)];
        equal(S.workedTime(play(...first, second), 105 * SECOND, LIMITS), 5 * SECOND);
        equal(S.workedTime(play(first[0], second), 105 * SECOND, LIMITS), 5 * SECOND);

        const wokeUp = [100 * SECOND, busy(100 * SECOND), first[1][2]];
        equal(S.workedTime(play(...first, wokeUp), 105 * SECOND, LIMITS), 5 * SECOND);
    },

    "a dialog opened by the user changes nothing"() {
        const start = [0, busy(0), record("prompt", 0, 0)];
        equal(play(start, [5000, waiting(5000, "dialog open"), start[2]]).phase, "working");
        equal(play([5000, waiting(5000, "dialog open")]).phase, "idle");
    },

    "the record is enough when the registry has no status"() {
        const phase = rec => S.track(undefined, {}, rec, 9000).phase;
        equal(phase(null), "idle");
        equal(phase(record("prompt", 1000, 1000)), "working");
        equal(phase(record("attention", 2000, 1000)), "attention");
        equal(phase(record("done", 3000, 1000)), "done");
    },

    "a session found halfway keeps the time of its turn"() {
        const working = S.track(undefined, busy(50 * SECOND), record("attention", 40 * SECOND, 10 * SECOND), MINUTE);
        equal(S.workedTime(working, MINUTE, LIMITS), 50 * SECOND);
        const done = S.track(undefined, idle(95 * SECOND), record("done", 95 * SECOND, 10 * SECOND), 100 * SECOND);
        equal(S.displayState(done, 100 * SECOND, LIMITS), "doneLong");
        equal(S.dueSound(done, 100 * SECOND, LIMITS), null);
    },

    "a turn that ended before being noticed keeps its time and sound"() {
        const done = play([80 * SECOND, idle(79 * SECOND), record("done", 79 * SECOND, 4 * SECOND)]);
        equal(S.workedTime(done, 80 * SECOND, LIMITS), 75 * SECOND);
        equal(S.dueSound(done, 80 * SECOND, LIMITS), "done");
    },

    "sounds"() {
        const start = [0, busy(0), record("prompt", 0, 0)];
        const attention = play(start, [5000, waiting(5000)]);
        equal(S.dueSound(attention, 14999, LIMITS), null);
        equal(S.dueSound(attention, 15000, LIMITS), "attention");
        equal(S.dueSound({ ...attention, notified: true }, 15000, LIMITS), null);

        const end = (event, at) => play(start, [at, idle(at), record(event, at, 0)]);
        equal(S.dueSound(end("done", 5000), 5000, LIMITS), null);
        equal(S.dueSound(end("done", MINUTE), MINUTE, LIMITS), "done");
        equal(S.dueSound(end("error", 5000), 5000, LIMITS), "error");
        equal(S.dueSound(play(start), 5000, LIMITS), null);
    },

    "rows are sorted and counted by urgency"() {
        const rows = [["idle", 1], ["working", 9], ["attention", 5], ["working", 2]]
            .map(([state, since]) => ({ state, since }))
            .sort(S.byUrgency);
        equal(rows.map(({ state, since }) => [state, since]), [["attention", 5], ["working", 2], ["working", 9], ["idle", 1]]);
        equal(S.countByState(rows).map(({ state, count }) => [state, count]), [["attention", 1], ["working", 2], ["idle", 1]]);
    },

    "text"() {
        equal([0, 42, 192, 3840].map(s => S.formatDuration(s * SECOND)), ["0s", "42s", "3m 12s", "1h 04m"]);
        equal(S.shorten("short", 10), "short");
        equal(S.shorten("a longer name", 9), "a longer…");
    },

    "every state has a sprite that fits its grid"() {
        [...S.STATES, "empty"].forEach(state => {
            const { width, frames, poster = 0 } = SPRITES[state];
            equal(poster < frames.length, true);
            frames.forEach(([, pixels]) => pixels.forEach(([x, y, color]) => {
                equal([state, x, y, x >= 0 && x < width && y >= 0 && y < ROWS && color in COLORS], [state, x, y, true]);
            }));
        });
    },
};

let failures = 0;
for (const [name, run] of Object.entries(tests)) {
    try {
        run();
        print(`ok    ${name}`);
    } catch (e) {
        failures++;
        print(`FAIL  ${name}: ${e.message}`);
    }
}
System.exit(failures ? 1 : 0);
