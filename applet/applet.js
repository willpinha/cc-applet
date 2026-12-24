const Clutter = imports.gi.Clutter;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Meta = imports.gi.Meta;
const St = imports.gi.St;
const Applet = imports.ui.applet;
const Main = imports.ui.main;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const Tooltips = imports.ui.tooltips;
const Mainloop = imports.mainloop;

const { COLORS, ROWS, SPRITES } = require("./sprites");
const Sessions = require("./sessions");
const { SessionStore, processAncestors } = require("./store");

const NO_SESSIONS = "No active Claude Code sessions";
const NAME_LENGTH = 44;
const WIDEST_SPRITE = Math.max(...Object.values(SPRITES).map(sprite => sprite.width));
const SOUND_FILES = {
    attention: "window-question.oga",
    error: "dialog-error.oga",
    done: "complete.oga",
};

function rgb(hex) {
    return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
}

class Clawd {
    constructor(state, { pixel, columns, animated }) {
        this._sprite = SPRITES[state];
        this._pixel = pixel;
        this._frame = animated ? 0 : this._sprite.poster || 0;
        this._timer = 0;

        this.actor = new St.DrawingArea();
        this.actor.set_size((columns || this._sprite.width) * pixel, ROWS * pixel);
        this.actor.connect("repaint", () => this._paint());
        this.actor.connect("destroy", () => this._stop());
        if (animated && this._sprite.frames.length > 1) this._scheduleNext();
    }

    _scheduleNext() {
        this._timer = Mainloop.timeout_add(this._sprite.frames[this._frame][0], () => {
            this._frame = (this._frame + 1) % this._sprite.frames.length;
            this.actor.queue_repaint();
            this._scheduleNext();
            return GLib.SOURCE_REMOVE;
        });
    }

    _stop() {
        if (this._timer) Mainloop.source_remove(this._timer);
        this._timer = 0;
    }

    _paint() {
        const cr = this.actor.get_context();
        const [width, height] = this.actor.get_surface_size();
        // Whole numbers keep the pixels sharp
        const left = Math.floor((width - this._sprite.width * this._pixel) / 2);
        const top = Math.floor((height - ROWS * this._pixel) / 2);

        for (const [x, y, color] of this._sprite.frames[this._frame][1]) {
            cr.setSourceRGB(...rgb(COLORS[color]));
            cr.rectangle(left + x * this._pixel, top + y * this._pixel, this._pixel, this._pixel);
            cr.fill();
        }
        cr.$dispose();
    }
}

// Keeps the rows of a list in step with the sessions, creating them again only
// when something other than the time changes.
class SessionRows {
    constructor(createRow, clear) {
        this._createRow = createRow;
        this._clear = clear;
        this._signature = null;
        this._times = [];
    }

    update(rows) {
        const signature = JSON.stringify(rows.map(row => [row.id, row.state, row.name]));
        if (signature !== this._signature) {
            this._signature = signature;
            this._clear();
            this._times = rows.map(row => this._createRow(row));
        }
        rows.forEach((row, i) => {
            this._times[i].text = row.worked === null ? "" : Sessions.formatDuration(row.worked);
        });
    }
}

function createRowActors(row) {
    const clawd = new Clawd(row.state, { pixel: 2 * global.ui_scale, columns: WIDEST_SPRITE });
    const name = new St.Label({ text: Sessions.shorten(row.name, NAME_LENGTH) });
    const time = new St.Label({ style_class: "cc-applet-time" });
    return { clawd: clawd.actor, name, time };
}

class SessionsTooltip extends Tooltips.TooltipBase {
    constructor(applet) {
        super(applet.actor);
        this._applet = applet;
        this._box = new St.BoxLayout({ vertical: true, visible: false, style_class: "menu cc-applet-tooltip" });
        Main.uiGroup.add_actor(this._box);
        this._rows = new SessionRows(row => this._createRow(row), () => this._box.destroy_all_children());
    }

    _createRow(row) {
        const { clawd, name, time } = createRowActors(row);
        const line = new St.BoxLayout({ style_class: "cc-applet-row" });
        line.add(clawd, { y_fill: false });
        line.add(name, { expand: true, y_fill: false });
        line.add(time, { y_fill: false });
        this._box.add(line);
        return time;
    }

    update() {
        const rows = this._applet.rows;
        this._rows.update(rows);
        if (rows.length === 0 && this._box.get_n_children() === 0)
            this._box.add(new St.Label({ text: NO_SESSIONS }));
        this._place();
    }

    _place() {
        const monitor = Main.layoutManager.findMonitorForActor(this._applet.actor);
        const panelHeight = this._applet.panel.actor.height;
        const [, , width, height] = this._box.get_preferred_size();
        const left = Math.min(this.mousePosition[0] - Math.round(width / 2), monitor.x + monitor.width - width);
        const top = this._applet.isOnTopPanel()
            ? monitor.y + panelHeight
            : monitor.y + monitor.height - panelHeight - height;
        this._box.set_position(Math.max(left, monitor.x), top);
    }

    show() {
        if (!this.mousePosition || global.menuStack.length > 0) return;
        this.update();
        this._box.show();
        this._box.raise_top();
        this.visible = true;
    }

    hide() {
        this._box.hide();
        this.visible = false;
    }

    _destroy() {
        this._box.destroy();
    }
}

class ClaudeCodeApplet extends Applet.Applet {
    constructor(metadata, orientation, panelHeight, instanceId) {
        super(orientation, panelHeight, instanceId);
        this.rows = [];
        this._tracked = new Map();
        this._panelStates = null;
        this._counts = [];

        this._settings = new Settings.AppletSettings(this, metadata.uuid, instanceId);
        for (const key of ["long-turn", "done-expiry", "attention-delay", "sound-attention", "sound-error", "sound-done"])
            this._settings.bind(key, key);

        this._menu = new Applet.AppletPopupMenu(this, orientation);
        this._menuManager.addMenu(this._menu);
        this._menuRows = new SessionRows(row => this._createMenuItem(row), () => this._menu.removeAll());

        this._tooltip = new SessionsTooltip(this);
        this._store = new SessionStore(() => this._update());
        this._update();
        // Times, expirations and killed sessions change without touching any file
        this._ticker = Mainloop.timeout_add_seconds(1, () => {
            this._update();
            return GLib.SOURCE_CONTINUE;
        });
    }

    isOnTopPanel() {
        return this._orientation === St.Side.TOP;
    }

    _limits() {
        return {
            longTurn: this["long-turn"] * 1000,
            doneExpiry: this["done-expiry"] * 60 * 1000,
            attentionDelay: this["attention-delay"] * 1000,
        };
    }

    _update() {
        const now = Date.now();
        const limits = this._limits();
        const tracked = new Map();

        this.rows = this._store.sessions().map(({ id, registry, record }) => {
            const session = Sessions.track(this._tracked.get(id), registry, record, now);
            tracked.set(id, session);
            this._notify(session, now, limits);

            const cwd = registry.cwd || "";
            return {
                id,
                pid: registry.pid,
                cwd,
                inVsCode: registry.entrypoint === "claude-vscode",
                name: registry.name || GLib.path_get_basename(cwd),
                state: Sessions.displayState(session, now, limits),
                since: session.since,
                worked: Sessions.workedTime(session, now, limits),
            };
        }).sort(Sessions.byUrgency);
        this._tracked = tracked;

        this._updatePanel();
        if (this._menu.isOpen) this._updateMenu();
        if (this._tooltip.visible) this._tooltip.update();
    }

    _notify(session, now, limits) {
        const sound = Sessions.dueSound(session, now, limits);
        if (!sound) return;
        session.notified = true;
        if (this[`sound-${sound}`])
            Main.soundManager.playSoundFile(0, `/usr/share/sounds/freedesktop/stereo/${SOUND_FILES[sound]}`);
    }

    _updatePanel() {
        const counts = Sessions.countByState(this.rows);
        const states = counts.map(({ state }) => state).join();
        if (states !== this._panelStates) {
            this._panelStates = states;
            this.actor.destroy_all_children();
            if (counts.length === 0) this._addCell("empty");
            this._counts = counts.map(({ state }) => this._addCell(state));
        }
        counts.forEach(({ count }, i) => {
            this._counts[i].text = String(count);
        });
    }

    _addCell(state) {
        const pixel = Math.max(1, Math.floor(this.panel.height / ROWS));
        const cell = new St.BoxLayout({ style_class: "cc-applet-cell" });
        const label = new St.Label({ style_class: "applet-label", y_align: Clutter.ActorAlign.CENTER });
        cell.add_actor(new Clawd(state, { pixel, animated: true }).actor);
        if (state !== "empty") cell.add_actor(label);
        this.actor.add_actor(cell);
        return label;
    }

    _createMenuItem(row) {
        const { clawd, name, time } = createRowActors(row);
        const item = new PopupMenu.PopupBaseMenuItem();
        item.addActor(clawd);
        item.addActor(name, { expand: true });
        item.addActor(time, { align: St.Align.END });
        item.connect("activate", () => this._openSession(row));
        this._menu.addMenuItem(item);
        return time;
    }

    _updateMenu() {
        this._menuRows.update(this.rows);
        if (this.rows.length === 0 && this._menu.isEmpty())
            this._menu.addMenuItem(new PopupMenu.PopupMenuItem(NO_SESSIONS, { reactive: false }));
    }

    _openSession({ id, pid, cwd, inVsCode }) {
        const ancestors = processAncestors(pid);
        const windows = global.get_window_actors()
            .map(actor => actor.meta_window)
            .filter(window => window.get_window_type() === Meta.WindowType.NORMAL && ancestors.includes(window.get_pid()));
        const folder = GLib.path_get_basename(cwd);
        const match = windows.length === 1
            ? windows[0]
            : windows.find(window => (window.get_title() || "").includes(folder));

        if (windows.length > 0) Main.activateWindow(match || windows[0]);
        // VS Code opens the link in its last focused window, and starts a new
        // conversation there if the session belongs to another folder
        if (match && inVsCode) {
            Mainloop.timeout_add(200, () => {
                Gio.AppInfo.launch_default_for_uri(`vscode://anthropic.claude-code/open?session=${id}`, null);
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    on_applet_clicked() {
        this._tooltip.hide();
        if (!this._menu.isOpen) this._updateMenu();
        this._menu.toggle();
    }

    on_panel_height_changed() {
        this._panelStates = null;
        this._updatePanel();
    }

    on_applet_removed_from_panel() {
        Mainloop.source_remove(this._ticker);
        this._store.destroy();
        this._tooltip.destroy();
        this._menu.destroy();
        // Stops the animations
        this.actor.destroy_all_children();
        this._settings.finalize();
    }
}

function main(metadata, orientation, panelHeight, instanceId) {
    return new ClaudeCodeApplet(metadata, orientation, panelHeight, instanceId);
}
