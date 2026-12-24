// Pixel grid taken from the official Clawd: 11x8, torso on columns 1 to 9.
var COLORS = {
    body: "#d97757",
    failed: "#d2544a",
    asleep: "#b0634a",
    empty: "#7d7d84",
    eye: "#1b1b1f",
    alert: "#ffd23f",
    lid: "#c3c8d2",
    base: "#858c9c",
    logo: "#ffffff",
    zzz: "#a9b8d6",
    spark1: "#ffd23f",
    spark2: "#6fc3df",
    spark3: "#f28fb1",
};
var ROWS = 11;

function clawd(o) {
    const px = [], color = o.color || "body", x0 = 1 + (o.right || 0), y0 = 3 - (o.up || 0);
    const put = (x, y, c) => px.push([x + x0, y + y0, c]);
    for (let y = 0; y < 6; y++) for (let x = 1; x < 10; x++) put(x, y, color);
    const arms = {
        rest: [[0, 2], [0, 3]], high: [[0, 1], [0, 2]],
        up: [[0, 3], [0, 2], [0, 1], [0, 0], [0, -1]], out: [[0, 3], [0, 2], [0, 1], [-1, 0], [-1, -1]],
    };
    const [left, right] = o.arms || ["rest", "rest"];
    arms[left].forEach(([x, y]) => put(x, y, color));
    arms[right].forEach(([x, y]) => put(10 - x, y, color));
    const eyes = {
        open: [[2, 2], [8, 2]], wide: [[2, 1], [2, 2], [8, 1], [8, 2]],
        happy: [[2, 2], [1, 3], [3, 3], [8, 2], [7, 3], [9, 3]],
    };
    eyes[o.eyes || "open"].forEach(([x, y]) => put(x, y, "eye"));
    (o.legs || [2, 2, 2, 2]).forEach((n, i) => {
        for (let y = 0; y < n; y++) put([1, 3, 7, 9][i], 6 + y, color);
    });
    return px;
}

function sleeping(tall, z, color) {
    const px = [], top = tall ? 5 : 6;
    for (let y = top; y < ROWS; y++) for (let x = 2; x < 11; x++) px.push([x, y, color]);
    [0, 1, 11, 12].forEach(x => px.push([x, 10, color]));
    [3, 4, 8, 9].forEach(x => px.push([x, top + 2, "eye"]));
    if (z) glyph(px, ["zzz", ".z.", "z..", "zzz"], ...z, "zzz");
    return px;
}

// Sitting behind an open laptop, so only its lid and base are visible.
function typing(leftUp, look) {
    const px = [], put = (x, y, c) => px.push([x, y, c]);
    for (let y = 4; y < 10; y++) for (let x = 2; x < 11; x++) put(x, y, "body");
    [0, 1].forEach(i => {
        put(1, (leftUp ? 5 : 7) + i, "body");
        put(11, (leftUp ? 7 : 5) + i, "body");
    });
    [3, 8].forEach(x => put(x + look, 5, "eye"));
    for (let y = 7; y < 10; y++) for (let x = 3; x < 10; x++) put(x, y, "lid");
    put(6, 8, "logo");
    for (let x = 1; x < 12; x++) put(x, 10, "base");
    return px;
}

function glyph(px, rows, x, y, color) {
    rows.forEach((r, j) => [...r].forEach((c, i) => c !== "." && px.push([x + i, y + j, color])));
}

function bang() {
    const px = [];
    glyph(px, ["!!", "!!", "!!", "!!", "..", "!!"], 13, 1, "alert");
    return px;
}

function sparks(...list) {
    return list.map(([x, y, n]) => [x, y, `spark${n}`]);
}

// Each frame is [milliseconds, pixels], and each pixel is [x, y, color].
// "poster" is the frame shown where the sprite does not move.
var SPRITES = {
    attention: { width: 15, frames: [
        [220, [...clawd({ eyes: "wide" }), ...bang()]],
        [90, [...clawd({ eyes: "wide", up: 2, legs: [1, 1, 1, 1], arms: ["high", "high"] }), ...bang()]],
        [130, [...clawd({ eyes: "wide", up: 3, legs: [1, 1, 1, 1], arms: ["high", "high"] }), ...bang()]],
        [90, clawd({ eyes: "wide", up: 2, legs: [1, 1, 1, 1], arms: ["high", "high"] })],
        [160, clawd({ eyes: "wide" })],
    ] },
    error: { width: 13, frames: [
        [2600, clawd({ color: "failed" })],
        [80, clawd({ color: "failed", right: 1 })], [80, clawd({ color: "failed", right: -1 })],
        [80, clawd({ color: "failed", right: 1 })], [80, clawd({ color: "failed", right: -1 })],
        [80, clawd({ color: "failed", right: 1 })],
    ] },
    working: { width: 13, frames: [0, 0, 0, 0, 1, 1, 1, 1].map((look, i) => [150, typing(i % 2 === 0, look)]) },
    doneLong: { width: 13, frames: [
        [280, [...clawd({ eyes: "happy", arms: ["up", "up"] }), ...sparks([3, 0, 1], [9, 1, 2], [6, 1, 3])]],
        [280, [...clawd({ eyes: "happy", up: 1, arms: ["out", "out"] }), ...sparks([4, 1, 2], [8, 0, 1], [6, 0, 3])]],
    ] },
    doneQuick: { width: 13, poster: 1, frames: [
        [1700, clawd({})],
        [300, clawd({ arms: ["rest", "up"] })], [300, clawd({ arms: ["rest", "out"] })],
        [300, clawd({ arms: ["rest", "up"] })], [300, clawd({ arms: ["rest", "out"] })],
    ] },
    idle: { width: 13, poster: 1, frames: [
        [1200, sleeping(false, null, "asleep")], [1200, sleeping(true, [8, 1], "asleep")],
        [1200, sleeping(false, [10, 0], "asleep")], [1200, sleeping(true, null, "asleep")],
    ] },
    empty: { width: 13, frames: [[0, sleeping(false, null, "empty")]] },
};
